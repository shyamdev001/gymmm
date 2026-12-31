import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Lock, RefreshCw } from 'lucide-react';
import { apiClient } from '../../utils/apiClient';
import { useAuthStore } from '../../store/useAuthStore';

/**
 * The gym's subscription to this software. Shows a notice when payment is due or overdue,
 * and replaces the admin with a pause screen once locked. A failed check never locks anyone
 * out: the last known state stays.
 */
export interface BillingState {
  enforced: boolean;
  state: 'active' | 'due_soon' | 'grace' | 'locked';
  daysLeft: number | null;
  expiryDate: string | null;
  reason?: 'expired' | 'suspended';
  contact: { name: string; phone: string; email: string; payUrl: string };
}

const day = (d?: string | null) => {
  const t = d ? new Date(d) : null;
  return t && !Number.isNaN(t.getTime()) ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }).format(t) : '';
};
const days = (n: number | null) => (n == null ? '' : n === 0 ? 'today' : `in ${n} ${n === 1 ? 'day' : 'days'}`);

const LINK = 'st-link';

const Contact: React.FC<{ c: BillingState['contact'] }> = ({ c }) => (
  <span className="inline-flex flex-wrap items-center gap-x-4">
    {c.payUrl && <a className={`inline-flex min-h-11 items-center ${LINK}`} href={c.payUrl} target="_blank" rel="noreferrer">Pay online</a>}
    {c.phone && <a className={`inline-flex min-h-11 items-center st-num ${LINK}`} href={`tel:${c.phone}`}>{c.phone}</a>}
    {c.email && <a className={`inline-flex min-h-11 items-center ${LINK}`} href={`mailto:${c.email}`}>{c.email}</a>}
  </span>
);

const BillingGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [st, setSt] = useState<BillingState | null>(null);
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem('billing:dismissed') === '1');
  const [checking, setChecking] = useState(false);
  const [checkNote, setCheckNote] = useState('');
  const seq = useRef(0);

  /** Returns the new state, or null when the check couldn't be made */
  const load = useCallback(async (): Promise<BillingState | null> => {
    const id = ++seq.current;
    try {
      const res = await apiClient('/api/billing/status', { method: 'GET' });
      if (!res.ok) return null;
      const body = await res.json();
      if (!body?.data) return null;
      if (id === seq.current) setSt(body.data); // an older reply never overwrites a newer one
      return body.data as BillingState;
    } catch {
      return null; // offline: keep the last state, never lock on a failed check
    }
  }, []);

  useEffect(() => {
    load();
    const t = window.setInterval(load, 15 * 60 * 1000);
    const onLocked = () => { load(); };
    window.addEventListener('billing:locked', onLocked);
    return () => { window.clearInterval(t); window.removeEventListener('billing:locked', onLocked); };
  }, [load]);

  const checkAgain = async () => {
    if (checking) return;
    setChecking(true); setCheckNote('');
    const next = await load();
    setChecking(false);
    if (!next) setCheckNote('Couldn’t check just now. Check your connection and try again.');
    else if (next.state === 'locked') setCheckNote('It still shows as unpaid. A payment can take a few minutes to appear.');
  };

  const signOut = () => {
    // End the server session (clears the login cookie), not just this tab's state
    apiClient('/api/auth/logout', { method: 'POST', keepalive: true }).catch(() => {});
    useAuthStore.getState().logout();
    window.location.href = '/admin/login';
  };

  if (st?.state === 'locked') {
    const c = st.contact;
    return (
      <main className="flex min-h-screen items-center justify-center p-5">
        <div className="st-card w-full max-w-md space-y-5 p-6 sm:p-8">
          <div className="space-y-2 border-b border-[rgb(var(--surface-200))] pb-5">
            <span className="empty-icon" aria-hidden="true"><Lock size={18} /></span>
            <h1 className="st-page-title">Admin access is paused</h1>
            <p className="text-[14px] text-[rgb(var(--surface-700))]">
              {st.reason === 'suspended'
                ? 'This gym’s account has been suspended.'
                : `The subscription for this software ended${st.expiryDate ? ` on ${day(st.expiryDate)}` : ''}.`}{' '}
              Your data is safe, and the members’ app and website keep working.
            </p>
          </div>
          {(c.phone || c.email || c.payUrl) && (
            <div className="space-y-1 text-[14px]">
              <p className="text-[rgb(var(--surface-700))]">To renew, contact {c.name || 'your software provider'}:</p>
              <Contact c={c} />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={checkAgain} aria-disabled={checking} className="btn-primary min-h-11 px-5 aria-disabled:opacity-60">
              {checking ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}
              I’ve paid, check again
            </button>
            <button type="button" onClick={signOut} className="btn-outline min-h-11 px-4">Sign out</button>
          </div>
          <p role="status" className="min-h-5 text-[13.5px] text-[rgb(var(--c-amber-700))]">{checkNote}</p>
        </div>
      </main>
    );
  }

  const grace = st?.state === 'grace';
  const banner = st && (grace || (st.state === 'due_soon' && !dismissed));
  // The banner takes its own row; the admin fills what's left of the screen
  return (
    <div className="flex h-app flex-col">
      {banner && st && (
        <section aria-label="Software subscription"
          className={`relative z-40 flex flex-wrap items-center gap-x-4 border-b px-4 text-[13.5px] ${grace ? 'border-[rgb(var(--c-red-200))] bg-[rgb(var(--c-red-50))]' : 'border-[rgb(var(--c-amber-200))] bg-[rgb(var(--c-amber-50))]'}`}>
          <p className="py-2 font-semibold text-[rgb(var(--ink))]">
            {grace
              ? `The subscription for this software ended on ${day(st.expiryDate)}. Admin access pauses ${days(st.daysLeft)}.`
              : `The subscription for this software is due on ${day(st.expiryDate)}, ${days(st.daysLeft)}.`}
          </p>
          <Contact c={st.contact} />
          {!grace && (
            <button type="button" className={`ml-auto inline-flex min-h-11 items-center ${LINK}`}
              onClick={() => { sessionStorage.setItem('billing:dismissed', '1'); setDismissed(true); }}>
              Hide for now
            </button>
          )}
        </section>
      )}
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
};

export default BillingGate;
