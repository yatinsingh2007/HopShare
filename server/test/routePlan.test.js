const { test } = require('node:test');
const assert = require('node:assert/strict');
const { bestOrder, legsFor, splitFare, decodePolyline } = require('../src/routePlan');

// A is the booker, B a rider; the best order is A-pick, B-pick, B-drop, A-drop
const stops = [
  { userId: 'A', kind: 'pickup' }, { userId: 'A', kind: 'drop' },
  { userId: 'B', kind: 'pickup' }, { userId: 'B', kind: 'drop' },
];
const m = [ // from \ to: Apick Adrop Bpick Bdrop
  [0, 9000, 2000, 7000],
  [9000, 0, 8000, 3000],
  [2000, 8000, 0, 5000],
  [7000, 3000, 5000, 0],
];

test('bestOrder starts at the booker pickup and finds the shortest valid path', () => {
  assert.deepEqual(bestOrder(stops, m), [0, 2, 3, 1]);
});

test('bestOrder never drops someone before picking them up', () => {
  const cheapDropFirst = m.map((r) => [...r]);
  cheapDropFirst[0][3] = 1;
  const order = bestOrder(stops, cheapDropFirst);
  assert.ok(order.indexOf(2) < order.indexOf(3));
});

test('bestOrder handles 4 riders (8 stops) quickly', () => {
  const eight = ['A', 'B', 'C', 'D'].flatMap((userId) => [{ userId, kind: 'pickup' }, { userId, kind: 'drop' }]);
  const pts = eight.map((_, i) => [Math.cos(i * 1.7) * 3000, Math.sin(i * 2.3) * 3000]);
  const d = pts.map(([x1, y1]) => pts.map(([x2, y2]) => Math.round(Math.hypot(x1 - x2, y1 - y2))));
  const started = Date.now();
  const order = bestOrder(eight, d);
  assert.ok(Date.now() - started < 200);
  assert.equal(order.length, 8);
  assert.equal(order[0], 0);
  assert.equal(new Set(order).size, 8);
  for (let p = 0; p < 8; p += 2) assert.ok(order.indexOf(p) < order.indexOf(p + 1));
});

test('legsFor lists who is in the cab on each leg', () => {
  assert.deepEqual(legsFor([0, 2, 3, 1], stops, m), [
    { meters: 2000, riderIds: ['A'] },
    { meters: 5000, riderIds: ['A', 'B'] },
    { meters: 3000, riderIds: ['A'] },
  ]);
});

test('splitFare charges by distance ridden (₹300 → B pays ₹75)', () => {
  const legs = legsFor([0, 2, 3, 1], stops, m);
  assert.deepEqual(splitFare(30000, legs, 'A', ['A', 'B']), { split: 'distance', shares: [{ userId: 'B', amountPaise: 7500 }] });
});

test('splitFare floors payer shares; leftover stays with the booker', () => {
  const legs = [{ meters: 1000, riderIds: ['A', 'B'] }];
  assert.deepEqual(splitFare(10001, legs, 'A', ['A', 'B']).shares, [{ userId: 'B', amountPaise: 5000 }]);
});

test('splitFare falls back to even when total distance is 0', () => {
  const legs = [{ meters: 0, riderIds: ['A', 'B', 'C'] }];
  assert.deepEqual(splitFare(30000, legs, 'A', ['A', 'B', 'C']), {
    split: 'even',
    shares: [{ userId: 'B', amountPaise: 10000 }, { userId: 'C', amountPaise: 10000 }],
  });
});

test('splitFare with no legs splits evenly', () => {
  assert.deepEqual(splitFare(30000, null, 'A', ['A', 'B']), { split: 'even', shares: [{ userId: 'B', amountPaise: 15000 }] });
});

test('splitFare gives a rider missing from the graph the even share', () => {
  const legs = [{ meters: 1000, riderIds: ['A', 'B'] }];
  const { split, shares } = splitFare(30000, legs, 'A', ['A', 'B', 'C']);
  assert.equal(split, 'distance');
  assert.deepEqual(shares.find((s) => s.userId === 'C'), { userId: 'C', amountPaise: 10000 });
});

test('decodePolyline returns [lon, lat] pairs', () => {
  assert.deepEqual(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@'), [[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]);
});

// ---- Google calls ----
const { buildPlan } = require('../src/routePlan');
const { afterEach, beforeEach } = require('node:test');

const MATRIX_URL = 'https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix';
const ROUTE_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';
const placed = stops.map((s, i) => ({ ...s, lon: 77 + i / 100, lat: 28 + i / 100, name: `Stop ${i}` }));
const matrixElements = m.flatMap((row, o) =>
  row.map((d, de) => ({ originIndex: o, destinationIndex: de, condition: 'ROUTE_EXISTS', ...(d ? { distanceMeters: d } : {}) })),
);
const realFetch = global.fetch;
let calls;
const stubFetch = (handler) => {
  calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return handler(url, init);
  };
};
const json = (status, body) => ({ ok: status < 300, status, json: async () => body });
const googleOk = (url) =>
  url === MATRIX_URL
    ? json(200, matrixElements)
    : json(200, { routes: [{ distanceMeters: 10000, polyline: { encodedPolyline: '_p~iF~ps|U_ulLnnqC_mqNvxq`@' } }] });

beforeEach(() => { process.env.GOOGLE_MAPS_API_KEY = 'test-key'; });
afterEach(() => { global.fetch = realFetch; delete process.env.GOOGLE_MAPS_API_KEY; });

test('buildPlan returns null without GOOGLE_MAPS_API_KEY and makes no request', async () => {
  delete process.env.GOOGLE_MAPS_API_KEY;
  stubFetch(googleOk);
  assert.equal(await buildPlan(placed), null);
  assert.equal(calls.length, 0);
});

test('buildPlan sends the matrix request with the key and field mask', async () => {
  stubFetch(googleOk);
  await buildPlan(placed);
  const { url, init, body } = calls[0];
  assert.equal(url, MATRIX_URL);
  assert.equal(init.headers['X-Goog-Api-Key'], 'test-key');
  assert.equal(init.headers['X-Goog-FieldMask'], 'originIndex,destinationIndex,distanceMeters,condition');
  assert.equal(body.travelMode, 'DRIVE');
  assert.deepEqual(body.origins[1], { waypoint: { location: { latLng: { latitude: 28.01, longitude: 77.01 } } } });
  assert.deepEqual(body.destinations, body.origins);
});

test('buildPlan orders stops and decodes the route line', async () => {
  stubFetch(googleOk);
  const plan = await buildPlan(placed);
  assert.deepEqual(plan.stops.map((s) => s.userId + s.kind), ['Apickup', 'Bpickup', 'Bdrop', 'Adrop']);
  assert.equal(plan.meters, 10000);
  assert.deepEqual(plan.legs.map((l) => l.meters), [2000, 5000, 3000]);
  assert.deepEqual(plan.line, [[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]);
  const route = calls[1];
  assert.equal(route.url, ROUTE_URL);
  assert.equal(route.init.headers['X-Goog-FieldMask'], 'routes.polyline.encodedPolyline,routes.distanceMeters');
  assert.deepEqual(route.body.origin.location.latLng, { latitude: 28, longitude: 77 });
  assert.deepEqual(route.body.destination.location.latLng, { latitude: 28.01, longitude: 77.01 });
  assert.deepEqual(route.body.intermediates.map((w) => w.location.latLng.latitude), [28.02, 28.03]);
});

test('buildPlan returns null when Google answers 500', async () => {
  stubFetch(() => json(500, { error: {} }));
  assert.equal(await buildPlan(placed), null);
});

test('buildPlan returns null when a pair has no route', async () => {
  stubFetch((url) => (url === MATRIX_URL
    ? json(200, matrixElements.map((e) => (e.originIndex === 0 && e.destinationIndex === 2 ? { ...e, condition: 'ROUTE_NOT_FOUND' } : e)))
    : googleOk(url)));
  assert.equal(await buildPlan(placed), null);
});

test('buildPlan returns null when fetch throws (timeout, no network)', async () => {
  stubFetch(() => { throw new Error('timeout'); });
  assert.equal(await buildPlan(placed), null);
});

test('buildPlan reads matrix elements whose zero indices Google left out', async () => {
  const sparse = matrixElements.map(({ originIndex, destinationIndex, ...rest }) => ({
    ...rest,
    ...(originIndex ? { originIndex } : {}),
    ...(destinationIndex ? { destinationIndex } : {}),
  }));
  stubFetch((url) => (url === MATRIX_URL ? json(200, sparse) : googleOk(url)));
  const plan = await buildPlan(placed);
  assert.ok(plan);
  assert.deepEqual(plan.legs.map((l) => l.meters), [2000, 5000, 3000]);
});
