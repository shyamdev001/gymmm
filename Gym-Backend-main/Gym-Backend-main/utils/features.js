/**
 * Per-gym switches. Each gym turns off what it doesn't offer (no shop, no fingerprint check-in...).
 * All start on, so an upgrade never takes a feature away. Off means the server refuses it too,
 * not just that the screens hide it; data already recorded (past sales, plans) is kept.
 */
const { getSettings } = require('./formatters');

const FEATURES = [
  { key: 'checkinKiosk', label: 'Front-desk check-in' },
  { key: 'checkinQr', label: 'QR check-in' },
  { key: 'checkinFingerprint', label: 'Fingerprint check-in' },
  { key: 'store', label: 'The shop' },
  { key: 'personalTraining', label: 'Personal training' },
  { key: 'plans', label: 'Diet and workout plans' },
  { key: 'memberRenewal', label: 'Renewing from the member app' },
  { key: 'onlineJoin', label: 'Joining online' },
  { key: 'aiCoach', label: 'The AI coach' },
];
const FEATURE_KEYS = FEATURES.map((f) => f.key);
// A flip reaches every server instance within this long (the saving one sees it at once)
const SWITCH_MAX_AGE_MS = 15 * 1000;

/** The gym's switches; anything unset counts as on */
const getFeatures = async () => {
  let saved = {};
  try {
    const s = await getSettings(SWITCH_MAX_AGE_MS);
    saved = (s && s.gymInfo && s.gymInfo.features) || {};
  } catch (e) {
    console.warn('features: could not load settings, treating all as on:', e.message);
  }
  return Object.fromEntries(FEATURE_KEYS.map((k) => [k, saved[k] !== false]));
};

/** Route guard: 403 with a plain reason when the gym has switched the feature off */
const requireFeature = (key) => {
  if (!FEATURE_KEYS.includes(key)) throw new Error(`Unknown feature: ${key}`);
  const label = FEATURES.find((f) => f.key === key).label;
  const mw = async (req, res, next) => {
    const on = (await getFeatures())[key];
    if (on) return next();
    return res.status(403).json({ status: 'error', code: 'FEATURE_OFF', feature: key, message: `${label} is turned off at this gym.` });
  };
  mw.feature = key; // lets tests (and readers) see which switch guards a route
  return mw;
};

/**
 * Renewal reminders: the renew link when members can renew online, "renew at the front desk"
 * when the gym has switched that off (the link would only open a "turned off" page).
 */
const renewalCall = async (url) => {
  const on = (await getFeatures()).memberRenewal;
  const desk = 'Please renew at the front desk.';
  return {
    on,
    text: on ? `Renew here: ${url}` : desk,
    button: (html) => (on ? html : `<p style="text-align: center; margin: 30px 0; font-weight: bold;">${desk}</p>`),
  };
};

module.exports = { FEATURES, FEATURE_KEYS, getFeatures, requireFeature, renewalCall };
