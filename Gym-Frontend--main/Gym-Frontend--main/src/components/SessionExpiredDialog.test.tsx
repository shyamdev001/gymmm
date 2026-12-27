import { describe, expect, test, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockFetch, json } from '../test/fetchMock';
import { useAuthStore } from '../store/useAuthStore';
import SessionExpiredDialog from './SessionExpiredDialog';

const expire = () => act(() => {
  useAuthStore.getState().login('old', { id: '1', name: 'Asha', email: 'asha@gym.test', role: 'receptionist' });
  useAuthStore.getState().expireSession();
});

describe('SessionExpiredDialog', () => {
  test('shows nothing while the session is fine', () => {
    render(<SessionExpiredDialog onSignOut={() => {}} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('signing in again closes the box and keeps the page', async () => {
    const user = userEvent.setup();
    render(<><input aria-label="draft" defaultValue="half-typed note" /><SessionExpiredDialog onSignOut={() => {}} /></>);
    expire();
    const dialog = await screen.findByRole('dialog', { name: /session/i });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByLabelText(/email/i)).toHaveValue('asha@gym.test');
    const calls = mockFetch(json({ status: 'success', token: 'new-jwt', staff: { id: '1', name: 'Asha', email: 'asha@gym.test', role: 'receptionist' } }));
    await user.type(screen.getByLabelText(/password/i), 'secret123');
    await user.click(screen.getByRole('button', { name: /sign in/i }));
    expect(calls[0].url).toMatch(/\/api\/auth\/login$/);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(useAuthStore.getState().token).toBe('new-jwt');
    expect(useAuthStore.getState().sessionExpired).toBe(false);
    expect(screen.getByLabelText('draft')).toHaveValue('half-typed note');
  });

  test('a wrong password shows the reason and keeps the box open', async () => {
    const user = userEvent.setup();
    render(<SessionExpiredDialog onSignOut={() => {}} />);
    expire();
    mockFetch(json({ status: 'error', message: 'Invalid email or password' }, 401));
    await user.type(await screen.findByLabelText(/password/i), 'wrong');
    await user.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid email or password/i);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  test('"Sign out" leaves for the login page', async () => {
    const user = userEvent.setup();
    const onSignOut = vi.fn();
    render(<SessionExpiredDialog onSignOut={onSignOut} />);
    expire();
    await user.click(await screen.findByRole('button', { name: /sign out/i }));
    expect(onSignOut).toHaveBeenCalled();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });
});
