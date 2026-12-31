import { useGymInfoStore } from '../store/useGymInfoStore';
// Date formatting helpers
export const formatDateDMY = (dateValue: string | Date | undefined | null): string => {
  if (!dateValue) return 'N/A';
  try {
    const d = new Date(dateValue);
    if (isNaN(d.getTime())) return 'N/A';
    // IST calendar date (getDate()/getMonth() follow the browser's timezone)
    const [year, month, day] = toISTDateString(d).split('-');
    return `${day}/${month}/${year}`;
  } catch { return 'N/A'; }
};

const IST_TIME_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true
});

/** h:mm AM/PM in IST (12h) */
export const formatTimeIST = (dateValue: string | Date | undefined | null): string => {
  if (!dateValue) return '-';
  const d = new Date(dateValue);
  return isNaN(d.getTime()) ? '-' : IST_TIME_FORMAT.format(d);
};

export const formatDateTimeDMY = (dateValue: string | Date | undefined | null): string => {
  if (!dateValue) return '-';
  try {
    const d = new Date(dateValue);
    if (isNaN(d.getTime())) return '-';
    // IST date + time, independent of the browser's timezone
    const [year, month, day] = toISTDateString(d).split('-');
    return `${day}/${month}/${year} ${IST_TIME_FORMAT.format(d)}`;
  } catch { return '-'; }
};

export const formatDateForInput = (dateValue: string | Date | undefined | null): string => {
  if (!dateValue) return '';
  try {
    const d = new Date(dateValue);
    if (isNaN(d.getTime())) return '';
    return toISTDateString(d);
  } catch { return ''; }
};

// ---- India-time (IST) calendar helpers ----
// The gym runs on IST; using UTC (toISOString) shifts dates back a day before 05:30 IST.
const IST_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** YYYY-MM-DD of the given moment in IST */
export const toISTDateString = (dateValue: string | Date = new Date()): string =>
  IST_FORMAT.format(new Date(dateValue));

/**
 * IST calendar year / month (0-based) / day of an instant — use instead of
 * getFullYear()/getMonth()/getDate(), which follow the browser's local timezone.
 */
export const istParts = (dateValue: string | Date): { year: number; month: number; day: number } => {
  const d = new Date(dateValue);
  if (isNaN(d.getTime())) return { year: NaN, month: NaN, day: NaN };
  const [y, m, day] = toISTDateString(d).split('-').map(Number);
  return { year: y, month: m - 1, day };
};

/** Today's date in IST as YYYY-MM-DD */
export const todayIST = (): string => toISTDateString(new Date());

// Image helpers
/** Built-in avatar (public/images). Used for members without a photo. */
export const DEFAULT_AVATAR_URL = '/images/default-avatar.svg';
const DEFAULT_SIZE = 'w_200,h_200,c_fill,q_auto,f_auto';
// Any Cloudinary account: https://res.cloudinary.com/<cloud>/image/upload/<rest>
const CLOUDINARY_UPLOAD = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/;
// A first path part like "w_400,q_auto" means the link already carries a transformation
const HAS_TRANSFORM = /^[a-z]{1,3}_[^/]*\//;

/** Adds a resize to a Cloudinary link (Cloudinary applies it from the URL itself). */
export const applyCloudinaryTransform = (url: string, transform = DEFAULT_SIZE): string => {
  if (!url) return url;
  const m = url.match(CLOUDINARY_UPLOAD);
  if (!m || HAS_TRANSFORM.test(m[2])) return url;
  return `${m[1]}${transform}/${m[2]}`;
};

/** A member's email, or '' for none/the placeholder phone-only members are saved with (walkin.<phone>@noemail.local) */
export const realEmail = (email?: string | null): string =>
  (email && /@/.test(email) && !/@noemail\.local$/i.test(email.trim()) ? email.trim() : '');

export const getPhotoUrl = (photo: string) => {
  if (!photo || photo.includes('default-avatar')) return DEFAULT_AVATAR_URL;
  if (photo.startsWith('http')) return applyCloudinaryTransform(photo);
  return photo.startsWith('/') ? photo : DEFAULT_AVATAR_URL;
};

export const handleImageError = (e: React.SyntheticEvent<HTMLImageElement, Event>) => {
  if (e.currentTarget.src.endsWith(DEFAULT_AVATAR_URL)) return; // never loop on a broken default
  e.currentTarget.src = DEFAULT_AVATAR_URL;
};

// Subscription helpers
// Whole calendar days (IST) from today until endDate. 0 = ends today, negative = expired.
export const getDaysLeft = (endDate: string | Date) => {
  const end = new Date(endDate);
  if (isNaN(end.getTime())) return -1;
  const endDay = Date.parse(toISTDateString(end));
  const today = Date.parse(todayIST());
  return Math.round((endDay - today) / (1000 * 60 * 60 * 24));
};

export const isSubscriptionExpired = (endDate: string | Date) => {
  return getDaysLeft(endDate) < 0;
};

export const isSubscriptionExpiring = (endDate: string | Date) => {
  const daysLeft = getDaysLeft(endDate);
  return daysLeft >= 0 && daysLeft <= 7;
};

export const getPlanAmount = (plan: string): number => {
  const amounts: Record<string, number> = {
    '1month': 1500,
    '2month': 2500,
    '3month': 3500,
    '6month': 5000,
    'yearly': 8000
  };
  return amounts[plan] || 0;
};

export const getPlanAmountDisplay = (plan: string): string => {
  const amounts: Record<string, string> = {
    '1month': '₹1,500',
    '2month': '₹2,500',
    '3month': '₹3,500',
    '6month': '₹5,000',
    'yearly': '₹8,000'
  };
  return amounts[plan] || 'N/A';
};

export const getPlanDisplayName = (plan: string): string => {
  if (!plan) return 'Membership Plan';
  const planNames: Record<string, string> = {
    '1month': '1 Month',
    '2month': '2 Months',
    '3month': '3 Months',
    '6month': '6 Months',
    'yearly': '1 Year'
  };
  if (planNames[plan]) return planNames[plan];

  const norm = String(plan).trim();
  return norm.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());
};

/**
 * Membership length in months for any plan key, or null if the key has no
 * recognisable duration. MUST stay in sync with parsePlanMonths in
 * Gym-Product-Server/utils/formatters.js — the server books the membership
 * with its own copy, so a mismatch shows the member the wrong end date.
 */
/**
 * Phone input clean-up, the way the server's normalizePhone reads numbers: digits only,
 * a 12-digit 91… or 11-digit 0… number loses its prefix. Never trims to 10, so a wrong
 * length stays visible for validation instead of saving a different number.
 */
/**
 * What a mobile number field keeps while someone types or pastes: digits only (a typed "+91" or
 * leading "0" may stay in front), and never more than 10 digits of the number itself.
 * The form turns it into the plain 10 digits when it is sent.
 */
export const typePhone = (raw: string | undefined | null): string => {
  const text = String(raw ?? '');
  const digits = text.replace(/\D/g, '');
  if (/^\s*\+/.test(text)) {
    if (digits.length <= 2) return `+${digits}`;
    if (digits.startsWith('91')) return `+91 ${digits.slice(2, 12)}`;
    return digits.slice(0, 10);
  }
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2); // pasted 91XXXXXXXXXX
  if (digits.startsWith('0')) return `0${digits.slice(1, 11)}`;
  return digits.slice(0, 10);
};

export const cleanIndianPhone = (raw: string | undefined | null): string => {
  let digits = String(raw ?? '').replace(/\D/g, '').slice(0, 13);
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits;
};

/** Day-length plans ("15_days", "7 Days Plan", "30d"), as the server's parsePlanDays reads them. */
export const getPlanDays = (plan: string | undefined | null): number | null => {
  if (!plan) return null;
  const norm = String(plan)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_?plan$/, '')
    .replace(/^_+|_+$/g, '');
  const dm = norm.match(/^(\d+)_?(?:days?|d)$/);
  return dm && parseInt(dm[1], 10) > 0 ? parseInt(dm[1], 10) : null;
};

/**
 * End date (YYYY-MM-DD) of a plan starting on a YYYY-MM-DD date, the way the server's
 * addPlanDurationToDate works it out: day plans add days, others add calendar months
 * (clamped to a shorter month's last day), unknown plans count as one month.
 * Pure calendar maths, so the browser's timezone can't move it.
 */
export const planEndDateString = (startYmd: string, plan: string | undefined | null): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startYmd || '');
  if (!m) return '';
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const pad = (n: number) => String(n).padStart(2, '0');
  const days = getPlanDays(plan);
  if (days !== null) {
    const t = new Date(Date.UTC(y, mo - 1, d) + days * 86_400_000);
    return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
  }
  const total = mo - 1 + (getPlanMonths(plan) ?? 1);
  const ty = y + Math.floor(total / 12);
  const tm = total % 12;
  const lastDay = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return `${ty}-${pad(tm + 1)}-${pad(Math.min(d, lastDay))}`;
};

export const getPlanMonths = (plan: string | undefined | null): number | null => {
  if (!plan) return null;
  const norm = String(plan)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')   // trim first: "2 Month Plan " was saved as "2_month_plan_"
    .replace(/_?plan$/, '')
    .replace(/^_+|_+$/g, '');

  if (['yearly', 'annual', 'year'].includes(norm)) return 12;
  if (/days?/.test(norm)) return null;

  const ym = norm.match(/^(\d+)_?(?:years?|yrs?|y)$/);
  if (ym && parseInt(ym[1], 10) > 0) return parseInt(ym[1], 10) * 12;

  const mm = norm.match(/^(\d+)_?(?:months?|mos?|m)$/);
  if (mm && parseInt(mm[1], 10) > 0) return parseInt(mm[1], 10);

  return null;
};

/** Human label for any plan key: "4_months" -> "4 Months", "2_years" -> "2 Years". */
export const getPlanLabel = (plan: string | undefined | null): string => {
  if (!plan) return 'Membership Plan';
  const days = getPlanDays(plan);
  if (days !== null) return `${days} Day${days > 1 ? 's' : ''}`;
  const months = getPlanMonths(plan);
  if (months === null) return getPlanDisplayName(plan);
  if (months % 12 === 0) {
    const y = months / 12;
    return `${y} Year${y > 1 ? 's' : ''}`;
  }
  return `${months} Month${months > 1 ? 's' : ''}`;
};

/** Rough plan length in days (a month counts as 30), to compare plans; null when unreadable. */
export const planLengthDays = (plan: string | undefined | null): number | null => {
  const days = getPlanDays(plan);
  if (days !== null) return days;
  const months = getPlanMonths(plan);
  return months === null ? null : months * 30;
};

/** Sort plan keys shortest membership first (day plans included); unreadable keys go last. */
export const comparePlanKeys = (a: string, b: string): number =>
  (planLengthDays(a) ?? Infinity) - (planLengthDays(b) ?? Infinity);

/**
 * The plan key for a length: the long-standing keys for 1, 2, 3, 6 months and a year,
 * otherwise "4_months" / "2_years" / "15_days", which both apps read and which still
 * read sensibly wherever the raw key is printed.
 */
export const planKeyFor = (count: number, unit: 'days' | 'months' | 'years'): string => {
  const n = Math.floor(count);
  if (unit === 'days') return `${n}_days`;
  const months = unit === 'years' ? n * 12 : n;
  if (months === 12) return 'yearly';
  if ([1, 2, 3, 6].includes(months)) return `${months}month`;
  if (months % 12 === 0) return `${months / 12}_years`;
  return `${months}_months`;
};

/**
 * Rupees typed by a person: "1500", "1,500", "1,00,000", "₹ 1 500". Badly grouped input
 * ("1,5", "15,00") is NaN rather than a guess, so a typo can't become a different price.
 */
export const parseRupees = (raw: string): number => {
  const t = String(raw ?? '').trim().replace(/^₹\s*/, '');
  const ok = /^(\d+|\d{1,3}([, ]\d{3})+|\d{1,2}(,\d{2})*,\d{3})(\.\d+)?$/.test(t);
  return ok ? Number(t.replace(/[, ]/g, '')) : NaN;
};

/**
 * Normalizes any plan key or variant (e.g., "3month", "3_months", "3 months", "3-month")
 * into a canonical key like "1month", "2month", "3month", "6month", "yearly", etc.
 */
export const normalizePlanKey = (plan: string | undefined | null): string => {
  if (!plan) return '';
  const clean = String(plan).toLowerCase().replace(/[^a-z0-9]/g, '');
  if (/^1(month|mo|m|months)?(plan)?$/.test(clean) && !clean.startsWith('12')) return '1month';
  if (/^2(month|mo|m|months)?(plan)?$/.test(clean)) return '2month';
  if (/^3(month|mo|m|months)?(plan)?$/.test(clean)) return '3month';
  if (/^6(month|mo|m|months)?(plan)?$/.test(clean)) return '6month';
  if (/^(yearly|1year|1yr|12month|12months|year|annual|1y)(plan)?$/.test(clean)) return 'yearly';

  // Custom plans: group by real duration so "4_months" and "4 Months" match,
  // without "16month" collapsing into 6month or "2_years" into yearly.
  const months = getPlanMonths(plan);
  if (months === 1) return '1month';
  if (months === 2) return '2month';
  if (months === 3) return '3month';
  if (months === 6) return '6month';
  if (months === 12) return 'yearly';
  if (months !== null) return `${months}month`;

  return clean;
};

// Prefer the live plan prices from Settings; fall back to the defaults only if not loaded.
export const getPlanAmountDisplayStatic = (plan: string): string => {
  const live = useGymInfoStore.getState().planPricing as Record<string, number> | null;
  if (live && live[plan] !== undefined && live[plan] !== null) {
    return `₹${Number(live[plan]).toLocaleString('en-IN')}`;
  }
  return getPlanAmountDisplay(plan);
};

/**
 * The date a membership payment counts as revenue: when the money was collected
 * (`paidAt`), falling back to the entry `date` for older records. Note `date` is
 * the plan START date for renewals, so it can be weeks after the payment.
 */
export const revenueDate = (entry: { paidAt?: string | Date | null; date: string | Date }): Date =>
  new Date(entry.paidAt || entry.date);

/**
 * The member's most recent history entry (optionally only with a given paymentStatus):
 * newest by paidAt, else date. Entries with the same date (join + renewal on one day)
 * are told apart by position: the later one in history wins. A plain sort by date kept
 * the oldest of the tied entries first, so screens showed the join amount instead of
 * the latest renewal.
 */
export const latestHistoryEntry = <T extends { paidAt?: string | Date | null; date: string | Date; paymentStatus?: string }>(
  history: T[] | undefined | null,
  status?: string
): T | null => {
  let best: T | null = null;
  let bestTime = -Infinity;
  for (const h of history || []) {
    if (status && h.paymentStatus !== status) continue;
    const t = revenueDate(h).getTime();
    if (!Number.isNaN(t) && t >= bestTime) { best = h; bestTime = t; }
  }
  return best;
};

/** Latest paid entry, or the latest pending one if nothing is paid yet. */
export const latestPaidOrPendingEntry = <T extends { paidAt?: string | Date | null; date: string | Date; paymentStatus?: string }>(
  history: T[] | undefined | null
): T | null => latestHistoryEntry(history, 'confirmed') || latestHistoryEntry(history, 'pending');
