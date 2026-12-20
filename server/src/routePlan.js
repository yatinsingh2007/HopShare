// A booked ride as a graph: every member's pickup and drop is a node, road distances are the edges.
// bestOrder finds the shortest stop order, legsFor says who is in the cab on each stretch,
// splitFare shares the fare by distance ridden.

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

module.exports = { bestOrder, legsFor, splitFare, decodePolyline };
