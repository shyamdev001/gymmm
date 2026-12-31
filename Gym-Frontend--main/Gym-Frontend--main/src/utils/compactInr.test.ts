import { describe, expect, test } from 'vitest';
import { compactINR, niceTicks } from './compactInr';
import { freezeReasonText } from './freezeReason';

describe('compactINR: short rupee labels for chart axes', () => {
  test('keeps up to two decimals instead of rounding to whole thousands', () => {
    expect(compactINR(1350)).toBe('₹1.35k');
    expect(compactINR(1800)).toBe('₹1.8k');
    expect(compactINR(1000)).toBe('₹1k');
    expect(compactINR(12500)).toBe('₹12.5k');
  });

  test('small amounts stay as they are', () => {
    expect(compactINR(0)).toBe('₹0');
    expect(compactINR(950)).toBe('₹950');
  });

  test('uses lakh and crore, not million', () => {
    expect(compactINR(100000)).toBe('₹1L');
    expect(compactINR(125000)).toBe('₹1.25L');
    expect(compactINR(2500000)).toBe('₹25L');
    expect(compactINR(25000000)).toBe('₹2.5Cr');
  });
});

describe('niceTicks: round axis steps', () => {
  test('1,800 at most gives steps of 500 up to 2,000', () => {
    expect(niceTicks(1800)).toEqual([0, 500, 1000, 1500, 2000]);
  });

  test('1,350 at most gives steps of 500 (never 1.35k gaps)', () => {
    expect(niceTicks(1350)).toEqual([0, 500, 1000, 1500]);
  });

  test('the top tick always covers the largest value', () => {
    for (const max of [7, 99, 4200, 87000, 340000]) {
      const t = niceTicks(max);
      expect(t[0]).toBe(0);
      expect(t[t.length - 1]).toBeGreaterThanOrEqual(max);
      expect(t.length).toBeLessThanOrEqual(6);
    }
  });

  test('nothing to show: a single zero tick', () => {
    expect(niceTicks(0)).toEqual([0]);
  });
});

describe('freezeReasonText', () => {
  test('hides reasons the panel used to store by itself', () => {
    expect(freezeReasonText('Admin paused via member page')).toBeNull();
    expect(freezeReasonText('Admin paused via dashboard')).toBeNull();
    expect(freezeReasonText('')).toBeNull();
  });

  test('keeps a real reason', () => {
    expect(freezeReasonText('Travelling for work')).toBe('Travelling for work');
  });
});
