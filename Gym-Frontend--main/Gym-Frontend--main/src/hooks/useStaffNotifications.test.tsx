import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const api = vi.fn();
vi.mock('../utils/apiClient', () => ({ apiClient: (...args: unknown[]) => api(...args) }));
vi.mock('../config/urls', () => ({ API_BASE_URL: 'https://site.example' }));
vi.mock('../store/useAuthStore', () => ({ useAuthStore: { getState: () => ({ isAuthenticated: true }) } }));

import { useStaffNotifications } from './useStaffNotifications';

class FakeSource {
  static last: FakeSource | null = null;
  url: string;
  onerror: (() => void) | null = null;
  listeners: Record<string, Array<(e: { data: string }) => void>> = {};
  constructor(url: string) { this.url = url; FakeSource.last = this; }
  addEventListener(type: string, fn: (e: { data: string }) => void) { (this.listeners[type] ||= []).push(fn); }
  emit(type: string, data: unknown = {}) { (this.listeners[type] || []).forEach((fn) => fn({ data: JSON.stringify(data) })); }
  close() {}
}

const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
let recent: { lastId: number; events: unknown[] };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('EventSource', FakeSource);
  FakeSource.last = null;
  recent = { lastId: 100, events: [] };
  api.mockImplementation((url: string) => url.startsWith('/api/notify/recent')
    ? ok({ data: recent })
    : ok({ ticket: 't1', streamBase: 'https://api.example' }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); api.mockReset(); });

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });

describe('useStaffNotifications', () => {
  test('connects straight to the backend and counts as live only after the ready event', async () => {
    const onNotice = vi.fn();
    const { result } = renderHook(() => useStaffNotifications(onNotice));
    await flush(); await flush();
    expect(FakeSource.last?.url).toMatch(/^https:\/\/api\.example\/api\/notify\/stream\?ticket=t1/);
    expect(result.current).toBe('off');
    await act(async () => { FakeSource.last!.emit('ready'); });
    expect(result.current).toBe('live');
    await act(async () => { FakeSource.last!.emit('notify', { type: 'inquiry', id: 101, name: 'Ravi', subject: 'Hi' }); });
    expect(onNotice).toHaveBeenCalledTimes(1);
  });

  test('when the stream never works, the backup check shows each new event once', async () => {
    const onNotice = vi.fn();
    const { result } = renderHook(() => useStaffNotifications(onNotice));
    await flush(); await flush();
    await act(async () => { FakeSource.last!.onerror?.(); });
    expect(result.current).toBe('backup');
    recent = { lastId: 101, events: [{ type: 'new_join', id: 101, name: 'Priya', plan: '1 Month' }] };
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(onNotice).toHaveBeenCalledTimes(1);
    expect(onNotice.mock.calls[0][0]).toMatchObject({ type: 'new_join', name: 'Priya' });
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(onNotice).toHaveBeenCalledTimes(1);
  });

  test('a stream cut right after it opens is a failure: backup checks, no fast reconnect loop', async () => {
    renderHook(() => useStaffNotifications(vi.fn()));
    await flush(); await flush();
    const first = FakeSource.last!;
    await act(async () => { first.emit('ready'); first.onerror?.(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(FakeSource.last).toBe(first); // not reconnected within a second
  });
});
