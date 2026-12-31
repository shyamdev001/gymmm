import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { json } from '../test/fetchMock';
import Reports from './Reports';

// 2026: memberships 1,500 + 4,000, store 500 → 6,000 in; rent 2,000 out; 4,000 left.
// 2025: memberships 1,000 in; 300 out; 700 left.
const entries = [
  { _id: 'e1', plan: '1month', amount: 1500, paymentStatus: 'confirmed', date: '2026-03-05T06:00:00.000Z' },
  { _id: 'e2', plan: '3months', amount: 4000, paymentStatus: 'confirmed', date: '2026-03-12T06:00:00.000Z' },
  { _id: 'e3', plan: '1month', amount: 1000, paymentStatus: 'confirmed', date: '2025-06-01T06:00:00.000Z' },
  { _id: 'e4', plan: '1month', amount: 9999, paymentStatus: 'pending', date: '2026-03-20T06:00:00.000Z' },
];
const sale2026 = {
  _id: 's1', guestDetails: { name: 'Ravi', email: '', phone: '' }, createdAt: '2026-03-20T06:00:00.000Z', items: [],
  totalAmount: 500, paidAmount: 500, balanceAmount: 0, paymentMode: 'cash', paymentStatus: 'paid', orderStatus: 'completed',
  payments: [{ amount: 500, paymentMode: 'cash', paymentDate: '2026-03-20T06:00:00.000Z' }],
};
const users = [{ _id: 'u1', name: 'Asha', paymentStatus: 'confirmed', endDate: '2099-01-01', createdAt: '2026-03-05T06:00:00.000Z' }];

let prevExpenses: () => Response;
let ptReply: (url: string) => Response;
beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem('ui:reports.year', '2026');
  prevExpenses = () => json({ status: 'success', data: { expenses: [{ _id: 'x2', title: 'Bulb', amount: 300, date: '2025-02-01', category: 'Other' }] } });
  ptReply = () => json({ status: 'success', data: [] });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes('/api/expenses') && u.includes('year=2026')) return json({ status: 'success', data: { expenses: [{ _id: 'x1', title: 'Rent', amount: 2000, date: '2026-03-01', category: 'Rent' }] } });
    if (u.includes('/api/expenses')) return prevExpenses();
    if (u.includes('/api/store/sales') && u.includes('year=2026')) return json({ success: true, data: [sale2026] });
    if (u.includes('/api/store/sales')) return json({ success: true, data: [] });
    if (u.includes('/api/pt/commissions')) return ptReply(u);
    return json({ success: true, data: [] });
  }));
});

const renderReports = (props: Partial<React.ComponentProps<typeof Reports>> = {}) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Reports users={users} membershipEntries={entries as never} revenueState="loaded" {...props} />
    </QueryClientProvider>,
  );
};

describe('Reports', () => {
  test('the year’s totals add memberships and store money, minus what was spent', async () => {
    renderReports();
    const totals = await screen.findByRole('region', { name: 'Totals for 2026' });
    expect(await within(totals).findByText('₹6,000')).toBeInTheDocument();
    expect(within(totals).getByText('₹2,000')).toBeInTheDocument();
    expect(within(totals).getByText('₹4,000')).toBeInTheDocument();
    expect(within(totals).getByText(/memberships ₹5,500 · store ₹500/i)).toBeInTheDocument();
  });

  test('PT package money is part of what came in', async () => {
    ptReply = (u) => json({ status: 'success', data: u.includes('year=2026') ? [{ _id: 'p1', date: '2026-03-10T06:00:00.000Z', amount: 2500 }] : [] });
    renderReports();
    const totals = await screen.findByRole('region', { name: 'Totals for 2026' });
    expect(await within(totals).findByText('₹8,500')).toBeInTheDocument(); // 5,500 + 500 + 2,500 PT
    expect(within(totals).getByText(/memberships ₹5,500 · store ₹500 · PT ₹2,500/i)).toBeInTheDocument();
    expect(within(totals).getByText('₹6,500')).toBeInTheDocument(); // left over after 2,000
  });

  test('new members are counted by when they first joined, not when the record was made', async () => {
    const imported = [
      { _id: 'u2', name: 'Old timer', paymentStatus: 'confirmed', endDate: '2099-01-01', originalJoinDate: '2024-05-01T06:00:00.000Z', startDate: '2026-03-01T06:00:00.000Z', createdAt: '2026-03-02T06:00:00.000Z' },
      { _id: 'u3', name: 'New', paymentStatus: 'confirmed', endDate: '2099-01-01', startDate: '2026-03-03T06:00:00.000Z', createdAt: '2026-03-03T06:00:00.000Z' },
    ];
    renderReports({ users: imported });
    const totals = await screen.findByRole('region', { name: 'Totals for 2026' });
    expect(await within(totals).findByText(/1 joined in 2026/)).toBeInTheDocument();
  });

  test('"active now" follows the dashboard rule: frozen and lapsed members are not active', async () => {
    const people = [
      { _id: 'a', name: 'A', paymentStatus: 'confirmed', endDate: '2099-01-01', createdAt: '2026-03-05T06:00:00.000Z' },
      { _id: 'b', name: 'B', paymentStatus: 'confirmed', endDate: '2099-01-01', isFrozen: true, createdAt: '2026-03-05T06:00:00.000Z' },
      { _id: 'c', name: 'C', paymentStatus: 'confirmed', endDate: '2020-01-01', createdAt: '2026-03-05T06:00:00.000Z' },
      { _id: 'd', name: 'D', paymentStatus: 'pending', endDate: '2099-01-01', createdAt: '2026-03-05T06:00:00.000Z' },
    ];
    renderReports({ users: people });
    const totals = await screen.findByRole('region', { name: 'Totals for 2026' });
    const active = within(totals).getByText(/members right now/i, { selector: 'dt' }).parentElement as HTMLElement;
    expect(within(active).getByText('2')).toBeInTheDocument();
  });

  test('this year is set against last year', async () => {
    renderReports();
    const table = await screen.findByRole('table', { name: /2026 against 2025/i });
    expect(await within(table).findByText('₹700')).toBeInTheDocument();
  });

  test('if last year’s spending fails to load, the comparison says so instead of ₹0', async () => {
    prevExpenses = () => json({ message: 'down' }, 500);
    renderReports();
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn’t load/i);
    const table = screen.getByRole('table', { name: /2026 against 2025/i });
    expect(within(table).getAllByText(/couldn’t load/i).length).toBeGreaterThan(0);
    expect(within(table).queryByText('₹700')).not.toBeInTheDocument();
    expect(within(table).getByText('₹1,000')).toBeInTheDocument(); // came in is still known
    expect(within(screen.getByRole('region', { name: 'Totals for 2026' })).getByText('₹6,000')).toBeInTheDocument();
  });

  test('while membership money is still loading, totals are not shown as ₹0', async () => {
    renderReports({ revenueState: 'loading', membershipEntries: [] });
    const totals = await screen.findByRole('region', { name: 'Totals for 2026' });
    expect(within(totals).getAllByText(/working it out/i).length).toBeGreaterThan(0);
    expect(within(totals).queryByText('₹500')).not.toBeInTheDocument();
  });

  test('if membership money failed to load, it says so and can be retried', async () => {
    const onRetryRevenue = vi.fn();
    renderReports({ revenueState: 'error', membershipEntries: [], onRetryRevenue });
    expect(await screen.findByRole('alert')).toHaveTextContent(/membership payments/i);
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(onRetryRevenue).toHaveBeenCalled();
  });

  test('picking a month shows that month’s totals', async () => {
    renderReports();
    await screen.findByRole('region', { name: 'Totals for 2026' });
    await userEvent.selectOptions(screen.getByLabelText(/^period$/i), 'March');
    const totals = screen.getByRole('region', { name: 'Totals for March 2026' });
    expect(await within(totals).findByText('₹6,000')).toBeInTheDocument();
  });

  test('a member list that failed to load is not shown as 0 members', async () => {
    const onRetryUsers = vi.fn();
    renderReports({ users: [], usersState: 'error', onRetryUsers });
    const totals = await screen.findByRole('region', { name: 'Totals for 2026' });
    expect(within(totals).queryByText('0')).not.toBeInTheDocument();
    expect(screen.queryByText(/nobody joined/i)).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/member list/i);
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(onRetryUsers).toHaveBeenCalled();
  });
});
