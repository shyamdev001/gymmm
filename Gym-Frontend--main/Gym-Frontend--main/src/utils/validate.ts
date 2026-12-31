/**
 * Small form checks shared by the staff screens. Each one returns a short message to show
 * next to the field, or undefined when the value is fine. The rules copy the server's
 * (utils/contact.js, utils/passwordRule.js, the models), so a form never sends something the
 * server is going to refuse.
 */
import { todayIST } from './helpers';

/** Caps the server or the database apply; inputs use these as maxLength. */
export const LIMITS = {
  memberName: 60,
  staffName: 80,
  email: 120,
  address: 200,
  password: 128,
  ptPackageName: 100,
  ptSessions: 500,
} as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * A 10-digit Indian mobile from what was typed ("+91 98765 43210", "098765 43210"),
 * or null when it can't be one. Same as the server's normalizePhone.
 */
export const normalizePhone = (raw: string | undefined | null): string | null => {
  let digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^\d{10}$/.test(digits) ? digits : null;
};

export const phoneError = (raw: string | undefined | null, { required = true } = {}): string | undefined => {
  const t = String(raw ?? '').trim();
  if (!t) return required ? 'Enter the mobile number.' : undefined;
  return normalizePhone(t) ? undefined : 'Enter a 10-digit mobile number.';
};

export const isEmail = (raw: string | undefined | null): boolean => EMAIL_RE.test(String(raw ?? '').trim());

export const emailError = (raw: string | undefined | null, { required = true } = {}): string | undefined => {
  const t = String(raw ?? '').trim();
  if (!t) return required ? 'Enter the email address.' : undefined;
  if (t.length > LIMITS.email) return `Keep the email under ${LIMITS.email} characters.`;
  return EMAIL_RE.test(t) ? undefined : 'Enter a valid email, like name@example.com.';
};

/** Staff passwords: 8+ characters with letters and numbers (server utils/passwordRule.js). */
export const passwordError = (p: string | undefined | null): string | undefined => {
  const s = String(p ?? '');
  if (!s) return 'Enter a password.';
  if (s.length < 8) return 'Use at least 8 characters.';
  if (s.length > LIMITS.password) return 'That password is too long.';
  if (!/[A-Za-z]/.test(s) || !/\d/.test(s)) return 'Use letters and numbers.';
  return undefined;
};

export const requiredText = (raw: string | undefined | null, message: string, max?: number): string | undefined => {
  const t = String(raw ?? '').trim();
  if (!t) return message;
  if (max && t.length > max) return `Keep it under ${max} characters.`;
  return undefined;
};

/** Rupees as typed ("1500", "1,500", "₹ 2400.50"). NaN when it isn't a plain amount. */
export const parseMoney = (raw: string | number | undefined | null): number => {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  const t = String(raw ?? '').trim().replace(/^₹\s*/, '').replace(/,/g, '');
  return /^\d+(\.\d{1,2})?$/.test(t) ? Number(t) : NaN;
};

export const moneyError = (
  raw: string | number | undefined | null,
  { required = true, allowZero = true, max }: { required?: boolean; allowZero?: boolean; max?: number } = {},
): string | undefined => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return required ? 'Enter the amount.' : undefined;
  const n = parseMoney(raw);
  if (Number.isNaN(n)) return 'Enter the amount in numbers only, like 1500.';
  if (!allowZero && n <= 0) return 'Enter an amount above ₹0.';
  if (max !== undefined && n > max) return `Enter ₹${max.toLocaleString('en-IN')} or less.`;
  return undefined;
};

/** A whole number from min to max ("12"). */
export const intError = (
  raw: string | number | undefined | null,
  { min, max, required = true, label = 'a number' }: { min: number; max: number; required?: boolean; label?: string },
): string | undefined => {
  const t = String(raw ?? '').trim();
  if (!t) return required ? `Enter ${label}.` : undefined;
  if (!/^\d+$/.test(t)) return 'Use a whole number.';
  const n = Number(t);
  if (n < min || n > max) return `Use a number from ${min} to ${max}.`;
  return undefined;
};

/** YYYY-MM-DD plus or minus whole days (calendar maths, no time zone drift). */
export const addDaysYmd = (ymd: string, days: number): string => {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
};

/** The window the server allows front-desk staff for a new member's start date (±30 days). */
export const deskStartWindow = (today: string = todayIST()) => ({ min: addDaysYmd(today, -30), max: addDaysYmd(today, 30) });

export const dateError = (
  ymd: string | undefined | null,
  { required = true, min, max, label = 'the date', outside }: { required?: boolean; min?: string; max?: string; label?: string; outside?: string } = {},
): string | undefined => {
  const t = String(ymd ?? '').trim();
  if (!t) return required ? `Choose ${label}.` : undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(new Date(`${t}T00:00:00Z`).getTime())) return 'Enter a valid date.';
  if ((min && t < min) || (max && t > max)) return outside || 'That date is outside the allowed range.';
  return undefined;
};

const MB = 1024 * 1024;
export const formatMb = (bytes: number) => `${Math.round((bytes / MB) * 10) / 10} MB`;

/** A picked file: right type and not too big. `types` are MIME types or ".ext" endings. */
export const fileError = (
  file: File | null | undefined,
  { types, maxBytes, typeMessage }: { types: readonly string[]; maxBytes: number; typeMessage: string },
): string | undefined => {
  if (!file) return undefined;
  const name = (file.name || '').toLowerCase();
  const okType = types.some((t) => (t.startsWith('.') ? name.endsWith(t) : t.endsWith('/*') ? file.type.startsWith(t.slice(0, -1)) : file.type === t));
  if (!okType) return typeMessage;
  if (file.size > maxBytes) return `That file is larger than ${formatMb(maxBytes)}. Pick a smaller one.`;
  return undefined;
};

/** An error from the server that names the field it is about ({ field, message } in a 400). */
export class FieldError extends Error {
  field?: string;
  constructor(message: string, field?: string) {
    super(message);
    this.name = 'FieldError';
    this.field = field;
  }
}

/** Read a failed reply's { field, message | error } into a FieldError. */
export const fieldErrorFrom = (body: unknown, fallback: string): FieldError => {
  const b = (body && typeof body === 'object' ? body : {}) as { field?: unknown; message?: unknown; error?: unknown };
  const message = (typeof b.message === 'string' && b.message) || (typeof b.error === 'string' && b.error) || fallback;
  return new FieldError(message, typeof b.field === 'string' && b.field ? b.field : undefined);
};

/** The first key, in screen order, that has a message. */
export const firstInvalid = <K extends string>(order: readonly K[], errors: Partial<Record<K, string | undefined>>): K | undefined =>
  order.find((k) => errors[k]);

/** Drop the keys whose check passed, so `Object.keys(errors).length` means "something is wrong". */
export const compact = <K extends string>(errors: Partial<Record<K, string | undefined>>): Partial<Record<K, string>> => {
  const out: Partial<Record<K, string>> = {};
  (Object.keys(errors) as K[]).forEach((k) => { if (errors[k]) out[k] = errors[k]; });
  return out;
};

/** aria props for an input whose message is rendered with id `${inputId}-err`. */
export const a11yProps = (inputId: string, error?: string) => ({
  id: inputId,
  'aria-invalid': error ? (true as const) : undefined,
  'aria-describedby': error ? `${inputId}-err` : undefined,
});
