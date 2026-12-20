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
