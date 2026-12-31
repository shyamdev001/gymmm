import { cleanIndianPhone } from './helpers';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type CheckoutContactResult =
  | { ok: true; phone: string; email: string }
  | { ok: false; field: 'phone' | 'email'; message: string };

/**
 * Store checkout needs a 10-digit Indian mobile or an email (either is enough),
 * and whichever is filled in must be valid. Returns the cleaned values to send.
 */
export const validateCheckoutContact = (rawPhone: string, rawEmail: string): CheckoutContactResult => {
  const email = rawEmail.trim();
  const phone = rawPhone.trim() ? cleanIndianPhone(rawPhone) : '';
  if (!phone && !email) return { ok: false, field: 'email', message: 'Enter your mobile number or email.' };
  if (phone && !/^[6-9]\d{9}$/.test(phone)) return { ok: false, field: 'phone', message: 'Enter a 10-digit mobile number.' };
  if (email && !EMAIL_RE.test(email)) return { ok: false, field: 'email', message: 'Enter a valid email.' };
  return { ok: true, phone, email };
};
