const { test, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../src/config/db');
const auth = require('../src/controllers/authController');

// stubs on the Prisma client and the Google verifier, undone after each test
const undo = [];
const stub = (owner, key, fn) => {
  undo.push([owner, key, owner[key]]);
  owner[key] = fn;
};
const spy = (result = () => undefined) => {
  const fn = async (...args) => {
    fn.calls.push(args);
    return result(...args);
  };
  fn.calls = [];
  return fn;
};
const call = async (handler, body) => {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    cookie() { return this; },
  };
  await handler({ body }, res);
  return res;
};
const googleSays = (claims) => stub(auth.google, 'verify', async () => claims);
const person = { sub: 'g-123', email: 'riya@example.com', email_verified: true, given_name: 'Riya' };
const user = (extra) => ({ id: 'u1', name: 'Riya', email: 'riya@example.com', status: 'ACTIVE', upiId: null, ...extra });

beforeEach(() => {
  process.env.GOOGLE_CLIENT_ID = 'web-client.apps.googleusercontent.com';
  process.env.JWT_SECRET = 'test-secret';
});
afterEach(() => {
  while (undo.length) {
    const [owner, key, value] = undo.pop();
    owner[key] = value;
  }
  delete process.env.GOOGLE_CLIENT_ID;
});

test('google sign-in needs an idToken', async () => {
  const res = await call(auth.loginWithGoogle, {});
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.success, false);
});

test('google sign-in is refused when GOOGLE_CLIENT_ID is not set', async () => {
  delete process.env.GOOGLE_CLIENT_ID;
  const res = await call(auth.loginWithGoogle, { idToken: 'x' });
  assert.equal(res.statusCode, 503);
});

test('google sign-in refuses a token Google does not vouch for', async () => {
  googleSays(null);
  const res = await call(auth.loginWithGoogle, { idToken: 'forged' });
  assert.equal(res.statusCode, 401);
});

test('google sign-in refuses an unverified email', async () => {
  googleSays({ ...person, email_verified: false });
  const res = await call(auth.loginWithGoogle, { idToken: 'x' });
  assert.equal(res.statusCode, 401);
});

test('google sign-in signs in a known Google account', async () => {
  googleSays(person);
  stub(prisma.user, 'findUnique', async ({ where }) => (where.googleId === 'g-123' ? user({ googleId: 'g-123' }) : null));
  const res = await call(auth.loginWithGoogle, { idToken: 'x' });
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.data.accessToken);
});

test('google sign-in links Google to an existing account with the same email', async () => {
  googleSays(person);
  stub(prisma.user, 'findUnique', async ({ where }) => (where.email === 'riya@example.com' ? user() : null));
  const update = spy(() => user({ googleId: 'g-123' }));
  stub(prisma.user, 'update', update);
  const res = await call(auth.loginWithGoogle, { idToken: 'x' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(update.calls[0][0], { where: { id: 'u1' }, data: { googleId: 'g-123' } });
});

test('google sign-in creates a new rider with the name Google gives', async () => {
  googleSays(person);
  stub(prisma.user, 'findUnique', async () => null);
  const create = spy(() => user({ googleId: 'g-123' }));
  stub(prisma.user, 'create', create);
  const res = await call(auth.loginWithGoogle, { idToken: 'x' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(create.calls[0][0], { data: { googleId: 'g-123', email: 'riya@example.com', name: 'Riya' } });
});

test('google sign-in refuses a suspended account', async () => {
  googleSays(person);
  stub(prisma.user, 'findUnique', async () => user({ googleId: 'g-123', status: 'SUSPENDED' }));
  const res = await call(auth.loginWithGoogle, { idToken: 'x' });
  assert.equal(res.statusCode, 403);
});

test('the Clerk route for Google is gone', () => {
  assert.equal(auth.loginWithClerk, undefined);
});

test('Clerk email sign-up for an address that already has a Google account links it instead of failing', async () => {
  stub(auth.clerk, 'verify', async () => ({ sub: 'clerk-9' }));
  stub(auth.clerk, 'getUser', async () => ({ primaryEmailAddress: { emailAddress: 'riya@example.com' }, firstName: null }));
  stub(prisma.user, 'findUnique', async ({ where }) => (where.email === 'riya@example.com' ? user({ googleId: 'g-123', clerkId: null }) : null));
  const update = spy(() => user({ googleId: 'g-123', clerkId: 'clerk-9' }));
  stub(prisma.user, 'update', update);
  stub(prisma.user, 'upsert', async () => { throw new Error('unique constraint on email'); });
  const res = await call(auth.setPassword, { clerkToken: 't', password: 'long-enough-password' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(update.calls[0][0], { where: { id: 'u1' }, data: { clerkId: 'clerk-9' } });
});
