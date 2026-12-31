// Check-in loopholes: every way a member could be checked in without really being at the gym,
// or someone else could be checked in as them. Each test names the hole it closes.
const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { startDb, stopDb, clearDb, makeUser, callController } = require('./setup');

let guard, attendance, memberAuth, Attendance, Settings;
before(async () => {
  await startDb();
  guard = require('../../services/checkinGuard');
  attendance = require('../../controllers/attendanceController');
  memberAuth = require('../../controllers/memberAuthController');
  Attendance = require('../../models/Attendance');
  Settings = require('../../models/Settings');
});
after(stopDb);
beforeEach(clearDb);

const PHOTO = 'https://example.test/face.jpg';
const kioskCheckIn = (identifier) => callController(attendance.publicCheckIn, { body: { identifier }, user: undefined });

const recorder = () => {
  const res = { statusCode: 200 };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
};

// Runs the kiosk guard the way the route does; -> { passed, res }
const throughKioskGuard = async (headers = {}) => {
  const res = recorder();
  let passed = false;
  await guard.requireKiosk({ headers }, res, () => { passed = true; });
  return { passed, res };
};

const pairATablet = async () => {
  const { code } = await guard.createPairCode();
  const r = await guard.claimPairCode(code, 'Front tablet');
  assert.equal(r.ok, true);
  return r.token;
};

describe('kiosk pairing', () => {
  test('LOOPHOLE: the public check-in endpoint refuses a screen nobody paired', async () => {
    const { passed, res } = await throughKioskGuard({});
    assert.equal(passed, false);
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.code, 'KIOSK_NOT_PAIRED');
  });

  test('a made-up or wrongly signed kiosk key is refused', async () => {
    const forged = jwt.sign({ purpose: 'kiosk', v: 1 }, 'not-the-secret');
    assert.equal((await throughKioskGuard({ 'x-kiosk-token': forged })).passed, false);
    // A member session token is not a kiosk key either
    const member = jwt.sign({ id: 'x', role: 'member' }, process.env.JWT_SECRET);
    assert.equal((await throughKioskGuard({ 'x-kiosk-token': member })).passed, false);
  });

  test('a paired tablet gets in; the code works once only', async () => {
    const { code } = await guard.createPairCode();
    const first = await guard.claimPairCode(code, 'Front');
    assert.equal(first.ok, true);
    assert.equal((await throughKioskGuard({ 'x-kiosk-token': first.token })).passed, true);
    const again = await guard.claimPairCode(code, 'Second');
    assert.equal(again.ok, false);
  });

  test('LOOPHOLE: guessing the code locks after 5 wrong tries, even with the right one after', async () => {
    const { code } = await guard.createPairCode();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i += 1) assert.equal((await guard.claimPairCode(wrong)).ok, false);
    const r = await guard.claimPairCode(code);
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'expired');
  });

  test('wrong tries racing together cannot get past the limit', async () => {
    const { code } = await guard.createPairCode();
    const tries = Array.from({ length: 12 }, (_, i) => String((Number(code) + i + 1) % 1e6).padStart(6, '0'));
    await Promise.all(tries.map((t) => guard.claimPairCode(t)));
    const s = await Settings.findOne().select('+kiosk.pairCodeAttempts').lean();
    assert.ok(s.kiosk.pairCodeAttempts <= 5, `attempts ${s.kiosk.pairCodeAttempts}`);
  });

  test('signing every kiosk out stops an old tablet (lost or stolen) at once', async () => {
    const token = await pairATablet();
    await guard.unpairAllKiosks();
    assert.equal((await throughKioskGuard({ 'x-kiosk-token': token })).passed, false);
    // and its door codes stop working too
    const door = guard.issueDoorCode(jwt.decode(token)).code;
    assert.equal(await guard.verifyDoorCode(door), false);
  });

  test('signing kiosks out also works on an install from before kiosks existed', async () => {
    // An old settings record: no kiosk fields stored at all
    await Settings.collection.insertOne({ gymInfo: { name: 'Old Gym' } });
    const old = jwt.sign({ purpose: 'kiosk', v: 1, kid: 'old' }, process.env.JWT_SECRET, { expiresIn: '1d' });
    assert.equal((await throughKioskGuard({ 'x-kiosk-token': old })).passed, true);
    await guard.unpairAllKiosks();
    assert.equal((await throughKioskGuard({ 'x-kiosk-token': old })).passed, false);
  });

  test('the pairing code is never readable from the settings document', async () => {
    await guard.createPairCode();
    const s = await Settings.findOne().lean();
    assert.equal(s.kiosk.pairCodeHash, undefined);
  });

  test('the pair endpoint answers in plain words', async () => {
    const bad = await callController(attendance.pairKiosk, { body: { code: '12' } });
    assert.equal(bad.statusCode, 400);
    await guard.createPairCode();
    const wrong = await callController(attendance.pairKiosk, { body: { code: '999999' } });
    // (could be right by chance one time in a million)
    if (wrong.statusCode !== 200) assert.match(wrong.body.message, /tries left|new one/);
  });
});

describe('member pass QR', () => {
  test('LOOPHOLE: the bare member id (old screenshot-able QR) no longer works at the kiosk', async () => {
    const u = await makeUser({ photo: PHOTO });
    const res = await kioskCheckIn(String(u._id));
    assert.notEqual(res.statusCode, 201);
    assert.equal(await Attendance.countDocuments({}), 0);
  });

  test('staff at the desk can still punch a member in by id', async () => {
    const u = await makeUser({ photo: PHOTO });
    const res = await callController(attendance.checkInMember, { body: { identifier: String(u._id), method: 'manual_punch' } });
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.equal((await Attendance.findOne({})).method, 'manual_punch');
  });

  test('a live pass from the app checks the member in', async () => {
    const u = await makeUser({ photo: PHOTO });
    const qr = await callController(memberAuth.getMemberPersonalQR, { member: u });
    assert.equal(qr.statusCode, 200);
    assert.ok(qr.body.data.expiresIn <= 90);
    const pass = guard.issueMemberPass(u._id).code;
    const res = await kioskCheckIn(pass);
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.equal((await Attendance.findOne({})).method, 'qr_scan');
  });

  test('LOOPHOLE: a pass screenshot older than 90 s is refused', async () => {
    const u = await makeUser({ photo: PHOTO });
    const now = Math.floor(Date.now() / 1000);
    const old = 'GP1.' + jwt.sign({ purpose: 'pass', sub: String(u._id), iat: now - 200, exp: now - 100 }, process.env.JWT_SECRET);
    const res = await kioskCheckIn(old);
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.code, 'PASS_EXPIRED');
    assert.equal(await Attendance.countDocuments({}), 0);
  });

  test('a forged pass is refused', async () => {
    const u = await makeUser({ photo: PHOTO });
    const fake = 'GP1.' + jwt.sign({ purpose: 'pass', sub: String(u._id) }, 'guessed-secret', { expiresIn: 60 });
    assert.equal((await kioskCheckIn(fake)).statusCode, 401);
  });
});

describe('who can check themselves in', () => {
  test('LOOPHOLE: a join that was never confirmed (unpaid) cannot check in at the kiosk', async () => {
    await makeUser({ phone: '9876500001', photo: PHOTO, paymentStatus: 'pending' });
    const res = await kioskCheckIn('0001');
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'NOT_APPROVED');
    assert.equal(await Attendance.countDocuments({}), 0);
  });

  test('LOOPHOLE: an ended membership cannot scan itself in from the app', async () => {
    const member = await makeUser({ endDate: new Date(Date.now() - 2 * 864e5) });
    const door = guard.issueDoorCode({ v: 1, kid: 'k' }).code;
    const res = await callController(memberAuth.memberScanCheckIn, { member, body: { qrSecret: door } });
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'ENDED');
    assert.equal(await Attendance.countDocuments({}), 0);
  });

  test('the front desk hears about a refused check-in', async () => {
    const seen = [];
    const res = { writeHead() {}, write: (p) => seen.push(p) };
    let onClose = () => {};
    attendance.streamLiveAttendance({ on: (ev, fn) => { if (ev === 'close') onClose = fn; } }, res);
    try {
      await makeUser({ phone: '9876500002', photo: PHOTO, endDate: new Date(Date.now() - 864e5) });
      await kioskCheckIn('0002');
      assert.ok(seen.some((p) => p.includes('CHECK_IN_DENIED')), 'denied event broadcast');
    } finally {
      onClose(); // stop the heartbeat timer
    }
  });

  test('a paused member at the kiosk is refused and the desk is told; staff are asked to resume first', async () => {
    const seen = [];
    let onClose = () => {};
    attendance.streamLiveAttendance({ on: (ev, fn) => { if (ev === 'close') onClose = fn; } }, { writeHead() {}, write: (p) => seen.push(p) });
    try {
      const u = await makeUser({ phone: '9876500003', photo: PHOTO, isFrozen: true });
      const kiosk = await kioskCheckIn('0003');
      assert.equal(kiosk.statusCode, 403);
      assert.equal(kiosk.body.code, 'FROZEN');
      assert.ok(seen.some((p) => p.includes('CHECK_IN_DENIED') && p.includes('FROZEN')));
      const desk = await callController(attendance.checkInMember, { body: { identifier: String(u._id) } });
      assert.equal(desk.statusCode, 403);
      assert.match(desk.body.message, /resume/i);
    } finally {
      onClose();
    }
  });

  test('staff can still let an ended member in by hand', async () => {
    const u = await makeUser({ photo: PHOTO, endDate: new Date(Date.now() - 864e5) });
    const res = await callController(attendance.checkInMember, { body: { identifier: String(u._id), method: 'manual_punch' } });
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  });
});

describe('door code from the kiosk screen', () => {
  const scan = (member, body) => callController(memberAuth.memberScanCheckIn, { member, body });

  test('LOOPHOLE: an expired door code (photo sent to a friend at home) is refused', async () => {
    const member = await makeUser();
    const now = Math.floor(Date.now() / 1000);
    const t = jwt.sign({ purpose: 'door', v: 1, kid: 'k', iat: now - 300, exp: now - 200 }, process.env.JWT_SECRET);
    const res = await scan(member, { qrSecret: `https://testgym.example.com/check-in?door=${t}` });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, 'DOOR_CODE_EXPIRED');
  });

  test('a door code on another site is refused', async () => {
    const member = await makeUser();
    const t = guard.issueDoorCode({ v: 1, kid: 'k' }).code.split('door=')[1];
    const res = await scan(member, { qrSecret: `https://evil.example.com/check-in?door=${t}` });
    assert.equal(res.statusCode, 400);
  });

  test('with the gym location on, a door code from far away is refused', async () => {
    await Settings.create({ gymInfo: { geofence: { enabled: true, latitude: 18.5204, longitude: 73.8567, radiusMeters: 100 } } });
    const member = await makeUser();
    const door = guard.issueDoorCode({ v: 1, kid: 'k' }).code;
    assert.equal((await scan(member, { qrSecret: door, latitude: 18.6, longitude: 73.8567 })).statusCode, 403);
    assert.equal((await scan(member, { qrSecret: door, latitude: 18.5204, longitude: 73.8567, accuracy: 5 })).statusCode, 201);
  });

  test('a door, pass or kiosk token is never accepted as a sign-in session', async () => {
    const { protect, protectMember } = require('../../middleware/auth');
    const tokens = [
      decodeURIComponent(guard.issueDoorCode({ v: 1, kid: 'k' }).code.split('door=')[1]),
      guard.issueMemberPass('0123456789abcdef01234567').code.slice(4),
      await pairATablet(),
    ];
    for (const t of tokens) {
      for (const mw of [protect, protectMember]) {
        const res = recorder();
        let passed = false;
        await mw({ headers: { authorization: `Bearer ${t}` }, cookies: {}, query: {} }, res, () => { passed = true; });
        assert.equal(passed, false);
      }
    }
  });
});
