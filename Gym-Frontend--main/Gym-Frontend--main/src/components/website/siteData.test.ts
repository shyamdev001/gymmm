import { describe, expect, test } from 'vitest';
import { describePlans, lowestMonthly, nameFromPhotoUrl, parseDays, parseTimes, phoneLabel, readGymHours, telHref } from './siteData';

const at = (iso: string) => new Date(iso); // local time

describe('opening hours', () => {
  test('reads the admin placeholders ("6 – 11 AM", "4 – 9 PM", "Mon – Sat")', () => {
    expect(parseTimes('6 – 11 AM')).toEqual([{ open: 360, close: 660 }]);
    expect(parseTimes('4 – 9 PM')).toEqual([{ open: 960, close: 1260 }]);
    expect(parseTimes('6:00 AM – 10:00 PM')).toEqual([{ open: 360, close: 1320 }]);
    expect(parseTimes('11 – 2 PM')).toEqual([{ open: 660, close: 840 }]);
    expect(parseTimes('05:00 - 22:30')).toEqual([{ open: 300, close: 1350 }]);
    expect(parseTimes('closed')).toBeNull();
    expect([...parseDays('Mon – Sat')!].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect([...parseDays('Daily')!].length).toBe(7);
    expect([...parseDays('All days except Sunday')!].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect([...parseDays('Mon - Sat, Sunday closed')!].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(parseDays('')).toBeNull();
  });

  const info = { footer: { openingHours: { days: 'Mon – Sat', morningHours: '6 – 11 AM', eveningHours: '4 – 9 PM' } } };

  test('open now, with the closing time', () => {
    const h = readGymHours(info, at('2026-12-29T07:30:00')); // Tuesday
    expect(h.status).toEqual({ open: true, label: 'Open now', detail: 'Closes 11:00 am' });
    expect(h.today).toBe('6:00 am – 11:00 am, 4:00 pm – 9:00 pm');
    expect(h.week!.find((r) => r.isToday)!.name).toBe('Tuesday');
    expect(h.week!.find((r) => r.name === 'Sunday')!.text).toBe('Closed');
  });

  test('closed between shifts says when it opens again', () => {
    expect(readGymHours(info, at('2026-12-29T13:00:00')).status).toEqual({ open: false, label: 'Closed now', detail: 'Opens 4:00 pm' });
  });

  test('after Saturday evening it opens on Monday', () => {
    expect(readGymHours(info, at('2027-01-02T22:00:00')).status!.detail).toBe('Opens Monday 6:00 am');
    expect(readGymHours(info, at('2027-01-03T10:00:00')).status!.detail).toBe('Opens tomorrow 6:00 am');
  });

  test('no badge is guessed when the days are not given', () => {
    const h = readGymHours({ businessHours: '6:00 AM – 10:00 PM' }, at('2026-12-29T07:30:00'));
    expect(h.status).toBeNull();
    expect(h.week).toBeNull();
    expect(h.summary).toBe('6:00 am – 10:00 pm');
  });

  test('nothing filled in shows nothing', () => {
    expect(readGymHours({ footer: { openingHours: { days: '', morningHours: '', eveningHours: '' } } }).summary).toBeNull();
  });
});

describe('plan prices', () => {
  const plans = [
    { id: '1month', name: '1 Month', months: 1, days: null, price: 1500 },
    { id: '3month', name: '3 Months', months: 3, days: null, price: 3900 },
    { id: 'yearly', name: '1 Year', months: 12, days: null, price: 11988 },
    { id: '15_days', name: '15 Days', months: 1, days: 15, price: 900 },
  ];
  test('per month, saving against monthly, and one best value', () => {
    const v = describePlans(plans);
    expect(v[0]).toMatchObject({ perMonth: null, save: null, bestValue: false });
    expect(v[1]).toMatchObject({ perMonth: 1300, save: 600, bestValue: false });
    expect(v[2]).toMatchObject({ perMonth: 999, save: 6012, bestValue: true });
    expect(v[3]).toMatchObject({ perMonth: null, save: null, bestValue: false });
    expect(lowestMonthly(plans)).toBe(999);
  });
  test('no saving is claimed when the longer plan costs more per month', () => {
    const v = describePlans([plans[0], { ...plans[1], price: 4800 }]);
    expect(v[1].save).toBeNull();
    expect(v.some((p) => p.bestValue)).toBe(false);
  });
});

describe('contact helpers', () => {
  test('phone links and labels', () => {
    expect(telHref('98000 00000')).toBe('tel:+919800000000');
    expect(phoneLabel('9800000000')).toBe('+91 98000 00000');
    expect(telHref('')).toBe('');
  });
  test('trainer names only when the file name reads like one', () => {
    expect(nameFromPhotoUrl('https://x/upload/v1/priya-sharma.jpg')).toBe('Priya Sharma');
    expect(nameFromPhotoUrl('https://x/upload/v1/IMG_20240101_123456.jpg')).toBe('');
    expect(nameFromPhotoUrl('https://x/upload/v1/kq8xvbrtmz.jpg')).toBe('');
  });
});
