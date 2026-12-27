import { describe, expect, test, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { json } from '../test/fetchMock';

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;
const route = (handlers: Record<string, Handler>) => {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const u = String(url);
    calls.push(u);
    const key = Object.keys(handlers).find((k) => u.includes(k));
    return key ? handlers[key](u, init) : json({ status: 'error', message: 'not used in this test' }, 404);
  }));
  return calls;
};

const member = { id: 'm1', name: 'Ravi Kumar', phone: '9876543210', plan: '1month', endDate: new Date(Date.now() + 10 * 864e5).toISOString(), startDate: new Date().toISOString(), daysLeft: 10, subscriptionState: 'active', stats: { totalDays: 1, monthDays: 1, checkedInToday: false }, renewals: [], membershipHistory: [], mustChangePin: false };

const renderPortal = async () => {
  vi.resetModules();
  const { default: MemberPortal } = await import('./MemberPortal');
  return render(<MemoryRouter initialEntries={['/member']}><MemberPortal /></MemoryRouter>);
};

describe('member portal session handling', () => {
  test('a reload cannot skip choosing a PIN: the server says a change is still due', async () => {
    localStorage.setItem('member_session', '1');
    route({
      '/api/member/session': () => json({ status: 'success', token: 't1', mustChangePin: true }),
      '/api/member/profile': () => json({ status: 'error', code: 'PIN_CHANGE_REQUIRED', message: 'Please choose your own PIN first.' }, 403),
    });
    await renderPortal();
    expect(await screen.findByRole('heading', { name: /choose your own pin/i })).toBeInTheDocument();
    // after a reload the PIN from reception is not in memory: it is asked for
    expect(screen.getByLabelText(/current pin/i)).toBeInTheDocument();
  });

  test('restored session with a failing profile shows Retry, not the login form', async () => {
    localStorage.setItem('member_session', '1');
    let profileOk = false;
    route({
      '/api/member/session': () => json({ status: 'success', token: 't1', mustChangePin: false }),
      '/api/member/profile': () => (profileOk ? json({ status: 'success', member }) : json({ message: 'boom' }, 500)),
    });
    await renderPortal();
    const retry = await screen.findByRole('button', { name: /retry/i });
    expect(screen.queryByRole('button', { name: /^sign in$/i })).not.toBeInTheDocument();
    profileOk = true;
    retry.click();
    expect((await screen.findAllByText(/ravi kumar/i)).length).toBeGreaterThan(0);
  });

  test('offline at start: a Retry screen, and the session marker is kept', async () => {
    localStorage.setItem('member_session', '1');
    route({ '/api/member/session': () => { throw new TypeError('Failed to fetch'); } });
    await renderPortal();
    expect(await screen.findByRole('button', { name: /retry/i })).toBeInTheDocument();
    expect(localStorage.getItem('member_session')).toBe('1');
  });

  test('a member whose session ended does not see the previous member\'s cached plans', async () => {
    localStorage.setItem('member_session', '1');
    localStorage.setItem('star_gym_member_plans', JSON.stringify([{ name: 'previous member diet' }]));
    route({ '/api/member/session': () => json({ message: 'ended' }, 401) });
    await renderPortal();
    expect(await screen.findByRole('button', { name: /^sign in$/i })).toBeInTheDocument();
    expect(localStorage.getItem('star_gym_member_plans')).toBeNull();
  });

  test('login form fields are labelled', async () => {
    route({});
    await renderPortal();
    expect(await screen.findByLabelText(/mobile number/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^pin$|login pin/i)).toBeInTheDocument();
  });

  test('signing out while a 401 recovery is in flight stays signed out', async () => {
    localStorage.setItem('member_session', '1');
    let sessionCalls = 0;
    let finishRecovery!: (r: Response) => void;
    let logoutCalls = 0;
    route({
      '/api/member/session': () => {
        sessionCalls += 1;
        if (sessionCalls === 1) return json({ status: 'success', token: 't1', mustChangePin: false });
        return new Promise<Response>((r) => { finishRecovery = r; });
      },
      '/api/member/profile': () => json({ status: 'success', member }),
      '/api/member/attendance-calendar': () => json({ message: 'expired' }, 401),
      '/api/member/logout': () => { logoutCalls += 1; return json({ status: 'success' }); },
    });
    await renderPortal();
    const logout = await screen.findByRole('button', { name: /^sign out$/i });
    await vi.waitFor(() => expect(sessionCalls).toBe(2));
    await userEvent.setup().click(logout);
    await act(async () => { finishRecovery(json({ status: 'success', token: 't2', mustChangePin: false })); });
    // give a late sign-in time to show up
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(screen.getByRole('button', { name: /^sign in$/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^sign out$/i })).not.toBeInTheDocument();
    const usedLateToken = (fetch as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls
      .some(([, init]) => new Headers(init?.headers).get('Authorization') === 'Bearer t2');
    expect(usedLateToken).toBe(false);
    // the cookie re-issued by that late answer is cleared again
    await vi.waitFor(() => expect(logoutCalls).toBe(2));
  });

  test('profile 401 and a failed recovery shows Retry instead of spinning forever', async () => {
    localStorage.setItem('member_session', '1');
    let sessionCalls = 0;
    route({
      '/api/member/session': () => {
        sessionCalls += 1;
        if (sessionCalls === 1) return json({ status: 'success', token: 't1', mustChangePin: false });
        throw new TypeError('Failed to fetch');
      },
      '/api/member/profile': () => json({ message: 'expired' }, 401),
    });
    await renderPortal();
    expect(await screen.findByRole('button', { name: /retry/i })).toBeInTheDocument();
  });
});
