import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json } from '../../test/fetchMock';
import type { User } from '../../types/user';
import { toISTDateString } from '../../utils/helpers';
import FollowUpsSection from './FollowUpsSection';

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

let absent: () => Response;
let absentCalls = 0;
beforeEach(() => {
  localStorage.clear();
  absentCalls = 0;
  absent = () => json({ status: 'success', data: [] });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('/api/attendance/absent')) { absentCalls += 1; return absent(); }
    return json({ status: 'success', data: {} });
  }));
});

type Props = React.ComponentProps<typeof FollowUpsSection>;
const setup = (over: Partial<Props> = {}) => {
  const props: Props = { users: [], usersState: 'ready', onRetryUsers: vi.fn(), onSelectUser: vi.fn(), ...over };
  const view = render(<FollowUpsSection {...props} />);
  return { props, view };
};

describe('Follow-ups', () => {
  test('lists memberships ending soon with a WhatsApp reminder, widening to 7 days on request', async () => {
    setup({ users: [member({ _id: 'a', name: 'Aarav Mehta', endDate: endIn(2) }), member({ _id: 'b', name: 'Bela Rao', endDate: endIn(6) })] });
    const link = screen.getByRole('link', { name: /message aarav mehta on whatsapp/i });
    expect(decodeURIComponent(link.getAttribute('href') || '')).toMatch(/^https:\/\/wa\.me\/919876543210\?text=Hi Aarav/);
    expect(screen.queryByText('Bela Rao')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: '7 days' }));
    expect(screen.getByText('Bela Rao')).toBeInTheDocument();
  });

  test('leaves out frozen members, guests and unpaid joins', () => {
    setup({ users: [
      member({ _id: 'f', name: 'Frozen One', endDate: endIn(1), isFrozen: true }),
      member({ _id: 'g', name: 'Guest One', endDate: endIn(1), isGuest: true } as Partial<User> & { _id: string }),
      member({ _id: 'p', name: 'Unpaid One', endDate: endIn(1), paymentStatus: 'pending' }),
      member({ _id: 'k', name: 'Kept One', endDate: endIn(1) }),
    ] });
    expect(screen.getByText('Kept One')).toBeInTheDocument();
    expect(screen.queryByText(/frozen one|guest one|unpaid one/i)).not.toBeInTheDocument();
  });

  test('a sent reminder moves the row to "Messaged today" and stays there after a reload', async () => {
    const users = [member({ _id: 'a', name: 'Aarav Mehta', endDate: endIn(1) }), member({ _id: 'b', name: 'Bela Rao', endDate: endIn(2) })];
    const { view } = setup({ users });
    await userEvent.click(screen.getByRole('link', { name: /message aarav mehta/i }));
    const done = screen.getByRole('list', { name: /messaged today/i });
    expect(within(done).getByText('Aarav Mehta')).toBeInTheDocument();
    view.unmount();
    setup({ users });
    expect(within(screen.getByRole('list', { name: /messaged today/i })).getByText('Aarav Mehta')).toBeInTheDocument();
  });

  test('a member who has already asked to renew is not told to renew again', () => {
    setup({ users: [member({ _id: 'r', name: 'Renewing One', endDate: endIn(1), pendingRenewal: { requestedPlan: '3month' } })] });
    expect(screen.queryByText('Renewing One')).not.toBeInTheDocument();
  });

  test('a shop buyer kept as a guest still shows under store dues, greeted by name only', async () => {
    setup({ users: [member({ _id: 'g', name: 'Ravi Shah (Guest)', isGuest: true, storeBalance: 450 } as Partial<User> & { _id: string })] });
    await userEvent.click(screen.getByRole('button', { name: /^store dues/i }));
    const link = screen.getByRole('link', { name: /message ravi shah \(guest\)/i });
    expect(decodeURIComponent(link.getAttribute('href') || '')).toContain('text=Hi Ravi,');
  });

  test('with nobody on any list the headline says so, not "everyone messaged"', async () => {
    setup();
    expect(await screen.findByText(/no one to remind today/i)).toBeInTheDocument();
    expect(screen.queryByText(/has been messaged/i)).not.toBeInTheDocument();
  });

  test('after messaging, focus moves on to the next person', async () => {
    setup({ users: [member({ _id: 'a', name: 'Aarav Mehta', endDate: endIn(1) }), member({ _id: 'b', name: 'Bela Rao', endDate: endIn(2) })] });
    await userEvent.click(screen.getByRole('link', { name: /^message aarav mehta/i }));
    expect(screen.getByRole('link', { name: /^message bela rao/i })).toHaveFocus();
  });

  test('someone without a usable number is still listed, with no WhatsApp link', () => {
    setup({ users: [member({ _id: 'n', name: 'No Phone', phone: '', endDate: endIn(1) })] });
    expect(screen.getByText('No Phone')).toBeInTheDocument();
    expect(screen.getByText(/no mobile number/i)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /message no phone/i })).not.toBeInTheDocument();
  });

  test('lapsed shows the last 30 days unless "Any time" is picked', async () => {
    setup({ users: [member({ _id: 'r', name: 'Recent Lapse', endDate: endIn(-5) }), member({ _id: 'o', name: 'Old Lapse', endDate: endIn(-90) })] });
    await userEvent.click(screen.getByRole('button', { name: /^lapsed/i }));
    expect(screen.getByText('Recent Lapse')).toBeInTheDocument();
    expect(screen.queryByText('Old Lapse')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: /any time/i }));
    expect(screen.getByText('Old Lapse')).toBeInTheDocument();
  });

  test('store dues lists who owes the shop, biggest first', async () => {
    setup({ users: [member({ _id: 's', name: 'Small Due', storeBalance: 120 } as Partial<User> & { _id: string }), member({ _id: 'l', name: 'Large Due', storeBalance: 900 } as Partial<User> & { _id: string })] });
    await userEvent.click(screen.getByRole('button', { name: /^store dues/i }));
    const names = screen.getAllByRole('button', { name: /due$/i }).map((b) => b.textContent);
    expect(names[0]).toMatch(/large due/i);
    expect(screen.getAllByText('₹900').length).toBeGreaterThan(0);
  });

  test('"Not coming in" loads from the server and offers Try again when it fails', async () => {
    absent = () => { throw new TypeError('Failed to fetch'); };
    setup();
    await userEvent.click(screen.getByRole('button', { name: /^not coming in/i }));
    expect(await screen.findByText(/couldn.t load/i)).toBeInTheDocument();
    absent = () => json({ status: 'success', data: [{ _id: 'x', name: 'Away Member', phone: '9876500000', plan: '1month', endDate: endIn(20), lastCheckIn: null, daysAbsent: 12 }] });
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Away Member')).toBeInTheDocument();
    expect(absentCalls).toBeGreaterThanOrEqual(2);
  });

  test('search narrows the list and the name opens the profile', async () => {
    const aarav = member({ _id: 'a', name: 'Aarav Mehta', endDate: endIn(1) });
    const { props } = setup({ users: [aarav, member({ _id: 'b', name: 'Bela Rao', endDate: endIn(1) })] });
    await userEvent.type(screen.getByRole('searchbox', { name: /search/i }), 'bela');
    expect(screen.queryByText('Aarav Mehta')).not.toBeInTheDocument();
    await userEvent.clear(screen.getByRole('searchbox', { name: /search/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Aarav Mehta' }));
    expect(props.onSelectUser).toHaveBeenCalledWith(aarav);
  });

  test('while members load it says so instead of "nobody to follow up"', () => {
    setup({ usersState: 'loading' });
    expect(screen.queryByText(/nobody/i)).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/loading/i);
  });
});
