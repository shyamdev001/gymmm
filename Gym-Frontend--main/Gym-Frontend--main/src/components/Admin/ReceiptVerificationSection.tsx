import React, { useEffect, useId, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { apiClient } from '../../utils/apiClient';
import { getPlanLabel } from '../../utils/helpers';
import { firstName } from '../../utils/dashboardWork';

interface VerifyData {
  receipt?: { receiptNumber?: string; memberId?: string; paymentDate?: string; amount?: number; paymentMode?: string; transactionId?: string | null };
  customer?: { _id?: string; name?: string; email?: string; phone?: string };
  subscription?: { plan?: string; startDate?: string; endDate?: string; paymentStatus?: string; subscriptionStatus?: string };
}

type Query = { param: 'receiptNumber' | 'userId'; value: string; shown: string };
type State =
  | { kind: 'idle' }
  | { kind: 'invalid' }
  | { kind: 'old-slip'; shown: string }
  | { kind: 'checking'; q: Query }
  | { kind: 'found'; q: Query; data: VerifyData }
  | { kind: 'missing'; q: Query }
  | { kind: 'error'; q: Query; text: string };

interface Props {
  /** Opens the member's profile; returns false when they aren't loaded on this screen. */
  onOpenMember?: (memberId: string) => boolean;
}

const LINK = 'font-semibold text-foil underline decoration-1 underline-offset-4 hover:text-slate-900';

/**
 * Receipts print RCP- and MEM- numbers that share the same 8 characters
 * (the end of the member's id), so either one finds the record.
 */
const parseReceiptQuery = (raw: string): Query | 'old-slip' | null => {
  const text = raw.trim();
  const compact = text.toUpperCase().replace(/\s+/g, '');
  // Counter slips printed before this release used REC- and 6 characters
  if (/^REC-?[0-9A-FO]{6}$/.test(compact)) return 'old-slip';
  // These numbers only use 0-9 and A-F, so a letter O can only mean zero
  const m = compact.match(/^(?:RCP|MEM)-?([0-9A-FO]{8})$/) || compact.match(/^([0-9A-FO]{8})$/);
  if (m) {
    const code = `RCP-${m[1].replace(/O/g, '0')}`;
    return { param: 'receiptNumber', value: code, shown: code };
  }
  if (/^[0-9a-f]{24}$/i.test(text)) return { param: 'userId', value: text.toLowerCase(), shown: text.toLowerCase() };
  return null;
};

const istDate = (iso?: string) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime())
    ? new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(d)
    : '';
};
const istDay = (ms: number) => new Date(ms + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const titleCase = (s?: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

const verdictOf = (d: VerifyData) => {
  const name = d.customer?.name || 'this member';
  const paid = d.subscription?.paymentStatus === 'confirmed';
  const status = d.subscription?.subscriptionStatus;
  const end = d.subscription?.endDate ? new Date(d.subscription.endDate).getTime() : NaN;
  // The nightly job flips the status, so check the date too in case it hasn't run
  const ended = status === 'expired' || (status !== 'frozen' && !Number.isNaN(end) && istDay(end) < istDay(Date.now()));
  if (!paid) {
    return {
      tone: 'text-oxblood', rule: 'border-oxblood',
      title: 'Payment not confirmed',
      body: `This number belongs to ${name}, but their payment hasn't been confirmed. Don't take a receipt as proof of payment until the payment is approved, from their profile or under Renewals.`,
    };
  }
  if (ended) {
    return {
      tone: 'text-amber-500', rule: 'border-amber-500',
      title: 'Membership has ended',
      body: `This number belongs to ${name}, who has paid before, but the membership ended on ${istDate(d.subscription?.endDate) || 'an earlier date'}. It doesn't cover today.`,
    };
  }
  return {
    tone: 'text-emerald-500', rule: 'border-emerald-500',
    title: 'Member found, payment on record',
    body: `This number belongs to ${name}${status === 'frozen' ? ', whose membership is frozen right now' : ''}. A number alone doesn't prove the paper is genuine, so compare the amount and date below.`,
  };
};

const ReceiptVerificationSection: React.FC<Props> = ({ onOpenMember }) => {
  const uid = useId();
  const [text, setText] = useState('');
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [openFailed, setOpenFailed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLHeadingElement>(null);
  const seq = useRef(0);

  useEffect(() => { inputRef.current?.focus(); }, []);

  // Each answer gets focus once it lands, so it is read out and Tab continues from it
  useEffect(() => {
    if (state.kind === 'found' || state.kind === 'missing' || state.kind === 'error' || state.kind === 'old-slip') resultRef.current?.focus();
  }, [state]);

  const check = async (q: Query) => {
    const id = ++seq.current;
    setOpenFailed(false);
    setState({ kind: 'checking', q });
    try {
      const res = await apiClient(`/api/receipt/verify?${q.param}=${encodeURIComponent(q.value)}`, { method: 'GET' });
      const body = await res.json().catch(() => ({}));
      if (id !== seq.current) return;
      if (res.status === 404) { setState({ kind: 'missing', q }); return; }
      if (!res.ok || body.status !== 'success' || !body.data) {
        setState({ kind: 'error', q, text: body.message || 'The server gave an unexpected answer.' });
        return;
      }
      setState({ kind: 'found', q, data: body.data });
    } catch {
      if (id === seq.current) setState({ kind: 'error', q, text: "The connection dropped or the server didn't answer." });
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (state.kind === 'checking') return;
    if (!text.trim()) { inputRef.current?.focus(); return; }
    const q = parseReceiptQuery(text);
    if (!q) { setState({ kind: 'invalid' }); inputRef.current?.focus(); return; }
    if (q === 'old-slip') { setState({ kind: 'old-slip', shown: text.trim().toUpperCase() }); return; }
    check(q);
  };

  const clear = () => {
    seq.current++;
    setText('');
    setState({ kind: 'idle' });
    inputRef.current?.focus();
  };

  const busy = state.kind === 'checking';
  const hintId = `${uid}-hint`;

  return (
    <div className="max-w-4xl pb-12 animate-tabFade">
      <header className="space-y-1">
        <h1 tabIndex={-1} className="text-[22px] font-semibold text-slate-900 outline-none">Verify a receipt</h1>
        <p className="max-w-2xl text-[13.5px] text-slate-500">
          Someone shows a receipt? Type its number to see what the gym's own record says, then compare the two.
        </p>
      </header>

      <form onSubmit={submit} noValidate className="mt-6 border-t border-foil/50 pt-5">
        <label htmlFor={`${uid}-q`} className="mb-1 block text-[13px] text-slate-600">Receipt or member number</label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative min-w-0 flex-1 sm:max-w-md">
            <input
              id={`${uid}-q`}
              ref={inputRef}
              value={text}
              onChange={(e) => { setText(e.target.value); if (state.kind !== 'idle') { seq.current++; setState({ kind: 'idle' }); } }}
              placeholder="RCP-1A2B3C4D"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              aria-invalid={state.kind === 'invalid' || undefined}
              aria-describedby={hintId}
              className="input-field h-12 w-full min-w-0 px-3 pr-11 font-mono text-[16px] tracking-wide aria-[invalid=true]:border-oxblood"
            />
            {text && (
              <button type="button" onClick={clear} aria-label="Clear"
                className="absolute inset-y-0 right-0 inline-flex min-w-11 items-center justify-center text-slate-500 hover:text-slate-900">
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </div>
          <button type="submit" aria-disabled={busy} className="btn-primary !min-h-12 px-6 aria-disabled:opacity-60">
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {busy ? 'Checking…' : 'Check'}
          </button>
        </div>
        <p id={hintId} aria-live="polite" className={`mt-1.5 text-[13px] ${state.kind === 'invalid' ? 'text-oxblood' : 'text-slate-500'}`}>
          {state.kind === 'invalid'
            ? 'That isn’t a receipt number. It looks like RCP- followed by 8 characters, using only the digits 0 to 9 and the letters A to F.'
            : 'The RCP- or MEM- number on the receipt both work. Spaces and small letters are fine.'}
        </p>
      </form>

      <div className="mt-8">
        {state.kind === 'checking' && (
          <div role="status" className="space-y-3">
            <span className="sr-only">Checking {state.q.shown}</span>
            <span aria-hidden="true" className="skeleton block h-8 w-72 max-w-full" />
            <span aria-hidden="true" className="skeleton block h-48 max-w-md" />
          </div>
        )}

        {state.kind === 'old-slip' && (
          <section className="border-l-2 border-amber-500 pl-4">
            <h2 ref={resultRef} tabIndex={-1} aria-describedby={`${uid}-old`} className="text-[18px] font-semibold text-slate-900 outline-none">This is an older counter slip number</h2>
            <p id={`${uid}-old`} className="mt-1 max-w-xl text-[13.5px] text-slate-600">
              Counter slips printed before this update used {state.shown.startsWith('REC') ? 'REC-' : 'a short'} number that this page can't look up.
              Find the member by name under Members and compare their payment history with the slip.
            </p>
          </section>
        )}

        {state.kind === 'missing' && (
          <section className="border-l-2 border-oxblood pl-4">
            <h2 ref={resultRef} tabIndex={-1} aria-describedby={`${uid}-missing`} className="text-[18px] font-semibold text-oxblood outline-none">No receipt matches {state.q.shown}</h2>
            <p id={`${uid}-missing`} className="mt-1 max-w-xl text-[13.5px] text-slate-600">
              Check the number was typed exactly as printed. If it was, this receipt didn't come from this gym's system, or the member was deleted.
            </p>
          </section>
        )}

        {state.kind === 'error' && (
          <section className="border-l-2 border-amber-500 pl-4">
            <h2 ref={resultRef} tabIndex={-1} aria-describedby={`${uid}-err`} className="text-[16px] font-semibold text-slate-900 outline-none">Couldn't check {state.q.shown}</h2>
            <p id={`${uid}-err`} className="mt-1 text-[13.5px] text-slate-600">{state.text}</p>
            <button type="button" onClick={() => check(state.q)} className={`mt-2 min-h-11 text-[13.5px] ${LINK}`}>Try again</button>
          </section>
        )}

        {state.kind === 'found' && (() => {
          const d = state.data;
          const v = verdictOf(d);
          const r = d.receipt || {};
          const s = d.subscription || {};
          const memberId = d.customer?._id ? String(d.customer._id) : '';
          const amount = Number(r.amount) || 0;
          const paidLines = amount > 0 && s.paymentStatus === 'confirmed';
          const rows: Array<{ label: string; value?: string; mono?: boolean; big?: boolean }> = [
            { label: 'Receipt no.', value: r.receiptNumber, mono: true },
            { label: 'Member no.', value: r.memberId, mono: true },
            { label: 'Member', value: d.customer?.name },
            { label: 'Phone', value: d.customer?.phone, mono: true },
            { label: 'Amount', value: paidLines ? rupees(amount) : 'No confirmed payment on record', mono: paidLines, big: paidLines },
            { label: 'Date on receipt', value: paidLines ? istDate(r.paymentDate) : '' },
            { label: 'Paid by', value: paidLines ? [titleCase(r.paymentMode), r.transactionId ? `ref ${r.transactionId}` : ''].filter(Boolean).join(', ') : '' },
            { label: 'Plan', value: s.plan ? getPlanLabel(s.plan) : '' },
            { label: 'Membership', value: [istDate(s.startDate), istDate(s.endDate)].filter(Boolean).join(' to ') },
          ];
          return (
            <section aria-labelledby={`${uid}-verdict`}>
              <div className={`border-l-2 pl-4 ${v.rule}`}>
                <h2 id={`${uid}-verdict`} ref={resultRef} tabIndex={-1} aria-describedby={`${uid}-why`} className={`text-[20px] font-semibold outline-none ${v.tone}`}>{v.title}</h2>
                <p id={`${uid}-why`} className="mt-1 max-w-xl text-[13.5px] text-slate-600">{v.body}</p>
              </div>

              <div className="mt-6 grid gap-x-12 gap-y-6 md:grid-cols-[minmax(0,28rem)_minmax(0,1fr)]">
                {/* The record, laid out like the printed slip */}
                <div className="rounded-[3px] border border-slate-300 bg-white">
                  <p className="border-b border-foil/50 px-5 py-3 text-[13px] text-slate-500">What the gym's record says</p>
                  <dl className="divide-y divide-slate-200 px-5">
                    {rows.filter((row) => row.value).map((row) => (
                      <div key={row.label} className="flex items-baseline justify-between gap-4 py-2.5">
                        <dt className="shrink-0 text-[13px] text-slate-500">{row.label}</dt>
                        <dd className={`min-w-0 break-words text-right text-slate-900 ${row.mono ? 'font-mono' : ''} ${row.big ? 'text-[17px] font-semibold' : 'text-[14px]'}`}>{row.value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>

                <div className="space-y-4 text-[13.5px] text-slate-600">
                  <div>
                    <h3 className="text-[15px] font-semibold text-slate-900">Hold it next to the receipt</h3>
                    <ol className="mt-2 list-decimal space-y-1.5 pl-5 marker:font-mono marker:text-slate-500">
                      <li>The name matches the person in front of you.</li>
                      <li>The amount and the date are the same as printed.</li>
                      <li>If anything differs, ask about it before accepting the receipt.</li>
                    </ol>
                  </div>
                  {paidLines && (
                    <p className="text-[13px] text-slate-500">
                      The slip shows their latest confirmed payment. A different amount can mean the receipt is for an earlier payment, or for a renewal that's still waiting for approval and isn't paid yet.
                    </p>
                  )}
                  {onOpenMember && memberId && (
                    <div>
                      <button type="button" className={`min-h-11 ${LINK}`}
                        onClick={() => setOpenFailed(!onOpenMember(memberId))}>
                        Open {firstName(d.customer?.name || 'member')}'s profile
                      </button>
                      {openFailed && <p role="status" className="text-[13px] text-slate-500">They aren't in the list loaded here. Find them under Members.</p>}
                    </div>
                  )}
                </div>
              </div>
            </section>
          );
        })()}
      </div>
    </div>
  );
};

export default ReceiptVerificationSection;
