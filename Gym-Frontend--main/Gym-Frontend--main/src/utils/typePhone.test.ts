import { describe, expect, test } from 'vitest';
import { typePhone } from './helpers';

const typeEach = (text: string) => [...text].reduce((value, ch) => typePhone(value + ch), '');

describe('typePhone (mobile number fields)', () => {
  test('never keeps more than 10 digits of the number', () => {
    expect(typeEach('98765432109999')).toBe('9876543210');
    expect(typePhone('98765 432 10 77')).toBe('9876543210');
  });
  test('drops letters and symbols', () => {
    expect(typeEach('98a76-5x4')).toBe('987654');
  });
  test('a typed or pasted +91 / 0 stays in front, still with only 10 digits after it', () => {
    expect(typeEach('+91 98765 43210 55')).toBe('+91 9876543210');
    expect(typePhone('+91 98765 43210')).toBe('+91 9876543210');
    expect(typeEach('0987654321099')).toBe('09876543210');
    expect(typePhone('919876543210')).toBe('9876543210');
  });
});

describe('a number that itself starts with 91', () => {
  test('is never turned into a different number by extra key presses', () => {
    expect(typeEach('912345678900')).toBe('9123456789');
  });
});
