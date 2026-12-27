import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Loader2, Smartphone } from 'lucide-react';
import SheetDialog from './Admin/SheetDialog';
import { apiFetch } from '../utils/apiFetch';
import { API_BASE_URL } from '../config/urls';
import { formatDateDMY } from '../utils/helpers';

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

interface Props {
  token: string;
  daysLeft: number;
  onUnauthorized: () => void;
  /** Called after a cash request so the parent can refresh the profile */
  onSubmitted?: () => void;
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const PROMINENT_DAYS = 15;

/** Member app → renew / extend membership without needing the emailed link. */
const MemberRenewalCard: React.FC<Props> = ({ token, daysLeft, onUnauthorized, onSubmitted }) => {
  const navigate = useNavigate();
  const [opts, setOpts] = useState<RenewalOptions | null>(null);
  const [loading, setLoading] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [method, setMethod] = useState<'online' | 'cash'>('online');
  const [submitting, setSubmitting] = useState(false);
  const focusPendingRef = useRef(false);
  const pendingHeadingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (opts?.pending && focusPendingRef.current) {
      focusPendingRef.current = false;
      pendingHeadingRef.current?.focus();
    }
  }, [opts]);
  // Parent recreates this every render; keep the latest without re-running effects
  const unauthorizedRef = useRef(onUnauthorized);
  unauthorizedRef.current = onUnauthorized;

  const load = useCallback(async () => {
    try {
      const res = await apiFetch(`${API_BASE_URL}/api/member/renewal-options`, { headers: { Authorization: `Bearer ${token}` } });
      if (res.status === 401) return unauthorizedRef.current();
      const data = await res.json();
      if (res.ok && data.status === 'success' && Array.isArray(data.data?.plans)) setOpts(data.data); // a bad answer must not crash the app
    } catch {
      /* offline: card stays hidden */
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { load(); }, [load]);

  const openSheet = () => {
    if (!opts) return;
    // Pre-select the member's current plan (most renew the same), else the shortest
    setSelected((opts.plans.find((p) => p.isCurrent) || opts.plans[0])?.plan || null);
    setMethod('online');
    setSheetOpen(true);
  };

  const submit = async () => {
    if (!selected) return;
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
      toast.success('Renewal requested! Pay at the reception desk to activate it.');
      focusPendingRef.current = true; // the Renew button is replaced, so keep focus on the new note
      await load();
      onSubmitted?.();
    } catch (err: any) {
      toast.error(err.message || 'Could not submit renewal');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading || !opts) return null;

  // ---- Pending request ----
  if (opts.pending) {
    const p = opts.pending;
    return (
      <section aria-labelledby="renew-h" className="space-y-2 border-l-2 border-amber-500 pl-4">
        <h2 id="renew-h" ref={pendingHeadingRef} tabIndex={-1} className="text-[16px] font-semibold text-slate-900 focus:outline-none">Renewal waiting</h2>
        <p className="font-mono text-[12.5px] text-slate-500">{p.label} · {inr(p.amount)} · {formatDateDMY(p.startDate)} – {formatDateDMY(p.endDate)}</p>
        <p className="text-[14px] text-slate-700">
          {p.canPayOnline
            ? 'Pay by UPI and the gym switches it on once they see the payment.'
            : p.paymentMethod === 'cash'
              ? 'Pay at the front desk and the gym switches it on.'
              : 'The gym is checking your payment. If you haven’t paid yet, pay at the front desk.'}
        </p>
        {p.canPayOnline && p.orderId && (
          <button type="button" onClick={() => navigate(`/payment/${p.orderId}?from=member`)} className="btn-primary min-h-11 w-full">
            <Smartphone size={16} aria-hidden="true" /> Pay {inr(p.amount)} by UPI
          </button>
        )}
      </section>
    );
  }

  // ---- Paused ----
  if (opts.reason === 'frozen') {
    return <p className="border-l-2 border-amber-500 pl-4 text-[14px] text-slate-700">Your membership is paused. Ask the front desk to restart it before you renew.</p>;
  }

  if (opts.plans.length === 0) return null;

  const prominent = daysLeft <= PROMINENT_DAYS;
  const expired = daysLeft < 0;
  const cheapest = Math.min(...opts.plans.map((p) => p.finalPrice));
  const anyOffer = opts.plans.some((p) => p.discount > 0);
  const chosen = opts.plans.find((p) => p.plan === selected) || null;
  const close = () => { if (!submitting) setSheetOpen(false); };

  return (
    <>
      {prominent ? (
        <section aria-labelledby="renew-h" className={`space-y-3 border-l-2 pl-4 ${expired ? 'border-oxblood' : 'border-amber-500'}`}>
          <h2 id="renew-h" className="text-[16px] font-semibold text-slate-900">
            {expired ? 'Your membership has ended' : daysLeft === 0 ? 'Your membership ends today' : `Your membership ends in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`}
          </h2>
          <p className="text-[14px] text-slate-600">Plans from {inr(cheapest)}{anyOffer ? ', with an offer on now' : ''}.</p>
          <button type="button" onClick={openSheet} className="btn-primary min-h-11 w-full">Renew Membership</button>
        </section>
      ) : (
        <button type="button" onClick={openSheet}
          className="flex min-h-12 w-full items-center justify-between gap-3 border-y border-slate-200 text-left">
          <span className="text-[14.5px] font-semibold text-slate-900">Extend membership</span>
          <span className="text-[13px] text-slate-500">{anyOffer ? 'Offer on now' : `from ${inr(cheapest)}`}</span>
        </button>
      )}

      {sheetOpen && (
        <SheetDialog
          title="Renew membership"
          onRequestClose={close}
          footer={
            <button type="button" onClick={() => { if (chosen && !submitting) submit(); }} aria-disabled={!chosen || submitting} className="btn-primary min-h-12 w-full aria-disabled:opacity-60">
              {submitting && <Loader2 size={17} className="animate-spin" aria-hidden="true" />}
              {chosen ? `${method === 'online' && chosen.finalPrice > 0 ? 'Continue to pay' : 'Request renewal'} · ${inr(chosen.finalPrice)}` : 'Choose a plan'}
            </button>
          }
        >
          <fieldset>
            <legend className="mb-2 text-[13.5px] font-semibold text-slate-800">Plan</legend>
            <div className="divide-y divide-slate-200 border-y border-slate-200">
              {opts.plans.map((p) => (
                <label key={p.plan} className="flex min-h-14 cursor-pointer items-center gap-3 py-3">
                  <input type="radio" name="renew-plan" value={p.plan} checked={p.plan === selected} onChange={() => setSelected(p.plan)} className="h-[18px] w-[18px] shrink-0 accent-[rgb(var(--brand-500))]" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14.5px] text-slate-900">{p.label}{p.isCurrent && <span className="ml-1.5 text-[12.5px] text-slate-500">your plan now</span>}</span>
                    <span className="block font-mono text-[12.5px] text-slate-500">{formatDateDMY(p.startDate)} – {formatDateDMY(p.endDate)}</span>
                    {p.offerName && p.discount > 0 && <span className="block text-[12.5px] text-brand-700">{p.offerName} · you save {inr(p.discount)}</span>}
                  </span>
                  <span className="shrink-0 text-right">
                    {p.discount > 0 && <s className="block font-mono text-[12px] text-slate-500">{inr(p.basePrice)}</s>}
                    <span className="font-mono text-[15px] text-slate-900">{inr(p.finalPrice)}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="mt-5">
            <legend className="mb-2 text-[13.5px] font-semibold text-slate-800">Pay with</legend>
            <div className="flex gap-2">
              {([['online', 'UPI'], ['cash', 'Cash at the desk']] as const).map(([m, label]) => (
                <label key={m} className={`flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-[3px] border text-[14px] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-foil ${method === m ? 'border-foil text-slate-900' : 'border-slate-300 text-slate-600'}`}>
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
      )}
    </>
  );
};

export default MemberRenewalCard;
