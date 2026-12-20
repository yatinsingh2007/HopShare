const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { stubPrisma, stubPlan, restore, spy, call, settle } = require('./helpers');
const { markBooked, getRide } = require('../src/controllers/rideController');

const booker = { id: 'A', name: 'Asha', status: 'ACTIVE' };
const soon = new Date(Date.now() + 30 * 60_000);
const plan = {
  stops: [
    { userId: 'A', kind: 'pickup', lon: 77, lat: 28, name: 'Gate 1' },
    { userId: 'B', kind: 'pickup', lon: 77.01, lat: 28.01, name: 'Hostel' },
    { userId: 'B', kind: 'drop', lon: 77.02, lat: 28.02, name: 'Mall' },
    { userId: 'A', kind: 'drop', lon: 77.03, lat: 28.03, name: 'Station' },
  ],
  legs: [{ meters: 2000, riderIds: ['A'] }, { meters: 5000, riderIds: ['A', 'B'] }, { meters: 3000, riderIds: ['A'] }],
  line: [[77, 28], [77.03, 28.03]],
  meters: 10000,
};

const bookingStubs = (ride) => {
  const update = spy();
  stubPrisma({
    'ride.findFirst': async () => ({ id: 'r1', time: soon, rideCreatorId: 'A', bookedAt: null, destinationName: 'Station', users: [{ id: 'A' }, { id: 'B' }], routePlan: null, ...ride }),
    'joinRequest.findMany': async () => [],
    '$transaction': async () => [],
    'ride.update': update,
    'activity.create': async () => ({}),
    'user.findUnique': async () => null,
  });
  return update;
};

afterEach(restore);

test('cab booked stores the plan built from every member', async () => {
  const update = bookingStubs();
  const stopsForRide = spy(() => ({ bookerId: 'A', stops: plan.stops }));
  stubPlan({ stopsForRide, buildPlan: async () => plan });
  const res = await call(markBooked, { params: { id: 'r1' }, user: booker });
  await settle();
  assert.equal(res.statusCode, 200);
  assert.deepEqual(stopsForRide.calls[0], ['r1', ['A', 'B']]);
  assert.deepEqual(update.calls.at(-1)[0], { where: { id: 'r1' }, data: { routePlan: plan } });
});

test('cab booked still succeeds when buildPlan returns null', async () => {
  const update = bookingStubs();
  stubPlan({ stopsForRide: async () => ({ bookerId: 'A', stops: plan.stops }), buildPlan: async () => null });
  const res = await call(markBooked, { params: { id: 'r1' }, user: booker });
  await settle();
  assert.equal(res.statusCode, 200);
  assert.equal(update.calls.filter(([arg]) => 'routePlan' in arg.data).length, 0);
});

test('cab booked still succeeds when reading the stops throws', async () => {
  bookingStubs();
  stubPlan({ stopsForRide: async () => { throw new Error('db down'); }, buildPlan: async () => plan });
  const res = await call(markBooked, { params: { id: 'r1' }, user: booker });
  await settle();
  assert.equal(res.statusCode, 200);
});

test('cab booked again keeps an existing plan', async () => {
  bookingStubs({ bookedAt: new Date(), routePlan: plan });
  const buildPlan = spy(() => plan);
  stubPlan({ stopsForRide: async () => ({ bookerId: 'A', stops: plan.stops }), buildPlan });
  await call(markBooked, { params: { id: 'r1' }, user: booker });
  await settle();
  assert.equal(buildPlan.calls.length, 0);
});

const rideRow = (extra) => ({
  id: 'r1', sourceName: 'Gate 1', destinationName: 'Station', time: soon, rideCreatorId: 'A',
  bookedAt: null, cabNumber: null, tripLink: null, pickedUpAt: null, endedAt: null, cancelledAt: null,
  farePaise: null, paymentStatus: 'PENDING', rideCreator: { upiId: null },
  users: [{ id: 'A', name: 'Asha' }, { id: 'B', name: 'Bilal' }], payments: [], tripShares: [], chat: null, routePlan: null,
  ...extra,
});
const where = [{ pickupLat: 28, pickupLon: 77, dropLat: 28.03, dropLon: 77.03 }];

test('getRide returns route with first names once booked', async () => {
  stubPrisma({ 'ride.findFirst': async () => rideRow({ bookedAt: new Date(), routePlan: plan }), '$queryRaw': async () => where });
  const res = await call(getRide, { params: { id: 'r1' }, user: { id: 'B' } });
  assert.deepEqual(res.body.data.route, {
    stops: [
      { userId: 'A', firstName: 'Asha', isMe: false, kind: 'pickup', name: 'Gate 1', latitude: 28, longitude: 77 },
      { userId: 'B', firstName: 'Bilal', isMe: true, kind: 'pickup', name: 'Hostel', latitude: 28.01, longitude: 77.01 },
      { userId: 'B', firstName: 'Bilal', isMe: true, kind: 'drop', name: 'Mall', latitude: 28.02, longitude: 77.02 },
      { userId: 'A', firstName: 'Asha', isMe: false, kind: 'drop', name: 'Station', latitude: 28.03, longitude: 77.03 },
    ],
    line: [[77, 28], [77.03, 28.03]],
    meters: 10000,
  });
});

test('getRide returns route null before booking', async () => {
  stubPrisma({ 'ride.findFirst': async () => rideRow({ routePlan: plan }), '$queryRaw': async () => where });
  const res = await call(getRide, { params: { id: 'r1' }, user: { id: 'B' } });
  assert.equal(res.body.data.route, null);
});

test('leaving after booking clears the stored plan and re-plans without the leaver', async () => {
  const { leaveRide } = require('../src/controllers/rideController');
  const update = spy();
  const transaction = spy(() => []);
  stubPrisma({
    'ride.findFirst': async () => ({
      id: 'r1', time: soon, bookedAt: new Date(), pickedUpAt: null, endedAt: null, cancelledAt: null,
      rideCreatorId: 'A', destinationName: 'Station', users: [{ id: 'A' }, { id: 'B' }, { id: 'C' }],
    }),
    '$transaction': transaction,
    '$executeRaw': async () => 1,
    'ride.update': update,
    'tripShare.updateMany': async () => ({}),
    'activity.create': async () => ({}),
    'user.findUnique': async () => null,
  });
  const stopsForRide = spy(() => ({ bookerId: 'A', stops: plan.stops }));
  stubPlan({ stopsForRide, buildPlan: async () => plan });
  const res = await call(leaveRide, { params: { id: 'r1' }, user: { id: 'C', name: 'Chen' } });
  await settle();
  assert.equal(res.statusCode, 200);
  const writes = update.calls.map(([arg]) => arg.data.routePlan);
  assert.ok(writes.includes(require('../generated/prisma').Prisma.DbNull), 'clears the old plan in the leave transaction');
  assert.deepEqual(stopsForRide.calls[0], ['r1', ['A', 'B']]);
  assert.deepEqual(writes.at(-1), plan);
});
