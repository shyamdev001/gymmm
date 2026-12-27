// Member app PIN: rules, hashing helpers, the member session token and its cookie.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const PIN_LENGTH = 6;
const MAX_ATTEMPTS = 5; // wrong PINs (or reset codes) before a lock
const LOCK_MS = 15 * 60 * 1000;
// Each further lock lasts longer. Capped at 1 hour: a stranger who knows the number can
// trigger locks, and reception can always lift one by issuing a new PIN.
const LOCK_STEPS_MS = [15 * 60 * 1000, 60 * 60 * 1000];
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_COOLDOWN_MS = 60 * 1000;
const MAX_CODES_PER_DAY = 5;
const MAX_CODE_FAILS_PER_DAY = 10; // not reset by asking for a new code
const TEMP_PIN_TTL_MS = 72 * 60 * 60 * 1000; // a PIN from reception is for first sign-in only
const SESSION_DAYS = 30;
const SESSION_MAX_DAYS = 90; // from sign-in; refreshing cannot stretch it further
const BCRYPT_COST = 10;

const isSequence = (pin) => {
  const d = pin.split('').map(Number);
  const up = d.every((v, i) => i === 0 || v === (d[i - 1] + 1) % 10);
  const down = d.every((v, i) => i === 0 || v === (d[i - 1] + 9) % 10);
  return up || down;
};

/** Why a PIN is not acceptable, or null when it is fine. */
const weakPinReason = (pin, phone = '') => {
  if (typeof pin !== 'string' || !new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin)) {
    return `The PIN must be exactly ${PIN_LENGTH} digits.`;
  }
  if (/^(\d)\1+$/.test(pin)) return 'Do not use the same digit repeated.';
  if (isSequence(pin)) return 'Do not use a straight run of digits like 123456.';
  if (/^(\d\d)\1\1$/.test(pin) || /^(\d{3})\1$/.test(pin)) return 'Do not use a repeating pattern.';
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits && digits.includes(pin)) return 'Do not use digits from your mobile number.';
  return null;
};

/** A random PIN that passes the rules (given out by reception). */
const generatePin = (phone) => {
  for (;;) {
    const pin = String(crypto.randomInt(0, 10 ** PIN_LENGTH)).padStart(PIN_LENGTH, '0');
    if (!weakPinReason(pin, phone)) return pin;
  }
};

const hashCode = (code) => crypto.createHash('sha256').update(String(code)).digest('hex');

/** authTime: seconds since epoch of the PIN sign-in this session started from. */
const signMemberToken = (user, authTime = Math.floor(Date.now() / 1000)) => jwt.sign(
  { id: user._id, role: 'member', v: user.memberTokenVersion || 0, at: authTime },
  process.env.JWT_SECRET,
  { expiresIn: `${SESSION_DAYS}d` }
);

const cookieOptions = () => {
  const isProduction = process.env.NODE_ENV === 'production';
  return { httpOnly: true, secure: isProduction, sameSite: isProduction ? 'none' : 'lax', path: '/' };
};
const setMemberCookie = (res, token) =>
  res.cookie('memberToken', token, { ...cookieOptions(), maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000 });
const clearMemberCookie = (res) => res.clearCookie('memberToken', cookieOptions());

module.exports = {
  PIN_LENGTH, MAX_ATTEMPTS, LOCK_MS, LOCK_STEPS_MS, CODE_TTL_MS, CODE_COOLDOWN_MS, MAX_CODES_PER_DAY,
  MAX_CODE_FAILS_PER_DAY, TEMP_PIN_TTL_MS, SESSION_MAX_DAYS, BCRYPT_COST,
  weakPinReason, generatePin, hashCode, signMemberToken, setMemberCookie, clearMemberCookie,
};
