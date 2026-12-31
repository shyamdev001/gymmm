import { describe, expect, it, test } from 'vitest';
import type { User } from '../types/user';
import { buildWorklist, whenText, reminderText, firstName, arrivalMarks, takenBetween, waLink, bookCounts, activeByPlan, isActiveMember, usualSoFar, usualLine, STRIP_MINUTES } from './dashboardWork';

// End of an IST calendar day, stored the way the server stores it (UTC instant)
const endOn = (ymd: string) => new Date(`${ymd}T18:29:59.999Z`).toISOString();

const member = (over: Partial<User> & { _id: string }): User => ({
  name: `Member ${over._id}`, email: '', phone: '9876543210', dob: '', photo: '', plan: '1month',
  startDate: '2026-11-01T00:00:00.000Z', endDate: endOn('2026-12-30'), paymentMethod: 'cash',
  paymentStatus: 'confirmed', subscriptionStatus: 'active', ...over,
} as User);

const TODAY = '2026-12-23';

describe('buildWorklist', () => {
  it('lists members ending today to 7 days ahead, soonest first', () => {
    const w = buildWorklist([
      member({ _id: 'a', endDate: endOn('2026-12-30') }), // 7 days
      member({ _id: 'b', endDate: endOn('2026-12-23') }), // today
      member({ _id: 'c', endDate: endOn('2026-12-31') }), // 8 days, out
      member({ _id: 'd', endDate: endOn('2026-12-25') }),
    ], TODAY);
    expect(w.endingSoon.map((i) => [i.user._id, i.daysLeft])).toEqual([['b', 0], ['d', 2], ['a', 7]]);
  });

  it('lists members lapsed in the last 30 days, most recent first, and counts older ones', () => {
    const w = buildWorklist([
      member({ _id: 'old', endDate: endOn('2026-10-01') }),
      member({ _id: 'y', endDate: endOn('2026-12-22') }),
      member({ _id: 'm', endDate: endOn('2026-11-23') }), // exactly 30 days ago, in
      member({ _id: 'n', endDate: endOn('2026-11-22') }), // 31, out
      member({ _id: 'w', endDate: endOn('2026-12-16') }),
    ], TODAY);
    expect(w.lapsed.map((i) => [i.user._id, i.daysLeft])).toEqual([['y', -1], ['w', -7], ['m', -30]]);
    expect(w.olderLapsed).toBe(2);
  });

  it('leaves out guests, frozen members and bad dates', () => {
    const w = buildWorklist([
      member({ _id: 'g', isGuest: true, endDate: endOn('2026-12-24') } as Partial<User> & { _id: string }),
      member({ _id: 'f', isFrozen: true, endDate: endOn('2026-12-20') }),
      member({ _id: 'x', endDate: 'not a date' }),
    ], TODAY);
    expect(w.endingSoon).toEqual([]);
    expect(w.lapsed).toEqual([]);
    expect(w.olderLapsed).toBe(0);
  });

  it('puts unpaid joins and waiting renewal requests under payments to check, not the call lists', () => {
    const w = buildWorklist([
      member({ _id: 'p', paymentStatus: 'pending', endDate: endOn('2026-12-24') }),
      member({ _id: 'r', pendingRenewal: { requestedPlan: '3months' } as User['pendingRenewal'], endDate: endOn('2026-12-20') }),
      member({ _id: 'ok', endDate: endOn('2027-03-01') }),
    ], TODAY);
    expect(w.toCheck.map((u) => u._id)).toEqual(['p', 'r']);
    expect(w.endingSoon).toEqual([]);
    expect(w.lapsed).toEqual([]);
  });
});

describe('whenText', () => {
  it('says plainly when a membership ends or ended', () => {
    expect(whenText(0, endOn('2026-12-23'))).toBe('Ends today');
    expect(whenText(1, endOn('2026-12-24'))).toBe('Ends tomorrow');
    expect(whenText(2, endOn('2026-12-25'))).toBe('Ends Friday');
    expect(whenText(7, endOn('2026-12-30'))).toBe('Ends 30 Dec');
    expect(whenText(-1, endOn('2026-12-22'))).toBe('Ended yesterday');
    expect(whenText(-12, endOn('2026-12-11'))).toBe('Ended 12 days ago');
  });
});

describe('reminderText and firstName', () => {
  it('writes a short WhatsApp reminder with the date', () => {
    expect(firstName('  Kabir  Singh ')).toBe('Kabir');
    expect(reminderText('Kabir Singh', 'Ironside Fitness', 2, endOn('2026-12-25')))
      .toBe('Hi Kabir, your membership at Ironside Fitness ends on 25 Dec. Renew at the front desk or reply here to keep your place. – Ironside Fitness');
    expect(reminderText('Sana Khan', 'Ironside Fitness', -3, endOn('2026-12-20')))
      .toBe('Hi Sana, your membership at Ironside Fitness ended on 20 Dec. Renew at the front desk or reply here and we will get you back in. – Ironside Fitness');
  });
});

describe('arrivalMarks', () => {
  it('places each check-in by IST minutes from 5 am and keeps names, in time order', () => {
    const marks = arrivalMarks([
      { userName: 'B', checkInTime: '2026-12-23T01:00:00.000Z' }, // 06:30 IST
      { userName: 'A', checkInTime: '2026-12-22T23:45:00.000Z' }, // 05:15 IST
      { userName: 'Late', checkInTime: '2026-12-23T18:00:00.000Z' }, // 23:30 IST, out of range
      { userName: 'Bad', checkInTime: 'x' },
    ]);
    expect(marks).toEqual([
      { id: '2026-12-22T23:45:00.000Z|1', name: 'A', minute: 15, time: '5:15 am' },
      { id: '2026-12-23T01:00:00.000Z|0', name: 'B', minute: 90, time: '6:30 am' },
    ]);
  });
});

describe('takenBetween', () => {
  it('adds confirmed payments whose IST day falls in the range', () => {
    const entries = [
      { amount: 1500, paymentStatus: 'confirmed', date: '2026-12-23T04:00:00.000Z' },
      { amount: 999, paymentStatus: 'pending', date: '2026-12-23T04:00:00.000Z' },
      { amount: 2500, paymentStatus: 'confirmed', date: '2026-12-01T04:00:00.000Z', paidAt: '2026-12-22T19:00:00.000Z' }, // paid 23 Dec IST
      { amount: 700, paymentStatus: 'confirmed', date: '2026-11-30T19:00:00.000Z' }, // 1 Dec IST
    ];
    expect(takenBetween(entries, '2026-12-23', '2026-12-23')).toBe(4000);
    expect(takenBetween(entries, '2026-12-01', '2026-12-23')).toBe(4700);
  });

  it('skips entries with an unreadable date instead of throwing', () => {
    const entries = [
      { amount: 500, paymentStatus: 'confirmed', date: 'garbage' },
      { amount: 800, paymentStatus: 'confirmed', date: '2026-12-23T04:00:00.000Z' },
    ];
    expect(takenBetween(entries, '2026-12-23', '2026-12-23')).toBe(800);
  });
});

describe('waLink', () => {
  it('builds a wa.me link only for a valid Indian mobile number', () => {
    expect(waLink('098765 43210', 'Hi & bye')).toBe('https://wa.me/919876543210?text=Hi%20%26%20bye');
    expect(waLink('+91 98765-43210', 'x')).toBe('https://wa.me/919876543210?text=x');
    expect(waLink('12345', 'x')).toBeNull();
    expect(waLink('', 'x')).toBeNull();
    expect(waLink(undefined, 'x')).toBeNull();
  });
});

describe('bookCounts and activeByPlan', () => {
  const list = [
    member({ _id: 'a', endDate: endOn('2027-01-10'), plan: '1month' }),
    member({ _id: 'b', endDate: endOn('2026-12-23'), plan: '3months' }), // ends today: still active
    member({ _id: 'c', endDate: endOn('2026-12-01') }), // lapsed
    member({ _id: 'f', endDate: endOn('2026-12-01'), isFrozen: true }), // frozen, not lapsed
    member({ _id: 'p', endDate: endOn('2027-02-01'), paymentStatus: 'pending', plan: '1month' }),
    member({ _id: 'g', isGuest: true, endDate: endOn('2027-01-01') } as Partial<User> & { _id: string }),
  ];

  it('counts members without guests, using IST days', () => {
    expect(bookCounts(list, TODAY)).toEqual({ members: 5, active: 3, frozen: 1, lapsed: 1, unpaid: 1 });
  });

  it('groups members whose plan has not ended by plan, biggest first', () => {
    expect(activeByPlan(list, TODAY)).toEqual({ total: 3, plans: [['1month', 2], ['3month', 1]] });
  });
});

describe('the usual day', () => {
  const usual = { days: 3, startHour: 5, binMinutes: 30, early: 1, bins: [0, 0, 4, 0, 0, 0, 6, ...new Array(29).fill(0)] };

  test('counts how many have usually arrived by a point in the day, part-way through a half hour', () => {
    expect(usualSoFar(usual, 0)).toBe(1); // 5 am: only the early ones
    expect(usualSoFar(usual, 75)).toBe(3); // 6:15 am: halfway through the 6:00 half hour
    expect(usualSoFar(usual, 300)).toBe(11); // 10 am
    expect(usualSoFar(usual, STRIP_MINUTES)).toBe(11);
  });

  test('says what is usual only when there is enough history and anyone usually came', () => {
    expect(usualLine(usual, 300, false)).toBe('Usually about 11 by this time.');
    expect(usualLine(usual, STRIP_MINUTES, true)).toBe('Usually about 11 in a whole day.');
    expect(usualLine({ ...usual, days: 1 }, 300, false)).toBeNull();
    expect(usualLine({ ...usual, early: 0 }, 30, false)).toBeNull();
    expect(usualLine(null, 300, false)).toBeNull();
  });

  test('before 5 am it does not count people who have not arrived yet', () => {
    expect(usualLine(usual, 0, false, true)).toBeNull();
  });
});

describe('isActiveMember (shared by the dashboard and Reports)', () => {
  const today = '2026-03-10';
  const m = (over: Record<string, unknown>) => ({ _id: 'x', name: 'X', endDate: '2026-03-20T00:00:00.000Z', paymentStatus: 'confirmed', ...over }) as never;
  test('a member whose plan has not ended is active, the end day included', () => {
    expect(isActiveMember(m({}), today)).toBe(true);
    expect(isActiveMember(m({ endDate: '2026-03-10T15:00:00.000Z' }), today)).toBe(true);
  });
  test('frozen, lapsed, deleted and guests are not active', () => {
    expect(isActiveMember(m({ isFrozen: true }), today)).toBe(false);
    expect(isActiveMember(m({ endDate: '2026-03-09T10:00:00.000Z' }), today)).toBe(false);
    expect(isActiveMember(m({ isDeleted: true }), today)).toBe(false);
    expect(isActiveMember(m({ isGuest: true }), today)).toBe(false);
  });
  test('bookCounts.active uses the same rule', () => {
    const users = [m({}), m({ isFrozen: true }), m({ endDate: '2026-03-01T00:00:00.000Z' }), m({ paymentStatus: 'pending' })];
    const c = bookCounts(users, today);
    expect(c.active).toBe(users.filter((u) => isActiveMember(u, today)).length);
    expect(c).toMatchObject({ active: 2, frozen: 1, lapsed: 1, unpaid: 1 });
  });
});
