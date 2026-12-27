// Staff sign-in limit: it stops password guessing without locking out an owner who signs in on
// several devices. Run with: npm run test:integration
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { authLimiter } = require('../../middleware/rateLimiter');

let ipSeq = 0;
// One request through the limiter; `answer` is the status the login handler would send
const attempt = (ip, email, answer) => {
  const req = { ip, body: { email }, headers: {}, socket: {} };
  const res = new EventEmitter();
  res.statusCode = 200;
  res.setHeader = () => {};
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = () => { res.emit('finish'); return res; };
  let passed = false;
  authLimiter(req, res, () => { passed = true; res.statusCode = answer; res.emit('finish'); });
  return passed ? answer : res.statusCode;
};

describe('staff sign-in limit', () => {
  test('six right passwords in a row all get in', () => {
    const ip = `10.9.0.${++ipSeq}`;
    for (let i = 0; i < 6; i++) assert.equal(attempt(ip, 'owner@gym.test', 200), 200, `sign-in ${i + 1}`);
  });

  test('the sixth wrong password in 15 minutes is refused, even with the right one', () => {
    const ip = `10.9.0.${++ipSeq}`;
    for (let i = 0; i < 5; i++) assert.equal(attempt(ip, 'owner@gym.test', 401), 401);
    assert.equal(attempt(ip, 'owner@gym.test', 200), 429);
  });

  test('a lockout on one address leaves another person at the same desk alone', () => {
    const ip = `10.9.0.${++ipSeq}`;
    for (let i = 0; i < 6; i++) attempt(ip, 'owner@gym.test', 401);
    assert.equal(attempt(ip, 'desk@gym.test', 200), 200);
  });
});

// Server logs keep enough of an address to trace a send, never the whole of it
describe('emails in logs', () => {
  const { maskEmail } = require('../../utils/contact');
  test('keeps the first two letters and the domain', () => {
    assert.equal(maskEmail('asha.verma@gmail.com'), 'as***@gmail.com');
  });
  test('short, missing or odd values never leak or throw', () => {
    assert.equal(maskEmail('a@x.in'), 'a***@x.in');
    assert.equal(maskEmail(''), '(none)');
    assert.equal(maskEmail(undefined), '(none)');
    assert.equal(maskEmail('not-an-email'), '***');
  });
});

// Each limiter entry stays small: a 5 MB "email" must not sit in memory for 15 minutes
describe('limiter keys', () => {
  const { limiterKey } = require('../../middleware/rateLimiter');
  test('long keys are shortened, distinct keys stay distinct', () => {
    const a = limiterKey('auth', `1.2.3.4|${'a'.repeat(5_000_000)}x@gym.test`);
    const b = limiterKey('auth', `1.2.3.4|${'a'.repeat(5_000_000)}y@gym.test`);
    assert.ok(a.length <= 120, `key is ${a.length} characters`);
    assert.notEqual(a, b);
  });
  test('ordinary keys are kept as they are', () => {
    assert.equal(limiterKey('auth', '1.2.3.4|owner@gym.test'), 'auth:1.2.3.4|owner@gym.test');
  });
});
