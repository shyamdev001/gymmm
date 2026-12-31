import { hasPendingRenewal, type User } from '../types/user';
import { cleanIndianPhone, normalizePlanKey, revenueDate, toISTDateString } from './helpers';

/**
 * The dashboard's work for today: who to call (lapsed recently, ending this week) and
 * whose payment needs checking. Days are whole IST calendar days, like the rest of the app.
 */
export interface WorkItem { user: User; daysLeft: number }
export interface Worklist {
  /** Ending today up to 7 days ahead, soonest first. */
  endingSoon: WorkItem[];
  /** Ended in the last 30 days, most recent first. */
  lapsed: WorkItem[];
  /** Lapsed more than 30 days ago: counted, not listed. */
  olderLapsed: number;
  /** Unpaid joins and renewal requests waiting for staff. */
  toCheck: User[];
}

export const LAPSED_WINDOW_DAYS = 30;
export const ENDING_WINDOW_DAYS = 7;

const DAY_MS = 864e5;
const daysFrom = (todayYmd: string, endDate: string): number | null => {
  const end = new Date(endDate);
  if (Number.isNaN(end.getTime())) return null;
  return Math.round((Date.parse(toISTDateString(end)) - Date.parse(todayYmd)) / DAY_MS);
};

export const buildWorklist = (users: User[], todayYmd: string): Worklist => {
  const endingSoon: WorkItem[] = [];
  const lapsed: WorkItem[] = [];
  const toCheck: User[] = [];
  let olderLapsed = 0;
  for (const user of users) {
    if (user.isGuest) continue;
    if (user.paymentStatus === 'pending' || hasPendingRenewal(user)) {
      toCheck.push(user);
      continue;
    }
    if (user.isFrozen) continue;
    const daysLeft = daysFrom(todayYmd, user.endDate);
    if (daysLeft === null) continue;
    if (daysLeft >= 0 && daysLeft <= ENDING_WINDOW_DAYS) endingSoon.push({ user, daysLeft });
    else if (daysLeft < 0 && daysLeft >= -LAPSED_WINDOW_DAYS) lapsed.push({ user, daysLeft });
    else if (daysLeft < -LAPSED_WINDOW_DAYS) olderLapsed += 1;
  }
  endingSoon.sort((a, b) => a.daysLeft - b.daysLeft);
  lapsed.sort((a, b) => b.daysLeft - a.daysLeft);
  return { endingSoon, lapsed, olderLapsed, toCheck };
};

const istFormat = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', ...opts });
const dayMonth = (iso: string) => istFormat({ day: 'numeric', month: 'short' }).format(new Date(iso));

export const whenText = (daysLeft: number, endDate: string): string => {
  if (daysLeft === 0) return 'Ends today';
  if (daysLeft === 1) return 'Ends tomorrow';
  if (daysLeft > 1 && daysLeft < 7) return `Ends ${istFormat({ weekday: 'long' }).format(new Date(endDate))}`;
  if (daysLeft >= 7) return `Ends ${dayMonth(endDate)}`;
  if (daysLeft === -1) return 'Ended yesterday';
  return `Ended ${-daysLeft} days ago`;
};

export const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name.trim();

export const reminderText = (name: string, gymName: string, daysLeft: number, endDate: string): string =>
  daysLeft >= 0
    ? `Hi ${firstName(name)}, your membership at ${gymName} ends on ${dayMonth(endDate)}. Renew at the front desk or reply here to keep your place. – ${gymName}`
    : `Hi ${firstName(name)}, your membership at ${gymName} ended on ${dayMonth(endDate)}. Renew at the front desk or reply here and we will get you back in. – ${gymName}`;

/** The day strip runs 05:00 to 23:00 IST. */
export const STRIP_START_H = 5;
export const STRIP_END_H = 23;
export const STRIP_MINUTES = (STRIP_END_H - STRIP_START_H) * 60;

export interface ArrivalMark { id: string; name: string; minute: number; time: string }

/** Minutes since IST midnight (IST is a fixed UTC+5:30). */
export const istMinuteOfDay = (d: Date): number => ((Math.floor(d.getTime() / 60_000) + 330) % 1440 + 1440) % 1440;

export const clockText = (minuteOfDay: number): string => {
  const h = Math.floor(minuteOfDay / 60), m = minuteOfDay % 60;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};

export const arrivalMarks = (arrivals: Array<{ _id?: string; userName?: string; checkInTime?: string }>): ArrivalMark[] =>
  arrivals
    .flatMap((a, i) => {
      if (!a.checkInTime) return [];
      const t = new Date(a.checkInTime);
      if (Number.isNaN(t.getTime())) return [];
      const mod = istMinuteOfDay(t);
      const minute = mod - STRIP_START_H * 60;
      if (minute < 0 || minute >= STRIP_MINUTES) return [];
      return [{ id: a._id || `${a.checkInTime}|${i}`, name: a.userName || 'Member', minute, time: clockText(mod) }];
    })
    .sort((a, b) => a.minute - b.minute);

/** The same weekday averaged over recent weeks (GET /api/attendance/usual-day): counts per half hour */
export interface UsualDay { days: number; startHour: number; binMinutes: number; early: number; bins: number[] }

const USUAL_MIN_DAYS = 2;

/** A usable usual day, or null (unreadable, or laid out for a different strip) */
export const readUsualDay = (j: unknown): UsualDay | null => {
  const u = j as Partial<UsualDay> | null;
  if (!u || typeof u.days !== 'number' || u.startHour !== STRIP_START_H || typeof u.binMinutes !== 'number' || u.binMinutes <= 0
    || !Array.isArray(u.bins) || u.bins.some((v) => typeof v !== 'number')) return null;
  return { days: u.days, startHour: u.startHour, binMinutes: u.binMinutes, early: Number(u.early) || 0, bins: u.bins };
};

/** How many have usually arrived by a strip minute (0 = 5 am), counting part of the current half hour */
export const usualSoFar = (u: UsualDay, stripMinute: number): number => {
  const m = Math.max(0, Math.min(STRIP_MINUTES, stripMinute));
  let total = u.early;
  u.bins.forEach((v, i) => {
    const from = i * u.binMinutes;
    total += v * Math.max(0, Math.min(1, (m - from) / u.binMinutes));
  });
  return Math.round(total * 100) / 100;
};

/** The sentence under today's count, or null when there isn't enough history to call anything usual */
export const usualLine = (u: UsualDay | null, stripMinute: number, dayOver: boolean, beforeOpen = false): string | null => {
  // Before 5 am the early arrivals haven't all come yet, so "by this time" would overstate it
  if (!u || u.days < USUAL_MIN_DAYS || beforeOpen) return null;
  const n = Math.round(usualSoFar(u, dayOver ? STRIP_MINUTES : stripMinute));
  if (n < 1) return null;
  return dayOver ? `Usually about ${n} in a whole day.` : `Usually about ${n} by this time.`;
};

export const takenBetween = (
  entries: Array<{ amount?: number | string; paymentStatus?: string; date: string | Date; paidAt?: string | Date | null }>,
  fromYmd: string,
  toYmd: string,
): number =>
  entries.reduce((sum, e) => {
    if (e.paymentStatus !== 'confirmed') return sum;
    const when = revenueDate(e);
    if (Number.isNaN(when.getTime())) return sum;
    const day = toISTDateString(when);
    return day >= fromYmd && day <= toYmd ? sum + (Number(e.amount) || 0) : sum;
  }, 0);

/** WhatsApp chat link with a prefilled message, or null when the number isn't a 10-digit Indian mobile. */
export const waLink = (phone: string | undefined | null, text: string): string | null => {
  const d = cleanIndianPhone(phone);
  return d.length === 10 ? `https://wa.me/91${d}?text=${encodeURIComponent(text)}` : null;
};

/**
 * "Active" everywhere (dashboard, Reports): a member (not a walk-in guest, not deleted),
 * not frozen, whose plan hasn't ended (IST days; the end day itself still counts).
 * Unpaid members are still active here; the dashboard counts them as "unpaid" as well.
 */
export const isActiveMember = (u: User, todayYmd: string): boolean => {
  if (u.isGuest || (u as { isDeleted?: boolean }).isDeleted || u.isFrozen) return false;
  const d = daysFrom(todayYmd, u.endDate);
  return d !== null && d >= 0;
};

export interface BookCounts { members: number; active: number; frozen: number; lapsed: number; unpaid: number }

/**
 * The register at a glance, by the same rules as the call list: guests are left out,
 * days are IST, a frozen membership is neither active nor lapsed.
 */
export const bookCounts = (users: User[], todayYmd: string): BookCounts => {
  const c: BookCounts = { members: 0, active: 0, frozen: 0, lapsed: 0, unpaid: 0 };
  for (const u of users) {
    if (u.isGuest) continue;
    c.members += 1;
    if (u.paymentStatus === 'pending') c.unpaid += 1;
    if (u.isFrozen) { c.frozen += 1; continue; }
    if (isActiveMember(u, todayYmd)) { c.active += 1; continue; }
    if (daysFrom(todayYmd, u.endDate) !== null) c.lapsed += 1;
  }
  return c;
};

/** Members whose plan hasn't ended (guests left out) per plan, biggest first; matches the Members plan tabs. */
export const activeByPlan = (users: User[], todayYmd: string): { total: number; plans: Array<[string, number]> } => {
  const counts: Record<string, number> = {};
  let total = 0;
  for (const u of users) {
    if (u.isGuest) continue;
    const d = daysFrom(todayYmd, u.endDate);
    if (d === null || d < 0) continue;
    const plan = normalizePlanKey(u.plan) || u.plan || 'unknown';
    counts[plan] = (counts[plan] || 0) + 1;
    total += 1;
  }
  return { total, plans: Object.entries(counts).sort(([, a], [, b]) => b - a) };
};
