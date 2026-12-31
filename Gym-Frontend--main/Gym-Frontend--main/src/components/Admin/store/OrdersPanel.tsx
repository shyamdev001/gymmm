import React, { useId, useMemo, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import { useQueryClient } from '@tanstack/react-query';
import Pager, { usePagination } from '../Pager';
import SheetDialog from '../SheetDialog';
import { refName } from '../../../utils/refs';
import { uiConfirm } from '../../../store/useDialogStore';
import { adminKeys } from '../../../hooks/useAdminData';
import { addStorePayment, approveSale, rejectSale, StoreSale } from '../../../utils/storeApi';

interface Props {
  sales: StoreSale[];
  state: 'loading' | 'error' | 'ready';
  onRetry: () => void;
  year: number;
  /** Refresh store data after a change */
  onChanged: () => void;
}

type Show = 'all' | 'waiting' | 'owing';
const inr = (n: number) => `₹${(Math.round(n * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const buyerOf = (s: StoreSale) => s.member?.name || s.guestDetails?.name || 'Walk-in customer';
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
const STATUS: Record<StoreSale['orderStatus'], string> = { pending: 'Waiting for approval', confirmed: 'Approved', completed: 'Completed', cancelled: 'Cancelled' };
const ACTION = 'inline-flex min-h-10 items-center rounded-[8px] px-3 text-[13.5px] font-semibold transition-colors hover:bg-slate-100';
const paise = (n: number) => Math.round(Number(n || 0) * 100) / 100;
const owes = (s: StoreSale) => s.paymentStatus !== 'paid' && s.orderStatus !== 'cancelled' && paise(s.balanceAmount) > 0;

const OrdersPanel: React.FC<Props> = ({ sales, state, onRetry, year, onChanged }) => {
  const queryClient = useQueryClient();
  const [show, setShow] = useState<Show>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [paying, setPaying] = useState<StoreSale | null>(null);
  // The row's buttons can disappear after an action: keep keyboard focus on the list
  const listHeading = useRef<HTMLHeadingElement>(null);
  const keepFocus = () => listHeading.current?.focus();

  const counts = useMemo(() => ({
    all: sales.length,
    waiting: sales.filter((s) => s.orderStatus === 'pending').length,
    owing: sales.filter(owes).length,
  }), [sales]);
  const shown = useMemo(() => sales.filter((s) => (show === 'waiting' ? s.orderStatus === 'pending' : show === 'owing' ? owes(s) : true)), [sales, show]);
  const pages = usePagination(shown, 25, show);

  // Optimistically patch one sale in the cached lists; returns a rollback
  const patchSale = (saleId: string, patch: Partial<StoreSale>) => {
    const keys = [adminKeys.storeSalesYear(year, 'full'), adminKeys.storeSalesYear(year, 'light')];
    const snapshots = keys.map((k) => [k, queryClient.getQueryData<StoreSale[]>(k)] as const);
    keys.forEach((k) => queryClient.setQueryData<StoreSale[]>(k, (prev) => prev?.map((s) => (s._id === saleId ? { ...s, ...patch } : s))));
    return () => snapshots.forEach(([k, data]) => queryClient.setQueryData(k, data));
  };

  const approve = async (s: StoreSale) => {
    if (busyId || s.paymentStatus !== 'paid') return;
    const rollback = patchSale(s._id, { orderStatus: 'confirmed' });
    keepFocus();
    setBusyId(s._id);
    try {
      await approveSale(s._id);
      toast.success(`Approved ${buyerOf(s)}’s order.`);
    } catch (err) {
      rollback();
      toast.error(err instanceof Error && err.message ? err.message : 'Couldn’t approve it. Try again.');
    } finally {
      setBusyId(null);
      onChanged();
    }
  };

  const reject = async (s: StoreSale) => {
    if (busyId) return;
    const ok = await uiConfirm({
      title: `Reject ${buyerOf(s)}’s order?`,
      message: 'The order is cancelled and the items go back into stock.',
      confirmLabel: 'Reject order',
      tone: 'danger',
    });
    if (!ok) return;
    const rollback = patchSale(s._id, { orderStatus: 'cancelled' });
    keepFocus();
    setBusyId(s._id);
    try {
      await rejectSale(s._id);
      toast.success(`Rejected ${buyerOf(s)}’s order.`);
    } catch (err) {
      rollback();
      toast.error(err instanceof Error && err.message ? err.message : 'Couldn’t reject it. Try again.');
    } finally {
      setBusyId(null);
      onChanged(); // restores stock counts too
    }
  };

  if (state === 'loading') {
    return (
      <div role="status" className="desk-card space-y-2 p-4">
        <span className="sr-only">Loading orders…</span>
        {[0, 1, 2].map((i) => <div key={i} className="skeleton h-16 w-full" aria-hidden="true" />)}
      </div>
    );
  }
  if (state === 'error') {
    return (
      <div role="alert" className="desk-card empty">
        <p className="text-[14px] font-semibold text-slate-900">Couldn’t load this year’s orders. Check your connection, then try again.</p>
        <button type="button" onClick={onRetry} className="btn-outline press mt-3 min-h-11 px-4">Try again</button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div role="group" aria-label="Show orders" className="segmented flex-wrap">
        {([['all', 'All'], ['waiting', 'Waiting for approval'], ['owing', 'Money owed']] as const).map(([k, label]) => (
          <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)}
            >
            {label}<span className="ml-1.5 font-normal tabular-nums text-slate-500">{counts[k]}</span>
          </button>
        ))}
      </div>

      <h2 ref={listHeading} tabIndex={-1} className="sr-only">Orders</h2>
      {shown.length === 0 ? (
        <div className="desk-card empty">
          <p className="text-[15px] font-semibold text-slate-900">
            {show === 'waiting' ? 'Nothing is waiting for approval.' : show === 'owing' ? 'Nobody owes money on an order.' : `No orders in ${year} yet.`}
          </p>
          <p className="mx-auto mt-1 max-w-sm text-[13px] text-slate-500">
            {show === 'all' ? 'Orders members place in the app, and sales you record at the desk, show up here.' : 'You’re all caught up.'}
          </p>
          {show !== 'all' && <button type="button" onClick={() => setShow('all')} className="btn-outline press mt-3 min-h-11 px-4 text-[14px]">Show all orders</button>}
        </div>
      ) : (
        <>
          <ul className="desk-card divide-y divide-slate-100 overflow-hidden">
            {pages.pageItems.map((s) => {
              const buyer = buyerOf(s);
              const busy = busyId === s._id;
              return (
                <li key={s._id} className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 px-4 py-3 transition-colors hover:bg-slate-50 sm:grid-cols-[2.5rem_minmax(0,1fr)_auto] sm:items-center sm:gap-x-4 sm:px-5">
                  <span aria-hidden="true" className="avatar h-10 w-10 text-[13px]">{buyer.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>
                  <div className="min-w-0">
                    <p className="text-[14.5px] text-slate-900">
                      <span className="font-semibold">{buyer}</span>
                      <span className="text-[13px] text-slate-500"> · {s.member ? 'member' : 'walk-in'} · {when(s.createdAt)}</span>
                    </p>
                    <p className="truncate text-[13px] text-slate-500">
                      {s.items.map((i) => `${refName(i.product as never, i.productName || 'Item')} × ${i.quantity}`).join(', ')}
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-1 text-[13px]">
                      <span className={`chip ${s.orderStatus === 'pending' ? 'chip-warn' : s.orderStatus === 'cancelled' ? 'chip-mute' : 'chip-ok'}`}>{STATUS[s.orderStatus]}</span>
                      <span className="text-slate-500"> · paid {s.paymentMode === 'online' ? 'online' : 'in cash'}</span>
                    </p>
                  </div>
                  <div className="col-start-2 flex flex-wrap items-center gap-x-4 gap-y-1 sm:col-start-auto sm:justify-end">
                    <div className="sm:text-right">
                      <p className="font-numeral text-[15px] font-semibold tabular-nums text-slate-900">{inr(s.totalAmount)}</p>
                      <p className="text-[12.5px] text-slate-500">
                        {s.paymentStatus === 'paid' ? 'Paid in full' : <>{inr(s.paidAmount)} paid, <span className="font-semibold text-amber-700">{inr(s.balanceAmount)} owed</span></>}
                      </p>
                    </div>
                    <div className="flex gap-1">
                      {s.orderStatus === 'pending' && (s.paymentStatus === 'paid' ? (
                        <button type="button" onClick={() => approve(s)} aria-disabled={busyId !== null}
                          aria-label={`Approve the order from ${buyer}`} className="btn-primary press inline-flex !min-h-10 items-center gap-2 px-4 text-[13.5px] aria-disabled:opacity-50">
                          {busy ? <span className="btn-spinner" aria-hidden="true" /> : 'Approve'}
                        </button>
                      ) : (
                        <span className="inline-flex min-h-11 items-center px-2 text-[13px] text-slate-500">Approve once paid in full</span>
                      ))}
                      {/* The server refuses to reject an order that has taken any money */}
                      {s.orderStatus === 'pending' && paise(s.paidAmount) === 0 && (
                        <button type="button" onClick={() => reject(s)} aria-disabled={busyId !== null} aria-label={`Reject the order from ${buyer}`}
                          className={`${ACTION} text-slate-500 hover:bg-rose-50 hover:text-rose-600 aria-disabled:opacity-50`}>Reject</button>
                      )}
                      {owes(s) && (
                        <button type="button" onClick={() => { if (!busy) setPaying(s); }} aria-disabled={busy} aria-label={`Record a payment from ${buyer}`}
                          className={`${ACTION} text-brand-700 aria-disabled:opacity-50`}>Record payment</button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          <Pager {...pages} />
        </>
      )}

      {paying && <PaymentDialog sale={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); keepFocus(); onChanged(); }} />}
    </div>
  );
};

/** Record cash received against an order that still has money owed */
const PaymentDialog: React.FC<{ sale: StoreSale; onClose: () => void; onDone: () => void }> = ({ sale, onClose, onDone }) => {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const owed = paise(sale.balanceAmount);
  const [amount, setAmount] = useState(String(owed));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const v = amount.trim();
    if (!v) { setError('Enter the amount received.'); input.current?.focus(); return; }
    if (!/^\d+(\.\d{1,2})?$/.test(v) || Number(v) <= 0) { setError('Enter an amount above ₹0, like 400 or 400.50.'); input.current?.focus(); return; }
    if (Math.round(Number(v) * 100) > Math.round(owed * 100)) { setError(`Only ${inr(owed)} is owed on this order.`); input.current?.focus(); return; }
    setError('');
    setSaving(true);
    try {
      await addStorePayment({ saleId: sale._id, amount: Number(v), paymentMode: 'cash' });
      toast.success(`${inr(Number(v))} recorded. ${buyerOf(sale)} has been told.`);
      onDone();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Couldn’t record it. Try again.');
      setSaving(false);
    }
  };

  return (
    <SheetDialog
      title="Record a payment"
      subtitle={`${buyerOf(sale)} owes ${inr(owed)} on this order.`}
      onRequestClose={() => { if (!saving) onClose(); }}
      initialFocusRef={input}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={() => { if (!saving) onClose(); }} aria-disabled={saving} className="btn-outline min-h-11 px-4 aria-disabled:opacity-60">Cancel</button>
          <button type="submit" form={`${id}-form`} aria-disabled={saving} className="btn-primary min-h-11 px-5 aria-disabled:opacity-60">
            {saving && <span className="btn-spinner" aria-hidden="true" />} {saving ? 'Recording…' : 'Record payment'}
          </button>
        </div>
      }
    >
      <form id={`${id}-form`} onSubmit={submit} noValidate className="space-y-2">
        <label htmlFor={`${id}-amt`} className="desk-label">Amount received in cash (₹)</label>
        <input id={`${id}-amt`} ref={input} inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setError(''); }}
          aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-err` : undefined} className="input-field min-h-11 w-full px-3 font-numeral text-[16px] tabular-nums" />
        <p className="desk-help">{buyerOf(sale)} gets a message saying it was received.</p>
        {error && <p id={`${id}-err`} className="desk-error">{error}</p>}
      </form>
    </SheetDialog>
  );
};

export default OrdersPanel;
