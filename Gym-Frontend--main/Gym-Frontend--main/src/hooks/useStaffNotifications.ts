import { useEffect, useRef } from 'react';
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

/**
 * Keeps the staff notification stream open while the staff app is open and calls onNotice for
 * each event the server sends. EventSource can't send headers, so a 60-second stream-only ticket
 * goes in the URL (never the session token). The server closes streams every few minutes; we
 * reconnect at once with a fresh ticket, and back off when the connection keeps failing.
 */
export function useStaffNotifications(onNotice: (n: StaffNotice) => void, enabled = true): void {
  const handler = useRef(onNotice);
  useEffect(() => { handler.current = onNotice; }, [onNotice]);

  useEffect(() => {
    // Serverless hosts freeze streams and don't share memory between instances: timed checks only
    if (!enabled || API_BASE_URL.includes('.vercel.app') || typeof EventSource === 'undefined') return;
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    let failures = 0;

    const later = (ms: number) => { if (!cancelled) retry = setTimeout(connect, ms); };

    async function connect() {
      if (cancelled || !useAuthStore.getState().isAuthenticated) return;
      try {
        const res = await apiClient('/api/notify/stream-ticket', { method: 'POST' });
        if (cancelled) return;
        if (!res.ok) { if (res.status !== 401 && res.status !== 403) later(10_000); return; }
        const { ticket } = await res.json();
        if (cancelled || !ticket) return;
        source = new EventSource(`${API_BASE_URL}/api/notify/stream?ticket=${encodeURIComponent(ticket)}`);
        let opened = false;
        source.onopen = () => { opened = true; failures = 0; };
        source.addEventListener('notify', (e) => {
          const notice = parseNotice((e as MessageEvent).data);
          if (notice) handler.current(notice);
        });
        source.onerror = () => {
          source?.close();
          source = null;
          if (opened) { later(500); return; } // routine server close: reconnect straight away
          failures += 1;
          later(Math.min(60_000, 5_000 * failures));
        };
      } catch {
        failures += 1;
        later(Math.min(60_000, 5_000 * failures));
      }
    }

    connect();
    return () => { cancelled = true; source?.close(); if (retry) clearTimeout(retry); };
  }, [enabled]);
}
