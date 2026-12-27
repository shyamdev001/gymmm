import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockFetch, json } from '../test/fetchMock';
import { useAuthStore } from '../store/useAuthStore';
import SessionExpiredDialog from './SessionExpiredDialog';

const asha = { id: '1', name: 'Asha', email: 'asha@gym.test', role: 'receptionist' as const };
const expire = () => act(() => { useAuthStore.getState().login('old', asha); useAuthStore.getState().expireSession(); });

describe('SessionExpiredDialog is a real modal', () => {
  let root: HTMLDivElement;
  beforeEach(() => { root = document.createElement('div'); root.id = 'root'; document.body.appendChild(root); });
  afterEach(() => { root.remove(); act(() => useAuthStore.getState().logout()); });

  test('the page behind is inert, Escape never reaches the forms underneath, focus comes back after', async () => {
    const user = userEvent.setup();
    const underneathEscape = vi.fn();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') underneathEscape(e); };
    window.addEventListener('keydown', onKey);
    render(<><input aria-label="member note" /><SessionExpiredDialog onSignOut={() => {}} /></>, { container: root });
    const behind = screen.getByLabelText('member note');
    behind.focus();
    expire();
    await screen.findByRole('dialog');
    expect(root.inert || root.hasAttribute('inert')).toBe(true);
    expect(screen.getByRole('dialog').closest('#root')).toBeNull();

    await user.keyboard('{Escape}');
    expect(underneathEscape).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    mockFetch(json({ status: 'success', token: 'new', staff: asha }));
    await user.type(screen.getByLabelText(/password/i), 'pw');
    await user.click(screen.getByRole('button', { name: /sign in/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(root.inert || root.hasAttribute('inert')).toBe(false);
    expect(behind).toHaveFocus();
    window.removeEventListener('keydown', onKey);
  });

  test('same person signing back in: the screen resumes and data is refreshed', async () => {
    const user = userEvent.setup();
    const onResumed = vi.fn();
    const onDifferentUser = vi.fn();
    render(<SessionExpiredDialog onSignOut={() => {}} onResumed={onResumed} onDifferentUser={onDifferentUser} />);
    expire();
    mockFetch(json({ status: 'success', token: 'new', staff: asha }));
    await user.type(await screen.findByLabelText(/password/i), 'pw');
    await user.click(screen.getByRole('button', { name: /sign in/i }));
    expect(onResumed).toHaveBeenCalledTimes(1);
    expect(onDifferentUser).not.toHaveBeenCalled();
  });

  test('a different person signing in does not inherit the previous screen', async () => {
    const user = userEvent.setup();
    const onResumed = vi.fn();
    const onDifferentUser = vi.fn();
    render(<SessionExpiredDialog onSignOut={() => {}} onResumed={onResumed} onDifferentUser={onDifferentUser} />);
    expire();
    mockFetch(json({ status: 'success', token: 'own', staff: { id: '9', name: 'Owner', email: 'o@gym.test', role: 'owner' } }));
    const email = await screen.findByLabelText(/email/i);
    await user.clear(email);
    await user.type(email, 'o@gym.test');
    await user.type(screen.getByLabelText(/password/i), 'pw');
    await user.click(screen.getByRole('button', { name: /sign in/i }));
    expect(onDifferentUser).toHaveBeenCalledTimes(1);
    expect(onResumed).not.toHaveBeenCalled();
  });

  test('pressing "Sign out" while a sign-in is still loading keeps the person signed out', async () => {
    const user = userEvent.setup();
    let finish!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => { finish = r; })));
    render(<SessionExpiredDialog onSignOut={() => {}} />);
    expire();
    await user.type(await screen.findByLabelText(/password/i), 'pw');
    await user.click(screen.getByRole('button', { name: /sign in/i }));
    await user.click(screen.getByRole('button', { name: /sign out/i }));
    await act(async () => { finish(json({ status: 'success', token: 'late', staff: asha })); });
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().token).toBeNull();
  });
});
