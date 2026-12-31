import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { json } from '../test/fetchMock';

const day = 864e5;
const todayIST = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const base = {
  id: '64f0c0ffee0000000000a1b2', name: 'Ravi Kumar', phone: '9876543210', email: 'ravi@example.test', gender: 'Male', address: 'MG Road, Pune',
  plan: '3months', startDate: new Date(Date.now() - 20 * day).toISOString(), endDate: new Date(Date.now() + 23 * day).toISOString(),
  daysLeft: 23, subscriptionState: 'active', paymentStatus: 'confirmed', paymentMethod: 'cash', hasCustomPin: true,
  stats: { totalDays: 40, monthDays: 1, checkedInToday: true, todayCheckInTime: new Date().toISOString() }, mustChangePin: false,
  renewals: [{ plan: '3months', previousPlan: '1month', startDate: new Date(Date.now() - 20 * day).toISOString(), endDate: new Date(Date.now() + 70 * day).toISOString(), paymentMethod: 'online', renewedAt: new Date().toISOString(), newAmount: 4500 }],
};

const signedInAs = (member: Record<string, unknown>, opts: { failOtherMonths?: boolean } = {}) => {
  localStorage.setItem('member_session', '1');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes('/api/member/session')) return json({ status: 'success', token: 't1', mustChangePin: false });
    if (u.includes('/api/member/profile')) return json({ status: 'success', member });
    if (u.includes('/api/member/attendance-calendar')) {
      if (!u.includes(`month=${todayIST.slice(0, 7)}`)) return opts.failOtherMonths ? json({ status: 'error', message: 'down' }, 500) : json({ status: 'success', attendance: [] });
      return json({ status: 'success', attendance: [{ date: todayIST, checkInTime: `${todayIST}T01:00:00.000Z` }] });
    }
    return json({ status: 'error', message: 'not used here' }, 404);
  }));
};

const openTab = async (name: string) => {
  vi.resetModules();
  const { default: MemberPortal } = await import('./MemberPortal');
  render(<MemoryRouter initialEntries={['/member']}><MemberPortal /></MemoryRouter>);
  const nav = await screen.findByRole('navigation', { name: /member app/i });
  await userEvent.click(within(nav).getByRole('button', { name: new RegExp(`^${name}`, 'i') }));
};

afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

describe('member app: visits', () => {
  test('lists the days you came with times, and steps between months', async () => {
    signedInAs(base);
    await openTab('visits');
    const list = await screen.findByRole('list', { name: /days you came/i });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(within(list).getByText(/6:30 am/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /previous month/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /next month/i })).toHaveAttribute('aria-disabled', 'true');
  });

  test('last month never shows this month\'s visits', async () => {
    signedInAs(base);
    await openTab('visits');
    await screen.findByRole('list', { name: /days you came/i });
    await userEvent.click(screen.getByRole('button', { name: /previous month/i }));
    expect(await screen.findByText(/^no visits in /i)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: /days you came/i })).not.toBeInTheDocument();
  });

  test('a month that fails to load says so and offers a retry', async () => {
    signedInAs(base, { failOtherMonths: true });
    await openTab('visits');
    await screen.findByRole('list', { name: /days you came/i });
    await userEvent.click(screen.getByRole('button', { name: /previous month/i }));
    const alert = (await screen.findAllByRole('alert')).find((el) => /visits/i.test(el.textContent || ''))!;
    expect(alert).toBeTruthy();
    expect(within(alert).getByText(/couldn.t load/i)).toBeInTheDocument();
    expect(within(alert).getByRole('button', { name: /try again/i })).toBeInTheDocument();
    expect(screen.queryByText(/^no visits in /i)).not.toBeInTheDocument();
  });
});

describe('member app: me', () => {
  test('membership details read as a plain list, with payment in words and past renewals', async () => {
    signedInAs({ ...base, paymentStatus: 'pending' });
    await openTab('me');
    const details = await screen.findByRole('region', { name: /your membership/i });
    expect(within(details).getByText('9876543210')).toBeInTheDocument();
    expect(within(details).getByText(/being checked/i)).toBeInTheDocument();
    const history = screen.getByRole('list', { name: /renewal history/i });
    expect(within(history).getByText('₹4,500')).toBeInTheDocument();
  });

  test('the phone-only placeholder email is never shown', async () => {
    signedInAs({ ...base, email: 'walkin.9876543210@noemail.local' });
    await openTab('me');
    const details = await screen.findByRole('region', { name: /your membership/i });
    expect(within(details).queryByText(/noemail/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /edit details/i }));
    const dialog = await screen.findByRole('dialog', { name: /edit your details/i });
    expect(within(dialog).getByLabelText(/^email$/i)).toHaveValue('');
  });

  test('edit details opens a dialog with labelled fields', async () => {
    signedInAs(base);
    await openTab('me');
    await userEvent.click(await screen.findByRole('button', { name: /edit details/i }));
    const dialog = await screen.findByRole('dialog', { name: /edit your details/i });
    expect(within(dialog).getByLabelText(/^name( \*)?$/i)).toHaveValue('Ravi Kumar');
    expect(within(dialog).getByLabelText(/^email( \*)?$/i)).toHaveValue('ravi@example.test');
    expect(within(dialog).getByLabelText(/^address( \*)?$/i)).toHaveValue('MG Road, Pune');
    expect(within(dialog).getByRole('radio', { name: 'Male' })).toBeChecked();
  });
});
