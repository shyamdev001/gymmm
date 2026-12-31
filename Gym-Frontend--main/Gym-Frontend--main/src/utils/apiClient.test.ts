import { beforeEach, describe, expect, test, vi } from 'vitest';
import { mockFetch, json, html, headerOf } from '../test/fetchMock';

const load = async () => {
  vi.resetModules();
  const { useAuthStore } = await import('../store/useAuthStore');
  const { apiClient } = await import('./apiClient');
  return { useAuthStore, apiClient };
};

describe('apiClient', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); window.history.pushState({}, '', '/admin'); });

  test('sends the in-memory token and the cookie', async () => {
    const { useAuthStore, apiClient } = await load();
    useAuthStore.getState().login('jwt-1', null);
    const calls = mockFetch(json({ ok: 1 }));
    await apiClient('/api/users');
    expect(headerOf(calls[0], 'Authorization')).toBe('Bearer jwt-1');
    expect(calls[0].init.credentials).toBe('include');
  });

  test('after a reload (no token in memory) it still calls the server, relying on the cookie', async () => {
    const { useAuthStore } = await load();
    useAuthStore.getState().login('jwt-1', null);
    const again = await load(); // reload
    const calls = mockFetch(json({ ok: 1 }));
    const res = await again.apiClient('/api/users');
    expect(res.status).toBe(200);
    expect(headerOf(calls[0], 'Authorization')).toBeUndefined();
  });

  test('an expired session does NOT reload the page: it asks to sign in again in place', async () => {
    const { useAuthStore, apiClient } = await load();
    useAuthStore.getState().login('jwt-1', null);
    const onExpired = vi.fn();
    window.addEventListener('auth:expired', onExpired);
    mockFetch(json({ message: 'jwt expired' }, 401));
    await apiClient('/api/users');
    window.removeEventListener('auth:expired', onExpired);
    expect(window.location.pathname).toBe('/admin');
    expect(onExpired).toHaveBeenCalledTimes(1);
    const st = useAuthStore.getState();
    expect(st.sessionExpired).toBe(true);
    expect(st.token).toBeNull();
    expect(st.isAuthenticated).toBe(true); // keeps the screen (and what was typed) mounted
  });

  test('a 401 on a public call (wrong password) is not a session expiry', async () => {
    const { useAuthStore, apiClient } = await load();
    const onExpired = vi.fn();
    window.addEventListener('auth:expired', onExpired);
    mockFetch(json({ message: 'Invalid email or password' }, 401));
    await apiClient('/api/auth/login', { method: 'POST', requireAuth: false, body: '{}' });
    window.removeEventListener('auth:expired', onExpired);
    expect(onExpired).not.toHaveBeenCalled();
    expect(useAuthStore.getState().sessionExpired).toBe(false);
  });

  test('an HTML error page from the host becomes a readable JSON error', async () => {
    const { apiClient } = await load();
    mockFetch(html('<html><body>502 Bad Gateway</body></html>', 502));
    const res = await apiClient('/api/settings/gym-info', { requireAuth: false });
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.message).toMatch(/server/i);
    expect(body.message).not.toMatch(/<html|Unexpected token/i);
  });

  test('no internet gives a plain-language error', async () => {
    const { apiClient } = await load();
    mockFetch(new TypeError('Failed to fetch'));
    await expect(apiClient('/api/settings/gym-info', { requireAuth: false })).rejects.toThrow(/internet|reach the server/i);
  });
});

describe('changing your own password', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); window.history.pushState({}, '', '/admin'); });

  test('the new token the server sends replaces the old one, so this tab stays signed in', async () => {
    vi.resetModules();
    const { useAuthStore } = await import('../store/useAuthStore');
    const { updateStaff, apiClient } = await import('./apiClient');
    useAuthStore.getState().login('old-jwt', null);
    const epoch = useAuthStore.getState().sessionEpoch;
    mockFetch(json({ status: 'success', data: { id: 'me' }, token: 'new-jwt' }));
    await updateStaff('me', { password: 'N3wPassword!long' });
    expect(useAuthStore.getState().token).toBe('new-jwt');
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(useAuthStore.getState().sessionEpoch).toBe(epoch); // same session, nothing in flight dropped
    const calls = mockFetch(json({ ok: 1 }));
    await apiClient('/api/users');
    expect(headerOf(calls[0], 'Authorization')).toBe('Bearer new-jwt');
  });

  test('other staff edits (no token in the answer) leave the session alone', async () => {
    vi.resetModules();
    const { useAuthStore } = await import('../store/useAuthStore');
    const { updateStaff } = await import('./apiClient');
    useAuthStore.getState().login('old-jwt', null);
    mockFetch(json({ status: 'success', data: { id: 'x' } }));
    await updateStaff('x', { name: 'Renamed' });
    expect(useAuthStore.getState().token).toBe('old-jwt');
  });

  test('a 429 reads as "too many requests, wait a moment" (JSON from our server or a host page)', async () => {
    const { apiClient } = await load();
    mockFetch(json({ status: 'error', message: 'Too many requests. Please wait a moment and try again.' }, 429));
    expect((await (await apiClient('/api/users')).json()).message).toMatch(/too many requests.*wait a moment/i);
    mockFetch(html('<h1>Too Many Requests</h1>', 429));
    const res = await apiClient('/api/users');
    expect(res.status).toBe(429);
    expect((await res.json()).message).toMatch(/too many requests.*wait a moment/i);
  });
});

