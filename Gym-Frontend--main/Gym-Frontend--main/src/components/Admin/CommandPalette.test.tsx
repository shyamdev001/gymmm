import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { User } from '../../types/user';
import { useAuthStore } from '../../store/useAuthStore';
import CommandPalette from './CommandPalette';

const member = (over: Partial<User> & { _id: string }): User => ({
  name: `Member ${over._id}`, email: '', phone: '9876543210', dob: '', photo: '', plan: '1month',
  startDate: '2026-01-01T00:00:00.000Z', endDate: '2099-01-01T00:00:00.000Z', paymentMethod: 'cash',
  paymentStatus: 'confirmed', subscriptionStatus: 'active', ...over,
} as User);

const aarav = member({ _id: '65f00000000000001a2b3c4d', name: 'Aarav Mehta', phone: '98201 26386' });
const bela = member({ _id: '65f00000000000009f8e7d6c', name: 'Bela Rao', phone: '9123456789' });

type Props = React.ComponentProps<typeof CommandPalette>;
const setup = (over: Partial<Props> = {}) => {
  const props: Props = {
    isOpen: true, onClose: vi.fn(), users: [aarav, bela], usersState: 'ready',
    onSelectUser: vi.fn(), onNavigateSection: vi.fn(), onSyncData: vi.fn(), onAddMember: vi.fn(), ...over,
  };
  render(<CommandPalette {...props} />);
  return props;
};
const box = () => screen.getByRole('combobox', { name: /find a member or page/i });

beforeEach(() => { useAuthStore.setState({ staff: null }); });

describe('Command palette', () => {
  test('opens with the search box focused; Enter opens the member typed', async () => {
    const props = setup();
    expect(box()).toHaveFocus();
    await userEvent.type(box(), 'bela');
    expect(screen.getByRole('option', { name: /bela rao/i })).toBeInTheDocument();
    await userEvent.keyboard('{Enter}');
    expect(props.onSelectUser).toHaveBeenCalledWith(bela);
    expect(props.onClose).toHaveBeenCalled();
  });

  test('arrow keys move through the results and Enter opens a page', async () => {
    const props = setup();
    await userEvent.type(box(), 'renew');
    const option = screen.getByRole('option', { name: /renewals/i });
    await userEvent.keyboard('{ArrowDown}{ArrowUp}');
    expect(box()).toHaveAttribute('aria-activedescendant', option.id);
    await userEvent.keyboard('{Enter}');
    expect(props.onNavigateSection).toHaveBeenCalledWith('renewals');
  });

  test('finds a member by phone typed with spaces, or by the number on their receipt', async () => {
    setup();
    await userEvent.type(box(), '98201 263');
    expect(screen.getByRole('option', { name: /aarav mehta/i })).toBeInTheDocument();
    await userEvent.clear(box());
    await userEvent.type(box(), 'mem-1a2b3c4d');
    expect(screen.getByRole('option', { name: /aarav mehta/i })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /bela rao/i })).not.toBeInTheDocument();
  });

  test('everyday words find the page they mean', async () => {
    setup();
    await userEvent.type(box(), 'money');
    expect(screen.getByRole('option', { name: /revenue/i })).toBeInTheDocument();
  });

  test('staff only see the pages they can open', async () => {
    useAuthStore.setState({ staff: { id: 'r1', name: 'Desk', role: 'receptionist' } });
    setup();
    await userEvent.type(box(), 'perm');
    expect(screen.queryByRole('option', { name: /permissions/i })).not.toBeInTheDocument();
  });

  test('"Add a member" opens the form', async () => {
    const props = setup();
    await userEvent.type(box(), 'add');
    await userEvent.click(screen.getByRole('option', { name: /add a member/i }));
    expect(props.onAddMember).toHaveBeenCalled();
  });

  test('says plainly when nothing matches', async () => {
    setup();
    await userEvent.type(box(), 'zzzz');
    expect(screen.getAllByText(/nothing matches “zzzz”/i).length).toBeGreaterThan(0);
  });

  test('while members are loading, a name search says so', async () => {
    setup({ users: [], usersState: 'loading' });
    await userEvent.type(box(), 'aarav');
    expect(screen.getAllByText(/members are still loading/i).length).toBeGreaterThan(0);
  });

  test('clicking a heading keeps the keyboard working', async () => {
    const props = setup();
    await userEvent.click(screen.getByText('Go to'));
    expect(box()).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(props.onClose).toHaveBeenCalled();
  });

  test('Enter on the Close button closes without opening anything', async () => {
    const props = setup();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(props.onClose).toHaveBeenCalled();
    expect(props.onSelectUser).not.toHaveBeenCalled();
    expect(props.onNavigateSection).not.toHaveBeenCalled();
    expect(props.onAddMember).not.toHaveBeenCalled();
  });

  test('+91 and a leading 0 are ignored in a phone search', async () => {
    setup();
    await userEvent.type(box(), '+91 98201');
    expect(screen.getByRole('option', { name: /aarav mehta/i })).toBeInTheDocument();
    await userEvent.clear(box());
    await userEvent.type(box(), '098201 26386');
    expect(screen.getByRole('option', { name: /aarav mehta/i })).toBeInTheDocument();
  });

  test('a phone search while members load says they are loading, not "nothing matches"', async () => {
    setup({ users: [], usersState: 'loading' });
    await userEvent.type(box(), '98201');
    expect(screen.getAllByText(/members are still loading/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/nothing matches/i)).not.toBeInTheDocument();
  });

  test('phrases find what they describe', async () => {
    setup();
    await userEvent.type(box(), 'add member');
    expect(screen.getByRole('option', { name: /add a member/i })).toBeInTheDocument();
    await userEvent.clear(box());
    await userEvent.type(box(), 'check in');
    expect(screen.getByRole('option', { name: /attendance desk/i })).toBeInTheDocument();
  });

  test('Escape is not passed on to a dialog underneath', async () => {
    const outer = vi.fn();
    window.addEventListener('keydown', outer);
    setup();
    await userEvent.keyboard('{Escape}');
    window.removeEventListener('keydown', outer);
    expect(outer).not.toHaveBeenCalled();
  });

  test('Escape closes it', async () => {
    const props = setup();
    await userEvent.keyboard('{Escape}');
    expect(props.onClose).toHaveBeenCalled();
  });
});
