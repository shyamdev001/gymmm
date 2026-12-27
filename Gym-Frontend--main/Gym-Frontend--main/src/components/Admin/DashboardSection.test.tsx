import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockFetch, json } from '../../test/fetchMock';
import type { User } from '../../types/user';
import { toISTDateString } from '../../utils/helpers';
import DashboardSection from './DashboardSection';

// An IST calendar day `offset` days from today, ending the way the server stores it
const endIn = (offset: number) => {
  const ymd = toISTDateString(new Date(Date.now() + offset * 864e5));
  return new Date(`${ymd}T18:29:59.999Z`).toISOString();
};

const member = (over: Partial<User> & { _id: string }): User => ({
  name: `Member ${over._id}`, email: '', phone: '9876543210', dob: '', photo: '', plan: '1month',
  startDate: '2026-01-01T00:00:00.000Z', endDate: endIn(60), paymentMethod: 'cash',
  paymentStatus: 'confirmed', subscriptionStatus: 'active', ...over,
} as User);

const stats = { total: 0, paid: 0, pending: 0, expired: 0, monthly: 0, twoMonth: 0, threeMonth: 0, sixMonth: 0, yearly: 0, expiringSoon: 0, totalRevenue: 0 };

type Props = React.ComponentProps<typeof DashboardSection>;
const setup = (over: Partial<Props> = {}) => {
  const props: Props = {
    users: [],
    dashboardStats: stats,
    usersState: 'ready',
    onRetryUsers: vi.fn(),
    moneyState: 'loaded',
    onRefreshMoney: vi.fn(),
    hideRevenue: true,
    membershipEntries: [],
    onNavigateToMembers: vi.fn(),
    ...over,
  };
  render(<DashboardSection {...props} />);
  return props;
};

beforeEach(() => {
  mockFetch(json({ status: 'success', data: [] }));
});

describe('dashboard: never claims "all clear" before it knows', () => {
  test('while members load it shows a loading state, not "No one to call"', () => {
    setup({ usersState: 'loading' });
    expect(screen.queryByText(/no one to call/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/nothing waiting/i)).not.toBeInTheDocument();
    expect(screen.getByText(/loading members to call/i)).toBeInTheDocument();
  });

  test('when members fail to load it says so and offers Retry', async () => {
    const user = userEvent.setup();
    const props = setup({ usersState: 'error' });
    expect(screen.queryByText(/no one to call/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/nothing waiting/i)).not.toBeInTheDocument();
    const work = screen.getByRole('region', { name: /to call/i });
    expect(within(work).getByText(/couldn't load members/i)).toBeInTheDocument();
    await user.click(within(work).getByRole('button', { name: /retry/i }));
    expect(props.onRetryUsers).toHaveBeenCalled();
  });

  test('money is not shown as ₹0 while payments load, and a failure offers Retry', async () => {
    const user = userEvent.setup();
    const onRetryMoney = vi.fn();
    const { unmount } = render(<DashboardSection users={[]} dashboardStats={stats} usersState="ready" onRetryUsers={vi.fn()}
      moneyState="loading" onRefreshMoney={vi.fn()} onRetryMoney={onRetryMoney} membershipEntries={[]} onNavigateToMembers={vi.fn()} />);
    expect(screen.queryByText(/₹\s*0\b/)).not.toBeInTheDocument();
    expect(screen.queryByText(/nothing confirmed/i)).not.toBeInTheDocument();
    unmount();

    render(<DashboardSection users={[]} dashboardStats={stats} usersState="ready" onRetryUsers={vi.fn()}
      moneyState="error" onRefreshMoney={vi.fn()} onRetryMoney={onRetryMoney} membershipEntries={[]} onNavigateToMembers={vi.fn()} />);
    expect(screen.getAllByText(/couldn't load payments/i).length).toBeGreaterThan(0);
    await user.click(screen.getAllByRole('button', { name: /retry/i })[0]);
    expect(onRetryMoney).toHaveBeenCalled();
  }, 20_000); // waits on a retry cycle: slow when the whole suite runs in parallel
});

describe('dashboard: money stays honest', () => {
  test('the revenue chart waits for payments instead of drawing ₹0', () => {
    setup({ hideRevenue: false, moneyState: 'loading' });
    expect(screen.queryByText(/collected in/i)).not.toBeInTheDocument();
    expect(screen.getByText(/loading revenue/i)).toBeInTheDocument();
  });

  test('a failed background refresh says the figures may be old', () => {
    setup({ hideRevenue: false, moneyState: 'loaded', moneyStale: true });
    expect(screen.getByText(/couldn't refresh payments/i)).toBeInTheDocument();
  });

  test('coming back to the dashboard reloads payments once', () => {
    const props = setup({ hideRevenue: false, moneyState: 'loaded' });
    expect(props.onRefreshMoney).toHaveBeenCalledTimes(1);
  });
});

describe('dashboard: actions match what the person may do', () => {
  test('without renew access there is no Renew button, but Remind stays', () => {
    setup({ users: [member({ _id: 'a', name: 'Aditya Shah', endDate: endIn(-1) })] });
    expect(screen.getByRole('link', { name: /remind aditya shah/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /renew aditya shah/i })).not.toBeInTheDocument();
  });

  test('with renew access, Renew hands the member over', async () => {
    const user = userEvent.setup();
    const onRenewUser = vi.fn();
    setup({ users: [member({ _id: 'a', name: 'Aditya Shah', endDate: endIn(-1) })], onRenewUser });
    await user.click(screen.getByRole('button', { name: /renew aditya shah/i }));
    expect(onRenewUser).toHaveBeenCalledWith(expect.objectContaining({ _id: 'a' }));
  });

  test('unpaid joins link to the unpaid members, not to Renewals', async () => {
    const user = userEvent.setup();
    const props = setup({ users: [member({ _id: 'p', name: 'Dev Patel', paymentStatus: 'pending' })], onOpenRenewals: vi.fn() });
    const box = screen.getByRole('region', { name: /payments to check/i });
    expect(within(box).queryByRole('button', { name: /open renewals/i })).not.toBeInTheDocument();
    await user.click(within(box).getByRole('button', { name: /see unpaid/i }));
    expect(props.onNavigateToMembers).toHaveBeenCalledWith('pending');
  }, 15_000); // renders the whole dashboard: slow when the full suite runs in parallel

  test('a long group expands in place, showing the same people it counted', async () => {
    const user = userEvent.setup();
    const users = Array.from({ length: 8 }, (_, i) => member({ _id: `l${i}`, name: `Lapsed ${i}`, endDate: endIn(-(i + 1)) }));
    const props = setup({ users });
    const group = screen.getByRole('list', { name: /lapsed in the last 30 days/i });
    expect(within(group).getAllByRole('listitem')).toHaveLength(6);
    await user.click(screen.getByRole('button', { name: /show all 8/i }));
    expect(within(group).getAllByRole('listitem')).toHaveLength(8);
    expect(props.onNavigateToMembers).not.toHaveBeenCalled();
  });
});
