import { describe, expect, test, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

// Load public/sw.js in a sandbox and see which requests it takes over
const loadWorker = () => {
  const listeners: Record<string, (e: any) => void> = {};
  const self: any = {
    location: { origin: 'https://gym.example' },
    addEventListener: (t: string, fn: any) => { listeners[t] = fn; },
    skipWaiting: () => {}, clients: { claim: () => {} },
  };
  const src = fs.readFileSync(path.join(__dirname, '../public/sw.js'), 'utf8');
  vm.runInNewContext(src, { self, caches: { open: async () => ({ put: () => {}, addAll: async () => {} }), keys: async () => [], match: async () => undefined }, fetch: async () => new Response('x'), URL, Response, console });
  const handled = (url: string) => {
    const respondWith = vi.fn();
    listeners.fetch({ request: { method: 'GET', url, mode: 'cors', headers: new Headers() }, respondWith, waitUntil: () => {} });
    return respondWith.mock.calls.length > 0;
  };
  return { src, handled };
};

describe('offline cache never stores private data', () => {
  test('API calls on the same site are left to the network (never cached)', () => {
    const { handled } = loadWorker();
    expect(handled('https://gym.example/api/users')).toBe(false);
    expect(handled('https://gym.example/api/auth/verify')).toBe(false);
    expect(handled('https://gym.example/api/attendance/live-stream?ticket=abc')).toBe(false);
    expect(handled('https://gym.example/api/receipt/download/1?token=x')).toBe(false);
  });

  test('app files are still cached for offline use', () => {
    const { handled } = loadWorker();
    expect(handled('https://gym.example/assets/index-abc.js')).toBe(true);
  });

  test('the cache version moved on, so old caches holding API data are deleted', () => {
    expect(loadWorker().src).not.toMatch(/CACHE_NAME = 'stargym-v3'/);
  });
});
