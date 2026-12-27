import { describe, expect, it } from 'vitest';
import { comparePlanKeys, getPlanDays, getPlanLabel, getPlanMonths, parseRupees, planKeyFor, planLengthDays } from './helpers';

describe('planKeyFor', () => {
  it('builds keys the server can read the length of', () => {
    expect(planKeyFor(15, 'days')).toBe('15_days');
    expect(getPlanDays(planKeyFor(15, 'days'))).toBe(15);
    expect(planKeyFor(4, 'months')).toBe('4_months');
    expect(getPlanMonths(planKeyFor(4, 'months'))).toBe(4);
    expect(planKeyFor(2, 'years')).toBe('2_years');
    expect(getPlanMonths(planKeyFor(2, 'years'))).toBe(24);
  });
  it('uses the long-standing keys for the standard plans', () => {
    expect(planKeyFor(1, 'months')).toBe('1month');
    expect(planKeyFor(12, 'months')).toBe('yearly');
    expect(planKeyFor(1, 'years')).toBe('yearly');
  });
});

describe('planLengthDays', () => {
  it('measures day, month and year plans on one scale', () => {
    expect(planLengthDays('15_days')).toBe(15);
    expect(planLengthDays('1month')).toBe(30);
    expect(planLengthDays('yearly')).toBe(360);
    expect(planLengthDays('gold')).toBeNull();
  });
});

describe('plan labels and order', () => {
  it('labels day plans in days', () => {
    expect(getPlanLabel('15_days')).toBe('15 Days');
    expect(getPlanLabel('1_day')).toBe('1 Day');
  });
  it('sorts day plans before month plans, unknown plans last', () => {
    expect(['yearly', 'gold', '1month', '15_days'].sort(comparePlanKeys)).toEqual(['15_days', '1month', 'yearly', 'gold']);
  });
});

describe('planKeyFor names', () => {
  it('keeps the standard keys for 1, 2, 3 and 6 months', () => {
    expect(planKeyFor(3, 'months')).toBe('3month');
    expect(planKeyFor(6, 'months')).toBe('6month');
    expect(planKeyFor(24, 'months')).toBe('2_years');
  });
});

describe('parseRupees', () => {
  it('reads plain and grouped rupees', () => {
    expect(parseRupees('1500')).toBe(1500);
    expect(parseRupees('1,500')).toBe(1500);
    expect(parseRupees('1,00,000')).toBe(100000);
    expect(parseRupees('₹ 1 500')).toBe(1500);
    expect(parseRupees(' 2500 ')).toBe(2500);
  });
  it('refuses badly grouped numbers instead of guessing', () => {
    expect(parseRupees('1,5')).toBeNaN();
    expect(parseRupees('1 5')).toBeNaN();
    expect(parseRupees('15,00')).toBeNaN();
  });
  it('refuses empty and non-numbers', () => {
    expect(parseRupees('')).toBeNaN();
    expect(parseRupees('.')).toBeNaN();
    expect(parseRupees(',')).toBeNaN();
    expect(parseRupees('₹')).toBeNaN();
  });
  it('keeps decimals so they can be flagged', () => {
    expect(parseRupees('1500.50')).toBe(1500.5);
  });
});
