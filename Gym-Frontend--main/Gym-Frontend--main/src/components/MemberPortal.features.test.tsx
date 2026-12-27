import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { json } from '../test/fetchMock';

const day = 864e5;
const member = {
  id: '64f0c0ffee0000000000a1b2', name: 'Ravi Kumar', phone: '9876543210', email: 'ravi@example.test', gender: 'Male', address: 'MG Road, Pune',
  plan: '1month', startDate: new Date(Date.now() - 27 * day).toISOString(), endDate: new Date(Date.now() + 3 * day).toISOString(),
  daysLeft: 3, subscriptionState: 'active', paymentStatus: 'confirmed', paymentMethod: 'cash', hasCustomPin: true,
  stats: { totalDays: 4, monthDays: 1, checkedInToday: false }, mustChangePin: false,
};

const ALL_OFF = { checkinQr: false, checkinFingerprint: false, plans: false, store: false, memberRenewal: false, aiCoach: false };

const open = async (features: Record<string, boolean>) => {
  localStorage.setItem('member_session', '1');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes('/api/settings/gym-info')) return json({ status: 'success', data: { gymInfo: { name: 'Ironside Fitness', features } } });
    if (u.includes('/api/member/session')) return json({ status: 'success', token: 't1', mustChangePin: false });
    if (u.includes('/api/member/profile')) return json({ status: 'success', member });
    if (u.includes('/api/member/attendance-calendar')) return json({ status: 'success', attendance: [] });
    if (u.includes('/api/member/renewal-options')) return json({ status: 'success', plans: [], pending: null });
    if (u.includes('/api/member/store-orders')) return json({ status: 'success', orders: [] });
    if (u.includes('/api/member/plans')) return json({ status: 'success', plans: [] });
    return json({ status: 'error', message: 'not used here' }, 404);
  }));
  vi.resetModules();
  const { default: MemberPortal } = await import('./MemberPortal');
  render(<MemoryRouter initialEntries={['/member']}><MemberPortal /></MemoryRouter>);
  return screen.findByRole('navigation', { name: /member app/i });
};
const tab = async (nav: HTMLElement, name: string) => userEvent.click(within(nav).getByRole('button', { name: new RegExp(`^${name}`, 'i') }));

afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

describe('member app follows the gym\'s switches', () => {
  test('with QR check-in off there is no scan button, and with renewing off the pass sends you to the desk', async () => {
    const nav = await open(ALL_OFF);
    await screen.findByText(/please renew at the front desk/i);
    expect(screen.queryByRole('button', { name: /check in/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /renew now/i })).not.toBeInTheDocument();
    await tab(nav, 'me');
    expect(screen.queryByRole('heading', { name: /renew/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /store orders/i })).not.toBeInTheDocument();
  });

  test('with plans and the AI coach off, Fitness shows neither', async () => {
    const nav = await open(ALL_OFF);
    await tab(nav, 'fitness');
    expect(screen.queryByRole('heading', { name: /ask the coach/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /meals today/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /your plan from the gym/i })).not.toBeInTheDocument();
  });

  test('with everything on, the same screens offer them', async () => {
    const nav = await open({});
    expect(await screen.findByRole('button', { name: /check in/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /renew now/i })).toBeInTheDocument();
    await tab(nav, 'fitness');
    expect(await screen.findByRole('heading', { name: /ask the coach/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /meals today/i })).toBeInTheDocument();
  });
});
