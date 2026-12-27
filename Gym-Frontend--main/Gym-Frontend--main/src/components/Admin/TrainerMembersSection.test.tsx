import { describe, expect, test, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TrainerMembersSection from './TrainerMembersSection';
import type { User } from '../../types/user';

vi.mock('./plans/MemberPlansPanel', () => ({ default: ({ memberName }: { memberName: string }) => <div>Plans for {memberName}</div> }));

const dayFromToday = (n: number) => new Date(Date.now() + n * 864e5).toISOString();
const member = (over: Partial<User>): User => ({
  _id: Math.random().toString(16).slice(2), name: 'Member', email: '', phone: '9800000000', dob: '', photo: '', plan: '1month',
  startDate: dayFromToday(-20), endDate: dayFromToday(40), paymentMethod: 'cash', paymentStatus: 'confirmed', subscriptionStatus: 'active',
  ...over,
} as User);

const users = [
  member({ _id: 'a', name: 'Zoya Khan', endDate: dayFromToday(3) }),
  member({ _id: 'b', name: 'Arjun Nair', phone: '9811111111' }),
  member({ _id: 'c', name: 'Meera Joshi', endDate: dayFromToday(-5) }),
  member({ _id: 'd', name: 'Kunal Shah', isFrozen: true }),
];

describe('My members (trainer)', () => {
  test('lists assigned members by name with where each membership stands', () => {
    render(<TrainerMembersSection users={users} usersState="ready" />);
    const items = screen.getAllByRole('listitem');
    expect(items.map((i) => i.textContent)).toEqual([
      expect.stringContaining('Arjun Nair'), expect.stringContaining('Kunal Shah'), expect.stringContaining('Meera Joshi'), expect.stringContaining('Zoya Khan'),
    ]);
    expect(items[1]).toHaveTextContent(/paused/i);
    expect(items[2]).toHaveTextContent(/ended 5 days ago/i);
    expect(items[3]).toHaveTextContent(/ends in 3 days/i);
    expect(screen.getByText(/4 members are assigned to you/i)).toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  test('while loading it does not claim nobody is assigned', () => {
    render(<TrainerMembersSection users={[]} usersState="loading" />);
    expect(screen.getByRole('status')).toHaveTextContent(/loading/i);
    expect(screen.queryByText(/no members are assigned/i)).not.toBeInTheDocument();
  });

  test('a failed load says so and can retry', async () => {
    const onRetry = vi.fn();
    render(<TrainerMembersSection users={[]} usersState="error" onRetry={onRetry} />);
    expect(screen.getByText(/couldn.t load your members/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(onRetry).toHaveBeenCalled();
  });

  test('nobody assigned yet says who can assign', () => {
    render(<TrainerMembersSection users={[]} usersState="ready" />);
    expect(screen.getByText(/no members are assigned to you yet/i)).toBeInTheDocument();
  });

  test('search finds by name or phone, and says when nothing matches', async () => {
    const many = [...users, member({ name: 'Ravi Patel' }), member({ name: 'Sana Ali' }), member({ name: 'Tina Roy' })];
    render(<TrainerMembersSection users={many} usersState="ready" />);
    const box = screen.getByRole('searchbox', { name: /search your members/i });
    await userEvent.type(box, '98111');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    await userEvent.clear(box);
    await userEvent.type(box, 'nobody');
    expect(screen.getByText(/no member matches/i)).toBeInTheDocument();
  });

  test('opening a member shows their plans; going back returns to the same row', async () => {
    render(<TrainerMembersSection users={users} usersState="ready" />);
    await userEvent.click(screen.getByRole('button', { name: /zoya khan/i }));
    const heading = screen.getByRole('heading', { level: 1, name: 'Zoya Khan' });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(await screen.findByText('Plans for Zoya Khan')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /call/i })).toHaveAttribute('href', 'tel:9800000000');
    await userEvent.click(screen.getByRole('button', { name: /my members/i }));
    await waitFor(() => expect(within(screen.getAllByRole('listitem')[3]).getByRole('button')).toHaveFocus());
  });

  test('a member waiting for a renewal says so next to the dates', () => {
    render(<TrainerMembersSection users={[member({ name: 'Isha Rao', endDate: dayFromToday(-2), pendingRenewal: { requestedPlan: '1month' } as User['pendingRenewal'] })]} usersState="ready" />);
    expect(screen.getByRole('listitem')).toHaveTextContent(/ended 2 days ago, renewal not confirmed yet/i);
  });

  test('a phone typed with +91 or spaces still finds the member, and the search survives opening one', async () => {
    const many = [...users, member({ name: 'Ravi Patel' }), member({ name: 'Sana Ali' }), member({ name: 'Tina Roy' })];
    render(<TrainerMembersSection users={many} usersState="ready" />);
    const box = screen.getByRole('searchbox', { name: /search your members/i });
    await userEvent.type(box, '+91 98111 11111');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: /arjun nair/i }));
    await userEvent.click(screen.getByRole('button', { name: /my members/i }));
    expect(screen.getByRole('searchbox', { name: /search your members/i })).toHaveValue('+91 98111 11111');
  });

  test('a refetch while a member is open keeps focus where it was', async () => {
    const { rerender } = render(<TrainerMembersSection users={users} usersState="ready" />);
    await userEvent.click(screen.getByRole('button', { name: /zoya khan/i }));
    await screen.findByText('Plans for Zoya Khan');
    const back = screen.getByRole('button', { name: /my members/i });
    back.focus();
    rerender(<TrainerMembersSection users={users.map((u) => ({ ...u }))} usersState="ready" />);
    expect(back).toHaveFocus();
  });

  test('a member unassigned while open: the list comes back with a note, focus on the page heading', async () => {
    const { rerender } = render(<TrainerMembersSection users={users} usersState="ready" />);
    await userEvent.click(screen.getByRole('button', { name: /zoya khan/i }));
    rerender(<TrainerMembersSection users={users.filter((u) => u._id !== 'a')} usersState="ready" />);
    expect(await screen.findByText(/zoya khan is no longer in your list/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'My members' })).toHaveFocus());
    rerender(<TrainerMembersSection users={users} usersState="ready" />);
    expect(screen.queryByRole('heading', { level: 1, name: 'Zoya Khan' })).not.toBeInTheDocument();
  });
});
