import { describe, expect, it } from 'vitest';
import { noticeText } from './staffNoticeText';
import { parseNotice } from '../hooks/useStaffNotifications';

const at = '2026-12-31T10:00:00.000Z';

describe('staff notification text', () => {
  it('a renewal request names the member, plan, how they pay and the amount', () => {
    const t = noticeText({ type: 'renewal_request', at, memberId: 'm1', name: 'Asha Verma', plan: '3 Months', method: 'cash', amount: 3500 });
    expect(t.title).toBe('Renewal request from Asha Verma');
    expect(t.detail).toBe('3 Months · Cash at the desk · ₹3,500');
    expect(t.section).toBe('renewals');
  });

  it('leaves the amount out when the server sent none (staff without money access)', () => {
    const t = noticeText({ type: 'store_order', at, id: 's1', name: 'Guest', items: 2 });
    expect(t.detail).toBe('2 items');
    expect(t.detail).not.toContain('₹');
  });

  it('a visit request from the website asks the desk to call', () => {
    const t = noticeText({ type: 'inquiry', at, id: 'c1', name: 'Neha Rao', subject: 'Visit request', visit: true });
    expect(t.title).toBe('Neha Rao wants to visit');
    expect(t.section).toBe('inbox');
  });

  it('online payments open the right page', () => {
    expect(noticeText({ type: 'payment_paid', at, memberId: 'm1', name: 'A', kind: 'renewal', amount: 1 }).section).toBe('renewals');
    expect(noticeText({ type: 'payment_paid', at, memberId: 'm1', name: 'A', kind: 'join', amount: 1 }).section).toBe('members');
    expect(noticeText({ type: 'store_payment_paid', at, id: 's', name: 'A' }).section).toBe('store');
  });
});

describe('reading stream messages', () => {
  it('accepts known events and ignores anything else', () => {
    expect(parseNotice(JSON.stringify({ type: 'new_join', at, memberId: 'm', name: 'Kiran' }))?.type).toBe('new_join');
    expect(parseNotice(JSON.stringify({ type: 'CHECK_IN', name: 'x' }))).toBeNull();
    expect(parseNotice(JSON.stringify({ type: 'inquiry' }))).toBeNull();
    expect(parseNotice('not json')).toBeNull();
  });
});
