import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json } from '../../test/fetchMock';
import { useAuthStore } from '../../store/useAuthStore';
import AddUserModal from './AddUserModal';

const ymd = (daysFromToday: number) => new Date(Date.now() + daysFromToday * 864e5 + 5.5 * 3600e3).toISOString().slice(0, 10);

let create: (body: FormData) => Response;
const sent: FormData[] = [];

beforeEach(() => {
  sent.length = 0;
  create = () => json({ status: 'success', data: { user: { _id: 'n1', name: 'Asha Rao' } } }, 201);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const u = String(url);
    if (u.includes('/api/settings/pricing')) return json({ status: 'success', data: { planPricing: { '1month': 1000, '3month': 2700 } } });
    if (u.includes('/api/settings/offers')) return json({ status: 'success', data: { offers: [] } });
    if (u.includes('/api/users/admin-create')) { sent.push(init.body as FormData); return create(init.body as FormData); }
    return json({ status: 'success', data: {} });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); useAuthStore.setState({ staff: null }); });

const fillBasics = async () => {
  await userEvent.type(screen.getByLabelText(/full name/i), '  Asha Rao ');
  await userEvent.type(screen.getByLabelText(/^mobile/i), '+91 98765 43210');
  await userEvent.type(screen.getByLabelText(/^email/i), 'asha@example.com');
  await userEvent.click(screen.getByRole('radio', { name: 'Female' }));
};

describe('New member form', () => {
  test('says what is missing next to each field and focuses the first one', async () => {
    render(<AddUserModal onClose={vi.fn()} onSuccess={vi.fn()} />);
    const submit = await screen.findByRole('button', { name: /add member/i });
    await waitFor(() => expect(submit).toBeEnabled());
    await userEvent.click(submit);
    const name = screen.getByLabelText(/full name/i);
    expect(name).toHaveAttribute('aria-invalid', 'true');
    await waitFor(() => expect(name).toHaveFocus()); // focus moves after the next paint
    expect(screen.getByLabelText(/^mobile/i)).toHaveAccessibleDescription(/mobile number/i);
    expect(sent).toHaveLength(0);
  });

  test('a +91 number is saved as 10 digits and the name is trimmed', async () => {
    const onSuccess = vi.fn();
    render(<AddUserModal onClose={vi.fn()} onSuccess={onSuccess} />);
    await waitFor(() => expect(screen.getByRole('button', { name: /add member/i })).toBeEnabled());
    await fillBasics();
    expect(screen.getByLabelText(/^mobile/i)).toHaveValue('+91 9876543210');
    await userEvent.click(screen.getByRole('button', { name: /add member/i }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(sent[0].get('phone')).toBe('9876543210');
    expect(sent[0].get('name')).toBe('Asha Rao');
  });

  test('the front desk can only start a membership within 30 days of today', async () => {
    useAuthStore.setState({ staff: { id: 'r1', name: 'Desk', role: 'receptionist' } });
    render(<AddUserModal onClose={vi.fn()} onSuccess={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole('button', { name: /add member/i })).toBeEnabled());
    await fillBasics();
    const start = screen.getByLabelText(/^starts$/i);
    expect(start).toHaveAttribute('max', ymd(30));
    await userEvent.clear(start);
    await userEvent.type(start, ymd(45));
    await userEvent.click(screen.getByRole('button', { name: /add member/i }));
    expect(start).toHaveAttribute('aria-invalid', 'true');
    expect(start).toHaveAccessibleDescription(/within 30 days/i);
    expect(sent).toHaveLength(0);
  });

  test('a duplicate the server finds is shown on that field', async () => {
    create = () => json({ status: 'error', field: 'email', message: 'This email address is already registered to another member.' }, 400);
    const onClose = vi.fn();
    render(<AddUserModal onClose={onClose} onSuccess={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole('button', { name: /add member/i })).toBeEnabled());
    await fillBasics();
    await userEvent.click(screen.getByRole('button', { name: /add member/i }));
    const email = screen.getByLabelText(/^email/i);
    await waitFor(() => expect(email).toHaveAccessibleDescription(/already registered/i));
    expect(onClose).not.toHaveBeenCalled();
  });
});
