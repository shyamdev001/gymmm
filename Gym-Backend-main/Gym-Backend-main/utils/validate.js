// Small input checks shared by the controllers. Each check returns the clean value or throws
// an InputError (400, with the field name); `sendInputError` turns that into the JSON answer.
// Messages are written for the gym owner / member, not for developers.
const { normalizePhone, normalizeEmail } = require('./contact');

class InputError extends Error {
  constructor(field, message) {
    super(message);
    this.name = 'InputError';
    this.field = field;
    this.status = 400;
    this.expose = true;
  }
}

const fail = (field, message) => { throw new InputError(field, message); };
const isBlank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
const DAY_MS = 24 * 60 * 60 * 1000;

/** Text: a string (forms may send a number), trimmed. Blank gives undefined, or an error if required. */
const text = (value, field, { label = field, max = 200, required = false, oneLine = false } = {}) => {
  if (isBlank(value)) {
    if (required) fail(field, `${label} is required.`);
    return undefined;
  }
  if (typeof value !== 'string' && !(typeof value === 'number' && Number.isFinite(value))) {
    fail(field, `${label} must be text.`);
  }
  let s = String(value).trim();
  if (oneLine) s = s.replace(/[\r\n]+/g, ' ');
  if (s.length > max) fail(field, `${label} can be at most ${max} characters.`);
  return s;
};

/** A finite number within [min, max] (whole number when integer). Blank gives undefined, or an error if required. */
const num = (value, field, { label = field, min = 0, max = 10000000, integer = false, required = false } = {}) => {
  if (isBlank(value)) {
    if (required) fail(field, `${label} is required.`);
    return undefined;
  }
  if (typeof value !== 'number' && typeof value !== 'string') fail(field, `${label} must be a number.`);
  const n = Number(value);
  if (!Number.isFinite(n)) fail(field, `${label} must be a number.`);
  if (integer && !Number.isInteger(n)) fail(field, `${label} must be a whole number.`);
  if (n < min || n > max) fail(field, `${label} must be between ${min} and ${max}.`);
  return n;
};

/** One of a fixed list. Blank gives undefined, or an error if required. */
const oneOf = (value, field, allowed, { label = field, required = false } = {}) => {
  if (isBlank(value)) {
    if (required) fail(field, `${label} is required.`);
    return undefined;
  }
  if (typeof value !== 'string' || !allowed.includes(value)) {
    fail(field, allowed.length <= 4 ? `${label} must be ${allowed.join(' or ')}.` : `Please choose a valid ${label.toLowerCase()}.`);
  }
  return value;
};

/** A real date, optionally within [min, max]. Blank gives undefined, or an error if required. */
const date = (value, field, { label = field, min, max, required = false, rangeMessage } = {}) => {
  if (isBlank(value)) {
    if (required) fail(field, `${label} is required.`);
    return undefined;
  }
  if (!(value instanceof Date) && typeof value !== 'string' && typeof value !== 'number') fail(field, `${label} is not a valid date.`);
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) fail(field, `${label} is not a valid date.`);
  if ((min && d < min) || (max && d > max)) fail(field, rangeMessage || `${label} is out of range.`);
  return d;
};

/** Date of birth: in the past, and not more than 100 years ago. */
const dob = (value, field = 'dob') => date(value, field, {
  label: 'Date of birth',
  min: new Date(Date.now() - 100 * 365.25 * DAY_MS),
  max: new Date(),
  rangeMessage: 'Date of birth must be in the past and within the last 100 years.'
});

/** Business dates (expenses, payments, follow-ups): from 2000, and at most `aheadDays` from now. */
const businessDate = (value, field, { label = field, aheadDays = 366, required = false } = {}) => date(value, field, {
  label,
  required,
  min: new Date('2000-01-01T00:00:00Z'),
  max: new Date(Date.now() + aheadDays * DAY_MS),
  rangeMessage: aheadDays <= 1
    ? `${label} cannot be in the future.`
    : `${label} must be after the year 2000 and not more than ${aheadDays} days from today.`
});

const phone = (value, field = 'phone', { required = false } = {}) => {
  if (isBlank(value)) {
    if (required) fail(field, 'Phone number is required.');
    return undefined;
  }
  const p = typeof value === 'string' || typeof value === 'number' ? normalizePhone(value) : null;
  if (!p) fail(field, 'Phone number must be a valid 10-digit mobile number.');
  return p;
};

const email = (value, field = 'email', { required = false } = {}) => {
  if (isBlank(value)) {
    if (required) fail(field, 'Email is required.');
    return undefined;
  }
  const e = typeof value === 'string' && value.length <= 254 ? normalizeEmail(value) : null;
  if (!e) fail(field, 'Please enter a valid email address.');
  return e;
};

/** A web link for the website (http/https only: never javascript: or data:). */
const webUrl = (value, field, { label = field, max = 300 } = {}) => {
  const s = text(value, field, { label, max });
  if (s === undefined) return s;
  let ok = false;
  try {
    const u = new URL(s);
    ok = (u.protocol === 'https:' || u.protocol === 'http:') && Boolean(u.hostname);
  } catch { ok = false; }
  if (!ok) fail(field, `${label} must be a web address starting with https://`);
  return s;
};

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Answer an InputError with a 400. Returns true when it answered. */
const sendInputError = (res, err) => {
  if (!(err instanceof InputError)) return false;
  res.status(400).json({ status: 'error', success: false, field: err.field, message: err.message, error: err.message });
  return true;
};

module.exports = {
  InputError, fail, isBlank, text, num, oneOf, date, dob, businessDate, phone, email, webUrl, escapeRegex, sendInputError
};
