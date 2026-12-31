import type { StaffNotice } from '../hooks/useStaffNotifications';

const inr = (n?: number) => (typeof n === 'number' && Number.isFinite(n) ? `₹${Math.round(n).toLocaleString('en-IN')}` : '');
const how = (m?: string) => (m === 'online' ? 'Paying online' : m === 'cash' ? 'Cash at the desk' : '');
const join = (...parts: Array<string | undefined | false>) => parts.filter(Boolean).join(' · ');

/** What a staff notification says, and the page its Open button goes to. */
export function noticeText(n: StaffNotice): { title: string; detail: string; section: string } {
  switch (n.type) {
    case 'renewal_request':
      return { title: `Renewal request from ${n.name}`, detail: join(n.plan, how(n.method), inr(n.amount)), section: 'renewals' };
    case 'new_join':
      return { title: `${n.name} joined online`, detail: join(n.plan, how(n.method), inr(n.amount)), section: 'members' };
    case 'inquiry':
      return n.visit
        ? { title: `${n.name} wants to visit`, detail: 'Call to fix a time', section: 'inbox' }
        : { title: `New inquiry from ${n.name}`, detail: n.subject || '', section: 'inbox' };
    case 'store_order':
      return { title: `Shop order from ${n.name}`, detail: join(n.items ? `${n.items} ${n.items === 1 ? 'item' : 'items'}` : '', inr(n.amount)), section: 'store' };
    case 'payment_paid':
      return {
        title: `Payment received from ${n.name}`,
        detail: join(n.kind === 'renewal' ? 'Online renewal' : n.kind === 'join' ? 'Online joining fee' : 'Online payment', inr(n.amount)),
        section: n.kind === 'renewal' ? 'renewals' : 'members',
      };
    case 'store_payment_paid':
      return { title: `Shop payment received from ${n.name}`, detail: join('Paid online', inr(n.amount)), section: 'store' };
  }
}
