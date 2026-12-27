import { beforeEach, describe, expect, test, vi } from 'vitest';
import { mockFetch, json, html } from '../test/fetchMock';

const load = async () => {
  vi.resetModules();
  const { useAuthStore } = await import('./useAuthStore');
  const { apiClient } = await import('../utils/apiClient');
  return { useAuthStore, apiClient };
};

const deferred = () => {
  let resolve!: (r: Response) => void;
  const promise = new Promise<Response>((r) => { resolve = r; });
  return { promise, resolve };
};

describe('session races (review batch 4)', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

  test('a late 401 from before re-login does not end the new session', async () => {
    const { useAuthStore, apiClient } = await load();
    useAuthStore.getState().login('old', { id: '1', name: 'A', role: 'owner' });
    const slow = deferred();
    vi.stubGlobal('fetch', vi.fn(() => slow.promise));
    const inFlight = apiClient('/api/users');
    useAuthStore.getState().expireSession();
    useAuthStore.getState().login('new', { id: '1', name: 'A', role: 'owner' });
    slow.resolve(json({ message: 'jwt expired' }, 401));
    await inFlight;
    expect(useAuthStore.getState().token).toBe('new');
    expect(useAuthStore.getState().sessionExpired).toBe(false);
  });

  test('many 401s at once raise one expiry event', async () => {
    const { useAuthStore, apiClient } = await load();
    useAuthStore.getState().login('t', null);
    const onExpired = vi.fn();
    window.addEventListener('auth:expired', onExpired);
    mockFetch(json({ message: 'expired' }, 401));
    await Promise.all([apiClient('/a'), apiClient('/b'), apiClient('/c')]);
    window.removeEventListener('auth:expired', onExpired);
    expect(onExpired).toHaveBeenCalledTimes(1);
  });

  test('right after a reload, a 401 from the page does not pop the box: the start-up check decides', async () => {
    localStorage.setItem('admin_session', '1');
    const { useAuthStore, apiClient } = await load();
    const calls = mockFetch(json({ message: 'expired' }, 401));
    await apiClient('/api/users');
    expect(useAuthStore.getState().sessionExpired).toBe(false);
    await vi.waitFor(() => expect(calls.some((c) => c.url.endsWith('/api/auth/verify'))).toBe(true));
    await vi.waitFor(() => expect(useAuthStore.getState().isAuthenticated).toBe(false));
  });

  test('an HTML page answering /verify (site not wired to a backend) is not a valid session', async () => {
    localStorage.setItem('admin_session', '1');
    const { useAuthStore } = await load();
    mockFetch(new Response('<!doctype html><html></html>', { status: 200, headers: { 'content-type': 'text/html' } }));
    expect(await useAuthStore.getState().verifyToken()).toBe(false);
    mockFetch(html('<html>', 200));
  });

  test('the background check keeps the email (needed by the sign-in box after a reload)', async () => {
    const { useAuthStore } = await load();
    useAuthStore.getState().login('t', { id: '7', name: 'Asha', email: 'asha@gym.test', role: 'receptionist' });
    mockFetch(json({ status: 'success', staff: { id: '7', name: 'Asha', role: 'receptionist' } }));
    await useAuthStore.getState().verifyToken();
    expect(useAuthStore.getState().staff?.email).toBe('asha@gym.test');
  });

  test('if another tab signed the same person back in, the box closes', async () => {
    const { useAuthStore } = await load();
    useAuthStore.getState().login('t', { id: '7', name: 'Asha', role: 'receptionist' });
    useAuthStore.getState().expireSession();
    mockFetch(json({ status: 'success', staff: { id: '7', name: 'Asha', role: 'receptionist' } }));
    expect(await useAuthStore.getState().verifyToken()).toBe(true);
    expect(useAuthStore.getState().sessionExpired).toBe(false);
  });

  test('if another tab signed in a DIFFERENT person, the box stays (their data must not mix)', async () => {
    const { useAuthStore } = await load();
    useAuthStore.getState().login('t', { id: '7', name: 'Asha', role: 'receptionist' });
    useAuthStore.getState().expireSession();
    mockFetch(json({ status: 'success', staff: { id: '9', name: 'Owner', role: 'owner' } }));
    await useAuthStore.getState().verifyToken();
    expect(useAuthStore.getState().sessionExpired).toBe(true);
    expect(useAuthStore.getState().staff?.id).toBe('7');
  });
});
