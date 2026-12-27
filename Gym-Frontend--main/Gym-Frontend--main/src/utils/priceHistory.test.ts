import { describe, expect, it } from 'vitest';
import { describeChange, pricesOn, sortedHistory } from './priceHistory';
import type { PriceHistoryEntry } from './apiClient';

const entry = (changedAt: string, previousPrices: Record<string, number>, newPrices: Record<string, number>, changes: PriceHistoryEntry['changes']): PriceHistoryEntry =>
  ({ changedAt, previousPrices, newPrices, changes });

// 1 Mar: 1month 1500 → 1600, 15_days added. 10 Jun: 3month removed.
const history = [
  entry('2026-06-10T06:00:00.000Z', { '1month': 1600, '3month': 3500, '15_days': 500 }, { '1month': 1600, '15_days': 500 }, [{ plan: '3month', from: 3500, to: null }]),
  entry('2026-03-01T04:30:00.000Z', { '1month': 1500, '3month': 3500 }, { '1month': 1600, '3month': 3500, '15_days': 500 }, [
    { plan: '1month', from: 1500, to: 1600 },
    { plan: '15_days', from: 0, to: 500 },
  ]),
];

describe('describeChange', () => {
  it('reads a plan that was not there before as added, not a rise from ₹0', () => {
    expect(describeChange({ plan: '15_days', from: 0, to: 500 }, { '1month': 1500 })).toEqual({ kind: 'added', to: 500 });
  });
  it('reads a removed plan', () => {
    expect(describeChange({ plan: '3month', from: 3500, to: null }, { '3month': 3500 })).toEqual({ kind: 'removed', from: 3500 });
  });
  it('gives the difference and percentage for a rise or a cut', () => {
    expect(describeChange({ plan: '1month', from: 1500, to: 1600 }, { '1month': 1500 })).toEqual({ kind: 'raised', from: 1500, to: 1600, diff: 100, pct: 7 });
    expect(describeChange({ plan: '1month', from: 2000, to: 1500 }, { '1month': 2000 })).toEqual({ kind: 'lowered', from: 2000, to: 1500, diff: -500, pct: -25 });
  });
  it('treats an entry without a snapshot of earlier prices by its numbers', () => {
    expect(describeChange({ plan: 'x', from: 0, to: 900 }, undefined).kind).toBe('added');
    expect(describeChange({ plan: '1month', from: 1500, to: 1600 }, undefined).kind).toBe('raised');
  });
});

describe('sortedHistory', () => {
  it('puts the newest first and drops entries with unreadable dates', () => {
    const out = sortedHistory([...history].reverse().concat([entry('not a date', {}, {}, [])]));
    expect(out.map((e) => e.changedAt)).toEqual(['2026-06-10T06:00:00.000Z', '2026-03-01T04:30:00.000Z']);
  });
});

describe('pricesOn (a date in India)', () => {
  const current = { '1month': 1600, '15_days': 500 };
  const TODAY = '2026-12-22';
  it('before any change, gives the prices from before the first change', () => {
    expect(pricesOn(history, '2026-02-28', current, TODAY)).toEqual({
      periods: [{ from: null, prices: { '1month': 1500, '3month': 3500 }, partial: false }], unlogged: false,
    });
  });
  it('on a change day, gives the prices before and after the change with its time', () => {
    expect(pricesOn(history, '2026-03-01', current, TODAY).periods).toEqual([
      { from: null, prices: { '1month': 1500, '3month': 3500 }, partial: false },
      { from: '2026-03-01T04:30:00.000Z', prices: { '1month': 1600, '3month': 3500, '15_days': 500 }, partial: false },
    ]);
  });
  it('between changes, gives the last change before the date', () => {
    expect(pricesOn(history, '2026-05-15', current, TODAY).periods).toEqual([
      { from: null, prices: { '1month': 1600, '3month': 3500, '15_days': 500 }, partial: false },
    ]);
  });
  it('for today, gives the prices on sale now', () => {
    const live = { '1month': 1700 };
    expect(pricesOn(history, TODAY, live, TODAY).periods).toEqual([{ from: null, prices: live, partial: false }]);
  });
  it('with no history, gives today’s prices and says nothing was logged', () => {
    expect(pricesOn([], '2025-01-01', current, TODAY)).toEqual({ periods: [{ from: null, prices: current, partial: false }], unlogged: true });
  });
  it('counts a change made late at night in India on that Indian date', () => {
    // 20:00 UTC on 4 Apr is 01:30 on 5 Apr in India
    const late = [entry('2026-04-04T20:00:00.000Z', { a: 100 }, { a: 200 }, [{ plan: 'a', from: 100, to: 200 }])];
    expect(pricesOn(late, '2026-04-04', {}, TODAY).periods).toEqual([{ from: null, prices: { a: 100 }, partial: false }]);
    expect(pricesOn(late, '2026-04-06', {}, TODAY).periods).toEqual([{ from: null, prices: { a: 200 }, partial: false }]);
  });
  it('rebuilds from the changes when an entry has no price snapshots, and says it is partial', () => {
    const bare = [{ changedAt: '2026-04-01T06:00:00.000Z', changes: [{ plan: 'a', from: 100, to: 200 }, { plan: 'b', from: 0, to: 50 }] }] as unknown as PriceHistoryEntry[];
    expect(pricesOn(bare, '2026-03-01', {}, TODAY).periods).toEqual([{ from: null, prices: { a: 100 }, partial: true }]);
    expect(pricesOn(bare, '2026-04-05', {}, TODAY).periods).toEqual([{ from: null, prices: { a: 200, b: 50 }, partial: true }]);
  });
});

describe('sortedHistory ties', () => {
  it('puts the later-logged of two entries with the same time first', () => {
    const t = '2026-04-01T06:00:00.000Z';
    const out = sortedHistory([entry(t, {}, { a: 1 }, []), entry(t, {}, { a: 2 }, [])]);
    expect(out[0].newPrices).toEqual({ a: 2 });
  });
});
