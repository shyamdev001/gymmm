import { describe, expect, it } from 'vitest';
import { validateCheckoutContact } from './storeCheckout';
import { formatINR } from './money';

describe('validateCheckoutContact', () => {
  it('needs a phone or an email', () => {
    expect(validateCheckoutContact('', '  ')).toMatchObject({ ok: false });
  });
  it('accepts a 10-digit mobile alone and strips +91 and spaces', () => {
    expect(validateCheckoutContact('+91 98765 43210', '')).toEqual({ ok: true, phone: '9876543210', email: '' });
  });
  it('accepts an email alone', () => {
    expect(validateCheckoutContact('', ' a@b.co ')).toEqual({ ok: true, phone: '', email: 'a@b.co' });
  });
  it('rejects a short or non-mobile number', () => {
    expect(validateCheckoutContact('12345', '')).toMatchObject({ ok: false, field: 'phone' });
    expect(validateCheckoutContact('1234567890', '')).toMatchObject({ ok: false, field: 'phone' });
  });
  it('rejects a bad email even when the phone is fine', () => {
    expect(validateCheckoutContact('9876543210', 'not-an-email')).toMatchObject({ ok: false, field: 'email' });
  });
});

describe('formatINR', () => {
  it('rounds to whole rupees with Indian grouping', () => {
    expect(formatINR(125000.4)).toBe('₹1,25,000');
    expect(formatINR(899.5)).toBe('₹900');
  });
  it('treats missing values as zero', () => {
    expect(formatINR(undefined)).toBe('₹0');
  });
});
