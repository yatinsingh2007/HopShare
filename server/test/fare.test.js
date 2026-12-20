const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { stubPrisma, stubPlan, restore, spy, call } = require('./helpers');
const { setFare } = require('../src/controllers/fareController');
const { getRide } = require('../src/controllers/rideController');

const booker = { id: 'A', name: 'Asha', status: 'ACTIVE' };
const legsAB = [{ meters: 2000, riderIds: ['A'] }, { meters: 5000, riderIds: ['A', 'B'] }, { meters: 3000, riderIds: ['A'] }];
const planAB = { stops: [{ userId: 'A' }, { userId: 'B' }, { userId: 'B' }, { userId: 'A' }], legs: legsAB, line: [], meters: 10000 };

const fareStubs = ({ users = ['A', 'B', 'C'], routePlan = null } = {}) => {
  const createMany = spy();
  const update = spy();
  const activity = spy(() => ({}));
  stubPrisma({
    'ride.findFirst': async () => ({
      id: 'r1', time: new Date(), bookedAt: new Date(), pickedUpAt: new Date(), endedAt: null, cancelledAt: null,
      rideCreatorId: 'A', destinationName: 'Station', rideCreator: { name: 'Asha', upiId: 'asha@upi' },
      users: users.map((id) => ({ id })), routePlan,
    }),
    'ride.update': update,
    'payment.createMany': createMany,
    '$transaction': async () => [],
    'activity.create': activity,
    'user.findUnique': async () => null,
  });
  return { createMany, update, activity };
};

afterEach(restore);

test('fare splits by distance using only people who rode', async () => {
  const { createMany, update } = fareStubs();
  const stopsForRide = spy(() => ({ bookerId: 'A', stops: [] }));
  stubPlan({ stopsForRide, buildPlan: async () => planAB });
  const res = await call(setFare, { params: { id: 'r1' }, body: { fare: 300, riderIds: ['B'] }, user: booker });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(stopsForRide.calls[0], ['r1', ['A', 'B']]);
  assert.deepEqual(createMany.calls[0][0].data, [{ fromId: 'B', toId: 'A', rideId: 'r1', amountPaise: 7500 }]);
  assert.equal(update.calls[0][0].data.fareSplit, 'distance');
  assert.deepEqual(update.calls[0][0].data.routePlan, planAB);
  assert.deepEqual(res.body.data, { farePaise: 30000, split: 'distance', shares: [{ userId: 'B', amountPaise: 7500 }] });
});

test('fare reuses the stored plan when everyone rode', async () => {
  const { createMany } = fareStubs({ users: ['A', 'B'], routePlan: planAB });
  const buildPlan = spy(() => null);
  stubPlan({ stopsForRide: async () => ({ bookerId: 'A', stops: [] }), buildPlan });
  await call(setFare, { params: { id: 'r1' }, body: { fare: 300 }, user: booker });
  assert.equal(buildPlan.calls.length, 0);
  assert.equal(createMany.calls[0][0].data[0].amountPaise, 7500);
});

test('fare falls back to even when Google fails', async () => {
  const { createMany, update } = fareStubs();
  stubPlan({ stopsForRide: async () => ({ bookerId: 'A', stops: [] }), buildPlan: async () => null });
  const res = await call(setFare, { params: { id: 'r1' }, body: { fare: 300 }, user: booker });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(createMany.calls[0][0].data.map((p) => [p.fromId, p.amountPaise]), [['B', 10000], ['C', 10000]]);
  assert.equal(update.calls[0][0].data.fareSplit, 'even');
  assert.equal(res.body.data.split, 'even');
});

test('fare falls back to even when reading the stops throws', async () => {
  fareStubs();
  stubPlan({ stopsForRide: async () => { throw new Error('db down'); }, buildPlan: async () => planAB });
  const res = await call(setFare, { params: { id: 'r1' }, body: { fare: 300 }, user: booker });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.split, 'even');
});

test('booker alone: no payments, PAID, buildPlan not called', async () => {
  const { createMany, update } = fareStubs({ users: ['A', 'B'] });
  const buildPlan = spy(() => planAB);
  stubPlan({ stopsForRide: async () => ({ bookerId: 'A', stops: [] }), buildPlan });
  const res = await call(setFare, { params: { id: 'r1' }, body: { fare: 300, riderIds: [] }, user: booker });
  assert.equal(res.statusCode, 200);
  assert.equal(buildPlan.calls.length, 0);
  assert.deepEqual(createMany.calls[0][0].data, []);
  assert.equal(update.calls[0][0].data.paymentStatus, 'PAID');
});

test('each payer is told their own amount', async () => {
  const { activity } = fareStubs();
  const legs = [{ meters: 1000, riderIds: ['A', 'B'] }, { meters: 1000, riderIds: ['A', 'B', 'C'] }];
  stubPlan({ stopsForRide: async () => ({ bookerId: 'A', stops: [] }), buildPlan: async () => ({ ...planAB, legs }) });
  await call(setFare, { params: { id: 'r1' }, body: { fare: 300 }, user: booker });
  // B: 7500 + 5000 = 12500, C: 5000
  const texts = activity.calls.map(([{ data }]) => [data.userId, data.text]);
  assert.deepEqual(texts, [['B', 'Pay Asha ₹125 for the ride to Station'], ['C', 'Pay Asha ₹50 for the ride to Station']]);
});

const endedRide = (extra) => ({
  id: 'r1', sourceName: 'Gate 1', destinationName: 'Station', time: new Date(), rideCreatorId: 'A',
  bookedAt: new Date(), cabNumber: null, tripLink: null, pickedUpAt: new Date(), endedAt: new Date(), cancelledAt: null,
  farePaise: 30000, paymentStatus: 'PENDING', rideCreator: { upiId: 'asha@upi' },
  users: [{ id: 'A', name: 'Asha' }, { id: 'B', name: 'Bilal' }, { id: 'C', name: 'Chen' }], tripShares: [], chat: null, routePlan: null,
  payments: [
    { id: 'p1', fromId: 'B', amountPaise: 12500, status: 'PENDING', claimedAt: null },
    { id: 'p2', fromId: 'C', amountPaise: 5000, status: 'PENDING', claimedAt: null },
  ],
  fareSplit: 'distance',
  ...extra,
});
const where = async () => [{ pickupLat: 28, pickupLon: 77, dropLat: 28.03, dropLon: 77.03 }];

test('fare view shows each viewer their own share for a distance split', async () => {
  stubPrisma({ 'ride.findFirst': async () => endedRide(), '$queryRaw': where });
  const asC = await call(getRide, { params: { id: 'r1' }, user: { id: 'C' } });
  assert.equal(asC.body.data.fare.split, 'distance');
  assert.equal(asC.body.data.fare.sharePaise, 5000);
  const asBooker = await call(getRide, { params: { id: 'r1' }, user: { id: 'A' } });
  assert.equal(asBooker.body.data.fare.sharePaise, 12500); // 30000 - 12500 - 5000
});

test('fare view for an even split keeps the shared amount', async () => {
  const payments = [{ id: 'p1', fromId: 'B', amountPaise: 10000, status: 'PENDING', claimedAt: null }];
  stubPrisma({ 'ride.findFirst': async () => endedRide({ fareSplit: 'even', payments }), '$queryRaw': where });
  const res = await call(getRide, { params: { id: 'r1' }, user: { id: 'A' } });
  assert.equal(res.body.data.fare.split, 'even');
  assert.equal(res.body.data.fare.sharePaise, 10000);
});

test('fare view treats rides from before this change as even', async () => {
  stubPrisma({ 'ride.findFirst': async () => endedRide({ fareSplit: null }), '$queryRaw': where });
  const res = await call(getRide, { params: { id: 'r1' }, user: { id: 'A' } });
  assert.equal(res.body.data.fare.split, 'even');
});
