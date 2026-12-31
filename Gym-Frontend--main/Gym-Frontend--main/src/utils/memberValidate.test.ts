import { describe, expect, test } from 'vitest';
import {
  addDaysYmd, addressError, dobError, emailError, measurementError, nameError, newPinError, normalizePhone,
  phoneError, photoError, pinFormatError, serverFieldError, startDateBounds, startDateError, textError,
} from './memberValidate';

const file = (type: string, sizeMb: number) => {
  const f = new File(['x'], 'p', { type });
  Object.defineProperty(f, 'size', { value: sizeMb * 1024 * 1024 });
  return f;
};

describe('phone', () => {
  test('a pasted +91 number with spaces becomes the 10 digits the server stores', () => {
    expect(normalizePhone('+91 98765 43210')).toBe('9876543210');
    expect(normalizePhone('098765-43210')).toBe('9876543210');
    expect(phoneError('+91 98765 43210')).toBe('');
  });
  test('short, long, landline-like and empty numbers are turned down with a plain reason', () => {
    expect(phoneError('98765')).toMatch(/10-digit/);
    expect(phoneError('98765432100')).toMatch(/10-digit/);
    expect(phoneError('1234567890')).toMatch(/start with 6, 7, 8 or 9/);
    expect(phoneError('')).toMatch(/enter your mobile/i);
    expect(phoneError('', { required: false })).toBe('');
  });
});

describe('email, name, address, text', () => {
  test('email: trimmed, any case; needs name@domain.tld', () => {
    expect(emailError('  Ravi@Example.COM ')).toBe('');
    expect(emailError('ravi@example')).toMatch(/name@example\.com/);
    expect(emailError('')).toMatch(/enter your email/i);
    expect(emailError('', { required: false })).toBe('');
  });
  test('name: letters, 2..80', () => {
    expect(nameError('Ravi')).toBe('');
    expect(nameError(' ')).toMatch(/enter your name/i);
    expect(nameError('R')).toMatch(/at least 2/);
    expect(nameError('x'.repeat(81))).toMatch(/under 80/);
    expect(nameError('12345')).toMatch(/letters/);
    expect(nameError('रवि कुमार')).toBe('');
  });
  test('address and capped text', () => {
    expect(addressError('MG Road, Pune')).toBe('');
    expect(addressError('abc')).toMatch(/little more/);
    expect(textError('', { label: 'a subject', max: 100 })).toBe('Please enter a subject.');
    expect(textError('x'.repeat(101), { label: 'a subject', max: 100 })).toMatch(/under 100/);
    expect(textError('', { label: 'x', max: 10, required: false })).toBe('');
  });
});

describe('dates', () => {
  const today = '2026-12-30';
  test('join start date: today up to 30 days ahead', () => {
    expect(startDateBounds(today)).toEqual({ min: today, max: '2027-01-29' });
    expect(startDateError(today, today)).toBe('');
    expect(startDateError('2027-01-29', today)).toBe('');
    expect(startDateError('2026-12-29', today)).toMatch(/past/);
    expect(startDateError('2027-01-30', today)).toMatch(/30 days/);
    expect(startDateError('', today)).toMatch(/pick a start date/i);
    expect(startDateError('2027-02-30', today)).toMatch(/real date/);
  });
  test('date of birth: never in the future, age 10..110', () => {
    expect(dobError('', {}, today)).toBe('');
    expect(dobError('1995-06-15', {}, today)).toBe('');
    expect(dobError('2027-01-01', {}, today)).toMatch(/future/);
    expect(dobError('2020-01-01', {}, today)).toMatch(/at least 10/);
    expect(dobError('1900-01-01', {}, today)).toMatch(/year of birth/);
  });
  test('calendar maths crosses months and years', () => {
    expect(addDaysYmd('2026-12-30', 3)).toBe('2027-01-02');
  });
});

describe('PIN', () => {
  test('format: exactly 6 digits', () => {
    expect(pinFormatError('482913')).toBe('');
    expect(pinFormatError('4829')).toMatch(/6-digit PIN/);
  });
  test('a new PIN follows the server rules', () => {
    expect(newPinError('583920')).toBe('');
    expect(newPinError('111111')).toMatch(/same digit/);
    expect(newPinError('123456')).toMatch(/straight run/);
    expect(newPinError('987654')).toMatch(/straight run/);
    expect(newPinError('121212')).toMatch(/repeating/);
    expect(newPinError('583583')).toMatch(/repeating/);
    expect(newPinError('456712', '9845671230')).toMatch(/mobile number/);
    expect(newPinError('58392')).toMatch(/6 digits/);
  });
});

describe('measurements and photos', () => {
  test('numbers outside realistic ranges are turned down; empty is fine', () => {
    expect(measurementError('weightKg', '72.5')).toBe('');
    expect(measurementError('weightKg', '')).toBe('');
    expect(measurementError('weightKg', '5')).toBe('Weight should be between 20 and 350 kg.');
    expect(measurementError('bodyFatPct', '90')).toBe('Body fat should be between 2 and 75%.');
    expect(measurementError('armsCm', 'abc')).toMatch(/number/);
  });
  test('photos: JPG/PNG/WebP up to 20 MB', () => {
    expect(photoError(file('image/jpeg', 3))).toBe('');
    expect(photoError(file('image/webp', 3))).toBe('');
    expect(photoError(file('image/gif', 1))).toMatch(/JPG, PNG or WebP/);
    expect(photoError(file('image/png', 25))).toMatch(/under 20 MB/);
    expect(photoError(null)).toBe('');
  });
});

describe('server field errors', () => {
  test('a 400 naming one of the form\'s fields is put on that field, in plain words', () => {
    expect(serverFieldError({ field: 'email', message: 'email already exists' }, ['email', 'phone'] as const))
      .toEqual({ field: 'email', message: expect.stringMatching(/already registered/) });
    expect(serverFieldError({ field: 'startDate', message: 'Pick a start date between today and 30 days from now.' }, ['startDate'] as const))
      .toEqual({ field: 'startDate', message: 'Pick a start date between today and 30 days from now.' });
  });
  test('unknown fields and missing data are ignored', () => {
    expect(serverFieldError({ field: 'plan', message: 'x' }, ['email'] as const)).toBeNull();
    expect(serverFieldError({ message: 'x' }, ['email'] as const)).toBeNull();
    expect(serverFieldError(null, ['email'] as const)).toBeNull();
  });
});
