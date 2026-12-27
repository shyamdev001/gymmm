// Member import: the check (dry run) shows the amount each member will be recorded as having paid,
// and says when that amount is the plan price because the file had none.
const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startDb, stopDb, clearDb, callController } = require('./setup');

let Settings, User, imp;
before(async () => {
  await startDb();
  Settings = require('../../models/Settings');
  User = require('../../models/User');
  imp = require('../../controllers/importController');
});
after(stopDb);
beforeEach(clearDb);

describe('import check', () => {
  test('each ready row carries its amount and whether it came from the plan price', async () => {
    await Settings.create({ planPricing: { '1month': 999, '3month': 2700 } });
    const res = await callController(imp.bulkImportMembers, { body: { dryRun: true, rows: [
      { name: 'Asha Rao', phone: '9800000001', plan: '3month', amount: '2,500' },
      { name: 'Vikram Das', phone: '9800000002', plan: '1 Month' },
    ] } });
    assert.equal(res.statusCode, 200);
    const [a, b] = res.body.results;
    assert.equal(a.amount, 2500); assert.equal(a.amountFromPlan, false);
    assert.equal(b.amount, 999); assert.equal(b.amountFromPlan, true);
    assert.equal(b.paymentStatus, 'confirmed');
    assert.equal(await User.countDocuments(), 0);
  });
});

describe('import save', () => {
  test('saves the ready rows with their amounts, skips duplicates inside the file', async () => {
    await Settings.create({ planPricing: { '1month': 999, '3month': 2700 } });
    const res = await callController(imp.bulkImportMembers, { body: { rows: [
      { name: 'Asha Rao', phone: '9800000001', plan: '3 months', startDate: '01/11/2026', amount: '2500' },
      { name: 'Asha Again', phone: '98000 00001', plan: '1month' },
    ] } });
    assert.equal(res.body.summary.created, 1);
    assert.equal(res.body.results[1].status, 'error');
    const asha = await User.findOne({ phone: '9800000001' }).lean();
    assert.equal(asha.plan, '3month');
    assert.equal(asha.membershipHistory[0].amount, 2500);
  });
});

describe('import rows that must not slip through', () => {
  test('a start date that can’t be read is an error, not today', async () => {
    await Settings.create({ planPricing: { '1month': 999 } });
    const res = await callController(imp.bulkImportMembers, { body: { dryRun: true, rows: [{ name: 'A', phone: '9800000003', plan: '1month', startDate: '3/15/26' }] } });
    assert.equal(res.body.results[0].status, 'error');
    assert.match(res.body.results[0].errors.join(), /start date/i);
  });

  test('a phone-only member already in the gym is caught by the check, not at save', async () => {
    await Settings.create({ planPricing: { '1month': 999 } });
    await callController(imp.bulkImportMembers, { body: { rows: [{ name: 'A', phone: '9800000004', plan: '1month' }] } });
    await User.collection.updateOne({ phone: '9800000004' }, { $unset: { phone: '' } });
    const res = await callController(imp.bulkImportMembers, { body: { dryRun: true, rows: [{ name: 'A', phone: '9800000004', plan: '1month' }] } });
    assert.equal(res.body.results[0].status, 'error');
  });

  test('rows sent in parts keep their numbers', async () => {
    await Settings.create({ planPricing: { '1month': 999 } });
    const res = await callController(imp.bulkImportMembers, { body: { dryRun: true, rowOffset: 100, rows: [{ name: '', plan: '1month' }] } });
    assert.equal(res.body.results[0].row, 101);
  });
});
