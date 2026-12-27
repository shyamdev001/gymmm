// The staff and member apps are printed on the dark ink paper, so their installed apps
// must open on that paper (no light or old-slate flash) and carry this gym's own name.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startDb, stopDb, callController } = require('./setup');

const INK_PAPER = '#0b1114';
let settingsController;

before(async () => {
  await startDb();
  const Settings = require('../../models/Settings');
  await Settings.create({ gymInfo: { name: 'Ironside Fitness' } });
  settingsController = require('../../controllers/settingsController');
});
after(stopDb);

const manifest = async (app) => (await callController(settingsController.getPwaManifest, { params: { app } })).body;

test('the member app opens on the ink paper and is named after this gym', async () => {
  const m = await manifest('member');
  assert.equal(m.background_color, INK_PAPER);
  assert.equal(m.theme_color, INK_PAPER);
  assert.equal(m.name, 'Ironside Fitness Member');
  assert.doesNotMatch(JSON.stringify(m), /star ?gym|petlad/i);
});

test('the staff app opens on the ink paper too', async () => {
  const m = await manifest('admin');
  assert.equal(m.background_color, INK_PAPER);
  assert.equal(m.theme_color, INK_PAPER);
  assert.match(m.short_name, /^Ironside Fitness/);
});

test('a new gym starts with no opening hours or founding year of its own invented', async () => {
  const Settings = require('../../models/Settings');
  const fresh = new Settings();
  const g = fresh.gymInfo;
  assert.equal(g.businessHours, '');
  assert.equal(g.footer.openingHours.morningHours, '');
  assert.equal(g.footer.openingHours.eveningHours, '');
  assert.equal(g.footer.openingHours.days, '');
  assert.equal(g.foundedYear, null);
  // "Using this system since" is when this gym's settings were first made, not a fixed date
  assert.ok(Date.now() - new Date(g.gymFoundedDate).getTime() < 60_000);
});

test('the gym can set the year it opened; nonsense years are refused', async () => {
  const ok = await callController(settingsController.updateSettings, { body: { gymInfo: { foundedYear: 2019 } } });
  assert.equal(ok.statusCode ?? 200, 200);
  const Settings = require('../../models/Settings');
  assert.equal((await Settings.findOne()).gymInfo.foundedYear, 2019);
  const bad = await callController(settingsController.updateSettings, { body: { gymInfo: { foundedYear: 3020 } } });
  assert.equal(bad.statusCode, 400);
  const cleared = await callController(settingsController.updateSettings, { body: { gymInfo: { foundedYear: null } } });
  assert.equal(cleared.statusCode ?? 200, 200);
  assert.equal((await Settings.findOne()).gymInfo.foundedYear, null);
});

test('the placeholder name "My Gym" never names the installed apps', async () => {
  const Settings = require('../../models/Settings');
  await Settings.updateOne({}, { $set: { 'gymInfo.name': 'My Gym' } });
  require('../../utils/formatters').clearSettingsCache?.();
  const m = await manifest('member');
  assert.doesNotMatch(m.name, /My Gym/);
  await Settings.updateOne({}, { $set: { 'gymInfo.name': 'Ironside Fitness' } });
  require('../../utils/formatters').clearSettingsCache?.();
});

test('a new gym starts in Intaglio green, not amber', async () => {
  const Settings = require('../../models/Settings');
  assert.equal(new Settings().gymInfo.theme.primaryHex, '#265caa');
});
