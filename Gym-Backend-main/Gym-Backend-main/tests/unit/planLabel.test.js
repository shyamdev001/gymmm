const test = require('node:test');
const assert = require('node:assert/strict');
const { getPlanDisplayName } = require('../../utils/formatters');

// Receipts, emails and the member app print this label, so keys added from the
// admin price screen ("4_months", "2_years", "15_days") must read as words.
test('standard keys keep their names', () => {
  assert.equal(getPlanDisplayName('1month'), '1 Month');
  assert.equal(getPlanDisplayName('3month'), '3 Months');
  assert.equal(getPlanDisplayName('yearly'), '1 Year');
});

test('day plans read in days', () => {
  assert.equal(getPlanDisplayName('15_days'), '15 Days');
  assert.equal(getPlanDisplayName('1_day'), '1 Day');
});

test('month and year plans read from their length', () => {
  assert.equal(getPlanDisplayName('4_months'), '4 Months');
  assert.equal(getPlanDisplayName('4month'), '4 Months');
  assert.equal(getPlanDisplayName('18month'), '18 Months');
  assert.equal(getPlanDisplayName('2_years'), '2 Years');
  assert.equal(getPlanDisplayName('2year'), '2 Years');
  assert.equal(getPlanDisplayName('24months'), '2 Years');
});

test('unreadable names fall back to tidy words', () => {
  assert.equal(getPlanDisplayName('gold_plan'), 'Gold plan');
  assert.equal(getPlanDisplayName(''), 'Membership Plan');
});
