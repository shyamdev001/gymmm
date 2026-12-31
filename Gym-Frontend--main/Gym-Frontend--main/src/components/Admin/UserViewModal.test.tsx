import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { json } from '../../test/fetchMock';
import { useAuthStore, type StaffInfo } from '../../store/useAuthStore';
import type { User } from '../../types/user';
import UserViewModal from './UserViewModal';

const dayFromToday = (n: number) => new Date(Date.now() + n * 864e5).toISOString();
const member = (over: Partial<User> = {}): User => ({
  _id: '65f00000000000001a2b3c4d', name: 'Rohan Das', email: '', phone: '9820044444', dob: '', photo: '', plan: '1month',
  startDate: dayFromToday(-35), endDate: dayFromToday(-5), paymentMethod: 'cash', paymentStatus: 'confirmed', subscriptionStatus: 'expired',
  ...over,
} as User);

const renderModal = (user: User, props: Partial<React.ComponentProps<typeof UserViewModal>> = {}) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <UserViewModal user={user} onClose={vi.fn()} onOpenFullPage={vi.fn()} {...props} />
  </QueryClientProvider>,
);
const signInAs = (staff: StaffInfo | null) => useAuthStore.setState({ staff });

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => json({ status: 'success', data: {} })));
});
afterEach(() => { vi.unstubAllGlobals(); signInAs(null); });

describe('Member quick view: freeze and renew', () => {
  test('a lapsed member offers Renew, not Freeze (the server refuses to pause an ended plan)', () => {
    const onRenew = vi.fn();
    renderModal(member(), { onRenew });
    expect(screen.queryByRole('button', { name: /freeze membership/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^renew$/i }));
    expect(onRenew).toHaveBeenCalledWith(expect.objectContaining({ name: 'Rohan Das' }));
  });

  test('without a renew handler, Renew opens the full member page', () => {
    const onOpenFullPage = vi.fn();
    renderModal(member(), { onOpenFullPage });
    fireEvent.click(screen.getByRole('button', { name: /^renew$/i }));
    expect(onOpenFullPage).toHaveBeenCalledTimes(1);
  });

  test('a current member can be frozen and has no Renew button', () => {
    renderModal(member({ endDate: dayFromToday(20), subscriptionStatus: 'active' }));
    expect(screen.getByRole('button', { name: /freeze membership/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^renew$/i })).not.toBeInTheDocument();
  });

  test('a frozen member can always be resumed', () => {
    renderModal(member({ isFrozen: true, endDate: dayFromToday(-2) }));
    expect(screen.getByRole('button', { name: /resume membership/i })).toBeInTheDocument();
  });

  test('an unpaid member cannot be frozen', () => {
    renderModal(member({ paymentStatus: 'pending', endDate: dayFromToday(20) }));
    expect(screen.queryByRole('button', { name: /freeze membership/i })).not.toBeInTheDocument();
  });

  test('staff without the right to renew do not see Renew', () => {
    signInAs({ id: 'r1', name: 'Desk', role: 'receptionist', permissions: { sections: ['attendance'], actions: {} as never } });
    renderModal(member());
    expect(screen.queryByRole('button', { name: /^renew$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /freeze membership/i })).not.toBeInTheDocument();
  });
});
