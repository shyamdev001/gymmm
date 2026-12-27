// Phase 1 / batch 4: backend follow-ups from the ECC security review (cookie sessions, OTP).
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { startDb, stopDb, makeUser, dbUri, callController } = require('./setup');

let server, base, Admin, ownerToken, member;
const ORIGIN = 'https://testgym.example.com';

before(async () => {
  await startDb();
  process.env.VERCEL = '1';
  process.env.MONGODB_URI = dbUri();
  const app = require('../../server');
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  Admin = require('../../models/Admin');
  await require('../../models/Settings').getSettings();
  const owner = await Admin.create({ email: 'owner4@gym.test', password: await bcrypt.hash('Passw0rd!x', 4), name: 'Owner', role: 'owner' });
  ownerToken = jwt.sign({ id: owner._id, role: 'admin', tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
  member = await makeUser({ membershipHistory: [{ type: 'join', plan: '1month', duration: '1', amount: 1500, paymentStatus: 'confirmed', paymentMode: 'cash', date: new Date(), paidAt: new Date() }] });
});

after(async () => {
  await new Promise((r) => server.close(r));
  delete process.env.VERCEL;
  await stopDb();
});

describe('cookie-only admin session (after a page reload)', () => {
  const cookieGet = (path) => fetch(base + path, { headers: { Cookie: `token=${ownerToken}`, Origin: ORIGIN } });

  test('receipt preview works with only the login cookie', async () => {
    const res = await cookieGet(`/api/receipt/preview/${member._id}`);
    assert.notEqual(res.status, 401, 'staff must not be told their session ended');
  });

  test('receipt download works with only the login cookie', async () => {
    const res = await cookieGet(`/api/receipt/download/${member._id}`);
    assert.notEqual(res.status, 401);
  });

  test('without cookie or signed link, a receipt is still refused', async () => {
    const res = await fetch(`${base}/api/receipt/preview/${member._id}`);
    assert.ok([401, 403].includes(res.status), String(res.status));
  });
});

describe('password-reset code guessing', () => {
  test('30 guesses at once cannot get past the 5-try limit, and the code is then dead', async () => {
    const authController = require('../../controllers/authController');
    const code = '482913';
    await Admin.create({
      email: 'reset@gym.test', password: await bcrypt.hash('Passw0rd!x', 4), role: 'owner',
      passwordResetOTP: crypto.createHash('sha256').update(code).digest('hex'),
      passwordResetOTPExpires: new Date(Date.now() + 10 * 60e3),
      otpFailedAttempts: 0,
    });
    const guesses = Array.from({ length: 30 }, (_, i) => String(100000 + i));
    const results = await Promise.all(guesses.map((otp) => callController(authController.verifyOTP, { body: { email: 'reset@gym.test', otp } })));
    const judged = results.filter((r) => r.statusCode === 400).length;
    assert.ok(judged <= 5, `${judged} guesses were checked (max 5)`);
    const right = await callController(authController.verifyOTP, { body: { email: 'reset@gym.test', otp: code } });
    assert.notEqual(right.statusCode, 200, 'the right code no longer works after the limit');
  });

  test('the right code works once, not twice', async () => {
    const authController = require('../../controllers/authController');
    const code = '777123';
    await Admin.create({
      email: 'once@gym.test', password: await bcrypt.hash('Passw0rd!x', 4), role: 'owner',
      passwordResetOTP: crypto.createHash('sha256').update(code).digest('hex'),
      passwordResetOTPExpires: new Date(Date.now() + 10 * 60e3),
    });
    const [a, b] = await Promise.all([
      callController(authController.verifyOTP, { body: { email: 'once@gym.test', otp: code } }),
      callController(authController.verifyOTP, { body: { email: 'once@gym.test', otp: code } }),
    ]);
    assert.deepEqual([a.statusCode, b.statusCode].sort(), [200, 400]);
  });
});
