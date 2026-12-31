const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { startDb, stopDb, clearDb, makeUser, callController } = require('./setup');

// A real fingerprint can't be produced in a test: stand in for the WebAuthn library.
// `next` decides what the next signature check answers.
let next = { verified: true };
let lastRpId = null; // the site identity the last prompt was made for
const serverLib = require.resolve('@simplewebauthn/server', { paths: [path.join(__dirname, '../../controllers')] });
require.cache[serverLib] = {
  id: serverLib, filename: serverLib, loaded: true,
  exports: {
    generateRegistrationOptions: async () => ({ challenge: 'reg-challenge' }),
    verifyRegistrationResponse: async () => ({ verified: true, registrationInfo: { credential: { id: 'cred-1', publicKey: new Uint8Array([1, 2]), counter: 0, transports: ['internal'] } } }),
    generateAuthenticationOptions: async (o) => { lastRpId = o.rpID; return { challenge: `auth-${Math.random()}` }; },
    verifyAuthenticationResponse: async () => {
      await new Promise((r) => setTimeout(r, 20)); // real checks take a moment: lets two taps overlap
      if (next.throws) throw new Error(next.throws);
      return { verified: next.verified, authenticationInfo: { newCounter: 0 } };
    },
  },
};

let User, Settings, Attendance, webauthn, clearSettingsCache;
before(async () => {
  await startDb();
  User = require('../../models/User');
  Settings = require('../../models/Settings');
  Attendance = require('../../models/Attendance');
  webauthn = require('../../controllers/webauthnController');
  ({ clearSettingsCache } = require('../../utils/formatters'));
});
after(stopDb);
beforeEach(async () => { await clearDb(); clearSettingsCache(); next = { verified: true }; });

const OWNER = { id: 'o', role: 'admin', staffRole: 'owner' };
const GYM = { latitude: 18.5204, longitude: 73.8567 };
const AT_GYM = { ...GYM, accuracy: 10 };
const setGymLocation = () => Settings.create({ gymInfo: { geofence: { enabled: true, ...GYM, radiusMeters: 100 } } });
const asMember = (u, body = {}) => ({ member: { _id: u._id }, body: { response: { id: 'cred-1' }, ...body } });

const memberWithFingerprint = async () => {
  const u = await makeUser();
  await User.updateOne({ _id: u._id }, { $set: { passkeyCredential: { credentialID: 'cred-1', publicKey: 'AQI', counter: 0, transports: ['internal'], registeredAt: new Date(), deviceLabel: 'Android phone' } } });
  return u;
};
const startCheckIn = async (u) => {
  const r = await callController(webauthn.getCheckInOptions, asMember(u));
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
};

describe('fingerprint check-in', () => {
  test('a good fingerprint records one visit', async () => {
    await setGymLocation();
    const u = await memberWithFingerprint();
    await startCheckIn(u);
    const r = await callController(webauthn.verifyCheckIn, asMember(u, AT_GYM));
    assert.equal(r.statusCode, 201, JSON.stringify(r.body));
    assert.equal(await Attendance.countDocuments({ userId: u._id, method: 'fingerprint' }), 1);
  });

  test('two quick taps on one prompt cannot both use it', async () => {
    await setGymLocation();
    const u = await memberWithFingerprint();
    await startCheckIn(u);
    const [a, b] = await Promise.all([
      callController(webauthn.verifyCheckIn, asMember(u, AT_GYM)),
      callController(webauthn.verifyCheckIn, asMember(u, AT_GYM)),
    ]);
    const codes = [a.statusCode, b.statusCode].sort();
    assert.deepEqual(codes, [201, 400], JSON.stringify([a.body, b.body]));
  });

  test('a failed check tells the member in plain words, not library internals', async () => {
    await setGymLocation();
    const u = await memberWithFingerprint();
    await startCheckIn(u);
    next = { throws: 'Unexpected authentication response origin "https://evil.test", expected "http://localhost:5173"' };
    const r = await callController(webauthn.verifyCheckIn, asMember(u, AT_GYM));
    assert.equal(r.statusCode, 400);
    assert.doesNotMatch(r.body.message, /origin|expected|authentication response/i);
    assert.match(r.body.message, /try again/i);
  });

  test('gym location: far away is refused, inside the gym is allowed even with rough indoor GPS', async () => {
    await Settings.create({ gymInfo: { geofence: { enabled: true, latitude: 18.5204, longitude: 73.8567, radiusMeters: 100 } } });
    const u = await memberWithFingerprint();

    await startCheckIn(u);
    const far = await callController(webauthn.verifyCheckIn, asMember(u, { latitude: 18.5304, longitude: 73.8567, accuracy: 20 })); // ~1.1 km
    assert.equal(far.statusCode, 403);
    assert.match(far.body.message, /away from the gym/i);

    // ~130 m from the pin, but the phone says it may be 60 m out: give it the benefit (up to 50 m)
    await startCheckIn(u);
    const near = await callController(webauthn.verifyCheckIn, asMember(u, { latitude: 18.52157, longitude: 73.8567, accuracy: 60 }));
    assert.equal(near.statusCode, 201, JSON.stringify(near.body));
  });

  test('LOOPHOLE: with no gym location and no live door code, a fingerprint from home is refused', async () => {
    const u = await memberWithFingerprint();
    await startCheckIn(u);
    const r = await callController(webauthn.verifyCheckIn, asMember(u));
    assert.equal(r.statusCode, 403);
    assert.equal(r.body.code, 'GYM_LOCATION_NOT_SET');
    assert.equal(await Attendance.countDocuments({}), 0);
  });

  test('with no gym location, a live door code from the kiosk screen is enough', async () => {
    const guard = require('../../services/checkinGuard');
    const u = await memberWithFingerprint();
    await startCheckIn(u);
    const door = guard.issueDoorCode({ v: 1, kid: 'k1' }).code;
    const r = await callController(webauthn.verifyCheckIn, asMember(u, { doorCode: door }));
    assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  });

  test('LOOPHOLE: gym location on, but no location sent, is refused', async () => {
    await setGymLocation();
    const u = await memberWithFingerprint();
    await startCheckIn(u);
    const r = await callController(webauthn.verifyCheckIn, asMember(u));
    assert.equal(r.statusCode, 400);
    assert.equal(r.body.code, 'LOCATION_NEEDED');
  });

  test('LOOPHOLE: an ended membership cannot fingerprint itself in', async () => {
    await setGymLocation();
    const u = await memberWithFingerprint();
    await User.updateOne({ _id: u._id }, { $set: { endDate: new Date(Date.now() - 3 * 864e5) } });
    const r = await callController(webauthn.getCheckInOptions, asMember(u));
    assert.equal(r.statusCode, 403);
    assert.equal(r.body.code, 'ENDED');
  });

  test('staff can see whether a member has fingerprint check-in set up, and the owner can reset it', async () => {
    const u = await memberWithFingerprint();
    const s = await callController(webauthn.getMemberPasskey, { params: { id: String(u._id) }, user: OWNER });
    assert.equal(s.statusCode, 200);
    assert.equal(s.body.data.registered, true);
    assert.equal(s.body.data.deviceLabel, 'Android phone');
    assert.equal(s.body.data.credentialID, undefined, 'no key material leaves the server');

    await callController(webauthn.resetMemberPasskey, { params: { id: String(u._id) }, user: OWNER });
    const after = await callController(webauthn.getMemberPasskey, { params: { id: String(u._id) }, user: OWNER });
    assert.equal(after.body.data.registered, false);
  });
});

describe('fingerprint: edges found in review', () => {
  test('a member whose fingerprint was reset gets a code the app can act on', async () => {
    const u = await makeUser();
    const r = await callController(webauthn.getCheckInOptions, asMember(u));
    assert.equal(r.statusCode, 404);
    assert.equal(r.body.code, 'NOT_SET_UP');
    assert.doesNotMatch(r.body.message, /Enable Fingerprint on This Phone/);
  });

  test('setting up can’t overwrite a phone that was set up meanwhile', async () => {
    const u = await makeUser();
    const opt = await callController(webauthn.getRegisterOptions, asMember(u));
    assert.equal(opt.statusCode, 200, JSON.stringify(opt.body));
    // Another phone finishes first
    await User.updateOne({ _id: u._id }, { $set: { 'passkeyCredential.credentialID': 'other-phone', 'passkeyCredential.publicKey': 'x' } });
    await User.updateOne({ _id: u._id }, { $set: { passkeyChallenge: 'reg-challenge', passkeyChallengeAt: new Date() } });
    const r = await callController(webauthn.verifyRegister, asMember(u));
    assert.equal(r.statusCode, 409);
    const after = await User.findById(u._id).select('+passkeyCredential.credentialID').lean();
    assert.equal(after.passkeyCredential.credentialID, 'other-phone');
  });

  test('www and bare address share one fingerprint identity when WEBAUTHN_RP_ID is set', async () => {
    const prev = { rp: process.env.WEBAUTHN_RP_ID, allowed: process.env.ALLOWED_ORIGINS };
    process.env.WEBAUTHN_RP_ID = 'ironside.test';
    process.env.ALLOWED_ORIGINS = 'https://www.ironside.test,https://ironside.test';
    try {
      const u = await memberWithFingerprint();
      const r = await callController(webauthn.getCheckInOptions, { ...asMember(u), headers: { origin: 'https://www.ironside.test' } });
      assert.equal(r.statusCode, 200, JSON.stringify(r.body));
      assert.equal(lastRpId, 'ironside.test');
    } finally {
      process.env.WEBAUTHN_RP_ID = prev.rp || '';
      process.env.ALLOWED_ORIGINS = prev.allowed || '';
    }
  });

  test('"only at the gym" needs a saved spot, and the spot is never public', async () => {
    const settingsController = require('../../controllers/settingsController');
    await Settings.create({});
    const noSpot = await callController(settingsController.updateSettings, { body: { gymInfo: { geofence: { enabled: true } } } });
    assert.equal(noSpot.statusCode, 400);
    const asText = await callController(settingsController.updateSettings, { body: { gymInfo: { geofence: { enabled: 'false', latitude: 18.52, longitude: 73.85 } } } });
    assert.equal(asText.statusCode, 200);
    assert.equal((await Settings.findOne().lean()).gymInfo.geofence.enabled, false, '"false" means off');

    await callController(settingsController.updateSettings, { body: { gymInfo: { geofence: { enabled: true } } } });
    clearSettingsCache();
    const pub = await callController(settingsController.getGymInfo, {});
    assert.equal(pub.body.data.gymInfo.geofence, undefined);
  });
});
