// Which payment a receipt (PDF, Verify Receipt) shows: the latest PAID one, by when it was paid.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { latestPaidEntry, paidOn } = require('../../utils/membershipState');

const e = (over) => ({ type: 'renewal', amount: 1000, plan: '1month', paymentStatus: 'confirmed', date: '2026-01-01T00:00:00Z', ...over });

test('an unpaid renewal is never the receipt payment', () => {
  const join = e({ type: 'join', amount: 2700 });
  const pending = e({ amount: 1200, paymentStatus: 'pending', date: '2026-03-01T00:00:00Z' });
  assert.equal(latestPaidEntry([join, pending]), join);
});

test('an advance renewal paid today counts by its paid time, and prints that day, not its start day', () => {
  const advance = e({ amount: 900, date: '2027-02-01T00:00:00Z', paidAt: '2026-12-20T05:00:00Z' });
  const older = e({ amount: 800, date: '2026-12-25T00:00:00Z', paidAt: '2026-12-24T00:00:00Z' });
  assert.equal(latestPaidEntry([advance, older]), older);
  assert.equal(paidOn(advance).toISOString(), '2026-12-20T05:00:00.000Z');
  assert.equal(paidOn(e({})).toISOString(), '2026-01-01T00:00:00.000Z');
});

test('on a tie the later entry in history wins; nothing paid gives null', () => {
  const a = e({ amount: 1 });
  const b = e({ amount: 2 });
  assert.equal(latestPaidEntry([a, b]), b);
  assert.equal(latestPaidEntry([e({ paymentStatus: 'pending' })]), null);
  assert.equal(latestPaidEntry(undefined), null);
});
