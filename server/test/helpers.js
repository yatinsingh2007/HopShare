const prisma = require('../src/config/db');
const routePlan = require('../src/routePlan');

// Replace methods on the Prisma client (e.g. { 'ride.findFirst': fn }) or on routePlan; restore() undoes them.
const stubs = [];
const stub = (target, path, fn) => {
  const keys = path.split('.');
  const owner = keys.slice(0, -1).reduce((o, k) => o[k], target);
  const key = keys[keys.length - 1];
  stubs.push([owner, key, owner[key]]);
  owner[key] = fn;
};
const stubPrisma = (map) => Object.entries(map).forEach(([path, fn]) => stub(prisma, path, fn));
const stubPlan = (map) => Object.entries(map).forEach(([path, fn]) => stub(routePlan, path, fn));
const restore = () => {
  while (stubs.length) {
    const [owner, key, value] = stubs.pop();
    owner[key] = value;
  }
};

// records every call, returns what `result` gives
const spy = (result = () => undefined) => {
  const fn = async (...args) => {
    fn.calls.push(args);
    return result(...args);
  };
  fn.calls = [];
  return fn;
};

const call = async (handler, { params = {}, body = {}, user }) => {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  await handler({ params, body, user }, res);
  return res;
};

// let background work started by a handler finish
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

module.exports = { stubPrisma, stubPlan, restore, spy, call, settle };
