// Member app login: a real secret PIN instead of "last 4 digits of the phone number".
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { startDb, stopDb, makeUser, dbUri } = require('./setup');

let server, base, User, emailService, ownerToken, receptionToken, deskOnlyToken;
const sent = [];
const ORIGIN = 'https://testgym.example.com';

let ipSeq = 0;
const randomIp = () => { ipSeq += 1; return `10.${(ipSeq >> 16) & 255}.${(ipSeq >> 8) & 255}.${ipSeq & 255}`; };
const call = async (method, path, body, headers = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'X-Forwarded-For': randomIp(), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, body: json, cookie: res.headers.get('set-cookie') || '' };
};
const staffCall = (token, method, path, body) => call(method, path, body, { Authorization: `Bearer ${token}` });
const issuePin = async (user, token = ownerToken) => {
  const r = await staffCall(token, 'POST', `/api/users/${user._id}/member-pin`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.data.pin;
};
const codeFor = (email) => {
  const mail = [...sent].reverse().find((m) => m.email === email);
  return mail && (mail.html.match(/\b(\d{6})\b/) || [])[1];
};
const settle = () => new Promise((r) => setTimeout(r, 50)); // emails go out in the background
const mailsTo = (email) => sent.filter((m) => m.email === email).length;

before(async () => {
  await startDb();
  process.env.VERCEL = '1';
  process.env.MONGODB_URI = dbUri();
  emailService = require('../../services/emailService');
  emailService.sendEmail = async (opts) => { sent.push(opts); return { messageId: 'test' }; };
  const app = require('../../server');
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  User = require('../../models/User');
  const Admin = require('../../models/Admin');
  await require('../../models/Settings').getSettings();
  const mk = async (email, fields) => {
    const a = await Admin.create({ email, password: await bcrypt.hash('Passw0rd!x', 4), name: email, ...fields });
    return jwt.sign({ id: a._id, role: 'admin', tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
  };
  ownerToken = await mk('pinowner@gym.test', { role: 'owner' });
  receptionToken = await mk('pinrecep@gym.test', { role: 'receptionist' });
  deskOnlyToken = await mk('pindesk@gym.test', { role: 'receptionist', permissions: { useCustom: true, sections: ['attendance'], actions: {} } });
});

after(async () => {
  await new Promise((r) => server.close(r));
  delete process.env.VERCEL;
  await stopDb();
});

describe('the old rule is gone', () => {
  test('the last 4 digits of the phone no longer sign anyone in', async () => {
    const m = await makeUser();
    const r = await call('POST', '/api/member/login', { phone: m.phone, pin: m.phone.slice(-4) });
    assert.equal(r.status, 401);
    assert.equal(r.body.token, undefined);
    assert.doesNotMatch(JSON.stringify(r.body), /last 4/i);
  });

  test('member sessions from before (no version in the token) are refused', async () => {
    const m = await makeUser();
    const old = jwt.sign({ id: m._id, role: 'member', phone: m.phone }, process.env.JWT_SECRET, { expiresIn: '365d' });
    const r = await call('GET', '/api/member/profile', undefined, { Authorization: `Bearer ${old}` });
    assert.equal(r.status, 401);
  });

  test('a wrong number and a wrong PIN get the same answer (no "member exists" leak)', async () => {
    const m = await makeUser();
    await issuePin(m);
    const a = await call('POST', '/api/member/login', { phone: '9123400000', pin: '482913' });
    const b = await call('POST', '/api/member/login', { phone: m.phone, pin: '000001' });
    assert.equal(a.status, 401);
    assert.equal(b.status, 401);
    assert.equal(a.body.message, b.body.message);
  });
});

describe('reception issues a one-time PIN', () => {
  test('staff with the members section get a random 6-digit PIN once; it is stored hashed', async () => {
    const m = await makeUser();
    const pin = await issuePin(m, receptionToken);
    assert.match(pin, /^\d{6}$/);
    assert.notEqual(pin, m.phone.slice(-6));
    const saved = await User.findById(m._id).select('+pinHash').lean();
    assert.ok(saved.pinHash && saved.pinHash !== pin && saved.pinHash.startsWith('$2'));
    assert.equal(saved.pinMustChange, true);
  });

  test('staff without the members section cannot issue PINs; members/visitors neither', async () => {
    const m = await makeUser();
    assert.equal((await staffCall(deskOnlyToken, 'POST', `/api/users/${m._id}/member-pin`)).status, 403);
    assert.equal((await call('POST', `/api/users/${m._id}/member-pin`)).status, 401);
  });

  test('signing in with it works, sets the secure cookie, and asks to choose a new PIN', async () => {
    const m = await makeUser();
    const pin = await issuePin(m);
    const r = await call('POST', '/api/member/login', { phone: m.phone, pin });
    assert.equal(r.status, 200);
    assert.equal(r.body.mustChangePin, true);
    assert.match(r.cookie, /memberToken=/);
    assert.match(r.cookie, /HttpOnly/i);
    const decoded = jwt.decode(r.body.token);
    assert.ok(decoded.exp - decoded.iat <= 31 * 24 * 3600, 'session is at most about a month');
  });

  test('a new PIN from reception signs out the member\'s other devices', async () => {
    const m = await makeUser();
    const pin = await issuePin(m);
    const { body } = await call('POST', '/api/member/login', { phone: m.phone, pin });
    await issuePin(m);
    const r = await call('GET', '/api/member/profile', undefined, { Authorization: `Bearer ${body.token}` });
    assert.equal(r.status, 401);
  });
});

describe('member chooses their own PIN', () => {
  const signIn = async () => {
    const m = await makeUser();
    const pin = await issuePin(m);
    const { body } = await call('POST', '/api/member/login', { phone: m.phone, pin });
    return { m, pin, auth: { Authorization: `Bearer ${body.token}` } };
  };

  test('easy-to-guess PINs are refused', async () => {
    const { m, pin, auth } = await signIn();
    for (const bad of ['123456', '654321', '111111', m.phone.slice(-6), m.phone.slice(0, 6), '12345', 'abcdef']) {
      const r = await call('POST', '/api/member/pin/change', { currentPin: pin, newPin: bad }, auth);
      assert.equal(r.status, 400, `${bad} should be refused`);
    }
  });

  test('changing the PIN works, the old PIN stops working, and this device stays signed in', async () => {
    const { m, pin, auth } = await signIn();
    const r = await call('POST', '/api/member/pin/change', { currentPin: pin, newPin: '583920' }, auth);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.token);
    assert.equal((await call('POST', '/api/member/login', { phone: m.phone, pin })).status, 401);
    const ok = await call('POST', '/api/member/login', { phone: m.phone, pin: '583920' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.mustChangePin, false);
    assert.equal((await call('GET', '/api/member/profile', undefined, { Authorization: `Bearer ${r.body.token}` })).status, 200);
  });

  test('changing needs the current PIN', async () => {
    const { auth } = await signIn();
    assert.equal((await call('POST', '/api/member/pin/change', { currentPin: '999999', newPin: '583920' }, auth)).status, 401);
  });
});

describe('guessing is stopped', () => {
  test('5 wrong PINs lock the account for a while, even with the right PIN after', async () => {
    const m = await makeUser();
    const pin = await issuePin(m);
    for (let i = 0; i < 5; i++) await call('POST', '/api/member/login', { phone: m.phone, pin: String(100000 + i) });
    const r = await call('POST', '/api/member/login', { phone: m.phone, pin });
    assert.equal(r.status, 401);
    assert.equal(r.body.token, undefined);
    const unknown = await call('POST', '/api/member/login', { phone: '9444400000', pin: '482913' });
    assert.equal(r.body.message, unknown.body.message);
  });

  test('20 parallel guesses: at most 5 are checked', async () => {
    const m = await makeUser();
    await issuePin(m);
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => call('POST', '/api/member/login', { phone: m.phone, pin: String(200000 + i) })));
    const saved = await User.findById(m._id).select('pinLockUntil').lean();
    assert.ok(saved.pinLockUntil > new Date(), 'locked after the burst');
    assert.equal(rs.filter((r) => r.status === 200).length, 0);
  });

  test('reception issuing a new PIN lifts the lock', async () => {
    const m = await makeUser();
    await issuePin(m);
    for (let i = 0; i < 5; i++) await call('POST', '/api/member/login', { phone: m.phone, pin: String(300000 + i) });
    const pin = await issuePin(m);
    assert.equal((await call('POST', '/api/member/login', { phone: m.phone, pin })).status, 200);
  });
});

describe('forgot PIN: code by email', () => {
  test('the member gets a 6-digit code at the email on file and sets a new PIN with it', async () => {
    const m = await makeUser();
    const r1 = await call('POST', '/api/member/pin/request-code', { phone: m.phone });
    assert.equal(r1.status, 200);
    await settle();
    const code = codeFor(m.email);
    assert.match(code || '', /^\d{6}$/);
    const r2 = await call('POST', '/api/member/pin/reset', { phone: m.phone, code, newPin: '718293' });
    assert.equal(r2.status, 200, JSON.stringify(r2.body));
    assert.equal((await call('POST', '/api/member/login', { phone: m.phone, pin: '718293' })).status, 200);
    // the code works once
    assert.equal((await call('POST', '/api/member/pin/reset', { phone: m.phone, code, newPin: '829304' })).status, 400);
  });

  test('an unknown number gets the same answer as a known one', async () => {
    const m = await makeUser();
    const a = await call('POST', '/api/member/pin/request-code', { phone: m.phone });
    const b = await call('POST', '/api/member/pin/request-code', { phone: '9555500000' });
    assert.equal(a.status, b.status);
    assert.equal(a.body.message, b.body.message);
  });

  test('5 wrong codes kill the code', async () => {
    const m = await makeUser();
    await call('POST', '/api/member/pin/request-code', { phone: m.phone });
    await settle();
    const code = codeFor(m.email);
    const wrong = code === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5; i++) await call('POST', '/api/member/pin/reset', { phone: m.phone, code: wrong, newPin: '718293' });
    const r = await call('POST', '/api/member/pin/reset', { phone: m.phone, code, newPin: '718293' });
    assert.notEqual(r.status, 200);
  });

  test('the code is never put in the server log or the reply', async () => {
    const m = await makeUser();
    const logs = [];
    const orig = console.log;
    console.log = (...a) => { logs.push(a.join(' ')); };
    let r;
    try { r = await call('POST', '/api/member/pin/request-code', { phone: m.phone }); await settle(); } finally { console.log = orig; }
    const code = codeFor(m.email);
    assert.ok(!JSON.stringify(r.body).includes(code));
    assert.ok(!logs.some((l) => l.includes(code)));
  });
});

describe('sign out', () => {
  test('member logout clears the cookie', async () => {
    const r = await call('POST', '/api/member/logout');
    assert.equal(r.status, 200);
    assert.match(r.cookie, /memberToken=;/);
  });
});

describe('staying signed in after a reload (cookie only, no stored token)', () => {
  test('the cookie alone gets a fresh in-memory token', async () => {
    const m = await makeUser();
    const pin = await issuePin(m);
    const login = await call('POST', '/api/member/login', { phone: m.phone, pin });
    const ch = await call('POST', '/api/member/pin/change', { currentPin: pin, newPin: '583920' }, { Authorization: `Bearer ${login.body.token}` });
    const cookie = ch.cookie.split(';')[0];
    const r = await call('GET', '/api/member/session', undefined, { Cookie: cookie });
    assert.equal(r.status, 200);
    assert.ok(r.body.token);
    assert.equal((await call('GET', '/api/member/profile', undefined, { Authorization: `Bearer ${r.body.token}` })).status, 200);
  });

  test('no cookie, no session', async () => {
    assert.equal((await call('GET', '/api/member/session')).status, 401);
  });
});

describe('review round: the forced PIN change is enforced by the server', () => {
  test('with the PIN from reception only session, change PIN and logout work', async () => {
    const m = await makeUser();
    const pin = await issuePin(m);
    const { body, cookie } = await call('POST', '/api/member/login', { phone: m.phone, pin });
    const auth = { Authorization: `Bearer ${body.token}` };
    const blocked = await call('GET', '/api/member/profile', undefined, auth);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.code, 'PIN_CHANGE_REQUIRED');
    const s = await call('GET', '/api/member/session', undefined, { Cookie: cookie.split(';')[0] });
    assert.equal(s.status, 200);
    assert.equal(s.body.mustChangePin, true);
    const ch = await call('POST', '/api/member/pin/change', { currentPin: pin, newPin: '583920' }, auth);
    assert.equal(ch.status, 200);
    assert.equal((await call('GET', '/api/member/profile', undefined, { Authorization: `Bearer ${ch.body.token}` })).status, 200);
  });

  test('a PIN from reception expires after 3 days', async () => {
    const m = await makeUser();
    const pin = await issuePin(m);
    await User.updateOne({ _id: m._id }, { $set: { pinIssuedAt: new Date(Date.now() - 73 * 3600e3) } });
    const r = await call('POST', '/api/member/login', { phone: m.phone, pin });
    assert.equal(r.status, 401);
    assert.match(r.body.message, /expired/i);
    assert.equal(r.body.token, undefined);
  });

  test('who issued the PIN is recorded', async () => {
    const m = await makeUser();
    await issuePin(m, receptionToken);
    const saved = await User.findById(m._id).select('pinIssuedBy pinIssuedAt').lean();
    assert.ok(saved.pinIssuedBy && saved.pinIssuedAt);
  });
});

describe('review round: guessing and lock-outs', () => {
  test('a second lock lasts longer (15 min, then 1 hour)', async () => {
    const m = await makeUser();
    await issuePin(m);
    for (let i = 0; i < 5; i++) await call('POST', '/api/member/login', { phone: m.phone, pin: String(400000 + i) });
    await User.updateOne({ _id: m._id }, { $set: { pinLockUntil: new Date(Date.now() - 1000) } });
    for (let i = 0; i < 5; i++) await call('POST', '/api/member/login', { phone: m.phone, pin: String(410000 + i) });
    const saved = await User.findById(m._id).select('pinLockUntil').lean();
    assert.ok(saved.pinLockUntil - Date.now() > 30 * 60e3, 'second lock is about an hour');
  });

  test('a lock that was never written (crash after the 5th try) still locks', async () => {
    const m = await makeUser();
    const pin = await issuePin(m);
    await User.updateOne({ _id: m._id }, { $set: { pinFailedAttempts: 5, pinLockUntil: null } });
    assert.equal((await call('POST', '/api/member/login', { phone: m.phone, pin })).status, 401);
    const saved = await User.findById(m._id).select('pinLockUntil').lean();
    assert.ok(saved.pinLockUntil > new Date());
  });

  test('one address trying many numbers is slowed down; correct sign-ins do not count', async () => {
    const ip = { 'X-Forwarded-For': '172.16.9.9' };
    const ok = await makeUser();
    const okPin = await issuePin(ok);
    for (let i = 0; i < 3; i++) assert.equal((await call('POST', '/api/member/login', { phone: ok.phone, pin: okPin }, ip)).status, 200);
    let limited = false;
    for (let i = 0; i < 40 && !limited; i++) {
      const r = await call('POST', '/api/member/login', { phone: `95555${String(i).padStart(5, '0')}`, pin: '482913' }, ip);
      limited = r.status === 429;
    }
    assert.ok(limited, 'failed sign-ins from one address hit a limit');
  });
});

describe('review round: forgot-PIN codes', () => {
  test('asking twice within a minute sends one email', async () => {
    const m = await makeUser();
    await call('POST', '/api/member/pin/request-code', { phone: m.phone });
    await call('POST', '/api/member/pin/request-code', { phone: m.phone });
    await settle();
    assert.equal(mailsTo(m.email), 1);
  });

  test('at most 5 codes a day per member', async () => {
    const m = await makeUser();
    for (let i = 0; i < 7; i++) {
      await User.updateOne({ _id: m._id }, { $set: { pinCodeLastSentAt: new Date(Date.now() - 120e3) } });
      await call('POST', '/api/member/pin/request-code', { phone: m.phone });
    }
    await settle();
    assert.equal(mailsTo(m.email), 5);
  });

  test('wrong codes add up over the day: a fresh code does not reset that', async () => {
    const m = await makeUser();
    await call('POST', '/api/member/pin/request-code', { phone: m.phone });
    await settle();
    const { istDateString } = require('../../utils/formatters');
    await User.updateOne({ _id: m._id }, { $set: { pinCodeDay: istDateString(), pinCodeFailsToday: 10 } });
    const r = await call('POST', '/api/member/pin/reset', { phone: m.phone, code: codeFor(m.email), newPin: '718293' });
    assert.equal(r.status, 400);
  });

  test('the weak-PIN message never tells a stranger the number is a member', async () => {
    const m = await makeUser();
    await call('POST', '/api/member/pin/request-code', { phone: m.phone });
    await settle();
    const phonePin = m.phone.slice(-6);
    const real = await call('POST', '/api/member/pin/reset', { phone: m.phone, code: '000000', newPin: phonePin });
    const fake = await call('POST', '/api/member/pin/reset', { phone: '9333300000', code: '000000', newPin: phonePin });
    assert.equal(real.status, fake.status);
    assert.equal(real.body.message, fake.body.message);
  });
});

describe('review round: sessions', () => {
  test('refreshing a session needs the app cookie, not a copied token', async () => {
    const m = await makeUser();
    const pin = await issuePin(m);
    const { body } = await call('POST', '/api/member/login', { phone: m.phone, pin });
    assert.equal((await call('GET', '/api/member/session', undefined, { Authorization: `Bearer ${body.token}` })).status, 401);
  });

  test('a session cannot be stretched past 90 days from sign-in', async () => {
    const m = await makeUser();
    await issuePin(m);
    const saved = await User.findById(m._id).select('memberTokenVersion').lean();
    const old = jwt.sign({ id: m._id, role: 'member', v: saved.memberTokenVersion, at: Math.floor(Date.now() / 1000) - 91 * 86400 }, process.env.JWT_SECRET, { expiresIn: '30d' });
    assert.equal((await call('GET', '/api/member/session', undefined, { Cookie: `memberToken=${old}` })).status, 401);
  });

  test('changing the email in the app needs the current PIN', async () => {
    const m = await makeUser();
    const pin = await issuePin(m);
    const first = await call('POST', '/api/member/login', { phone: m.phone, pin });
    const ch = await call('POST', '/api/member/pin/change', { currentPin: pin, newPin: '583920' }, { Authorization: `Bearer ${first.body.token}` });
    const auth = { Authorization: `Bearer ${ch.body.token}` };
    const without = await call('PATCH', '/api/member/profile', { email: `new-${m._id}@example.test` }, auth);
    assert.equal(without.status, 400);
    assert.equal(without.body.field, 'currentPin');
    const wrong = await call('PATCH', '/api/member/profile', { email: `new-${m._id}@example.test`, currentPin: '999999' }, auth);
    assert.equal(wrong.status, 401);
    const right = await call('PATCH', '/api/member/profile', { email: `new-${m._id}@example.test`, currentPin: '583920' }, auth);
    assert.equal(right.status, 200, JSON.stringify(right.body));
  });

  test('reception changing the member phone signs the member out', async () => {
    const m = await makeUser();
    const pin = await issuePin(m);
    const first = await call('POST', '/api/member/login', { phone: m.phone, pin });
    const ch = await call('POST', '/api/member/pin/change', { currentPin: pin, newPin: '583920' }, { Authorization: `Bearer ${first.body.token}` });
    const r = await staffCall(ownerToken, 'PATCH', `/api/users/${m._id}`, { phone: '9811122233' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await call('GET', '/api/member/profile', undefined, { Authorization: `Bearer ${ch.body.token}` })).status, 401);
  });

  test('the staff members list does not carry PIN bookkeeping', async () => {
    const m = await makeUser();
    await issuePin(m);
    const r = await staffCall(ownerToken, 'GET', '/api/users?limit=500');
    const list = r.body?.data?.users || r.body?.users || r.body?.data || [];
    const row = list.find((u) => String(u._id) === String(m._id));
    assert.ok(row, 'member listed');
    for (const k of ['pinHash', 'pinFailedAttempts', 'pinLockUntil', 'memberTokenVersion', 'pinResetCodeExpires', 'pinIssuedBy']) assert.equal(row[k], undefined, k);
  });
});
