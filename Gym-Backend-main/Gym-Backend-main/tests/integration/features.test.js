const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startDb, stopDb, clearDb, callController } = require('./setup');

let Settings, settingsController, FEATURES, requireFeature, clearSettingsCache;
before(async () => {
  await startDb();
  Settings = require('../../models/Settings');
  settingsController = require('../../controllers/settingsController');
  ({ FEATURES, requireFeature } = require('../../utils/features'));
  ({ clearSettingsCache } = require('../../utils/formatters'));
});
after(stopDb);
beforeEach(async () => { await clearDb(); clearSettingsCache(); });

const KEYS = ['checkinKiosk', 'checkinQr', 'checkinFingerprint', 'store', 'personalTraining', 'plans', 'memberRenewal', 'onlineJoin', 'aiCoach'];

/** Runs a middleware; resolves to { passed, res } */
const run = async (mw) => {
  let passed = false;
  const res = await callController((req, r) => mw(req, r, () => { passed = true; }), {});
  return { passed, res };
};

describe('per-gym switches', () => {
  test('every switch exists and starts on, so no gym loses a feature by upgrading', () => {
    assert.deepEqual(FEATURES.map((f) => f.key).sort(), [...KEYS].sort());
    const s = new Settings();
    for (const k of KEYS) assert.equal(s.gymInfo.features[k], true, k);
  });

  test('the owner can switch features off and on; unknown names are ignored, non-yes/no answers refused', async () => {
    await Settings.create({});
    const off = await callController(settingsController.updateSettings, { body: { gymInfo: { features: { store: false, aiCoach: false, madeUp: false } } } });
    assert.equal(off.statusCode, 200, JSON.stringify(off.body));
    const saved = (await Settings.findOne().lean()).gymInfo.features;
    assert.equal(saved.store, false);
    assert.equal(saved.aiCoach, false);
    assert.equal(saved.plans, true);
    assert.equal(saved.madeUp, undefined);

    const bad = await callController(settingsController.updateSettings, { body: { gymInfo: { features: { store: 'no' } } } });
    assert.equal(bad.statusCode, 400);
  });

  test('the public gym info tells the website and apps which features are on', async () => {
    await Settings.create({ gymInfo: { features: { store: false } } });
    clearSettingsCache();
    const res = await callController(settingsController.getGymInfo, {});
    assert.equal(res.body.data.gymInfo.features.store, false);
    assert.equal(res.body.data.gymInfo.features.plans, true);
  });

  test('a switched-off feature is refused by the server, with a plain reason', async () => {
    await Settings.create({ gymInfo: { features: { checkinKiosk: false } } });
    clearSettingsCache();
    const offRun = await run(requireFeature('checkinKiosk'));
    assert.equal(offRun.passed, false);
    assert.equal(offRun.res.statusCode, 403);
    assert.equal(offRun.res.body.code, 'FEATURE_OFF');
    assert.match(offRun.res.body.message, /turned off/i);

    const onRun = await run(requireFeature('store'));
    assert.equal(onRun.passed, true);
  });

  test('the member, public and kiosk routes are guarded by their switch', () => {
    const guarded = (routerFile, method, path) => {
      const router = require(`../../routes/${routerFile}`);
      const layer = router.stack.find((l) => l.route && l.route.path === path && l.route.methods[method]);
      assert.ok(layer, `${routerFile} ${method} ${path} exists`);
      return layer.route.stack.map((s) => s.handle.feature).filter(Boolean);
    };
    const expect = [
      ['attendanceRoutes', 'post', '/public-check-in', 'checkinKiosk'],
      ['attendanceRoutes', 'post', '/upload-photo', 'checkinKiosk'],
      ['memberRoutes', 'post', '/scan-checkin', 'checkinQr'],
      ['memberRoutes', 'get', '/my-qr', 'checkinKiosk'], // shown to the desk camera
      ['memberRoutes', 'post', '/passkey/register/options', 'checkinFingerprint'],
      ['memberRoutes', 'post', '/passkey/checkin/verify', 'checkinFingerprint'],
      ['memberRoutes', 'get', '/renewal-options', 'memberRenewal'],
      ['memberRoutes', 'post', '/renew', 'memberRenewal'],
      ['memberRoutes', 'get', '/plans', 'plans'],
      ['memberRoutes', 'get', '/store-orders', 'store'],
      ['memberRoutes', 'post', '/ai-coach', 'aiCoach'],
      ['memberRoutes', 'post', '/meal-scan', 'aiCoach'],
      ['storeRoutes', 'get', '/products', 'store'],
      ['storeRoutes', 'post', '/sales', 'store'],
      ['userRoutes', 'post', '/register', 'onlineJoin'],
      ['userRoutes', 'post', '/renew-membership/:token', 'memberRenewal'],
      ['ptRoutes', 'post', '/', 'personalTraining'],
      ['ptRoutes', 'post', '/:id/punch', 'personalTraining'],
      ['storeRoutes', 'post', '/products', 'store'],
      ['storeRoutes', 'put', '/products/:id', 'store'],
      ['storeRoutes', 'post', '/categories', 'store'],
      ['planRoutes', 'post', '/member/:userId', 'plans'],
    ];
    for (const [file, method, path, key] of expect) {
      assert.ok(guarded(file, method, path).includes(key), `${file} ${method.toUpperCase()} ${path} needs ${key}`);
    }
  });
});

describe('installed website app shortcuts', () => {
  test('Join and Store shortcuts are left out when those features are off', async () => {
    await Settings.create({ gymInfo: { features: { onlineJoin: false, store: false } } });
    clearSettingsCache();
    const res = await callController(settingsController.getPwaManifest, { params: { app: 'public' } });
    const urls = (res.body.shortcuts || []).map((s) => s.url);
    assert.ok(!urls.includes('/join'), 'no join shortcut');
    assert.ok(!urls.includes('/store'), 'no store shortcut');
    assert.ok(urls.includes('/admin/login'));
  });
});
