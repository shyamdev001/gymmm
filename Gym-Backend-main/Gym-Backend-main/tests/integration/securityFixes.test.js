// Security review fixes: uploads library, signed Netlify forward, receipt check codes, live
// stream limits, sessions ending on sign-out / own password change, who did money actions,
// trainers limited to their members, no internal error text in 5xx answers, reset-code limits,
// neutral join-form duplicate answer, small request bodies. Run: npm run test:integration
const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { startDb, stopDb, makeUser, dbUri, callController } = require('./setup');

let server, base, Admin, User, Attendance, MemberPlan, StoreSale, SalePayment;
let owner, ownerToken, trainer, trainerToken;

const sign = (a) => jwt.sign({ id: a._id, role: 'admin', tokenVersion: a.tokenVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });

const api = async (method, path, body, { token, headers = {} } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* HTML page */ }
  return { status: res.status, body: json, text, headers: res.headers };
};

before(async () => {
  await startDb();
  process.env.VERCEL = '1';
  process.env.MONGODB_URI = dbUri();
  const app = require('../../server');
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  Admin = require('../../models/Admin');
  User = require('../../models/User');
  Attendance = require('../../models/Attendance');
  MemberPlan = require('../../models/MemberPlan');
  StoreSale = require('../../models/StoreSale');
  SalePayment = require('../../models/SalePayment');
  await require('../../models/Settings').getSettings();
  const hash = await bcrypt.hash('Passw0rd!x', 4);
  owner = await Admin.create({ email: 'owner@sf.test', password: hash, name: 'Olga Owner', role: 'owner' });
  ownerToken = sign(owner);
  trainer = await Admin.create({ email: 'trainer@sf.test', password: hash, name: 'Tara Trainer', role: 'trainer' });
  trainerToken = sign(trainer);
});

after(async () => {
  await new Promise((r) => server.close(r));
  delete process.env.VERCEL;
  delete process.env.NETLIFY_PROXY_SIGNATURE;
  await stopDb();
});

describe('H1: uploads library', () => {
  test('multer is on the 2.x line', () => {
    assert.match(require('multer/package.json').version, /^2\./);
  });

  test('a file upload still goes through multer: a renamed file is refused, an over-size one too', async () => {
    const send = async (content, name, type) => {
      const fd = new FormData();
      fd.append('file', new Blob([content], { type }), name);
      const res = await fetch(`${base}/api/plans/upload`, { method: 'POST', body: fd, headers: { Authorization: `Bearer ${ownerToken}` } });
      return { status: res.status, body: await res.json().catch(() => null) };
    };
    const renamed = await send('<html>not a pdf</html>', 'plan.pdf', 'application/pdf');
    assert.equal(renamed.status, 400, JSON.stringify(renamed.body));
    const huge = await send(Buffer.alloc(5 * 1024 * 1024, 1), 'plan.pdf', 'application/pdf');
    assert.equal(huge.status, 400, JSON.stringify(huge.body));
    assert.match(huge.body.message, /large|size/i);
  });
});

describe('H2: client address behind the signed Netlify forward', () => {
  const { clientKey } = require('../../utils/clientIp');
  const SECRET = 'shared-netlify-proxy-secret';
  const reqWith = (headers) => ({ ip: '203.0.113.9', headers, socket: {} });
  const nfSign = (claims = {}, secret = SECRET, opts = {}) =>
    jwt.sign({ iss: 'netlify', site_url: 'https://gym.example', ...claims }, secret, { algorithm: 'HS256', expiresIn: '5m', ...opts });

  beforeEach(() => { delete process.env.NETLIFY_PROXY_SIGNATURE; });

  test('without NETLIFY_PROXY_SIGNATURE the Netlify header is never used', () => {
    assert.equal(clientKey(reqWith({ 'x-nf-client-connection-ip': '198.51.100.7', 'x-nf-sign': nfSign() })), '203.0.113.9');
  });

  test('signed by Netlify with the shared secret: the visitor address is used', () => {
    process.env.NETLIFY_PROXY_SIGNATURE = SECRET;
    assert.equal(clientKey(reqWith({ 'x-nf-client-connection-ip': '198.51.100.7', 'x-nf-sign': nfSign() })), '198.51.100.7');
    // IPv6 visitors are still grouped by /64
    assert.equal(clientKey(reqWith({ 'x-nf-client-connection-ip': '2001:db8:1:2:3:4:5:6', 'x-nf-sign': nfSign() })), '2001:db8:1:2::/64');
  });

  test('unsigned, forged, wrong issuer, expired or junk headers are ignored', () => {
    process.env.NETLIFY_PROXY_SIGNATURE = SECRET;
    const cases = [
      { 'x-nf-client-connection-ip': '198.51.100.7' },
      { 'x-nf-client-connection-ip': '198.51.100.7', 'x-nf-sign': nfSign({}, 'someone-elses-secret') },
      { 'x-nf-client-connection-ip': '198.51.100.7', 'x-nf-sign': nfSign({ iss: 'attacker' }) },
      { 'x-nf-client-connection-ip': '198.51.100.7', 'x-nf-sign': jwt.sign({ iss: 'netlify', exp: Math.floor(Date.now() / 1000) - 60 }, SECRET) },
      { 'x-nf-client-connection-ip': '198.51.100.7', 'x-nf-sign': jwt.sign({ iss: 'netlify' }, null, { algorithm: 'none' }) },
      { 'x-nf-client-connection-ip': 'not-an-ip', 'x-nf-sign': nfSign() },
    ];
    for (const headers of cases) assert.equal(clientKey(reqWith(headers)), '203.0.113.9', JSON.stringify(headers).slice(0, 80));
  });

  test('over HTTP: signed visitors get their own limit; a forged header cannot dodge it', async () => {
    process.env.NETLIFY_PROXY_SIGNATURE = SECRET;
    const hit = (ip, signed = true) => api('GET', '/verify/RCP-00000000-00000000', undefined, {
      headers: { 'x-nf-client-connection-ip': ip, ...(signed ? { 'x-nf-sign': nfSign() } : {}) },
    });
    let last;
    for (let i = 0; i < 31; i++) last = await hit('198.51.100.20');
    assert.equal(last.status, 429, 'the 31st check from one visitor is throttled');
    assert.notEqual((await hit('198.51.100.21')).status, 429, 'another signed visitor is not');
    // Unsigned: keyed on the connection address, whatever the header claims
    let forged;
    for (let i = 0; i < 31; i++) forged = await hit(`198.51.100.${100 + i}`, false);
    assert.equal(forged.status, 429, 'rotating an unsigned header does not reset the limit');
  });
});

describe('M1: public receipt check needs the check code', () => {
  const { verifyRefOf, receiptNumberOf } = require('../../utils/receiptCode');
  let member;
  before(async () => { member = await makeUser({ name: 'Ravi Receipt' }); });
  // Each check comes from its own (signed) visitor address, so the H2 tests' throttling of this
  // test machine's address does not get in the way
  let n = 0;
  const visit = (path) => {
    process.env.NETLIFY_PROXY_SIGNATURE = 'shared-netlify-proxy-secret';
    n += 1;
    return api('GET', path, undefined, { headers: {
      'x-nf-client-connection-ip': `192.0.2.${n}`,
      'x-nf-sign': jwt.sign({ iss: 'netlify' }, 'shared-netlify-proxy-secret', { expiresIn: '5m' }),
    } });
  };

  test('the right code shows the receipt', async () => {
    const res = await visit(`/verify/${verifyRefOf(member._id)}`);
    assert.equal(res.status, 200);
    assert.match(res.text, /AUTHENTIC RECEIPT/);
    assert.match(res.text, /Ravi Receipt/);
  });

  test('a wrong code looks exactly like an unknown receipt (no name)', async () => {
    const res = await visit(`/verify/${receiptNumberOf(member._id)}-00000000`);
    assert.equal(res.status, 404);
    assert.doesNotMatch(res.text, /Ravi/);
  });

  test('an old link with only the receipt number gets a friendly "out of date" page', async () => {
    const res = await visit(`/verify/${receiptNumberOf(member._id)}`);
    assert.equal(res.status, 410);
    assert.match(res.text, /out of date/i);
    assert.doesNotMatch(res.text, /Ravi/);
  });

  test('the unthrottled copy under /api/receipt is gone', async () => {
    const res = await api('GET', `/api/receipt/verify/${verifyRefOf(member._id)}`);
    assert.equal(res.status, 404);
    assert.doesNotMatch(res.text, /Ravi/);
  });

  test('staff lookup still works by receipt number and gives the shareable link with its code', async () => {
    const res = await api('GET', `/api/receipt/verify?receiptNumber=${receiptNumberOf(member._id)}`, undefined, { token: ownerToken });
    assert.equal(res.status, 200);
    assert.ok(res.body.data.receipt.verifyUrl.endsWith(`/verify/${verifyRefOf(member._id)}`));
  });
});

describe('M2: live attendance streams', () => {
  const liveStream = require('../../services/liveStream');
  const fakeStream = (user) => {
    const req = new EventEmitter();
    req.user = user;
    const res = { chunks: [], ended: false, writeHead() {}, write(c) { this.chunks.push(c); }, end() { this.ended = true; } };
    return { req, res };
  };
  const events = (res) => res.chunks.filter((c) => c.startsWith('data:'));

  test('a stream is closed after its time limit (the client reconnects with a fresh ticket)', async () => {
    const { req, res } = fakeStream({ id: String(owner._id) });
    liveStream.openStream(req, res, { maxMs: 30 });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(res.ended, true);
  });

  test('ending a staff session (sign-out, disable, delete, role change) drops their streams at once', async () => {
    const mine = fakeStream({ id: String(owner._id) });
    const other = fakeStream({ id: String(trainer._id) });
    liveStream.openStream(mine.req, mine.res);
    liveStream.openStream(other.req, other.res);
    require('../../middleware/auth').invalidateAdminCache(owner._id);
    assert.equal(mine.res.ended, true);
    assert.equal(other.res.ended, false);
    require('../../middleware/auth').invalidateAllAdminCache(); // role permissions changed
    assert.equal(other.res.ended, true);
  });

  test('staff sign-out over HTTP closes that person\'s open stream', async () => {
    const desk = await Admin.create({ email: `desk${Date.now()}@sf.test`, password: 'x'.repeat(20), name: 'Dee', role: 'receptionist' });
    const s = fakeStream({ id: String(desk._id) });
    liveStream.openStream(s.req, s.res);
    const res = await api('POST', '/api/auth/logout', {}, { token: sign(desk) });
    assert.equal(res.status, 200);
    assert.equal(s.res.ended, true);
  });

  test('a trainer limited to assigned members only hears about those members', async () => {
    const mine = await makeUser({ assignedTrainer: trainer._id });
    const notMine = await makeUser();
    const t = fakeStream({ id: String(trainer._id) });
    const desk = fakeStream({ id: 'desk' });
    liveStream.openStream(t.req, t.res, { trainerId: String(trainer._id) });
    liveStream.openStream(desk.req, desk.res);
    await liveStream.broadcast({ type: 'CHECK_IN', user: { id: notMine._id, name: notMine.name } });
    await liveStream.broadcast({ type: 'PENDING_PHOTO', userId: String(mine._id), userName: mine.name });
    await liveStream.broadcast({ type: 'kiosk_status' }); // names no member
    assert.equal(events(desk.res).length, 3);
    assert.equal(events(t.res).length, 1);
    assert.match(events(t.res)[0], new RegExp(String(mine._id)));
    liveStream.closeAllStreams();
  });
});

describe('M3: sessions end on sign-out and on changing your own password', () => {
  test('member sign-out kills the token everywhere (a copied token stops working)', async () => {
    const m = await makeUser();
    const token = require('../../services/memberPinService').signMemberToken
      ? require('../../services/memberPinService').signMemberToken(m)
      : jwt.sign({ id: m._id, role: 'member', v: 0, at: Math.floor(Date.now() / 1000) }, process.env.JWT_SECRET, { expiresIn: '1h' });
    assert.equal((await api('GET', '/api/member/profile', undefined, { token })).status, 200);
    assert.equal((await api('POST', '/api/member/logout', {}, { token })).status, 200);
    assert.equal((await api('GET', '/api/member/profile', undefined, { token })).status, 401);
    assert.equal((await User.findById(m._id).select('memberTokenVersion').lean()).memberTokenVersion, 1);
    // Signing out again with the dead token changes nothing and still answers 200
    assert.equal((await api('POST', '/api/member/logout', {}, { token })).status, 200);
    assert.equal((await User.findById(m._id).select('memberTokenVersion').lean()).memberTokenVersion, 1);
  });

  test('sign-out without any session still answers 200', async () => {
    assert.equal((await api('POST', '/api/member/logout', {})).status, 200);
  });

  test('owner changing their own password: old tokens die, this session gets a new working token', async () => {
    const me = await Admin.create({ email: `own${Date.now()}@sf.test`, password: await bcrypt.hash('Passw0rd!x', 4), name: 'Second Owner', role: 'owner' });
    const oldToken = sign(me);
    const res = await api('PATCH', `/api/staff/${me._id}`, { password: 'N3wPassword!long' }, { token: oldToken });
    assert.equal(res.status, 200);
    assert.ok(res.body.token, 'a fresh token for this session');
    assert.match(res.headers.get('set-cookie') || '', /token=/);
    assert.equal((await api('GET', '/api/auth/verify', undefined, { token: oldToken })).status, 401);
    assert.equal((await api('GET', '/api/auth/verify', undefined, { token: res.body.token })).status, 200);
  });

  test('changing only your own name keeps your session as it was', async () => {
    const me = await Admin.create({ email: `own2${Date.now()}@sf.test`, password: await bcrypt.hash('Passw0rd!x', 4), name: 'Third Owner', role: 'owner' });
    const tok = sign(me);
    const res = await api('PATCH', `/api/staff/${me._id}`, { name: 'Renamed Owner' }, { token: tok });
    assert.equal(res.status, 200);
    assert.equal(res.body.token, undefined);
    assert.equal((await api('GET', '/api/auth/verify', undefined, { token: tok })).status, 200);
  });
});

describe('M4: who did each money action is recorded', () => {
  const users = () => require('../../controllers/userController');
  const actor = () => ({ id: String(owner._id), role: 'admin', staffRole: 'owner', name: 'Olga Owner' });

  test('approving a payment records who confirmed it', async () => {
    const m = await makeUser({ paymentStatus: 'pending', membershipHistory: [{ type: 'join', date: new Date(), duration: '1', amount: 1000, paymentMode: 'cash', plan: '1month', paymentStatus: 'pending' }] });
    const res = await callController(users().approvePayment, { params: { userId: String(m._id) }, user: actor() });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const h = (await User.findById(m._id).lean()).membershipHistory[0];
    assert.equal(String(h.confirmedBy.id), String(owner._id));
    assert.equal(h.confirmedBy.name, 'Olga Owner');
  });

  test('a staff renewal and a recorded history entry name the staff member', async () => {
    const m = await makeUser();
    const r1 = await callController(users().adminRenewMembership, { params: { userId: String(m._id) }, body: { plan: '1month', paymentMethod: 'cash' }, user: actor() });
    assert.equal(r1.statusCode, 200, JSON.stringify(r1.body));
    const r2 = await callController(users().addMembershipHistory, {
      params: { userId: String(m._id) },
      body: { type: 'renewal', date: new Date(Date.now() - 400 * 864e5).toISOString(), duration: '1', amount: 900, paymentMode: 'cash', plan: '1month', paymentStatus: 'confirmed' },
      user: actor(),
    });
    assert.ok([200, 201].includes(r2.statusCode), JSON.stringify(r2.body));
    const hist = (await User.findById(m._id).lean()).membershipHistory;
    assert.ok(hist.length >= 2);
    for (const h of hist.filter((e) => e.recordedBy)) assert.equal(h.recordedBy.name, 'Olga Owner');
    assert.equal(hist.filter((e) => e.recordedBy).length, 2);
  });

  test('deleting a member records who did it', async () => {
    const m = await makeUser();
    const res = await callController(users().deleteUser, { params: { id: String(m._id) }, user: actor() });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const u = await User.findById(m._id).lean();
    assert.equal(String(u.deletedBy.id), String(owner._id));
  });

  test('a store payment taken at the desk names the staff member, not "Admin"', async () => {
    const sale = await StoreSale.create({ items: [{ product: new mongoose.Types.ObjectId(), quantity: 1, priceAtSale: 500 }], totalAmount: 500, paidAmount: 0 });
    const res = await callController(require('../../controllers/storeController').addPayment, {
      body: { saleId: String(sale._id), amount: 200, paymentMode: 'cash' }, user: actor(),
    });
    assert.ok([200, 201].includes(res.statusCode), JSON.stringify(res.body));
    const p = await SalePayment.findOne({ sale: sale._id }).lean();
    assert.equal(p.receivedBy, 'Olga Owner');
    assert.equal(String(p.receivedById), String(owner._id));
  });
});

describe('M5: a trainer only sees the members assigned to them', () => {
  let mine, notMine;
  before(async () => {
    mine = await makeUser({ name: 'Mina Mine', assignedTrainer: trainer._id, dob: new Date(), pendingPhoto: 'https://res.cloudinary.com/x/mine.jpg' });
    notMine = await makeUser({ name: 'Oscar Other', dob: new Date(), pendingPhoto: 'https://res.cloudinary.com/x/other.jpg' });
    const today = require('../../utils/formatters').istDateString();
    await Attendance.create([
      { userId: mine._id, userName: mine.name, date: today, status: 'active' },
      { userId: notMine._id, userName: notMine.name, date: today, status: 'active' },
    ]);
  });

  test("today's check-ins, celebrations and pending photos are limited for the trainer", async () => {
    const today = await api('GET', '/api/attendance/today', undefined, { token: trainerToken });
    assert.equal(today.status, 200);
    assert.deepEqual(today.body.data.map((r) => r.userName), ['Mina Mine']);
    const ms = await api('GET', '/api/attendance/milestones', undefined, { token: trainerToken });
    assert.equal(ms.status, 200);
    assert.deepEqual(ms.body.data.birthdaysToday.map((u) => u.name), ['Mina Mine']);
    const photos = await api('GET', '/api/attendance/pending-photos', undefined, { token: trainerToken });
    assert.equal(photos.status, 200);
    assert.deepEqual(photos.body.data.map((p) => p.userName), ['Mina Mine']);
  });

  test('the owner still sees everyone', async () => {
    const today = await api('GET', '/api/attendance/today', undefined, { token: ownerToken });
    assert.equal(today.body.data.length, 2);
    const photos = await api('GET', '/api/attendance/pending-photos', undefined, { token: ownerToken });
    assert.equal(photos.body.data.length, 2);
  });

  test("a trainer cannot print another member's plan PDF", async () => {
    const plan = await MemberPlan.create({ user: notMine._id, name: 'Cut', sections: [{ title: 'Day 1', items: [] }] });
    const res = await api('GET', `/api/plans/${plan._id}/pdf`, undefined, { token: trainerToken });
    assert.equal(res.status, 403);
  });
});

describe('M7: 5xx answers carry no internal error text', () => {
  test('a database failure answers with plain words, and the detail goes to the log only', async () => {
    const original = Attendance.find;
    Attendance.find = () => { throw new Error('E-INTERNAL connection string mongodb://secret'); };
    try {
      const res = await callController(require('../../controllers/attendanceController').getDateAttendance, { query: {}, user: { id: String(owner._id), staffRole: 'owner' } });
      assert.equal(res.statusCode, 500);
      assert.doesNotMatch(JSON.stringify(res.body), /secret|E-INTERNAL/);
    } finally {
      Attendance.find = original;
    }
  });

  test('gallery listing failure is generic too', async () => {
    const Gallery = require('../../models/Gallery');
    const original = Gallery.find;
    Gallery.find = () => { throw new Error('E-INTERNAL gallery detail'); };
    try {
      const res = await callController(require('../../controllers/galleryController').getAllMedia, { query: {} });
      assert.equal(res.statusCode, 500);
      assert.doesNotMatch(JSON.stringify(res.body), /E-INTERNAL/);
    } finally {
      Gallery.find = original;
    }
  });
});

describe('LOW: password reset codes', () => {
  const auth = () => require('../../controllers/authController');
  const hashOf = (code) => crypto.createHash('sha256').update(code).digest('hex');

  test('unknown email, no code and a wrong code all get the same answer', async () => {
    await Admin.create({ email: 'known@sf.test', password: 'x'.repeat(20), role: 'owner' });
    const unknown = await callController(auth().verifyOTP, { body: { email: 'nobody@sf.test', otp: '123456' } });
    const noCode = await callController(auth().verifyOTP, { body: { email: 'known@sf.test', otp: '123456' } });
    await Admin.updateOne({ email: 'known@sf.test' }, { passwordResetOTP: hashOf('999999'), passwordResetOTPExpires: new Date(Date.now() + 6e5) });
    const wrong = await callController(auth().verifyOTP, { body: { email: 'known@sf.test', otp: '123456' } });
    assert.deepEqual([unknown.statusCode, noCode.statusCode, wrong.statusCode], [400, 400, 400]);
    assert.equal(unknown.body.message, noCode.body.message);
    assert.equal(unknown.body.message, wrong.body.message);
  });

  test('at most 5 codes a day; the 6th request looks the same but sends nothing', async () => {
    const a = await Admin.create({ email: 'cap@sf.test', password: 'x'.repeat(20), role: 'owner' });
    const ask = () => callController(auth().forgotPassword, { body: { email: 'cap@sf.test' } });
    for (let i = 0; i < 5; i++) await ask();
    const before5 = (await Admin.findById(a._id).lean()).otpCodesToday;
    const sixth = await ask();
    const after = await Admin.findById(a._id).lean();
    assert.equal(after.otpCodesToday, before5);
    assert.ok(before5 <= 5);
    assert.match(sixth.body.message, /If an account with that email exists/);
  });

  test("a new code does not wipe the day's wrong guesses; 10 in a day locks resets", async () => {
    const a = await Admin.create({ email: 'guess@sf.test', password: 'x'.repeat(20), role: 'owner', otpDay: require('../../utils/formatters').istDateString(), otpFailedToday: 9, otpCodesToday: 1 });
    // A new code (the email send may fail in tests; the counters are what matter)
    await Admin.updateOne({ _id: a._id }, { passwordResetOTP: hashOf('111111'), passwordResetOTPExpires: new Date(Date.now() + 6e5), otpFailedAttempts: 0 });
    const res = await callController(auth().verifyOTP, { body: { email: 'guess@sf.test', otp: '222222' } });
    assert.equal(res.statusCode, 429);
    const right = await callController(auth().verifyOTP, { body: { email: 'guess@sf.test', otp: '111111' } });
    assert.notEqual(right.statusCode, 200);
  });
});

describe('LOW: join form and request sizes', () => {
  test('joining with details already on file does not say which detail, or that a member exists', async () => {
    const existing = await makeUser();
    const res = await callController(require('../../controllers/userController').register, {
      user: undefined,
      body: { name: 'Copy Cat', email: existing.email, phone: '9876501234', gender: 'Female', address: 'x', plan: '1month', paymentMethod: 'cash', startDate: new Date().toISOString() },
    });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.field, undefined);
    assert.doesNotMatch(res.body.message, /email|phone|exists/i);
    assert.match(res.body.message, /already a member, sign in/i);
  });

  test('ordinary requests are limited to 200 kB; the member import still takes large sheets', async () => {
    const big = JSON.stringify({ name: 'x', message: 'y'.repeat(300 * 1024) });
    const res = await api('POST', '/api/contact', big);
    assert.equal(res.status, 413);
    const rows = Array.from({ length: 1500 }, (_, i) => ({ name: `Member ${i}`, phone: `9${String(100000000 + i)}`, notes: 'z'.repeat(400) }));
    const imp = await api('POST', '/api/users/bulk-import', { rows, dryRun: true }, { token: ownerToken });
    assert.notEqual(imp.status, 413);
  });
});
