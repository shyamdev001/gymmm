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
