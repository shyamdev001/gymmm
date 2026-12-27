import type { PriceHistoryEntry } from './apiClient';

export type ChangeView =
  | { kind: 'added'; to: number }
  | { kind: 'removed'; from: number }
  | { kind: 'raised' | 'lowered' | 'same'; from: number; to: number; diff: number; pct: number };

/**
 * What one logged change means. The server records a new plan as "from 0", so a plan
 * missing from the earlier snapshot is "added", never a rise from ₹0.
 */
export const describeChange = (
  c: PriceHistoryEntry['changes'][number],
  previousPrices: Record<string, number> | undefined,
): ChangeView => {
  if (c.to === null || c.to === undefined) return { kind: 'removed', from: Number(c.from) };
  const to = Number(c.to);
  const wasThere = previousPrices ? previousPrices[c.plan] !== undefined : Number(c.from) > 0;
  if (!wasThere || !(Number(c.from) > 0)) return { kind: 'added', to };
  const from = Number(c.from);
  const diff = to - from;
  return { kind: diff > 0 ? 'raised' : diff < 0 ? 'lowered' : 'same', from, to, diff, pct: Math.round((diff / from) * 100) };
};

const time = (e: PriceHistoryEntry) => new Date(e.changedAt).getTime();

/**
 * Newest first; entries with an unreadable date are left out rather than sorted at random.
 * The log is appended in order, so reversing first keeps the later of two equal times on top.
 */
export const sortedHistory = (history: PriceHistoryEntry[]): PriceHistoryEntry[] =>
  [...history].reverse().filter((e) => Number.isFinite(time(e))).sort((a, b) => time(b) - time(a));

type Snapshot = { prices: Record<string, number>; partial: boolean };
const has = (m?: Record<string, number>) => Boolean(m && Object.keys(m).length);

/** Prices on sale right after a change. Older entries may lack the snapshot: rebuild what the changes say. */
const after = (e: PriceHistoryEntry): Snapshot => has(e.newPrices)
  ? { prices: { ...e.newPrices }, partial: false }
  : { prices: Object.fromEntries(e.changes.filter((c) => c.to !== null && c.to !== undefined).map((c) => [c.plan, Number(c.to)])), partial: true };

/** Prices on sale right before a change. */
const before = (e: PriceHistoryEntry): Snapshot => has(e.previousPrices)
  ? { prices: { ...e.previousPrices }, partial: false }
  : { prices: Object.fromEntries(e.changes.filter((c) => Number(c.from) > 0).map((c) => [c.plan, Number(c.from)])), partial: true };

export interface PricePeriod extends Snapshot {
  /** When these prices started that day (a change's time), or null for "from the start of the day" */
  from: string | null;
}

/**
 * The list prices in force during an Indian calendar day (YYYY-MM-DD): the prices the day
 * opened with, then one period per change made that day. `today` (YYYY-MM-DD, India) uses the
 * prices on sale now for its latest period. `unlogged` means no change was ever recorded, so
 * the prices shown are only today's.
 */
export const pricesOn = (
  history: PriceHistoryEntry[],
  ymd: string,
  current: Record<string, number>,
  today: string,
): { periods: PricePeriod[]; unlogged: boolean } => {
  const startOfDay = new Date(`${ymd}T00:00:00.000+05:30`).getTime();
  const endOfDay = new Date(`${ymd}T23:59:59.999+05:30`).getTime();
  const oldestFirst = [...sortedHistory(history)].reverse();
  if (oldestFirst.length === 0) return { periods: [{ from: null, prices: { ...current }, partial: false }], unlogged: true };

  const lastBefore = [...oldestFirst].reverse().find((e) => time(e) < startOfDay);
  const opening: PricePeriod = { from: null, ...(lastBefore ? after(lastBefore) : before(oldestFirst[0])) };
  const sameDay: PricePeriod[] = oldestFirst
    .filter((e) => time(e) >= startOfDay && time(e) <= endOfDay)
    .map((e) => ({ from: e.changedAt, ...after(e) }));
  const periods = [opening, ...sameDay];
  if (ymd === today) periods[periods.length - 1] = { ...periods[periods.length - 1], prices: { ...current }, partial: false };
  return { periods, unlogged: false };
};
