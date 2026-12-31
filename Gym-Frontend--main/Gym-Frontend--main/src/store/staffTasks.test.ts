import { describe, expect, test } from 'vitest';
import { canDoTask, type StaffInfo } from './useAuthStore';

const trainer: StaffInfo = { id: 't1', name: 'Tara', role: 'trainer' };
const desk: StaffInfo = { id: 'r1', name: 'Desk', role: 'receptionist' };

describe('canDoTask (mirrors the server route guards)', () => {
  test('owner, or a session without staff details, can do everything', () => {
    expect(canDoTask(null, 'freezeMember')).toBe(true);
    expect(canDoTask({ id: 'o', name: 'Owner', role: 'owner' }, 'removeCheckIn')).toBe(true);
  });

  test('a trainer with default access gets none of the member writes', () => {
    for (const task of ['addMember', 'editMember', 'approvePayment', 'freezeMember', 'remindMember', 'memberReceipts',
      'assignTrainer', 'memberPin', 'reviewPhotos', 'removeCheckIn', 'renewMember', 'rejectRenewal'] as const) {
      expect(canDoTask(trainer, task)).toBe(false);
    }
  });

  test('a trainer granted Renewals can renew and reject renewals, nothing more', () => {
    const t = { ...trainer, permissions: { sections: ['attendance', 'members', 'renewals'], actions: {} as never } };
    expect(canDoTask(t, 'renewMember')).toBe(true);
    expect(canDoTask(t, 'rejectRenewal')).toBe(true);
    expect(canDoTask(t, 'approvePayment')).toBe(false);
    expect(canDoTask(t, 'editMember')).toBe(false);
  });

  test('reception follows its sections: no Renewals means no reject-renewal', () => {
    expect(canDoTask(desk, 'editMember')).toBe(true);
    expect(canDoTask(desk, 'rejectRenewal')).toBe(true);
    const noRenewals = { ...desk, permissions: { sections: ['members', 'attendance'], actions: {} as never } };
    expect(canDoTask(noRenewals, 'rejectRenewal')).toBe(false);
    expect(canDoTask(noRenewals, 'approvePayment')).toBe(true);
  });
});
