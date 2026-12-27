import { beforeEach, describe, expect, test } from 'vitest';
import { mockFetch, json, headerOf } from '../../test/fetchMock';
import {
  clearLegacyMemberStorage, hasMemberSession, restoreMemberSession, loginMember, logoutMember,
  requestPinCode, resetPin, changePin, flushPendingLogout,
} from './memberSession';

describe('member session (no token or profile kept in browser storage)', () => {
  beforeEach(() => { localStorage.clear(); });

  test('old stored token and profile are wiped on start', () => {
    localStorage.setItem('star_gym_member_token', 'old');
    localStorage.setItem('star_gym_member_data', '{"phone":"9"}');
    clearLegacyMemberStorage();
    expect(localStorage.getItem('star_gym_member_token')).toBeNull();
    expect(localStorage.getItem('star_gym_member_data')).toBeNull();
  });

  test('signing in keeps only a "signed in" marker; the token stays in memory', async () => {
    const calls = mockFetch(json({ status: 'success', token: 'mem-jwt', mustChangePin: true, member: { id: '1', name: 'Ravi' } }));
    const r = await loginMember('98765 43210', '482913');
    expect(r).toMatchObject({ ok: true, token: 'mem-jwt', mustChangePin: true });
    expect(calls[0].init.credentials).toBe('include');
    expect(hasMemberSession()).toBe(true);
    expect(JSON.stringify({ ...localStorage })).not.toContain('mem-jwt');
  });

  test('a wrong PIN gives the server\'s message and no marker', async () => {
    mockFetch(json({ status: 'error', message: 'Incorrect mobile number or PIN.' }, 401));
    const r = await loginMember('9876543210', '000000');
    expect(r).toEqual({ ok: false, message: 'Incorrect mobile number or PIN.' });
    expect(hasMemberSession()).toBe(false);
  });

  test('after a reload the cookie restores a token', async () => {
    localStorage.setItem('member_session', '1');
    const calls = mockFetch(json({ status: 'success', token: 'fresh', mustChangePin: true }));
    expect(await restoreMemberSession()).toEqual({ state: 'ok', token: 'fresh', mustChangePin: true });
    expect(calls[0].url).toMatch(/\/api\/member\/session$/);
    expect(calls[0].init.credentials).toBe('include');
  });

  test('an ended session clears the marker; being offline does not', async () => {
    localStorage.setItem('member_session', '1');
    mockFetch(json({ message: 'ended' }, 401));
    expect(await restoreMemberSession()).toEqual({ state: 'signed-out' });
    expect(hasMemberSession()).toBe(false);
    localStorage.setItem('member_session', '1');
    mockFetch(new TypeError('Failed to fetch'));
    expect(await restoreMemberSession()).toEqual({ state: 'offline' });
    expect(hasMemberSession()).toBe(true);
  });

  test('no marker: no call at all', async () => {
    const calls = mockFetch(json({}));
    expect(await restoreMemberSession()).toEqual({ state: 'signed-out' });
    expect(calls).toHaveLength(0);
  });

  test('sign out tells the server (clears the cookie) and drops the marker', async () => {
    localStorage.setItem('member_session', '1');
    const calls = mockFetch(json({ status: 'success' }));
    await logoutMember();
    expect(calls[0].url).toMatch(/\/api\/member\/logout$/);
    expect(hasMemberSession()).toBe(false);
  });

  test('a sign-out that could not reach the server is sent again on next start', async () => {
    localStorage.setItem('member_session', '1');
    mockFetch(new TypeError('Failed to fetch'));
    await logoutMember();
    expect(hasMemberSession()).toBe(false);
    const calls = mockFetch(json({ status: 'success' }));
    await flushPendingLogout();
    expect(calls[0]?.url).toMatch(/\/api\/member\/logout$/);
    const again = mockFetch(json({ status: 'success' }));
    await flushPendingLogout();
    expect(again).toHaveLength(0);
  });

  test('a server error on restore is not reported as "offline"', async () => {
    localStorage.setItem('member_session', '1');
    mockFetch(json({ message: 'boom' }, 500));
    expect(await restoreMemberSession()).toEqual({ state: 'error' });
  });

  test('PIN helpers call the right endpoints', async () => {
    const calls = mockFetch(json({ status: 'success', message: 'sent', token: 't2' }));
    await requestPinCode('9876543210');
    await resetPin('9876543210', '123456', '583920');
    await changePin('t1', '482913', '583920');
    expect(calls.map((c) => c.url.replace(/^.*\/api/, '/api'))).toEqual(['/api/member/pin/request-code', '/api/member/pin/reset', '/api/member/pin/change']);
    expect(headerOf(calls[2], 'Authorization')).toBe('Bearer t1');
  });
});
