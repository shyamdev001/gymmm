/**
 * Form checks for the member app and the public website (join, profile, PIN, progress,
 * store checkout, contact). Each rule mirrors what the server accepts, so a form that
 * passes here is not turned back by the server for a reason the person could have fixed.
 *
 * Every check returns a short, plain message for the person, or '' when the value is fine.
 */
import { cleanIndianPhone, todayIST } from './helpers';

/** Length caps the server applies (or stores up to). */
export const LIMITS = {
  name: 80,
  email: 120,
  /** "+91 98765 43210" is 15 characters: room to paste a number with a prefix and spaces. */
  phoneInput: 16,
  address: 300,
  contactName: 100,
  contactSubject: 100,
  contactMessage: 2000,
  measurementNote: 300,
  mealText: 200,
  pin: 6,
  emailCode: 6,
} as const;

/** Most units in one online store order (server: CHECKOUT_MAX_UNITS). */
export const CHECKOUT_MAX_UNITS = 10;

/** Realistic ranges, the same as the server's BodyMetric model. */
export const MEASUREMENT_RANGES = {
  weightKg: { min: 20, max: 350, label: 'Weight', unit: 'kg' },
  bodyFatPct: { min: 2, max: 75, label: 'Body fat', unit: '%' },
  waistCm: { min: 30, max: 250, label: 'Waist', unit: 'cm' },
  neckCm: { min: 18, max: 75, label: 'Neck', unit: 'cm' },
  hipCm: { min: 45, max: 250, label: 'Hip', unit: 'cm' },
  chestCm: { min: 40, max: 250, label: 'Chest', unit: 'cm' },
  armsCm: { min: 15, max: 100, label: 'Arms', unit: 'cm' },
} as const;
export type MeasurementKey = keyof typeof MEASUREMENT_RANGES;

/** Same pattern as the server's email check. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A phone as the server stores it: 10 digits ('+91 98765 43210' -> '9876543210'). */
export const normalizePhone = (raw: string | null | undefined): string => cleanIndianPhone(raw);

export const phoneError = (raw: string | null | undefined, { required = true } = {}): string => {
  const value = String(raw ?? '').trim();
  if (!value) return required ? 'Please enter your mobile number.' : '';
  const digits = normalizePhone(value);
  if (!/^\d{10}$/.test(digits)) return 'Please enter a 10-digit mobile number.';
  if (!/^[6-9]/.test(digits)) return 'Indian mobile numbers start with 6, 7, 8 or 9.';
  return '';
};

export const normalizeEmail = (raw: string | null | undefined): string => String(raw ?? '').trim().toLowerCase();

export const emailError = (raw: string | null | undefined, { required = true } = {}): string => {
  const value = normalizeEmail(raw);
  if (!value) return required ? 'Please enter your email.' : '';
  if (value.length > LIMITS.email) return 'This email is too long.';
  if (!EMAIL_RE.test(value)) return 'Please check your email. It should look like name@example.com.';
  return '';
};

export const nameError = (raw: string | null | undefined, { min = 2, max: maxLen = LIMITS.name } = {}): string => {
  const value = String(raw ?? '').trim();
  if (!value) return 'Please enter your name.';
  if (value.length < min) return `Your name needs at least ${min} letters.`;
  if (value.length > maxLen) return `Please keep your name under ${maxLen} characters.`;
  if (!/\p{L}/u.test(value)) return 'Please enter your name using letters.';
  return '';
};

export const addressError = (raw: string | null | undefined, { min = 5, max: maxLen = LIMITS.address } = {}): string => {
  const value = String(raw ?? '').trim();
  if (!value) return 'Please enter your address.';
  if (value.length < min) return 'Please add a little more to your address.';
  if (value.length > maxLen) return `Please keep your address under ${maxLen} characters.`;
  return '';
};

/** YYYY-MM-DD plus a number of days, as plain calendar maths. */
export const addDaysYmd = (ymd: string, days: number): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return d.toISOString().slice(0, 10);
};

const isRealYmd = (ymd: string): boolean => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === ymd;
};

/** Join start date: today up to 30 days ahead (India time, like the server). */
export const START_DATE_AHEAD_DAYS = 30;
export const startDateBounds = (today: string = todayIST()) => ({ min: today, max: addDaysYmd(today, START_DATE_AHEAD_DAYS) });

export const startDateError = (ymd: string, today: string = todayIST()): string => {
  if (!ymd) return 'Please pick a start date.';
  if (!isRealYmd(ymd)) return 'Please pick a real date.';
  const { min, max } = startDateBounds(today);
  if (ymd < min) return 'The start date can’t be in the past.';
  if (ymd > max) return `Please pick a start date within the next ${START_DATE_AHEAD_DAYS} days.`;
  return '';
};

/** Date of birth: not in the future, and an age the gym can sign up (10 to 110). */
export const dobError = (ymd: string, { required = false, minAge = 10, maxAge = 110 } = {}, today: string = todayIST()): string => {
  if (!ymd) return required ? 'Please enter your date of birth.' : '';
  if (!isRealYmd(ymd)) return 'Please pick a real date.';
  if (ymd > today) return 'Your date of birth can’t be in the future.';
  const [ty, tm, td] = today.split('-').map(Number);
  const [y, m, d] = ymd.split('-').map(Number);
  const age = ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
  if (age < minAge) return `Members need to be at least ${minAge} years old.`;
  if (age > maxAge) return 'Please check the year of birth.';
  return '';
};

const isSequence = (pin: string): boolean => {
  const d = pin.split('').map(Number);
  const up = d.every((v, i) => i === 0 || v === (d[i - 1] + 1) % 10);
  const down = d.every((v, i) => i === 0 || v === (d[i - 1] + 9) % 10);
  return up || down;
};

/** The format check for a PIN being typed in (sign in, current PIN). */
export const pinFormatError = (pin: string, what = 'PIN'): string =>
  new RegExp(`^\\d{${LIMITS.pin}}$`).test(pin) ? '' : `Please enter your ${LIMITS.pin}-digit ${what}.`;

/** The same rules as the server's weakPinReason, for a new PIN. */
export const newPinError = (pin: string, phone = ''): string => {
  if (!new RegExp(`^\\d{${LIMITS.pin}}$`).test(pin)) return `Your PIN must be ${LIMITS.pin} digits.`;
  if (/^(\d)\1+$/.test(pin)) return 'Do not use the same digit repeated.';
  if (isSequence(pin)) return 'Do not use a straight run of digits like 123456.';
  if (/^(\d\d)\1\1$/.test(pin) || /^(\d{3})\1$/.test(pin)) return 'Do not use a repeating pattern.';
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits && digits.includes(pin)) return 'Do not use digits from your mobile number.';
  return '';
};

/** A number field: empty is fine unless required; otherwise it must sit in [min, max]. */
export const numberRangeError = (
  raw: string | number | null | undefined,
  { min, max: maxValue, label, unit = '', required = false }: { min: number; max: number; label: string; unit?: string; required?: boolean },
): string => {
  const value = String(raw ?? '').trim();
  if (!value) return required ? `Please enter your ${label.toLowerCase()}.` : '';
  const n = Number(value.replace(',', '.'));
  const u = unit ? (unit === '%' ? '%' : ` ${unit}`) : '';
  if (!Number.isFinite(n)) return `${label} should be a number.`;
  if (n < min || n > maxValue) return `${label} should be between ${min} and ${maxValue}${u}.`;
  return '';
};

export const measurementError = (key: MeasurementKey, raw: string): string => numberRangeError(raw, MEASUREMENT_RANGES[key]);

/** Photo types the server takes (jpeg, png, webp). */
export const PHOTO_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'] as const;
export const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp';
/** Before compression: the server's hard limit is 20 MB. */
export const PHOTO_MAX_MB = 20;

export const photoError = (file: File | null | undefined, { maxMb = PHOTO_MAX_MB, types = PHOTO_TYPES as readonly string[] } = {}): string => {
  if (!file) return '';
  // Some phones give camera photos no type: let compression try those
  if (file.type && !types.includes(file.type.toLowerCase())) return 'Please choose a JPG, PNG or WebP photo.';
  if (file.size > maxMb * 1024 * 1024) return `This photo is too big. Please pick one under ${maxMb} MB.`;
  return '';
};

/** Text with a length cap: required or not. */
export const textError = (raw: string | null | undefined, { label, max: maxLen, min = 0, required = true }: { label: string; max: number; min?: number; required?: boolean }): string => {
  const value = String(raw ?? '').trim();
  if (!value) return required ? `Please enter ${label}.` : '';
  if (min && value.length < min) return `Please write a little more (at least ${min} characters).`;
  if (value.length > maxLen) return `Please keep it under ${maxLen} characters.`;
  return '';
};

export type FieldErrors<K extends string = string> = Partial<Record<K, string>>;

/** Only the fields that have a message. */
export const compactErrors = <K extends string>(errors: Record<K, string>): FieldErrors<K> => {
  const out: FieldErrors<K> = {};
  (Object.keys(errors) as K[]).forEach((k) => { if (errors[k]) out[k] = errors[k]; });
  return out;
};

/** Moves focus to the first field (in form order) that has an error. */
export const focusFirstError = <K extends string>(order: readonly K[], errors: FieldErrors<K>, idFor: (key: K) => string): K | null => {
  const first = order.find((k) => errors[k]);
  if (!first) return null;
  // after React has rendered the messages
  window.setTimeout(() => {
    const el = document.getElementById(idFor(first));
    if (el && typeof (el as HTMLElement).focus === 'function') (el as HTMLElement).focus();
  }, 0);
  return first;
};

/**
 * The field a server 400 is about ({ field: 'email', message }), when it is one of this form's
 * fields. Mongo duplicate-key answers say "email already exists": reworded for people.
 */
export const serverFieldError = <K extends string>(data: unknown, fields: readonly K[]): { field: K; message: string } | null => {
  if (!data || typeof data !== 'object') return null;
  const d = data as { field?: unknown; message?: unknown; error?: unknown };
  const field = typeof d.field === 'string' ? (d.field as K) : null;
  if (!field || !fields.includes(field)) return null;
  const raw = typeof d.message === 'string' ? d.message : typeof d.error === 'string' ? d.error : '';
  let message = raw || 'Please check this.';
  if (/already exists$/i.test(raw)) {
    message = field === 'email' ? 'This email is already registered. Try signing in, or use another email.'
      : field === 'phone' ? 'This mobile number is already registered. Try signing in, or ask the front desk.'
        : 'This is already registered.';
  }
  return { field, message };
};

/** aria props for an input with an inline error under it (error element id = `${id}-error`). */
export const errorProps = (id: string, error: string | undefined, hintId?: string) => ({
  'aria-invalid': error ? (true as const) : undefined,
  'aria-describedby': [error ? `${id}-error` : '', hintId || ''].filter(Boolean).join(' ') || undefined,
});
