/**
 * Pure helpers for the public website: opening hours (open now, today), plan prices
 * (per month, savings, best value) and contact links. Everything is worked out from what
 * the gym saved in Settings; nothing is guessed when the data is missing or unreadable.
 */

/* ───────────────────────── Opening hours ───────────────────────── */

export interface TimeRange { open: number; close: number } // minutes from midnight; close may pass 1440
export interface DayRow { day: number; name: string; short: string; text: string; ranges: TimeRange[]; isToday: boolean }
export interface OpenStatus { open: boolean; label: string; detail: string }
export interface GymHours {
  /** One row per weekday (Monday first), only when the days and times could be read */
  week: DayRow[] | null;
  /** Short line such as "Mon – Sat · 6:00 am – 11:00 am, 4:00 pm – 9:00 pm" */
  summary: string | null;
  /** Open now / Closed, only when it can be worked out */
  status: OpenStatus | null;
  /** Today's hours ("6:00 am – 9:00 pm" or "Closed"), when known */
  today: string | null;
  daysText: string;
  timesText: string;
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_KEYS: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

const dayOf = (word: string): number | null => {
  const k = word.trim().toLowerCase().slice(0, 3);
  return k in DAY_KEYS ? DAY_KEYS[k] : null;
};

const spanDays = (a: number, b: number): number[] => {
  const out: number[] = [];
  for (let d = a; ; d = (d + 1) % 7) { out.push(d); if (d === b || out.length > 7) break; }
  return out;
};

/** "Mon – Sat", "Monday to Friday, Sunday", "Daily", "All days except Sunday" → weekday numbers. */
export function parseDays(raw: string | null | undefined): Set<number> | null {
  const s = String(raw ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const all = /\b(daily|every ?day|all (days|week)|7 days|seven days|open all week)\b/.test(s);
  // "Sunday closed" names the day before the word; "closed on Sunday" / "except Sunday" after it
  const closedBefore: string[] = [];
  const cleaned = s.replace(/((?:sun|mon|tue|wed|thu|fri|sat)[a-z]*)\s*[:\-–]?\s*(?:closed|off|holiday)\b/g, (_m, d: string) => { closedBefore.push(d); return ' '; });
  const [keep, dropAfter = ''] = cleaned.split(/\b(?:except|closed(?: on)?|but not|not on|off on)\b/);
  const drop = `${dropAfter} ${closedBefore.join(' ')}`;
  const result = new Set<number>(all ? [0, 1, 2, 3, 4, 5, 6] : []);
  const WORD = '(sun|mon|tue|wed|thu|fri|sat)[a-z]*';
  const read = (part: string, into: (d: number) => void) => {
    const rangeRe = new RegExp(`${WORD}\\s*(?:-|–|—|to|till|through)\\s*${WORD}`, 'g');
    let rest = part;
    let m: RegExpExecArray | null;
    while ((m = rangeRe.exec(part))) {
      const a = dayOf(m[1]); const b = dayOf(m[2]);
      if (a !== null && b !== null) spanDays(a, b).forEach(into);
      rest = rest.replace(m[0], ' ');
    }
    const single = new RegExp(WORD, 'g');
    while ((m = single.exec(rest))) { const d = dayOf(m[1]); if (d !== null) into(d); }
  };
  if (!all) read(keep, (d) => result.add(d));
  read(drop, (d) => result.delete(d));
  return result.size ? result : null;
}

const TIME = '(\\d{1,2})(?:[:.](\\d{2}))?\\s*(a\\.?\\s?m\\.?|p\\.?\\s?m\\.?)?';
const RANGE_RE = new RegExp(`${TIME}\\s*(?:-|–|—|to|till)\\s*${TIME}`, 'gi');

const toMinutes = (h: number, m: number, mer: string | undefined): number => {
  if (!mer) return h * 60 + m;
  const pm = mer.toLowerCase().startsWith('p');
  const hh = (h % 12) + (pm ? 12 : 0);
  return hh * 60 + m;
};

/** "6 – 11 AM", "4:30pm-9pm", "05:00 - 22:00" → time ranges. Null when nothing could be read. */
export function parseTimes(raw: string | null | undefined): TimeRange[] | null {
  const s = String(raw ?? '');
  if (!s.trim()) return null;
  const out: TimeRange[] = [];
  let m: RegExpExecArray | null;
  RANGE_RE.lastIndex = 0;
  while ((m = RANGE_RE.exec(s))) {
    const h1 = Number(m[1]); const m1 = Number(m[2] || 0); const h2 = Number(m[4]); const m2 = Number(m[5] || 0);
    if (h1 > 24 || h2 > 24 || m1 > 59 || m2 > 59) continue;
    const endMer = m[6]; let startMer = m[3];
    let close = toMinutes(h2, m2, endMer);
    let open = toMinutes(h1, m1, startMer || endMer);
    if (!startMer && endMer && open >= close) { startMer = 'am'; open = toMinutes(h1, m1, startMer); }
    if (!startMer && !endMer && (h1 > 12 || h2 > 12) === false && h2 < h1) close += 12 * 60; // "6 - 9" with no am/pm
    if (close <= open) close += 24 * 60; // runs past midnight
    out.push({ open, close });
  }
  return out.length ? out : null;
}

export const formatClock = (mins: number): string => {
  const t = ((mins % 1440) + 1440) % 1440;
  const h = Math.floor(t / 60); const m = t % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};
const formatRange = (r: TimeRange) => `${formatClock(r.open)} – ${formatClock(r.close)}`;

export interface HoursInput {
  footer?: { openingHours?: { days?: string; morningHours?: string; eveningHours?: string } };
  businessHours?: string;
}

export function readGymHours(info: HoursInput | null | undefined, now: Date = new Date()): GymHours {
  const oh = info?.footer?.openingHours || {};
  const daysText = String(oh.days || '').trim();
  const parts = [oh.morningHours, oh.eveningHours].map((p) => String(p || '').trim()).filter(Boolean);
  if (!parts.length && info?.businessHours?.trim()) parts.push(info.businessHours.trim());
  const timesText = parts.join(', ');
  const empty: GymHours = { week: null, summary: null, status: null, today: null, daysText, timesText };
  if (!timesText) return daysText ? { ...empty, summary: daysText } : empty;

  const parsed = parts.map(parseTimes);
  const readable = parsed.every(Boolean);
  const ranges = readable ? (parsed.flat() as TimeRange[]).sort((a, b) => a.open - b.open) : [];
  const timesLine = readable ? ranges.map(formatRange).join(', ') : parts.join(' · ');
  const summary = daysText ? `${daysText} · ${timesLine}` : timesLine;
  const days = parseDays(daysText);
  if (!readable || !days) return { ...empty, summary };

  const todayIdx = now.getDay();
  const week: DayRow[] = [1, 2, 3, 4, 5, 6, 0].map((d) => {
    const on = days.has(d);
    return {
      day: d, name: DAY_NAMES[d], short: DAY_SHORT[d], ranges: on ? ranges : [],
      text: on ? timesLine : 'Closed', isToday: d === todayIdx,
    };
  });

  const mins = now.getHours() * 60 + now.getMinutes();
  const rangesOn = (d: number) => (days.has(((d % 7) + 7) % 7) ? ranges : []);
  let status: OpenStatus;
  const current = rangesOn(todayIdx).find((r) => mins >= r.open && mins < r.close)
    || rangesOn(todayIdx - 1).find((r) => r.close > 1440 && mins + 1440 < r.close);
  if (current) {
    status = { open: true, label: 'Open now', detail: `Closes ${formatClock(current.close)}` };
  } else {
    const later = rangesOn(todayIdx).find((r) => r.open > mins);
    if (later) {
      status = { open: false, label: 'Closed now', detail: `Opens ${formatClock(later.open)}` };
    } else {
      let detail = '';
      for (let i = 1; i <= 7; i++) {
        const next = rangesOn(todayIdx + i)[0];
        if (next) { detail = `Opens ${i === 1 ? 'tomorrow' : DAY_NAMES[(todayIdx + i) % 7]} ${formatClock(next.open)}`; break; }
      }
      status = { open: false, label: 'Closed now', detail };
    }
  }
  const todayRow = week.find((r) => r.isToday);
  return { week, summary, status, today: todayRow ? todayRow.text : null, daysText, timesText };
}

/* ───────────────────────── Plans and prices ───────────────────────── */

export interface PricedPlan {
  id: string;
  name: string;
  months: number;
  days: number | null;
  price: number;
  originalPrice?: number;
  offerName?: string;
}
export interface PlanView extends PricedPlan {
  /** Rounded price per month, for plans longer than a month */
  perMonth: number | null;
  /** What it saves against paying the 1-month price every month, when that is more than 0 */
  save: number | null;
  bestValue: boolean;
}

export const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export function describePlans(plans: PricedPlan[]): PlanView[] {
  const monthly = plans.find((p) => p.days === null && p.months === 1);
  const views = plans.map((p): PlanView => {
    const isMonths = p.days === null && p.months >= 1;
    const perMonth = isMonths && p.months > 1 ? Math.round(p.price / p.months) : null;
    const rawSave = monthly && isMonths && p.months > 1 ? monthly.price * p.months - p.price : 0;
    return { ...p, perMonth, save: rawSave > 0 ? Math.round(rawSave) : null, bestValue: false };
  });
  const monthPlans = views.filter((v) => v.days === null && v.months >= 1);
  if (monthPlans.length > 1) {
    const best = monthPlans.reduce((a, b) => (b.price / b.months < a.price / a.months ? b : a));
    if (best.months > 1) best.bestValue = true;
  }
  return views;
}

/** Lowest price per month across month plans, for "From ₹999 a month" */
export function lowestMonthly(plans: PricedPlan[]): number | null {
  const per = plans.filter((p) => p.days === null && p.months >= 1).map((p) => p.price / p.months);
  return per.length ? Math.round(Math.min(...per)) : null;
}

/* ───────────────────────── Contact links ───────────────────────── */

const digits = (s: string) => s.replace(/\D/g, '');
/** tel: link; 10 digits get India's +91 */
export const telHref = (phone: string): string => {
  const d = digits(phone);
  if (!d) return '';
  return `tel:+${d.length === 10 ? `91${d}` : d}`;
};
export const phoneLabel = (phone: string): string => {
  const d = digits(phone);
  if (d.length === 10) return `+91 ${d.slice(0, 5)} ${d.slice(5)}`;
  return phone.trim();
};
export const whatsappHref = (raw: string): string => {
  const d = digits(raw);
  if (!d) return '';
  return `https://wa.me/${d.length === 10 ? `91${d}` : d}`;
};
export const mapsHref = (name: string, address: string): string =>
  address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${address}`)}` : '';

/** A trainer photo's file name, when it reads like a person's name ("priya-sharma.jpg" → "Priya Sharma") */
export function nameFromPhotoUrl(url: string): string {
  let raw = '';
  try { raw = decodeURIComponent(url.split('/').pop()?.split('.')[0] || ''); } catch { return ''; }
  const words = raw.replace(/[-_]+/g, ' ').trim();
  const looksLikeName = /^[a-z]+( [a-z]+){0,3}$/i.test(words) && words.length <= 30
    && (words.includes(' ') || !/[bcdfghjklmnpqrstvwxz]{4,}/i.test(words));
  return looksLikeName ? words.replace(/\b[a-z]/g, (c) => c.toUpperCase()) : '';
}

/** Signed-in staff see small hints on the public site (where to add photos); visitors never do */
export const staffSignedIn = (): boolean => {
  try { return localStorage.getItem('admin_session') === '1'; } catch { return false; }
};

export const initialsOf = (name: string): string =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || 'G';
