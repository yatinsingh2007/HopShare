// A booked ride as a graph: every member's pickup and drop is a node, road distances are the edges.
// bestOrder finds the shortest stop order, legsFor says who is in the cab on each stretch,
// splitFare shares the fare by distance ridden. Distances and the road line come from Google's Routes API;
// without a key, or when Google fails, buildPlan returns null and callers fall back to a straight line and an even split.
const prisma = require('./config/db');

const MATRIX_URL = 'https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix';
const ROUTE_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';

// stops[0] is the booker's pickup and always comes first; a rider's pickup comes before their drop.
// At most 8 stops, so trying every valid order (pruning ones already longer than the best) is exact and fast.
const bestOrder = (stops, meters) => {
  const pickupOf = stops.map((s) => (s.kind === 'drop' ? stops.findIndex((p) => p.userId === s.userId && p.kind === 'pickup') : -1));
  let best = null;
  let bestMeters = Infinity;
  const path = [0];
  const seen = new Set([0]);

  const walk = (total) => {
    if (total >= bestMeters) return;
    if (path.length === stops.length) {
      best = [...path];
      bestMeters = total;
      return;
    }
    const last = path[path.length - 1];
    for (let next = 1; next < stops.length; next++) {
      if (seen.has(next) || (pickupOf[next] !== -1 && !seen.has(pickupOf[next]))) continue;
      seen.add(next);
      path.push(next);
      walk(total + meters[last][next]);
      path.pop();
      seen.delete(next);
    }
  };
  walk(0);
  return best;
};

const legsFor = (order, stops, meters) => {
  const inCab = [];
  return order.slice(0, -1).map((from, i) => {
    const stop = stops[from];
    if (stop.kind === 'pickup') inCab.push(stop.userId);
    else inCab.splice(inCab.indexOf(stop.userId), 1);
    return { meters: meters[from][order[i + 1]], riderIds: [...inCab] };
  });
};

// Shares for everyone but the booker, in paise, floored; the booker keeps what's left.
const splitFare = (farePaise, legs, bookerId, riderIds) => {
  const payers = riderIds.filter((id) => id !== bookerId);
  const evenShare = Math.floor(farePaise / riderIds.length);
  const total = legs ? legs.reduce((sum, leg) => sum + leg.meters, 0) : 0;
  if (!total) return { split: 'even', shares: payers.map((userId) => ({ userId, amountPaise: evenShare })) };

  // anyone missing from the graph pays the even share; the rest of the fare follows the legs
  const onLegs = new Set(legs.flatMap((leg) => leg.riderIds));
  const missing = riderIds.filter((id) => !onLegs.has(id));
  const byDistance = farePaise - evenShare * missing.length;
  const owed = {};
  for (const leg of legs) {
    const cost = (byDistance * leg.meters) / total;
    for (const id of leg.riderIds) owed[id] = (owed[id] ?? 0) + cost / leg.riderIds.length;
  }
  return {
    split: 'distance',
    shares: payers.map((userId) => ({ userId, amountPaise: onLegs.has(userId) ? Math.floor(owed[userId] ?? 0) : evenShare })),
  };
};

// Google's encoded polyline → [lon, lat] pairs
const decodePolyline = (encoded) => {
  const points = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  const next = () => {
    let result = 0;
    let shift = 0;
    let byte;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    lat += next();
    lon += next();
    points.push([lon / 1e5, lat / 1e5]);
  }
  return points;
};

const waypoint = (s) => ({ location: { latLng: { latitude: s.lat, longitude: s.lon } } });

const google = async (url, fieldMask, body) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': process.env.GOOGLE_MAPS_API_KEY, 'X-Goog-FieldMask': fieldMask },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Google Routes answered ${res.status}`);
  return res.json();
};

// stops → { stops (in visit order), legs, line: [[lon, lat]], meters }, or null. Never throws.
const buildPlan = async (stops) => {
  if (!process.env.GOOGLE_MAPS_API_KEY || stops.length < 2) return null;
  try {
    const points = stops.map((s) => ({ waypoint: waypoint(s) }));
    const elements = await google(MATRIX_URL, 'originIndex,destinationIndex,distanceMeters,condition', {
      origins: points,
      destinations: points,
      travelMode: 'DRIVE',
    });
    const meters = stops.map(() => stops.map(() => null));
    // Google's JSON leaves out fields that are 0, indices included
    for (const e of elements) {
      const from = e.originIndex ?? 0;
      const to = e.destinationIndex ?? 0;
      if (from !== to && e.condition !== 'ROUTE_EXISTS') return null;
      meters[from][to] = from === to ? 0 : (e.distanceMeters ?? 0);
    }
    if (meters.some((row) => row.some((d) => d === null))) return null;

    const order = bestOrder(stops, meters);
    const ordered = order.map((i) => stops[i]);
    const legs = legsFor(order, stops, meters);
    const { routes } = await google(ROUTE_URL, 'routes.polyline.encodedPolyline,routes.distanceMeters', {
      origin: waypoint(ordered[0]),
      destination: waypoint(ordered[ordered.length - 1]),
      intermediates: ordered.slice(1, -1).map(waypoint),
      travelMode: 'DRIVE',
    });
    const encoded = routes?.[0]?.polyline?.encodedPolyline;
    if (!encoded) return null;
    return { stops: ordered, legs, line: decodePolyline(encoded), meters: legs.reduce((sum, leg) => sum + leg.meters, 0) };
  } catch (err) {
    console.error('Route plan failed:', err.message);
    return null;
  }
};

// The booker's stops (the ride's own) first, then each other rider's from their latest accepted join request.
// A rider with no accepted request is left out of the graph.
const stopsForRide = async (rideId, riderIds) => {
  const [ride] = await prisma.$queryRaw`
    SELECT "rideCreatorId", "sourceName", "destinationName",
           ST_X(source::geometry) AS "pickLon", ST_Y(source::geometry) AS "pickLat",
           ST_X(destination::geometry) AS "dropLon", ST_Y(destination::geometry) AS "dropLat"
    FROM "Ride" WHERE id = ${rideId}`;
  const bookerId = ride.rideCreatorId;
  const others = riderIds.filter((id) => id !== bookerId);
  const requests = others.length
    ? await prisma.$queryRaw`
        SELECT DISTINCT ON ("userId") "userId", "pickupName", "destinationName",
               ST_X(pickup::geometry) AS "pickLon", ST_Y(pickup::geometry) AS "pickLat",
               ST_X(destination::geometry) AS "dropLon", ST_Y(destination::geometry) AS "dropLat"
        FROM "JoinRequest"
        WHERE "rideId" = ${rideId} AND status = 'ACCEPTED' AND "userId" = ANY(${others})
        ORDER BY "userId", "respondedAt" DESC NULLS LAST`
    : [];
  const stopsOf = (userId, r, pickupName, dropName) => [
    { userId, kind: 'pickup', lon: r.pickLon, lat: r.pickLat, name: pickupName },
    { userId, kind: 'drop', lon: r.dropLon, lat: r.dropLat, name: dropName },
  ];
  return {
    bookerId,
    stops: [
      ...stopsOf(bookerId, ride, ride.sourceName, ride.destinationName),
      ...requests.flatMap((r) => stopsOf(r.userId, r, r.pickupName, r.destinationName)),
    ],
  };
};

module.exports = { bestOrder, legsFor, splitFare, decodePolyline, buildPlan, stopsForRide };
