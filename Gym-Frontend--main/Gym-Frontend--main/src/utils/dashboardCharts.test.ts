import { describe, expect, it } from 'vitest';
import type { User } from '../types/user';
import { dailyTakings, methodSplit, memberMix, monthlyJoins, renewalsDue, renewalOutcome } from './dashboardCharts';

const endOn = (ymd: string) => new Date(`${ymd}T18:29:59.999Z`).toISOString();
const member = (over: Partial<User> & { _id: string }): User => ({
  name: `Member ${over._id}`, email: '', phone: '9876543210', dob: '', photo: '', plan: '1month',
  startDate: '2026-11-01T00:00:00.000Z', endDate: endOn('2027-01-30'), paymentMethod: 'cash',
  paymentStatus: 'confirmed', subscriptionStatus: 'active', ...over,
} as User);
const entry = (over: Record<string, unknown>) => ({
  type: 'join', date: '2026-12-20T05:00:00.000Z', duration: '1month', amount: 1000, paymentMode: 'cash',
  plan: '1month', paymentStatus: 'confirmed', userId: 'u1', ...over,
}) as never;

const TODAY = '2026-12-24';

describe('dailyTakings', () => {
  it('sums confirmed money per IST day over the window, oldest first, by the day it was paid', () => {
    const rows = dailyTakings([
      entry({ amount: 1500, paidAt: '2026-12-24T03:00:00.000Z' }),
      entry({ amount: 500, date: '2026-12-23T20:00:00.000Z' }), // 1:30 am IST on the 24th
      entry({ amount: 900, paymentStatus: 'pending', paidAt: '2026-12-24T03:00:00.000Z' }),
      entry({ amount: 700, paidAt: '2026-12-10T03:00:00.000Z' }),
      entry({ amount: 999, paidAt: '2026-11-01T03:00:00.000Z' }), // outside 14 days
    ], TODAY, 14);
    expect(rows).toHaveLength(14);
    expect(rows[13]).toMatchObject({ date: '2026-12-24', amount: 2000, label: '24 Dec' });
    expect(rows[0]).toMatchObject({ date: '2026-12-11', amount: 0 });
    expect(rows.reduce((s, r) => s + r.amount, 0)).toBe(2000);
  });
});

describe('methodSplit', () => {
  it('groups confirmed money in the range by payment method, biggest first, with readable names', () => {
    const rows = methodSplit([
      entry({ amount: 300, paymentMode: 'UPI' }),
      entry({ amount: 200, paymentMode: 'upi ' }),
      entry({ amount: 400, paymentMode: 'cash' }),
      entry({ amount: 50, paymentMode: '' }),
      entry({ amount: 999, paymentMode: 'card', paymentStatus: 'pending' }),
      entry({ amount: 999, paymentMode: 'card', date: '2026-10-01T05:00:00.000Z' }),
    ], '2026-12-01', TODAY);
    expect(rows).toEqual([
      { method: 'UPI', amount: 500 },
      { method: 'Cash', amount: 400 },
      { method: 'Other', amount: 50 },
    ]);
  });
});

describe('memberMix', () => {
  it('puts every member in exactly one group, guests left out', () => {
    const mix = memberMix([
      member({ _id: 'a' }), // active
      member({ _id: 'b', endDate: endOn('2026-12-28') }), // ending this week
      member({ _id: 'c', endDate: endOn('2026-12-10') }), // lapsed
      member({ _id: 'd', isFrozen: true, endDate: endOn('2026-12-10') }),
      member({ _id: 'e', paymentStatus: 'pending' }),
      member({ _id: 'f', isGuest: true }),
    ], TODAY);
    expect(mix).toEqual([
      { key: 'active', label: 'Active', count: 1 },
      { key: 'ending', label: 'Ending this week', count: 1 },
      { key: 'unpaid', label: 'Payment due', count: 1 },
      { key: 'frozen', label: 'Frozen', count: 1 },
      { key: 'lapsed', label: 'Lapsed', count: 1 },
    ]);
  });
});

describe('monthlyJoins', () => {
  it('counts joins and renewals per IST month for the last months, skipping failed payments', () => {
    const rows = monthlyJoins([
      entry({ type: 'join', date: '2026-12-02T05:00:00.000Z' }),
      entry({ type: 'renewal', date: '2026-12-03T05:00:00.000Z', paymentStatus: 'pending' }),
      entry({ type: 'renewal', date: '2026-11-30T19:00:00.000Z' }), // 1 Dec in IST
      entry({ type: 'join', date: '2026-10-15T05:00:00.000Z' }),
      entry({ type: 'join', date: '2026-12-05T05:00:00.000Z', paymentStatus: 'failed' }),
      entry({ type: 'join', date: '2026-01-05T05:00:00.000Z' }), // too old
    ], TODAY, 3);
    expect(rows).toEqual([
      { month: '2026-10', label: 'Oct', joins: 1, renewals: 0 },
      { month: '2026-11', label: 'Nov', joins: 0, renewals: 0 },
      { month: '2026-12', label: 'Dec', joins: 1, renewals: 2 },
    ]);
  });
});

describe('renewalsDue', () => {
  it('counts memberships ending on each of the coming days, frozen and guests left out', () => {
    const rows = renewalsDue([
      member({ _id: 'a', endDate: endOn('2026-12-24') }),
      member({ _id: 'b', endDate: endOn('2026-12-24') }),
      member({ _id: 'c', endDate: endOn('2026-12-30') }),
      member({ _id: 'd', endDate: endOn('2026-12-30'), isFrozen: true }),
      member({ _id: 'e', endDate: endOn('2026-12-30'), isGuest: true }),
      member({ _id: 'f', endDate: endOn('2027-02-01') }),
    ], TODAY, 7);
    expect(rows).toHaveLength(7);
    expect(rows[0]).toMatchObject({ date: '2026-12-24', count: 2, label: '24 Dec' });
    expect(rows[6]).toMatchObject({ date: '2026-12-30', count: 1 });
    expect(rows.reduce((s, r) => s + r.count, 0)).toBe(3);
  });
});

describe('renewalOutcome', () => {
  it('compares members who renewed in the last 30 days with members who lapsed and have not', () => {
    const out = renewalOutcome(
      [
        member({ _id: 'u1' }),
        member({ _id: 'x', endDate: endOn('2026-12-10') }), // lapsed in window
        member({ _id: 'y', endDate: endOn('2026-10-01') }), // lapsed long ago
        member({ _id: 'z', endDate: endOn('2026-12-10'), isFrozen: true }),
      ],
      [
        entry({ type: 'renewal', userId: 'u1', date: '2026-12-20T05:00:00.000Z' }),
        entry({ type: 'renewal', userId: 'u1', date: '2026-12-21T05:00:00.000Z' }), // same member once
        entry({ type: 'renewal', userId: 'u2', date: '2026-12-01T05:00:00.000Z', paymentStatus: 'rejected' }),
        entry({ type: 'join', userId: 'u3', date: '2026-12-20T05:00:00.000Z' }),
      ],
      TODAY,
    );
    expect(out).toEqual({ renewed: 1, lapsed: 1, rate: 50 });
  });

  it('has no rate when nobody was due', () => {
    expect(renewalOutcome([], [], TODAY)).toEqual({ renewed: 0, lapsed: 0, rate: null });
  });
});
