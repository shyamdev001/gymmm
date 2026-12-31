import { describe, expect, test } from 'vitest';
import {
  FieldError, addDaysYmd, compact, dateError, deskStartWindow, emailError, fieldErrorFrom, fileError, firstInvalid,
  intError, moneyError, normalizePhone, parseMoney, passwordError, phoneError,
} from './validate';

describe('phone', () => {
  test('reads +91, a leading 0 and spaces the way the server does', () => {
    expect(normalizePhone('+91 98765 43210')).toBe('9876543210');
    expect(normalizePhone('098765-43210')).toBe('9876543210');
    expect(normalizePhone('9876543210')).toBe('9876543210');
    expect(normalizePhone('98765')).toBeNull();
    expect(normalizePhone('919876543210123')).toBeNull();
  });
  test('required or optional', () => {
    expect(phoneError('')).toMatch(/enter the mobile/i);
    expect(phoneError('', { required: false })).toBeUndefined();
    expect(phoneError('12345')).toMatch(/10-digit/);
    expect(phoneError('+91 98765 43210')).toBeUndefined();
  });
});

describe('email and password', () => {
  test('email', () => {
    expect(emailError(' a@b.co ')).toBeUndefined();
    expect(emailError('a@b')).toMatch(/valid email/i);
    expect(emailError('', { required: false })).toBeUndefined();
    expect(emailError(`${'a'.repeat(120)}@b.co`)).toMatch(/under 120/);
  });
  test('password matches the server rule: 8+ characters, letters and numbers', () => {
    expect(passwordError('')).toMatch(/enter a password/i);
    expect(passwordError('abc12')).toMatch(/8 characters/);
    expect(passwordError('abcdefgh')).toMatch(/letters and numbers/);
    expect(passwordError('12345678')).toMatch(/letters and numbers/);
    expect(passwordError('abcd1234')).toBeUndefined();
    expect(passwordError(`a1${'x'.repeat(127)}`)).toMatch(/too long/);
  });
});

describe('numbers', () => {
  test('money: plain amounts only, never negative, optional ₹ and commas', () => {
    expect(parseMoney('₹ 1,500')).toBe(1500);
    expect(parseMoney('2400.50')).toBe(2400.5);
    expect(parseMoney('-5')).toBeNaN();
    expect(parseMoney('1e3')).toBeNaN();
    expect(moneyError('')).toMatch(/enter the amount/i);
    expect(moneyError('0')).toBeUndefined();
    expect(moneyError('0', { allowZero: false })).toMatch(/above ₹0/);
    expect(moneyError('500', { max: 100 })).toMatch(/100 or less/);
  });
  test('whole numbers in a range', () => {
    expect(intError('12', { min: 1, max: 500 })).toBeUndefined();
    expect(intError('1.5', { min: 1, max: 500 })).toMatch(/whole number/);
    expect(intError('0', { min: 1, max: 500 })).toMatch(/1 to 500/);
    expect(intError('501', { min: 1, max: 500 })).toMatch(/1 to 500/);
    expect(intError('', { min: 1, max: 500, label: 'the sessions' })).toBe('Enter the sessions.');
  });
});

describe('dates', () => {
  test('adds days across months and years', () => {
    expect(addDaysYmd('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDaysYmd('2026-03-01', -1)).toBe('2026-02-28');
  });
  test('the desk window is 30 days either side of today', () => {
    expect(deskStartWindow('2026-12-30')).toEqual({ min: '2026-11-30', max: '2027-01-29' });
  });
  test('range and format', () => {
    expect(dateError('', { label: 'the start date' })).toBe('Choose the start date.');
    expect(dateError('2026-13-40')).toMatch(/valid date/i);
    expect(dateError('2027-03-01', { max: '2027-01-29', outside: 'Too far.' })).toBe('Too far.');
    expect(dateError('2027-01-01', { min: '2026-11-30', max: '2027-01-29' })).toBeUndefined();
  });
});

describe('files', () => {
  const file = (name: string, type: string, size: number) => {
    const f = new File(['x'], name, { type });
    Object.defineProperty(f, 'size', { value: size });
    return f;
  };
  const rule = { types: ['image/jpeg', 'image/png'], maxBytes: 5 * 1024 * 1024, typeMessage: 'Pick a JPG or PNG photo.' };
  test('type and size', () => {
    expect(fileError(file('a.jpg', 'image/jpeg', 1000), rule)).toBeUndefined();
    expect(fileError(file('a.gif', 'image/gif', 1000), rule)).toBe('Pick a JPG or PNG photo.');
    expect(fileError(file('a.png', 'image/png', 6 * 1024 * 1024), rule)).toMatch(/larger than 5 MB/);
    expect(fileError(file('plan.PDF', '', 10), { types: ['.pdf'], maxBytes: 100, typeMessage: 'PDF only.' })).toBeUndefined();
  });
});

describe('server answers and focus order', () => {
  test('keeps the field the server named', () => {
    const e = fieldErrorFrom({ status: 'error', field: 'amount', message: 'Enter an amount above ₹0' }, 'Failed');
    expect(e).toBeInstanceOf(FieldError);
    expect(e).toBeInstanceOf(Error);
    expect(e.field).toBe('amount');
    expect(e.message).toBe('Enter an amount above ₹0');
    expect(fieldErrorFrom({ success: false, error: 'Stock too high' }, 'Failed').message).toBe('Stock too high');
    expect(fieldErrorFrom(null, 'Failed')).toMatchObject({ message: 'Failed', field: undefined });
  });
  test('first invalid field in screen order', () => {
    const errors = compact({ name: undefined, phone: 'bad', email: 'bad' });
    expect(Object.keys(errors)).toEqual(['phone', 'email']);
    expect(firstInvalid(['name', 'email', 'phone'] as const, errors)).toBe('email');
  });
});
