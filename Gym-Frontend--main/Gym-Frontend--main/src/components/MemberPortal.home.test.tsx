import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { json } from '../test/fetchMock';

const day = 864e5;
const base = {
  id: '64f0c0ffee0000000000a1b2', name: 'Ravi Kumar', phone: '9876543210', plan: '3months',
  startDate: new Date(Date.now() - 20 * day).toISOString(), endDate: new Date(Date.now() + 23 * day).toISOString(),
  daysLeft: 23, subscriptionState: 'active', paymentStatus: 'confirmed', hasCustomPin: true,
  stats: { totalDays: 40, monthDays: 9, checkedInToday: false }, renewals: [], mustChangePin: false,
};

const signedInAs = (member: Record<string, unknown>) => {
  localStorage.setItem('member_session', '1');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes('/api/member/session')) return json({ status: 'success', token: 't1', mustChangePin: false });
    if (u.includes('/api/member/profile')) return json({ status: 'success', member });
    if (u.includes('/api/member/attendance-calendar')) return json({ status: 'success', attendance: [] });
    return json({ status: 'error', message: 'not used here' }, 404);
  }));
};

const renderPortal = async () => {
  vi.resetModules();
  const { default: MemberPortal } = await import('./MemberPortal');
  return render(<MemoryRouter initialEntries={['/member']}><MemberPortal /></MemoryRouter>);
};

afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

describe('member app: home', () => {
  test('the pass shows the member, days left, valid-until date and a live clock', async () => {
    signedInAs(base);
    await renderPortal();
    const pass = await screen.findByRole('article', { name: /ravi kumar/i });
    expect(within(pass).getByText('23')).toBeInTheDocument();
    expect(within(pass).getByText(/days left/i)).toBeInTheDocument();
    expect(within(pass).getByText(/valid until/i)).toBeInTheDocument();
    expect(within(pass).getByText(/live pass/i)).toBeInTheDocument();
    expect(within(pass).getByText(/\d{2}:\d{2}:\d{2}/)).toBeInTheDocument();
  });

  test('check in sits in the dock until the member has checked in today', async () => {
    signedInAs(base);
    const first = await renderPortal();
    expect(await screen.findByRole('button', { name: /^check in/i })).toBeInTheDocument();
    first.unmount();

    signedInAs({ ...base, stats: { ...base.stats, checkedInToday: true, todayCheckInTime: new Date().toISOString() } });
    await renderPortal();
    await screen.findByRole('article', { name: /ravi kumar/i });
    expect(screen.queryByRole('button', { name: /^check in/i })).not.toBeInTheDocument();
    expect(screen.getByText(/checked in at/i)).toBeInTheDocument();
  });

  test('an expired membership says so plainly and offers renewal', async () => {
    signedInAs({ ...base, daysLeft: -4, subscriptionState: 'expired', endDate: new Date(Date.now() - 4 * day).toISOString() });
    await renderPortal();
    const pass = await screen.findByRole('article', { name: /ravi kumar/i });
    expect(within(pass).getByText(/ended 4 days ago/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^renew now$/i })).toBeInTheDocument();
  });

  test('a paused membership is called paused, not counted down', async () => {
    signedInAs({ ...base, isFrozen: true, frozenAt: new Date(Date.now() - 3 * day).toISOString() });
    await renderPortal();
    const pass = await screen.findByRole('article', { name: /ravi kumar/i });
    expect(within(pass).getByText(/paused/i)).toBeInTheDocument();
  });

  test('four named tabs, the current one marked, and a named sign-out button', async () => {
    signedInAs(base);
    await renderPortal();
    const nav = await screen.findByRole('navigation', { name: /member app/i });
    const tabs = within(nav).getAllByRole('button');
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(['Pass', 'Fitness', 'Visits', 'Me']);
    expect(tabs[0]).toHaveAttribute('aria-current', 'page');
    await userEvent.click(tabs[2]);
    expect(tabs[2]).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: /^sign out$/i })).toBeInTheDocument();
  });
});
