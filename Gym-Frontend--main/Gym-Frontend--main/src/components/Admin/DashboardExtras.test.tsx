import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json } from '../../test/fetchMock';
import { AbsentCard, MonthCard, absentLine, targetView, turningAge } from './DashboardExtras';
import DashboardSection from './DashboardSection';

type Route = (url: string, init: RequestInit) => Response | undefined;
/** fetch answered by URL, recording every call */
const routeFetch = (route: Route) => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    return route(String(url), init) ?? json({ status: 'success', data: [] });
  }));
  return calls;
};

afterEach(() => { vi.unstubAllGlobals(); });

const month = (over: Partial<React.ComponentProps<typeof MonthCard>> = {}) => (
  <MonthCard monthName="March" todayYmd="2026-03-15" collected={50000} lastMonthSoFar={40000}
    moneyState="loaded" canEditTarget={false} {...over} />
);

describe('monthly target', () => {
  test('works out progress against a steady month', () => {
    expect(targetView(50000, 100000, '2026-03-15')).toEqual({ pct: 50, toGo: 50000, pace: 48387, status: 'onTrack' });
    expect(targetView(20000, 100000, '2026-03-15').status).toBe('behind');
    expect(targetView(120000, 100000, '2026-03-15')).toMatchObject({ pct: 100, toGo: 0, status: 'met' });
  });

  test('shows the bar, the percentage, what is left and the days left', async () => {
    routeFetch((url) => (url.includes('/api/settings') ? json({ status: 'success', data: { monthlyTarget: 100000 } }) : undefined));
    render(month());
    const bar = await screen.findByRole('progressbar', { name: /monthly target/i });
    expect(bar).toHaveAttribute('aria-valuenow', '50');
    expect(screen.getByText('50%')).toBeInTheDocument();
    expect(screen.getByText('₹50,000', { selector: 'span.st-num' })).toBeInTheDocument();
    expect(screen.getByText('16 days left')).toBeInTheDocument();
    expect(screen.getByText('On track')).toBeInTheDocument();
    // Not the owner: no way to change it
    expect(screen.queryByRole('button', { name: /edit monthly target|set target/i })).not.toBeInTheDocument();
  });

  test('the owner can set a target; it is saved and confirmed', async () => {
    const user = userEvent.setup();
    const calls = routeFetch((url, init) => {
      if (!url.includes('/api/settings')) return undefined;
      if (init.method === 'PATCH') return json({ status: 'success', data: { monthlyTarget: 200000 } });
      return json({ status: 'success', data: { monthlyTarget: 0 } });
    });
    render(month({ canEditTarget: true }));
    await user.click(await screen.findByRole('button', { name: 'Set target' }));
    await user.type(screen.getByLabelText('Monthly target (₹)'), '200000');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('progressbar', { name: /monthly target/i })).toHaveAttribute('aria-valuenow', '25');
    const patch = calls.find((c) => c.init.method === 'PATCH');
    expect(patch?.url).toMatch(/\/api\/settings$/);
    expect(JSON.parse(String(patch?.init.body))).toEqual({ monthlyTarget: 200000 });
    expect(screen.getByRole('button', { name: /edit monthly target/i })).toBeInTheDocument();
  });

  test('a bad amount is refused before saving, and a server refusal shows its message', async () => {
    const user = userEvent.setup();
    const calls = routeFetch((url, init) => {
      if (!url.includes('/api/settings')) return undefined;
      if (init.method === 'PATCH') return json({ status: 'error', field: 'monthlyTarget', message: 'Monthly target must be an amount from 0 to 10,00,00,000.' }, 400);
      return json({ status: 'success', data: { monthlyTarget: 100000 } });
    });
    render(month({ canEditTarget: true }));
    await user.click(await screen.findByRole('button', { name: /edit monthly target/i }));
    const box = screen.getByLabelText('Monthly target (₹)');
    await user.clear(box);
    await user.type(box, 'abc');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/enter an amount/i);
    expect(calls.some((c) => c.init.method === 'PATCH')).toBe(false);

    await user.clear(box);
    await user.type(box, '5');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/must be an amount/i);
  });

  test('money staff who are not the owner see nothing when no target is set', async () => {
    const calls = routeFetch((url) => (url.includes('/api/settings') ? json({ status: 'success', data: { monthlyTarget: 0 } }) : undefined));
    render(month());
    await waitFor(() => expect(calls.some((c) => c.url.includes('/api/settings'))).toBe(true));
    expect(screen.queryByText(/set a monthly target/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  test('staff without money access get neither the month card nor the target', async () => {
    const calls = routeFetch((url) => (url.includes('/api/settings') ? json({ status: 'success', data: { monthlyTarget: 100000 } }) : undefined));
    render(<DashboardSection users={[]} dashboardStats={{ total: 0, paid: 0, pending: 0, expired: 0, monthly: 0, twoMonth: 0, threeMonth: 0, sixMonth: 0, yearly: 0, expiringSoon: 0, totalRevenue: 0 }}
      usersState="ready" onRetryUsers={vi.fn()} moneyState="loaded" onRefreshMoney={vi.fn()} hideRevenue membershipEntries={[]} onNavigateToMembers={vi.fn()} isOwner />);
    await screen.findByRole('heading', { name: /not seen for 7\+ days/i });
    expect(screen.queryByRole('region', { name: /so far/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByText(/collected today/i)).not.toBeInTheDocument();
    expect(calls.some((c) => /\/api\/settings(\?|$)/.test(c.url))).toBe(false);
  }, 15_000);
});

describe('not seen lately', () => {
  const absent = [
    { _id: 'a', name: 'Rohan Mehta', phone: '9876543210', plan: '1month', lastCheckIn: '2026-03-01T04:00:00.000Z', daysAbsent: 12 },
    { _id: 'b', name: 'Sara Khan', phone: '', plan: '3months', lastCheckIn: null, daysAbsent: 9 },
  ];

  test('lists who has been away, with a WhatsApp nudge where there is a number', async () => {
    const user = userEvent.setup();
    const onSeeAll = vi.fn();
    const calls = routeFetch((url) => (url.includes('/api/attendance/absent') ? json({ status: 'success', days: 7, count: 2, data: absent }) : undefined));
    render(<AbsentCard gymName="Ironside" onSeeAll={onSeeAll} />);
    const card = await screen.findByRole('region', { name: /not seen for 7\+ days/i });
    expect(await within(card).findByText('Rohan Mehta')).toBeInTheDocument();
    expect(within(card).getByText(/last visit 12 days ago/i)).toBeInTheDocument();
    expect(within(card).getByText(/no visits yet/i)).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: /message rohan mehta on whatsapp/i })).toHaveAttribute('href', expect.stringContaining('wa.me/919876543210'));
    expect(within(card).queryByRole('link', { name: /message sara khan/i })).not.toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'See all' }));
    expect(onSeeAll).toHaveBeenCalled();

    await user.click(within(card).getByRole('button', { name: '30d' }));
    await waitFor(() => expect(calls.some((c) => c.url.includes('days=30'))).toBe(true));
    expect(await screen.findByRole('heading', { name: /not seen for 30\+ days/i })).toBeInTheDocument();
  });

  test('is hidden for staff without attendance access', async () => {
    const calls = routeFetch((url) => (url.includes('/api/attendance/absent') ? json({ status: 'error' }, 403) : undefined));
    const { container } = render(<AbsentCard gymName="Ironside" />);
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  test('wording', () => {
    expect(absentLine({ lastCheckIn: null, daysAbsent: 20 })).toBe('No visits yet');
    expect(absentLine({ lastCheckIn: 'x', daysAbsent: 1 })).toBe('Last visit yesterday');
    expect(turningAge('1998-03-15T00:00:00.000Z', '2026-03-15')).toBe(28);
    expect(turningAge('', '2026-03-15')).toBeNull();
  });
});
