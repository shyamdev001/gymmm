// An expense must cost something: zero or negative amounts would quietly inflate profit.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Expense = require('../../models/Expense');

const base = { title: 'Electricity', category: 'Utilities', date: new Date('2026-03-01'), paymentMethod: 'Cash' };

test('zero and negative amounts are refused', () => {
  assert.ok(new Expense({ ...base, amount: 0 }).validateSync()?.errors.amount);
  assert.ok(new Expense({ ...base, amount: -500 }).validateSync()?.errors.amount);
});

test('a normal amount, with paise, is fine', () => {
  assert.equal(new Expense({ ...base, amount: 2400.5 }).validateSync()?.errors?.amount, undefined);
});
