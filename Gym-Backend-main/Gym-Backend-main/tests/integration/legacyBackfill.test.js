// Legacy backfill: a member who is paid up but has no "join" entry gets one.
// The amount must be this gym's own price on the day they joined, never another gym's numbers.
// Run with: npm run test:integration
const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startDb, stopDb, clearDb, makeUser, callController } = require('./setup');

let User, Settings, migration;

before(async () => {
  await startDb();
  User = require('../../models/User');
  Settings = require('../../models/Settings');
  migration = require('../../controllers/migrationController');
});
after(stopDb);
beforeEach(clearDb);

const legacyMember = async (fields) => {
  const user = await makeUser({ paymentStatus: 'confirmed', ...fields, originalJoinDate: fields.originalJoinDate || fields.startDate });
  // Old data: no history at all
  await User.collection.updateOne({ _id: user._id }, { $set: { membershipHistory: [] } });
  return user;
};

const joinOf = async (id) => (await User.findById(id).lean()).membershipHistory.find((h) => h.type === 'join');

describe('legacy backfill prices', () => {
  test('uses the gym’s current price when prices never changed', async () => {
    await Settings.create({ planPricing: { '1month': 999, '3month': 2700 } });
    const a = await legacyMember({ plan: '3month', startDate: new Date('2025-02-01') });
    const res = await callController(migration.backfillMembershipHistory, {});
    assert.equal(res.statusCode, 200);
    assert.equal((await joinOf(a._id)).amount, 2700);
  });

  test('uses the price that was active on the join day, from price history', async () => {
    await Settings.create({
      planPricing: { '1month': 1200 },
      priceHistory: [
        { changedAt: new Date('2025-06-01'), previousPrices: { '1month': 800 }, newPrices: { '1month': 1000 } },
        { changedAt: new Date('2025-10-01'), previousPrices: { '1month': 1000 }, newPrices: { '1month': 1200 } },
      ],
    });
    const early = await legacyMember({ plan: '1month', startDate: new Date('2025-03-10') });
    const mid = await legacyMember({ plan: '1month', startDate: new Date('2025-07-10') });
    const late = await legacyMember({ plan: '1month', startDate: new Date('2025-11-10') });
    await callController(migration.backfillMembershipHistory, {});
    assert.equal((await joinOf(early._id)).amount, 800);
    assert.equal((await joinOf(mid._id)).amount, 1000);
    assert.equal((await joinOf(late._id)).amount, 1200);
  });

  test('a plan this gym has no price for is skipped and named, not guessed', async () => {
    await Settings.create({ planPricing: { '1month': 900 } });
    const odd = await legacyMember({ plan: '6month', startDate: new Date('2025-03-10') });
    const res = await callController(migration.backfillMembershipHistory, {});
    assert.equal(await joinOf(odd._id), undefined);
    assert.equal(res.body.data.backfilled, 0);
    assert.deepEqual(res.body.data.noPrice.map((m) => m.plan), ['6month']);
  });
});

describe('records check wording', () => {
  test('messages are plain: plan names and readable dates, no internal codes', () => {
    const { checkMembership } = require('../../utils/membershipState');
    const issues = checkMembership({
      plan: '1month', paymentStatus: 'confirmed', endDate: new Date('2027-02-02T00:00:00+05:30'),
      membershipHistory: [{ type: 'renewal', plan: '3month', paymentStatus: 'confirmed', date: new Date('2026-11-04T00:00:00+05:30') }],
    });
    const text = issues.map((i) => i.message).join(' | ');
    assert.match(text, /1 Month/);
    assert.match(text, /3 Months/);
    assert.doesNotMatch(text, /3month|1month|GMT|Tue |Wed /);
  });
});

describe('legacy backfill safety', () => {
  test('a member who renewed but has no join record is left alone and counted, never given a join', async () => {
    await Settings.create({ planPricing: { '1month': 1000 } });
    const u = await makeUser({ paymentStatus: 'confirmed', plan: '1month', startDate: new Date('2026-11-01') });
    await User.collection.updateOne({ _id: u._id }, { $set: { membershipHistory: [{ _id: new (require('mongoose').Types.ObjectId)(), type: 'renewal', plan: '1month', duration: '1', amount: 1000, paymentStatus: 'confirmed', paymentMode: 'cash', date: new Date('2026-11-01') }] } });
    const res = await callController(migration.backfillMembershipHistory, {});
    assert.equal(await joinOf(u._id), undefined);
    assert.equal(res.body.data.backfilled, 0);
    assert.equal(res.body.data.renewedNoJoin.count, 1);
  });

  test('preview lists who and how much, and writes nothing', async () => {
    await Settings.create({ planPricing: { '3month': 2700 } });
    const a = await legacyMember({ plan: '3month', startDate: new Date('2025-02-01') });
    const res = await callController(migration.backfillMembershipHistory, { query: { preview: 'true' } });
    assert.equal(res.body.data.rows.length, 1);
    assert.equal(res.body.data.rows[0].amount, 2700);
    assert.equal(res.body.data.total, 2700);
    assert.equal(await joinOf(a._id), undefined);
  });

  test('day plans keep their length, and the join goes first in history', async () => {
    await Settings.create({ planPricing: { '15_days': 600 } });
    const a = await legacyMember({ plan: '15_days', startDate: new Date('2025-02-01') });
    await User.collection.updateOne({ _id: a._id }, { $push: { membershipHistory: { _id: new (require('mongoose').Types.ObjectId)(), type: 'renewal', plan: '15_days', duration: '15d', amount: 600, paymentStatus: 'pending', paymentMode: 'online', date: new Date() } } });
    await callController(migration.backfillMembershipHistory, {});
    const h = (await User.findById(a._id).lean()).membershipHistory;
    assert.equal(h[0].type, 'join');
    assert.equal(h[0].duration, '15d');
  });

  test('a price change on the join day itself counts as the price that day (India dates)', async () => {
    await Settings.create({
      planPricing: { '1month': 1100 },
      priceHistory: [{ changedAt: new Date('2025-05-10T14:00:00+05:30'), previousPrices: { '1month': 900 }, newPrices: { '1month': 1100 } }],
    });
    const a = await legacyMember({ plan: '1month', startDate: new Date('2025-05-10T00:00:00+05:30') });
    await callController(migration.backfillMembershipHistory, {});
    assert.equal((await joinOf(a._id)).amount, 1100);
  });
});
