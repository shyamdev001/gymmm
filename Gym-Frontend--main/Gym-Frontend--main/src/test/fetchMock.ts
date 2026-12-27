import { vi } from 'vitest';

export type Call = { url: string; init: RequestInit };

/** Replace global fetch with a queue of responses; returns the recorded calls. */
export const mockFetch = (...responses: Array<Response | Error | (() => Response)>) => {
  const calls: Call[] = [];
  const queue = [...responses];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const next = queue.length > 1 ? queue.shift()! : queue[0];
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next() : next.clone();
  }));
  return calls;
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export const html = (body: string, status: number) =>
  new Response(body, { status, headers: { 'content-type': 'text/html' } });

export const headerOf = (call: Call, name: string) => {
  const h = call.init.headers as Record<string, string> | undefined;
  if (!h) return undefined;
  const key = Object.keys(h).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? h[key] : undefined;
};
