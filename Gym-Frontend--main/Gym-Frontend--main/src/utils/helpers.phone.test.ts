import { describe, expect, it } from 'vitest';
import { cleanIndianPhone } from './helpers';

// Mirrors the server's normalizePhone clean-up, but never cuts digits off:
// a wrong length must stay visible so validation can flag it.
describe('cleanIndianPhone', () => {
  it('keeps digits only', () => {
    expect(cleanIndianPhone('98765 43210')).toBe('9876543210');
  });
  it('drops a +91 or 91 country code once all 12 digits are in', () => {
    expect(cleanIndianPhone('+91 98765 43210')).toBe('9876543210');
    expect(cleanIndianPhone('919876543210')).toBe('9876543210');
  });
  it('drops a leading 0 from an 11-digit number', () => {
    expect(cleanIndianPhone('09876543210')).toBe('9876543210');
  });
  it('lets a partly typed +91 number through untouched', () => {
    expect(cleanIndianPhone('+9198765')).toBe('9198765');
  });
  it('does not silently cut an over-long number to 10 digits', () => {
    expect(cleanIndianPhone('98765432101')).toBe('98765432101');
  });
  it('caps runaway input', () => {
    expect(cleanIndianPhone('1'.repeat(30))).toHaveLength(13);
  });
  it('treats empty input as empty', () => {
    expect(cleanIndianPhone(undefined)).toBe('');
    expect(cleanIndianPhone('')).toBe('');
  });
});
