import { beforeEach, describe, expect, test, vi } from 'vitest';
import { mockFetch, json, headerOf } from '../test/fetchMock';

const freshStore = async () => {
  vi.resetModules();
  return (await import('./useAuthStore')).useAuthStore;
};

describe('admin login token storage', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

  test('signing in keeps the token out of browser storage (scripts cannot read it there)', async () => {
    const store = await freshStore();
    store.getState().login('jwt-abc', { id: '1', name: 'Owner', role: 'owner' });
    expect(store.getState().token).toBe('jwt-abc');
    const everything = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    expect(everything).not.toContain('jwt-abc');
  });

  test('a token saved by the old app is used once and wiped from storage', async () => {
    localStorage.setItem('token', 'legacy-jwt');
    sessionStorage.setItem('token', 'legacy-jwt');
    const store = await freshStore();
    expect(store.getState().token).toBe('legacy-jwt');
    expect(store.getState().isAuthenticated).toBe(true);
    expect(localStorage.getItem('token')).toBeNull();
    expect(sessionStorage.getItem('token')).toBeNull();
  });

  test('after a reload the secure cookie keeps staff signed in', async () => {
    const first = await freshStore();
    first.getState().login('jwt-abc', { id: '1', name: 'Owner', role: 'owner' });
    const store = await freshStore(); // simulated reload: memory is gone
    expect(store.getState().token).toBeNull();
    expect(store.getState().isAuthenticated).toBe(true); // optimistic until verified
    const calls = mockFetch(json({ status: 'success', staff: { id: '1', name: 'Owner', role: 'owner' } }));
    await expect(store.getState().verifyToken()).resolves.toBe(true);
    expect(calls[0].url).toMatch(/\/api\/auth\/verify$/);
    expect(calls[0].init.credentials).toBe('include');
    expect(headerOf(calls[0], 'Authorization')).toBeUndefined();
  });

  test('an expired cookie signs out and forgets the session', async () => {
    const first = await freshStore();
    first.getState().login('jwt-abc', null);
    const store = await freshStore();
    mockFetch(json({ status: 'error' }, 401));
    await expect(store.getState().verifyToken()).resolves.toBe(false);
    expect(store.getState().isAuthenticated).toBe(false);
    const reloaded = await freshStore();
    expect(reloaded.getState().isAuthenticated).toBe(false);
  });

  test('a fresh visitor with no session is signed out without a network call', async () => {
    const store = await freshStore();
    const calls = mockFetch(json({}));
    expect(store.getState().isAuthenticated).toBe(false);
    await expect(store.getState().verifyToken()).resolves.toBe(false);
    expect(calls).toHaveLength(0);
  });

  test('a session that ends while working shows the sign-in box instead of leaving the page', async () => {
    const store = await freshStore();
    store.getState().login('jwt-abc', { id: '1', name: 'Owner', role: 'owner' });
    mockFetch(json({ status: 'error' }, 401));
    await store.getState().verifyToken(); // the 5-minute background check
    expect(store.getState().sessionExpired).toBe(true);
    expect(store.getState().isAuthenticated).toBe(true);
  });

  test('a server outage during the check does not sign anyone out', async () => {
    const store = await freshStore();
    store.getState().login('jwt-abc', null);
    mockFetch(json({ message: 'down' }, 503));
    await store.getState().verifyToken();
    expect(store.getState().isAuthenticated).toBe(true);
    expect(store.getState().sessionExpired).toBe(false);
  });
});
