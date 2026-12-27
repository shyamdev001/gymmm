import { describe, expect, it } from 'vitest';
import { getPlanDays, planEndDateString } from './helpers';

// Mirrors the server's addPlanDurationToDate (utils/formatters.js): day plans add days,
// everything else adds calendar months, clamped to the month's last day.
describe('getPlanDays', () => {
  it('reads day plans in the server’s spellings', () => {
    expect(getPlanDays('15_days')).toBe(15);
    expect(getPlanDays('7 Days Plan')).toBe(7);
    expect(getPlanDays('30d')).toBe(30);
  });
  it('is null for month and year plans', () => {
    expect(getPlanDays('1month')).toBeNull();
    expect(getPlanDays('12months')).toBeNull();
    expect(getPlanDays('yearly')).toBeNull();
    expect(getPlanDays('')).toBeNull();
  });
});

describe('planEndDateString', () => {
  it('adds days for day plans', () => {
    expect(planEndDateString('2026-12-22', '15_days')).toBe('2027-01-06');
  });
  it('adds calendar months', () => {
    expect(planEndDateString('2026-12-22', '1month')).toBe('2027-01-22');
    expect(planEndDateString('2026-12-22', '3month')).toBe('2027-03-22');
    expect(planEndDateString('2025-12-24', '12months')).toBe('2026-12-24');
    expect(planEndDateString('2026-01-10', 'yearly')).toBe('2027-01-10');
  });
  it('clamps to the last day of a shorter month', () => {
    expect(planEndDateString('2026-01-31', '1month')).toBe('2026-02-28');
    expect(planEndDateString('2027-12-31', '2month')).toBe('2028-02-29');
  });
  it('falls back to one month for an unknown plan, like the server', () => {
    expect(planEndDateString('2026-12-22', 'mystery')).toBe('2027-01-22');
  });
  it('is empty for a missing or bad start', () => {
    expect(planEndDateString('', '1month')).toBe('');
    expect(planEndDateString('not-a-date', '1month')).toBe('');
  });
});
