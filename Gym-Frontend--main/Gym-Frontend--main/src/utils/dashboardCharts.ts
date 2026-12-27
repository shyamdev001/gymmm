import type { User } from '../types/user';
import { revenueDate, toISTDateString } from './helpers';

/**
 * Figures behind the dashboard charts. Same rules as the rest of the dashboard:
 * whole IST days, guests left out, money counted on the day it was paid and only once confirmed.
 */

type Entry = { type?: string; amount?: number | string; paymentStatus?: string; paymentMode?: string; date: string | Date; paidAt?: string | Date | null; userId?: string };

const DAY_MS = 864e5;
/** IST date `n` days after a YYYY-MM-DD date (n may be negative). */
const shiftDay = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dayLabel = (ymd: string) => `${Number(ymd.slice(8, 10))} ${MONTHS[Number(ymd.slice(5, 7)) - 1]}`;
const istDay = (d: string | Date) => {
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? null : toISTDateString(t);
};
const daysFrom = (todayYmd: string, endDate: string): number | null => {
  const day = istDay(endDate);
  return day === null ? null : Math.round((Date.parse(day) - Date.parse(todayYmd)) / DAY_MS);
};
const DROPPED = new Set(['failed', 'rejected', 'cancelled', 'refunded']);

export interface DayAmount { date: string; label: string; amount: number }

export const dailyTakings = (entries: Entry[], todayYmd: string, days = 30): DayAmount[] => {
  const rows = Array.from({ length: days }, (_, i) => {
    const date = shiftDay(todayYmd, i - days + 1);
    return { date, label: dayLabel(date), amount: 0 };
  });
  const index = new Map(rows.map((r, i) => [r.date, i]));
  for (const e of entries) {
    if (e.paymentStatus !== 'confirmed') continue;
    const day = istDay(revenueDate(e));
    const i = day === null ? undefined : index.get(day);
    if (i !== undefined) rows[i].amount += Number(e.amount) || 0;
  }
  return rows;
};

const METHOD_NAMES: Record<string, string> = {
  cash: 'Cash', upi: 'UPI', card: 'Card', online: 'Online', razorpay: 'Online', cheque: 'Cheque',
  bank: 'Bank transfer', bank_transfer: 'Bank transfer', 'bank transfer': 'Bank transfer', neft: 'Bank transfer',
};
const methodName = (raw?: string) => {
  const k = (raw || '').trim().toLowerCase();
  if (!k) return 'Other';
  return METHOD_NAMES[k] || k.charAt(0).toUpperCase() + k.slice(1);
};

export const methodSplit = (entries: Entry[], fromYmd: string, toYmd: string): Array<{ method: string; amount: number }> => {
  const sums = new Map<string, number>();
  for (const e of entries) {
    if (e.paymentStatus !== 'confirmed') continue;
    const day = istDay(revenueDate(e));
    if (day === null || day < fromYmd || day > toYmd) continue;
    const m = methodName(e.paymentMode);
    sums.set(m, (sums.get(m) || 0) + (Number(e.amount) || 0));
  }
  return [...sums].map(([method, amount]) => ({ method, amount })).filter((r) => r.amount > 0).sort((a, b) => b.amount - a.amount);
};

export type MixKey = 'active' | 'ending' | 'unpaid' | 'frozen' | 'lapsed';
export interface MixRow { key: MixKey; label: string; count: number }

/** Every member (guests left out) in one group: unpaid first, then frozen, then by days left. */
export const memberMix = (users: User[], todayYmd: string): MixRow[] => {
  const c: Record<MixKey, number> = { active: 0, ending: 0, unpaid: 0, frozen: 0, lapsed: 0 };
  for (const u of users) {
    if (u.isGuest) continue;
    if (u.paymentStatus === 'pending') { c.unpaid += 1; continue; }
    if (u.isFrozen) { c.frozen += 1; continue; }
    const d = daysFrom(todayYmd, u.endDate);
    if (d === null) continue;
    if (d < 0) c.lapsed += 1;
    else if (d <= 7) c.ending += 1;
    else c.active += 1;
  }
  return [
    { key: 'active', label: 'Active', count: c.active },
    { key: 'ending', label: 'Ending this week', count: c.ending },
    { key: 'unpaid', label: 'Payment due', count: c.unpaid },
    { key: 'frozen', label: 'Frozen', count: c.frozen },
    { key: 'lapsed', label: 'Lapsed', count: c.lapsed },
  ];
};

export interface MonthJoins { month: string; label: string; joins: number; renewals: number }

/** Joins and renewals per IST month (by the day they were recorded), last `months` months, oldest first. */
export const monthlyJoins = (entries: Entry[], todayYmd: string, months = 6): MonthJoins[] => {
  const [y, m] = todayYmd.split('-').map(Number);
  const rows: MonthJoins[] = Array.from({ length: months }, (_, i) => {
    const k = y * 12 + (m - 1) - (months - 1 - i);
    const yy = Math.floor(k / 12), mm = k % 12;
    return { month: `${yy}-${String(mm + 1).padStart(2, '0')}`, label: MONTHS[mm], joins: 0, renewals: 0 };
  });
  const index = new Map(rows.map((r, i) => [r.month, i]));
  for (const e of entries) {
    if (DROPPED.has(String(e.paymentStatus))) continue;
    const day = istDay(e.date);
    const i = day === null ? undefined : index.get(day.slice(0, 7));
    if (i === undefined) continue;
    if (e.type === 'renewal') rows[i].renewals += 1;
    else if (e.type === 'join') rows[i].joins += 1;
  }
  return rows;
};

export interface DayCount { date: string; label: string; count: number }

/** Memberships ending on each of the next `days` days, today first; frozen and guests left out. */
export const renewalsDue = (users: User[], todayYmd: string, days = 14): DayCount[] => {
  const rows = Array.from({ length: days }, (_, i) => {
    const date = shiftDay(todayYmd, i);
    return { date, label: dayLabel(date), count: 0 };
  });
  for (const u of users) {
    if (u.isGuest || u.isFrozen) continue;
    const d = daysFrom(todayYmd, u.endDate);
    if (d !== null && d >= 0 && d < days) rows[d].count += 1;
  }
  return rows;
};

/** Last `windowDays` days: members who renewed vs members whose plan ended and who haven't renewed. */
export const renewalOutcome = (users: User[], entries: Entry[], todayYmd: string, windowDays = 30) => {
  const from = shiftDay(todayYmd, -windowDays);
  const renewedIds = new Set<string>();
  for (const e of entries) {
    if (e.type !== 'renewal' || DROPPED.has(String(e.paymentStatus))) continue;
    const day = istDay(e.date);
    if (day !== null && day >= from && day <= todayYmd) renewedIds.add(String(e.userId));
  }
  let lapsed = 0;
  for (const u of users) {
    if (u.isGuest || u.isFrozen) continue;
    const d = daysFrom(todayYmd, u.endDate);
    if (d !== null && d < 0 && d >= -windowDays) lapsed += 1;
  }
  const renewed = renewedIds.size;
  const total = renewed + lapsed;
  return { renewed, lapsed, rate: total ? Math.round((renewed / total) * 100) : null };
};
