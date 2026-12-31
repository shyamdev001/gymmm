import { useEffect, useRef, useState } from 'react';
import { apiClient } from '../utils/apiClient';
import { useAuthStore } from '../store/useAuthStore';
import { API_BASE_URL } from '../config/urls';

export type StaffNotice =
  | { type: 'renewal_request'; at: string; memberId: string; name: string; plan?: string; method?: string; amount?: number }
  | { type: 'new_join'; at: string; memberId: string; name: string; plan?: string; method?: string; amount?: number }
  | { type: 'inquiry'; at: string; id: string; name: string; subject?: string; visit?: boolean }
  | { type: 'store_order'; at: string; id: string; name: string; items?: number; amount?: number }
  | { type: 'payment_paid'; at: string; memberId: string; name: string; kind?: string; amount?: number }
  | { type: 'store_payment_paid'; at: string; id: string; name: string; amount?: number };

const KNOWN = new Set(['renewal_request', 'new_join', 'inquiry', 'store_order', 'payment_paid', 'store_payment_paid']);

/** Parse one stream message; anything unexpected is ignored. */
export function parseNotice(raw: string): StaffNotice | null {
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object' || !KNOWN.has(v.type) || typeof v.name !== 'string') return null;
    return v as StaffNotice;
  } catch { return null; }
}

export type LiveStatus = 'live' | 'backup' | 'off';

const BACKUP_POLL_MS = 15_000;   // live link down: check this often
const LIVE_CHECK_MS = 60_000;    // live link up: a slow safety check anyway
const SHORT_STREAM_MS = 10_000;  // a stream that ends sooner than this counts as a failure

/**
 * Staff notifications, delivered once each, the moment they happen.
 *
 * 1. A live stream (Server-Sent Events). EventSource can't send headers, so a 60-second
 *    stream-only ticket goes in the URL, never the session token. The ticket answer names the
 *    backend's own address: we connect straight to it first, because a site that forwards /api
 *    through its host can hold a stream back. If that fails we try the usual API address.
 *    The screen counts itself live only once the server's "ready" event arrives, so a stream
 *    held back by a proxy is not mistaken for a working one.
 * 2. A backup: every 15 s while the stream is down (every 60 s while it is up) we ask for what
 *    happened since the last check, so nothing waits for a page refresh. Events are shown once
 *    each (by id), whichever way they arrive.
 *
 * Events from before the page opened are not replayed (only new ones pop up).
 */
export function useStaffNotifications(onNotice: (n: StaffNotice) => void, enabled = true): LiveStatus {
  const handler = useRef(onNotice);
  useEffect(() => { handler.current = onNotice; }, [onNotice]);
  const [status, setStatus] = useState<LiveStatus>('off');

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let pollEvery = 0;
    let failures = 0;
    let preferDirect = true;
    let cursor = -1; // the backup's position: only ever moved by a successful check (-1: not read yet)
    const seen = new Set<number>();
    const canStream = !API_BASE_URL.includes('.vercel.app') && typeof EventSource !== 'undefined';

    const deliver = (n: StaffNotice & { id?: number }) => {
      if (typeof n.id === 'number') {
        if (seen.has(n.id)) return;
        seen.add(n.id);
        if (seen.size > 500) seen.delete(seen.values().next().value as number);
      }
      handler.current(n);
    };

    /** What happened since the last successful check (the first one just learns where we are). */
    const catchUp = async () => {
      if (cancelled || !useAuthStore.getState().isAuthenticated) return;
      try {
        const res = await apiClient(`/api/notify/recent?since=${Math.max(0, cursor)}`);
        if (!res.ok || cancelled) return;
        const data = (await res.json())?.data || {};
        const first = cursor < 0;
        cursor = Number(data.lastId) || 0;
        if (first) return;
        for (const raw of Array.isArray(data.events) ? data.events : []) {
          const n = parseNotice(JSON.stringify(raw));
          if (n) deliver(n as StaffNotice & { id?: number });
        }
      } catch { /* the next check asks again from the same position */ }
    };

    const pollAt = (ms: number) => {
      if (cancelled || pollEvery === ms) return;
      if (poll) clearInterval(poll);
      pollEvery = ms;
      poll = setInterval(catchUp, ms);
    };
    const goBackup = () => { if (!cancelled) { setStatus('backup'); pollAt(BACKUP_POLL_MS); } };
    const later = (ms: number) => { if (!cancelled) retry = setTimeout(connect, ms); };
    const failed = () => {
      failures += 1;
      goBackup();
      later(Math.min(60_000, 3_000 * failures));
    };

    async function connect() {
      if (cancelled || !canStream || !useAuthStore.getState().isAuthenticated) return;
      try {
        const res = await apiClient('/api/notify/stream-ticket', { method: 'POST' });
        if (cancelled) return;
        if (!res.ok) {
          goBackup();
          if (res.status !== 401 && res.status !== 403) later(10_000);
          return;
        }
        const { ticket, streamBase } = await res.json();
        if (cancelled || !ticket) return;
        const direct = typeof streamBase === 'string' && /^https:\/\//.test(streamBase) ? streamBase : '';
        const base = preferDirect && direct ? direct : API_BASE_URL;
        source = new EventSource(`${base}/api/notify/stream?ticket=${encodeURIComponent(ticket)}`);
        let readyAt = 0;
        source.addEventListener('ready', () => {
          readyAt = Date.now();
          setStatus('live');
          pollAt(LIVE_CHECK_MS);
          catchUp(); // anything that came in while we were reconnecting
        });
        source.addEventListener('notify', (e) => {
          const notice = parseNotice((e as MessageEvent).data);
          if (notice) deliver(notice as StaffNotice & { id?: number });
        });
        source.onerror = () => {
          source?.close();
          source = null;
          // The server ends every stream after a few minutes: a long, working one reconnects at once
          if (readyAt && Date.now() - readyAt >= SHORT_STREAM_MS) { failures = 0; later(500); return; }
          // Never ready, or cut quickly (a proxy): try the other address, back off, keep checking
          if (direct) preferDirect = !preferDirect;
          failed();
        };
      } catch {
        failed();
      }
    }

    catchUp().then(() => {
      if (cancelled) return;
      if (canStream) connect();
      else goBackup();
    });
    return () => {
      cancelled = true;
      source?.close();
      if (retry) clearTimeout(retry);
      if (poll) clearInterval(poll);
    };
  }, [enabled]);

  return status;
}
