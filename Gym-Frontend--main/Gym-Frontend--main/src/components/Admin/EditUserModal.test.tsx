import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json } from '../../test/fetchMock';
import { useAuthStore } from '../../store/useAuthStore';
import type { User } from '../../types/user';
import EditUserModal from './EditUserModal';

const dayFromToday = (n: number) => new Date(Date.now() + n * 864e5).toISOString();
const asha = {
  _id: '65f00000000000001a2b3c4d', name: 'Asha Rao', email: 'asha@example.com', phone: '9876543210', dob: '', photo: '', plan: '1month',
  startDate: dayFromToday(-27), endDate: dayFromToday(3), paymentMethod: 'cash', paymentStatus: 'confirmed', subscriptionStatus: 'active',
} as User;

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async () => json({ status: 'success', data: {} }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); useAuthStore.setState({ staff: null }); });

describe('Edit member', () => {
  test('reception without money rights can fix contact details and renew, but not plan, dates or payment', () => {
    useAuthStore.setState({ staff: { id: 'r1', name: 'Desk', role: 'receptionist' } });
    render(<EditUserModal user={asha} onClose={vi.fn()} onSave={vi.fn()} />);
    expect(screen.getByLabelText(/^name$/i)).toBeEnabled();
    expect(screen.getByLabelText(/^plan$/i)).toBeDisabled();
    expect(screen.getByLabelText(/^starts$/i)).toBeDisabled();
    expect(screen.getByLabelText(/^payment$/i)).toBeDisabled();
    expect(screen.getByText(/only the owner can change plan, dates or payment/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^renew for/i })).toBeEnabled();
  });

  test('the owner can change the plan', () => {
    render(<EditUserModal user={asha} onClose={vi.fn()} onSave={vi.fn()} />);
    expect(screen.getByLabelText(/^plan$/i)).toBeEnabled();
  });

  test('Escape with unsaved changes asks first instead of throwing them away', async () => {
    const onClose = vi.fn();
    render(<EditUserModal user={asha} onClose={onClose} onSave={vi.fn()} />);
    await userEvent.type(screen.getByLabelText(/^name$/i), 'a');
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText(/discard your changes/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^discard$/i }));
    expect(onClose).toHaveBeenCalled();
  });

  test('a renewal answered 2xx without the member still counts as done', async () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    fetchMock.mockImplementation(async (url: string) =>
      String(url).includes('/admin-renew/') ? json({ status: 'success' }) : json({ status: 'success', data: {} }));
    render(<EditUserModal user={asha} onClose={onClose} onSave={onSave} />);
    await userEvent.click(screen.getByRole('button', { name: /^renew for/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onClose).toHaveBeenCalled();
  });

  test('a server answer about one field shows next to that field', async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === 'PATCH'
        ? json({ status: 'error', field: 'phone', message: 'This phone number is already registered to another member.' }, 400)
        : json({ status: 'success', data: {} }));
    const onClose = vi.fn();
    render(<EditUserModal user={{ ...asha, address: 'MG Road' }} onClose={onClose} onSave={vi.fn()} />);
    const phone = screen.getByLabelText(/mobile/i);
    await userEvent.clear(phone);
    await userEvent.type(phone, '+91 98765 00000');
    expect(phone).toHaveValue('+91 9876500000');
    await userEvent.click(screen.getByRole('button', { name: /^save/i }));
    await waitFor(() => expect(phone).toHaveAttribute('aria-invalid', 'true'));
    expect(phone).toHaveAccessibleDescription(/already registered/i);
    expect(phone).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
  });

  test('a renewal start the front desk may not pick is stopped at the field, before the server', async () => {
    useAuthStore.setState({ staff: { id: 'r1', name: 'Desk', role: 'receptionist' } });
    render(<EditUserModal user={asha} onClose={vi.fn()} onSave={vi.fn()} />);
    await userEvent.click(screen.getByLabelText(/start on a date i choose/i));
    const start = screen.getAllByLabelText(/^starts$/i).at(-1) as HTMLInputElement;
    // The plan ends in 3 days: up to a week after that is allowed, a month later is not
    const tooLate = new Date(Date.now() + 40 * 864e5 + 5.5 * 3600e3).toISOString().slice(0, 10);
    await userEvent.type(start, tooLate);
    await userEvent.click(screen.getByRole('button', { name: /^renew for/i }));
    expect(start).toHaveAttribute('aria-invalid', 'true');
    expect(start).toHaveAccessibleDescription(/only the owner/i);
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/admin-renew/'))).toBe(false);
  });
});
