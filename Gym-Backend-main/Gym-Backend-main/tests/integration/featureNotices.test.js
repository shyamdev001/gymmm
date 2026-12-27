const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startDb, stopDb, clearDb, makeUser, callController } = require('./setup');

// Capture what would be sent (set before the controllers are loaded)
const emailService = require('../../services/emailService');
const whatsappService = require('../../services/whatsappService');
const sent = [];
emailService.sendEmail = async (msg) => { sent.push({ via: 'email', body: msg.html }); return { messageId: 't' }; };
whatsappService.sendWhatsAppText = async (msg) => { sent.push({ via: 'whatsapp', body: msg.message, kind: msg.kind, params: msg.params }); return { ok: true }; };

let Settings, userController, subscriptionService, clearSettingsCache;
before(async () => {
  await startDb();
  Settings = require('../../models/Settings');
  userController = require('../../controllers/userController');
  subscriptionService = require('../../services/subscriptionService');
  ({ clearSettingsCache } = require('../../utils/formatters'));
});
after(stopDb);
beforeEach(async () => { await clearDb(); clearSettingsCache(); sent.length = 0; });

const DAY = 864e5;
const OWNER = { id: 'o', role: 'admin', staffRole: 'owner' };
const renewing = async (on) => { await Settings.create({ gymInfo: { features: { memberRenewal: on } } }); clearSettingsCache(); };

const expectDesk = () => {
  assert.ok(sent.length >= 2, 'email and WhatsApp were sent');
  for (const m of sent) {
    assert.doesNotMatch(m.body, /renew-membership\//, `${m.via} has no dead link`);
    assert.match(m.body, /front desk/i, `${m.via} says to renew at the desk`);
  }
};

describe('renewal reminders follow the "renewing online" switch', () => {
  test('staff "membership ended" notice: link when on, front desk when off', async () => {
    await renewing(true);
    const a = await makeUser({ endDate: new Date(Date.now() - 2 * DAY), subscriptionStatus: 'expired' });
    await callController(userController.notifyExpiredMember, { params: { userId: String(a._id) }, user: OWNER });
    assert.ok(sent.some((m) => /renew-membership\//.test(m.body)), 'link sent while on');

    sent.length = 0;
    await clearDb(); await renewing(false);
    const b = await makeUser({ endDate: new Date(Date.now() - 2 * DAY), subscriptionStatus: 'expired' });
    await callController(userController.notifyExpiredMember, { params: { userId: String(b._id) }, user: OWNER });
    expectDesk();
  });

  test('staff "ending soon" notice says front desk when off', async () => {
    await renewing(false);
    const u = await makeUser({ endDate: new Date(Date.now() + 3 * DAY) });
    await callController(userController.notifyExpiringMember, { params: { userId: String(u._id) }, user: OWNER });
    expectDesk();
  });

  test('the nightly expiry notice says front desk when off', async () => {
    await renewing(false);
    await makeUser({ startDate: new Date(Date.now() - 40 * DAY), endDate: new Date(Date.now() - DAY) });
    await subscriptionService.checkExpiredSubscriptions();
    expectDesk();
  });
});

describe('reminders name their WhatsApp template and its values', () => {
  test('ended and ending-soon reminders carry kind and values', async () => {
    await renewing(false);
    const a = await makeUser({ endDate: new Date(Date.now() - 2 * DAY), subscriptionStatus: 'expired' });
    await callController(userController.notifyExpiredMember, { params: { userId: String(a._id) }, user: OWNER });
    const ended = sent.find((m) => m.via === 'whatsapp');
    assert.equal(ended.kind, 'expired');
    assert.equal(ended.params.name, a.name);
    assert.match(ended.params.date, /^\d{2}\/\d{2}\/\d{4}$/);

    sent.length = 0;
    const b = await makeUser({ email: 'b@demo.test', phone: '9820099999', endDate: new Date(Date.now() + 3 * DAY) });
    await callController(userController.notifyExpiringMember, { params: { userId: String(b._id) }, user: OWNER });
    const soon = sent.find((m) => m.via === 'whatsapp');
    assert.equal(soon.kind, 'expiring');
    assert.match(soon.params.days, /^\d+ days?$/);
  });
});
