/**
 * Check-in guard: proves a check-in really happens AT the gym, BY the member.
 *
 *  - Kiosk pairing: the public check-in screen only works on a tablet staff paired with a
 *    one-time 6-digit code. Typing a phone's last digits from home gets nowhere.
 *  - Door code: a paired kiosk shows a QR that changes every 30 s (valid 90 s). The member
 *    app's "Scan to check in" needs a live one, so a photo of a poster stops working.
 *  - Member pass: the member's own QR is a signed code valid 90 s, so a screenshot sent to
 *    a friend is useless a minute later.
 *  - Geofence: phone check-ins without a live door code need the gym's GPS location.
 *  - Self-service rules: an ended membership or an unapproved join can't check itself in;
 *    the front desk is told instead.
 *
 * Every token is a JWT with a `purpose` claim and no `id`, so protect/protectMember never
 * accept one as a session.
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const Settings = require('../models/Settings');
const { siteOrigins } = require('../config/origins');
const { istDaysLeft } = require('../utils/formatters');

const KIOSK_TTL = '400d';
const DOOR_TTL_S = 90;
const DOOR_REFRESH_S = 30;
const PASS_TTL_S = 90;
const PASS_REFRESH_S = 45;
const PAIR_TTL_MS = 10 * 60 * 1000;
const PAIR_MAX_ATTEMPTS = 5;
const MAX_GPS_SLACK_M = 50; // never trust a phone's "accuracy" beyond this
const PASS_PREFIX = 'GP1.';

const secret = () => process.env.JWT_SECRET;
const pairHash = (code) => crypto.createHmac('sha256', secret()).update(`kiosk-pair:${code}`).digest('hex');

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// Read fresh each time (one small indexed read): unpairing or moving the gym pin must take
// effect at once on every server, with no cache to go stale.
const getCheckinState = async () => {
  const s = await Settings.findOne().select('kiosk.tokenVersion gymInfo.geofence').lean();
  return {
    kioskVersion: s?.kiosk?.tokenVersion || 1,
    geofence: s?.gymInfo?.geofence || { enabled: false, latitude: null, longitude: null, radiusMeters: 100 },
  };
};

/* ------------------------------ kiosk pairing ------------------------------ */

/** Staff: make a new one-time pairing code (replaces any earlier unused one). */
const createPairCode = async () => {
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const expiresAt = new Date(Date.now() + PAIR_TTL_MS);
  await Settings.findOneAndUpdate(
    {},
    { $set: { 'kiosk.pairCodeHash': pairHash(code), 'kiosk.pairCodeExpiresAt': expiresAt, 'kiosk.pairCodeAttempts': 0 } },
    { upsert: true, setDefaultsOnInsert: true }
  );
  return { code, expiresAt };
};

const signKioskToken = (version, label) =>
  jwt.sign(
    { purpose: 'kiosk', v: version, kid: crypto.randomBytes(6).toString('hex'), label: String(label || '').slice(0, 40) },
    secret(),
    { expiresIn: KIOSK_TTL }
  );

/**
 * Tablet: trade the code for a kiosk token. Each try is counted first (atomic $inc), so
 * guesses can't race past the limit. Returns { ok, token } or { ok: false, reason }.
 */
const claimPairCode = async (code, label) => {
  const clean = String(code || '').trim();
  if (!/^\d{6}$/.test(clean)) return { ok: false, reason: 'format' };

  const now = new Date();
  const doc = await Settings.findOneAndUpdate(
    {
      'kiosk.pairCodeHash': { $ne: null },
      'kiosk.pairCodeExpiresAt': { $gt: now },
      'kiosk.pairCodeAttempts': { $lt: PAIR_MAX_ATTEMPTS },
    },
    { $inc: { 'kiosk.pairCodeAttempts': 1 } },
    { new: true }
  ).select('+kiosk.pairCodeHash +kiosk.pairCodeAttempts kiosk.tokenVersion').lean();
  if (!doc) return { ok: false, reason: 'expired' };

  const expected = doc.kiosk.pairCodeHash;
  if (!safeEqual(pairHash(clean), expected)) {
    return { ok: false, reason: 'wrong', attemptsLeft: Math.max(0, PAIR_MAX_ATTEMPTS - doc.kiosk.pairCodeAttempts) };
  }

  // Use the code up; only one tablet can win it
  const used = await Settings.findOneAndUpdate(
    { _id: doc._id, 'kiosk.pairCodeHash': expected },
    {
      $set: { 'kiosk.pairCodeHash': null, 'kiosk.pairCodeExpiresAt': null, 'kiosk.pairCodeAttempts': 0, 'kiosk.lastPairedAt': now },
      $inc: { 'kiosk.pairedCount': 1 },
    },
    { new: true }
  ).select('kiosk.tokenVersion').lean();
  if (!used) return { ok: false, reason: 'expired' };

  const version = used.kiosk?.tokenVersion || 1;
  return { ok: true, token: signKioskToken(version, label) };
};

/** Staff: sign every paired kiosk out (lost or stolen tablet). */
const unpairAllKiosks = async () => {
  // An install from before kiosks has no stored version (lean reads see 1): store 1 first,
  // or the $inc below would only set 1 and leave every old kiosk key valid
  await Settings.updateOne({ 'kiosk.tokenVersion': { $exists: false } }, { $set: { 'kiosk.tokenVersion': 1 } });
  await Settings.findOneAndUpdate(
    {},
    {
      $inc: { 'kiosk.tokenVersion': 1 },
      $set: { 'kiosk.pairedCount': 0, 'kiosk.pairCodeHash': null, 'kiosk.pairCodeExpiresAt': null, 'kiosk.pairCodeAttempts': 0 },
    },
    { upsert: true, setDefaultsOnInsert: true }
  );
};

const getKioskStatus = async () => {
  const s = await Settings.findOne().select('kiosk.pairedCount kiosk.lastPairedAt +kiosk.pairCodeExpiresAt').lean();
  const exp = s?.kiosk?.pairCodeExpiresAt;
  return {
    pairedCount: s?.kiosk?.pairedCount || 0,
    lastPairedAt: s?.kiosk?.lastPairedAt || null,
    codeActiveUntil: exp && new Date(exp) > new Date() ? exp : null,
  };
};

const verifyKioskToken = async (token) => {
  if (typeof token !== 'string' || !token) return null;
  try {
    const decoded = jwt.verify(token, secret());
    if (decoded.purpose !== 'kiosk') return null;
    const { kioskVersion } = await getCheckinState();
    if (decoded.v !== kioskVersion) return null;
    return decoded;
  } catch {
    return null;
  }
};

const KIOSK_NOT_PAIRED = {
  status: 'error',
  code: 'KIOSK_NOT_PAIRED',
  message: 'This screen isn’t set up as the gym’s check-in kiosk. Members: check in from the member app.',
};

/** Route guard for the public kiosk endpoints. */
const requireKiosk = async (req, res, next) => {
  const kiosk = await verifyKioskToken(req.headers['x-kiosk-token']);
  if (!kiosk) return res.status(401).json(KIOSK_NOT_PAIRED);
  req.kiosk = kiosk;
  return next();
};

/* -------------------------------- door code -------------------------------- */

const siteBase = () => siteOrigins()[0] || '';

/** Kiosk: a fresh entrance QR. It holds a /check-in link so a phone camera opens the app. */
const issueDoorCode = (kiosk) => {
  const token = jwt.sign({ purpose: 'door', v: kiosk.v, kid: kiosk.kid }, secret(), { expiresIn: DOOR_TTL_S });
  return {
    code: `${siteBase()}/check-in?door=${encodeURIComponent(token)}`,
    expiresIn: DOOR_TTL_S,
    refreshIn: DOOR_REFRESH_S,
  };
};

/** Pull the door token out of whatever the member's camera read (link or bare token). */
const extractDoorToken = (scanned) => {
  if (typeof scanned !== 'string') return null;
  const text = scanned.trim();
  if (!text || text.length > 2000) return null;
  let u;
  try {
    u = new URL(text);
  } catch {
    return /^[\w-]+\.[\w-]+\.[\w-]+$/.test(text) ? text : null;
  }
  if (!/^https?:$/.test(u.protocol)) return null;
  if (!new Set(siteOrigins()).has(u.origin)) return null;
  const path = u.pathname.replace(/\/+$/, '');
  if (path !== '/check-in' && path !== '/member') return null;
  return u.searchParams.get('door');
};

const verifyDoorCode = async (scanned) => {
  const token = extractDoorToken(scanned);
  if (!token) return false;
  try {
    const decoded = jwt.verify(token, secret());
    if (decoded.purpose !== 'door') return false;
    const { kioskVersion } = await getCheckinState();
    return decoded.v === kioskVersion;
  } catch {
    return false;
  }
};

/* ------------------------------- member pass ------------------------------- */

const issueMemberPass = (userId) => ({
  code: PASS_PREFIX + jwt.sign({ purpose: 'pass', sub: String(userId) }, secret(), { expiresIn: PASS_TTL_S }),
  expiresIn: PASS_TTL_S,
  refreshIn: PASS_REFRESH_S,
});

const looksLikeMemberPass = (text) => typeof text === 'string' && text.trim().startsWith(PASS_PREFIX);

/** -> member id, or null when the pass is fake or older than 90 s */
const verifyMemberPass = (text) => {
  if (!looksLikeMemberPass(text)) return null;
  try {
    const decoded = jwt.verify(text.trim().slice(PASS_PREFIX.length), secret());
    return decoded.purpose === 'pass' && /^[0-9a-f]{24}$/i.test(String(decoded.sub)) ? String(decoded.sub) : null;
  } catch {
    return null;
  }
};

/* -------------------------------- geofence --------------------------------- */

const haversineMeters = (lat1, lon1, lat2, lon2) => {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const geofenceOn = (g) =>
  Boolean(g?.enabled && g.latitude != null && g.longitude != null &&
    Number.isFinite(Number(g.latitude)) && Number.isFinite(Number(g.longitude)));

/** -> null when inside the gym's circle, else { status, body } to send back */
const checkGeofence = (g, { latitude, longitude, accuracy } = {}) => {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (latitude == null || longitude == null || latitude === '' || longitude === '' ||
    !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return {
      status: 400,
      body: { status: 'error', code: 'LOCATION_NEEDED', message: 'The gym needs your location to check you in. Allow location and try again.' },
    };
  }
  const dist = Math.round(haversineMeters(lat, lng, Number(g.latitude), Number(g.longitude)));
  const allowed = Number(g.radiusMeters) || 100;
  const acc = Number(accuracy);
  const slack = Number.isFinite(acc) && acc > 0 ? Math.min(MAX_GPS_SLACK_M, acc) : 0;
  if (dist - slack > allowed) {
    return {
      status: 403,
      body: { status: 'error', code: 'TOO_FAR', message: `You are ${dist}m away from the gym. Please check in within ${allowed}m.` },
    };
  }
  return null;
};

/* --------------------------- self-service rules ---------------------------- */

const formatDate = (d) => {
  const t = d ? new Date(d) : null;
  return t && !Number.isNaN(t.getTime())
    ? t.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
    : '';
};

/**
 * Why a member may NOT check themselves in (kiosk, QR or fingerprint), or null.
 * Staff can still punch them in by hand from the attendance screen.
 */
const selfServiceBlock = (user) => {
  if (!user || user.isDeleted) return { code: 'NOT_FOUND', message: 'Member not found. Please see the front desk.' };
  if (user.isFrozen) return { code: 'FROZEN', message: 'Your membership is paused. Please see the front desk.' };
  if (user.paymentStatus === 'pending') {
    return { code: 'NOT_APPROVED', message: 'Your membership isn’t confirmed yet. Please see the front desk to finish joining.' };
  }
  if (istDaysLeft(user.endDate) < 0) {
    const on = formatDate(user.endDate);
    return { code: 'ENDED', message: `Your membership ended${on ? ` on ${on}` : ''}. Please renew at the front desk.` };
  }
  return null;
};

module.exports = {
  DOOR_TTL_S,
  PASS_TTL_S,
  PAIR_MAX_ATTEMPTS,
  getCheckinState,
  createPairCode,
  claimPairCode,
  unpairAllKiosks,
  getKioskStatus,
  verifyKioskToken,
  requireKiosk,
  KIOSK_NOT_PAIRED,
  issueDoorCode,
  extractDoorToken,
  verifyDoorCode,
  issueMemberPass,
  looksLikeMemberPass,
  verifyMemberPass,
  haversineMeters,
  geofenceOn,
  checkGeofence,
  selfServiceBlock,
};
