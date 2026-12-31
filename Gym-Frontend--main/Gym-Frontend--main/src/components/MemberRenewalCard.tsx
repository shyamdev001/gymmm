import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Clock3, RotateCw, Smartphone } from 'lucide-react';
import SheetDialog from './Admin/SheetDialog';
import { apiFetch } from '../utils/apiFetch';
import { API_BASE_URL } from '../config/urls';
import { formatDateDMY } from '../utils/helpers';
import { Note, Spinner } from './member/parts';

interface RenewalPlan {
  plan: string;
  label: string;
  months: number;
  basePrice: number;
  finalPrice: number;
  discount: number;
  offerName: string | null;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
}

interface PendingRenewal {
  plan: string;
  label: string;
  amount: number;
  paymentMethod: 'cash' | 'online';
  startDate: string;
  endDate: string;
  requestedAt: string;
  orderId: string | null;
  orderStatus: string | null;
  canPayOnline: boolean;
}

interface RenewalOptions {
  canRenew: boolean;
  reason: 'frozen' | 'pending' | null;
  currentPlan: string;
  currentEndDate: string;
  plans: RenewalPlan[];
  pending: PendingRenewal | null;
}

/** What the home screen shows about renewing (price on the pass, an offer, a waiting request) */
export interface RenewalSummary {
  /** Renewing the current plan costs this (or the cheapest plan when the current one is gone) */
  renewPrice: number | null;
  cheapest: number | null;
  offer: { name: string; label: string; saving: number } | null;
  pending: boolean;
  frozen: boolean;
}

interface Props {
  token: string;
  daysLeft: number;
  onUnauthorized: () => void;
  /** Called after a cash request so the parent can refresh the profile */
  onSubmitted?: () => void;
  /** Bump to open the plan sheet (the Renew button lives on the pass) */
  openRequest?: number;
  onSummary?: (s: RenewalSummary | null) => void;
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/**
 * Member app → renew / extend membership without needing the emailed link. Shows a waiting
 * request (with the UPI payment still to make) or a load problem; the plan sheet opens from
 * the Renew button under the pass.
 */
const MemberRenewalCard: React.FC<Props> = ({ token, onUnauthorized, onSubmitted, openRequest = 0, onSummary }) => {
  const navigate = useNavigate();
  const [opts, setOpts] = useState<RenewalOptions | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [method, setMethod] = useState<'online' | 'cash'>('online');
  const [submitting, setSubmitting] = useState(false);
  const focusPendingRef = useRef(false);
  const openWhenLoadedRef = useRef(false);
  const pendingHeadingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (opts?.pending && focusPendingRef.current) {
      focusPendingRef.current = false;
      pendingHeadingRef.current?.focus();
    }
  }, [opts]);
  // Parent recreates these every render; keep the latest without re-running effects
  const unauthorizedRef = useRef(onUnauthorized);
  unauthorizedRef.current = onUnauthorized;
  const summaryRef = useRef(onSummary);
  summaryRef.current = onSummary;

  const load = useCallback(async () => {
    try {
      const res = await apiFetch(`${API_BASE_URL}/api/member/renewal-options`, { headers: { Authorization: `Bearer ${token}` } });
      if (res.status === 401) return unauthorizedRef.current();
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.status === 'success' && Array.isArray(data.data?.plans)) { setOpts(data.data); setLoadError(false); } // a bad answer must not crash the app
      else setLoadError(true);
    } catch {
      setLoadError(true); // offline or server down: say so, with a retry
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { load(); }, [load]);

  // Tell the home screen what renewing costs, and whether anything is waiting
  useEffect(() => {
    if (!opts) { summaryRef.current?.(null); return; }
    const current = opts.plans.find((p) => p.isCurrent) || null;
    const prices = opts.plans.map((p) => p.finalPrice);
    const best = [...opts.plans].filter((p) => p.discount > 0 && p.offerName).sort((a, b) => b.discount - a.discount)[0];
    summaryRef.current?.({
      renewPrice: current ? current.finalPrice : null,
      cheapest: prices.length ? Math.min(...prices) : null,
      offer: best ? { name: best.offerName as string, label: best.label, saving: best.discount } : null,
      pending: Boolean(opts.pending),
      frozen: opts.reason === 'frozen',
    });
  }, [opts]);

  const openSheet = useCallback(() => {
    if (!opts || opts.pending || opts.reason === 'frozen' || opts.plans.length === 0) return;
    // Pre-select the member's current plan (most renew the same), else the shortest
    setSelected((opts.plans.find((p) => p.isCurrent) || opts.plans[0])?.plan || null);
    setMethod('online');
    setSheetOpen(true);
  }, [opts]);

  // The Renew button under the pass asks for the sheet (load first if that failed earlier)
  const lastRequest = useRef(openRequest);
  useEffect(() => {
    if (openRequest === lastRequest.current) return;
    lastRequest.current = openRequest;
    if (opts) openSheet();
    else { openWhenLoadedRef.current = true; setLoading(true); load(); }
  }, [openRequest, opts, openSheet, load]);
  useEffect(() => {
    if (opts && openWhenLoadedRef.current) { openWhenLoadedRef.current = false; openSheet(); }
  }, [opts, openSheet]);

  const submit = async () => {
    if (!selected || submitting) return; // a double tap must not send two renewal requests
    try {
      setSubmitting(true);
      const res = await apiFetch(`${API_BASE_URL}/api/member/renew`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: selected, paymentMethod: method }),
      });
      if (res.status === 401) return unauthorizedRef.current();
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.status !== 'success') throw new Error(data.message || 'Could not submit renewal');

      setSheetOpen(false);
      if (data.orderId && data.paymentData) {
        // Hand the order to the existing UPI payment page, which returns to /member when paid
        try { localStorage.setItem(`payment_${data.orderId}`, JSON.stringify(data.paymentData)); } catch { /* ignore */ }
        navigate(`/payment/${data.orderId}?from=member`);
        return;
      }
      toast.success('Renewal requested. Pay at the front desk to switch it on.');
      focusPendingRef.current = true; // the Renew button is replaced, so keep focus on the new note
      await load();
      onSubmitted?.();
    } catch (err: any) {
      toast.error(err.message || 'Could not submit renewal');
    } finally {
      setSubmitting(false);
    }
  };

  if (!opts) {
    if (loading || !loadError) return null;
    return (
      <Note role="alert" tone="mute" icon={<RotateCw size={18} aria-hidden="true" />} title="Couldn’t load renewal options"
        action={<button type="button" onClick={() => { setLoading(true); load(); }} className="btn-secondary press min-h-11 px-4">Retry</button>}>
        Check your internet, then try again.
      </Note>
    );
  }

  // ---- Pending request ----
  if (opts.pending) {
    const p = opts.pending;
    return (
      <section aria-labelledby="renew-h" className="m-note m-note-warn">
        <Clock3 size={18} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h2 id="renew-h" ref={pendingHeadingRef} tabIndex={-1} className="m-note-title focus:outline-none">Renewal waiting</h2>
          <p className="mt-0.5 text-[13px] tabular-nums text-slate-600">{p.label} · {inr(p.amount)} · {formatDateDMY(p.startDate)} – {formatDateDMY(p.endDate)}</p>
          <p className="m-note-text mt-1">
            {p.canPayOnline
              ? 'Pay by UPI and the gym switches it on once they see the payment.'
              : p.paymentMethod === 'cash'
                ? 'Pay at the front desk and the gym switches it on.'
                : 'The gym is checking your payment. If you haven’t paid yet, pay at the front desk.'}
          </p>
          {p.canPayOnline && p.orderId && (
            <button type="button" onClick={() => navigate(`/payment/${p.orderId}?from=member`)} className="btn-primary press mt-3 min-h-11 w-full">
              <Smartphone size={16} aria-hidden="true" /> Pay {inr(p.amount)} by UPI
            </button>
          )}
        </div>
      </section>
    );
  }

  if (!sheetOpen) return null;

  const chosen = opts.plans.find((p) => p.plan === selected) || null;
  const close = () => { if (!submitting) setSheetOpen(false); };

  return (
    <SheetDialog
      title="Renew membership"
      onRequestClose={close}
      footer={
        <button type="button" onClick={() => { if (chosen && !submitting) submit(); }} aria-disabled={!chosen || submitting} className="btn-primary press min-h-12 w-full aria-disabled:opacity-70">
          {submitting && <Spinner />}
          {chosen ? `${method === 'online' && chosen.finalPrice > 0 ? 'Continue to pay' : 'Request renewal'} · ${inr(chosen.finalPrice)}` : 'Choose a plan'}
        </button>
      }
    >
      <fieldset>
        <legend className="mb-2 text-[13.5px] font-semibold text-slate-800">Plan</legend>
        <div className="space-y-2">
          {opts.plans.map((p) => {
            const on = p.plan === selected;
            return (
              <label key={p.plan} className={`m-choice !justify-start gap-3 !rounded-[12px] px-3.5 py-3 text-left ${on ? 'is-on' : ''}`}>
                <input type="radio" name="renew-plan" value={p.plan} checked={on} onChange={() => setSelected(p.plan)} className="h-[18px] w-[18px] shrink-0 accent-[rgb(var(--brand-500))]" />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 text-[15px] font-semibold text-slate-900">
                    {p.label}{p.isCurrent && <span className="chip chip-mute">Your plan now</span>}
                  </span>
                  <span className="block text-[12.5px] tabular-nums text-slate-500">{formatDateDMY(p.startDate)} – {formatDateDMY(p.endDate)}</span>
                  {p.offerName && p.discount > 0 && <span className="mt-0.5 block text-[12.5px] font-medium text-brand-700">{p.offerName} · you save {inr(p.discount)}</span>}
                </span>
                <span className="shrink-0 text-right">
                  {p.discount > 0 && <s className="block text-[12px] tabular-nums text-slate-400">{inr(p.basePrice)}</s>}
                  <span className="font-numeral text-[16px] text-slate-900">{inr(p.finalPrice)}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="mt-5">
        <legend className="mb-2 text-[13.5px] font-semibold text-slate-800">Pay with</legend>
        <div className="flex gap-2">
          {([['online', 'UPI'], ['cash', 'Cash at the desk']] as const).map(([m, label]) => (
            <label key={m} className={`m-choice ${method === m ? 'is-on' : ''}`}>
              <input type="radio" name="renew-method" value={m} checked={method === m} onChange={() => setMethod(m)} className="sr-only" />
              {label}
            </label>
          ))}
        </div>
        <p className="mt-2 text-[13px] text-slate-500">
          {method === 'online'
            ? 'You’ll see a UPI code next. The gym switches your plan on once they see the payment.'
            : 'Your request goes to the gym. Pay at the front desk to switch it on.'}
        </p>
      </fieldset>
    </SheetDialog>
  );
};

export default MemberRenewalCard;
