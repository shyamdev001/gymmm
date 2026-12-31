import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { json } from '../../test/fetchMock';
import { useAuthStore, type StaffInfo } from '../../store/useAuthStore';
import type { User } from '../../types/user';
import MemberDetailPage from './MemberDetailPage';

vi.mock('./plans/MemberPlansPanel', () => ({ default: () => null }));

const dayFromToday = (n: number) => new Date(Date.now() + n * 864e5).toISOString();
const member = (over: Partial<User> = {}): User => ({
  _id: '65f00000000000001a2b3c4d', name: 'Asha Rao', email: '', phone: '9876543210', dob: '', photo: '', plan: '1month',
  startDate: dayFromToday(-27), endDate: dayFromToday(3), paymentMethod: 'cash', paymentStatus: 'confirmed', subscriptionStatus: 'active',
  ...over,
} as User);

const renderPage = (user: User) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemberDetailPage user={user} backLabel="Members" onBack={vi.fn()} onRefresh={vi.fn()} onEdit={vi.fn()} onNotify={vi.fn()}
      onPrintThermal={vi.fn()} onApprovePayment={vi.fn()} onApproveRenewal={vi.fn()} onRejectRenewal={vi.fn()} />
  </QueryClientProvider>,
);
const signInAs = (staff: StaffInfo | null) => useAuthStore.setState({ staff });

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('/api/staff/trainers')) return json({ status: 'success', data: [{ id: 't1', name: 'Tara' }] });
    return json({ status: 'success', data: {} });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); signInAs(null); });

describe('Member page actions follow what the server allows', () => {
  test('the owner sees every action', async () => {
    signInAs(null);
    renderPage(member());
    expect(screen.getByRole('button', { name: /edit or renew/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /freeze membership/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /renewal reminder/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /view receipt/i })).toBeInTheDocument();
    expect(await screen.findByRole('combobox', { name: /personal trainer/i })).toBeInTheDocument();
  });

  test('a trainer only gets what works for them (mark present), not edits that would be refused', () => {
    signInAs({ id: 't1', name: 'Tara', role: 'trainer' });
    renderPage(member({ paymentStatus: 'pending' }));
    expect(screen.getByRole('button', { name: /mark present/i })).toBeInTheDocument();
    for (const name of [/edit/i, /approve payment/i, /freeze membership/i, /renewal reminder/i, /print slip/i, /receipt/i]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('combobox', { name: /personal trainer/i })).not.toBeInTheDocument();
  });

  test('"Reject renewal" needs the Renewals section; approving does not', () => {
    signInAs({
      id: 'r1', name: 'Desk', role: 'receptionist',
      permissions: { sections: ['members', 'attendance'], actions: {} as never },
    });
    renderPage(member({ pendingRenewal: { requestedPlan: '3month' } as User['pendingRenewal'] }));
    expect(screen.getByRole('button', { name: /approve renewal/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reject renewal/i })).not.toBeInTheDocument();
  });
});
