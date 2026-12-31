import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { apiClient } from '../../utils/apiClient';
import { getPlanLabel } from '../../utils/helpers';
import { uiConfirm } from '../../store/useDialogStore';

/**
 * Records check (in Settings): the places where money and member records may disagree.
 *  1. Online payments the server couldn't apply by itself. A person decides; we only note what they did.
 *  2. Member records whose plan/status/lengths disagree with their payment history. The certain fixes
 *     run on request (after a confirm); the rest are listed for a person.
 *  3. Paid members with no payment on record at all (data from before history was kept). The owner
 *     sees each amount first (a server preview), then adds them. Members who renewed but have no
 *     join are only reported: their join can't be priced or dated safely.
 * Nothing here changes on its own.
 */

interface MemberIssue {
  userId: string;
  name: string;
  phone?: string;
  issues: { code: string; message: string; autoFix: boolean }[];
}
interface HealthReport {
  durations: { bad: number; autoFixable: number; needAdmin: number; needAdminSamples: { userId: string; name: string; plan?: string; duration: string | null }[] };
  membership: { membersWithIssues: number; autoFixable: number; byCode: Record<string, number>; members: MemberIssue[] };
  paymentsNeedingReview: number;
}
interface ReviewPayment {
  id: string;
  orderId: string;
  amount: number;
  paidAt?: string;
  transactionRef?: string;
  kind: string;
  plan: string | null;
  reason: string;
  member: { id: string; name: string; phone?: string; plan?: string } | null;
}
type Named = { userId: string; name: string; plan?: string };
interface RenewedNoJoin { count: number; members: Named[] }
interface BackfillStatus { needsBackfill: number; alreadyMigrated: number; totalConfirmedMembers: number; renewedNoJoin?: RenewedNoJoin }
interface PreviewRow { userId: string; name: string; plan: string; joinedOn: string; amount: number }
interface BackfillPreview { rows: PreviewRow[]; total: number; noPrice: Named[]; noLength: Named[] }

type Slot<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; data: T };

interface Props {
  onOpenMember?: (userId: string) => void;
  /** Called after a fix that changes member records, so lists and money figures elsewhere can refresh */
  onRecordsChanged?: () => void;
}

const REASON_TEXT: Record<string, string> = {
  membership_entry_already_confirmed: 'This membership was already marked paid another way, such as cash, so the money may have been paid twice.',
  membership_entry_missing: 'The renewal this was for had been rejected or replaced before the money arrived.',
};
const KIND_TEXT: Record<string, string> = { join: 'Joining', renewal: 'Renewal', store: 'Shop order', pt: 'Personal training' };
const REVIEW_PAGE = 100; // the server returns at most this many

const LINK = 'font-semibold text-brand-700 underline decoration-brand-500/30 decoration-1 underline-offset-4 hover:decoration-brand-500';
const NAME_BTN = 'inline-flex min-h-11 items-center text-left font-semibold text-slate-900 underline decoration-slate-300 decoration-1 underline-offset-4 hover:decoration-brand-500';
const INPUT = 'input-field h-11 w-full min-w-0 px-3 text-base sm:text-[14px] aria-[invalid=true]:border-rose-500';
const H3 = 'text-[15px] font-semibold text-slate-900 outline-none';

const rupees = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const paidWhen = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
};
const dayOf = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }).format(d);
};
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const getJson = async (url: string, init?: RequestInit) => {
  const res = await apiClient(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.status !== 'success') throw new Error(body.message || 'That didn’t work. Try again.');
  return body.data;
};

/** One server read: newest request wins; a failed refresh keeps what is on screen and says so */
function useSlot<T>(url: string) {
  const [slot, setSlot] = useState<Slot<T>>({ state: 'loading' });
  const [refreshFailed, setRefreshFailed] = useState(false);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const id = ++seq.current;
    setSlot((s) => (s.state === 'ready' ? s : { state: 'loading' }));
    try {
      const data = await getJson(url);
      if (id !== seq.current) return;
      setSlot({ state: 'ready', data });
      setRefreshFailed(false);
    } catch {
      if (id !== seq.current) return;
      setSlot((s) => { if (s.state === 'ready') setRefreshFailed(true); return s.state === 'ready' ? s : { state: 'error' }; });
    }
  }, [url]);
  /** Replace or update the data locally; cancels any read still in flight */
  const put = useCallback((next: T | ((d: T) => T)) => {
    seq.current++;
    setSlot((s) => {
      if (typeof next === 'function') return s.state === 'ready' ? { state: 'ready', data: (next as (d: T) => T)(s.data) } : s;
      return { state: 'ready', data: next };
    });
  }, []);
  return { slot, load, put, refreshFailed };
}

const Retry: React.FC<{ text: string; onRetry: () => void }> = ({ text, onRetry }) => (
  <div className="desk-note is-warn">
    <p className="text-[14px] text-slate-900">{text}</p>
    <button type="button" onClick={onRetry} className={`inline-flex min-h-11 items-center gap-1.5 text-[13.5px] ${LINK}`}>
      <RefreshCw size={14} aria-hidden="true" /> Try again
    </button>
  </div>
);
const Loading: React.FC<{ text: string }> = ({ text }) => (
  <div role="status" className="space-y-2">
    <span className="sr-only">{text}</span>
    {[0, 1].map((i) => <span key={i} aria-hidden="true" className="skeleton block h-10" />)}
  </div>
);
const Stale: React.FC<{ onRetry: () => void }> = ({ onRetry }) => (
  <p className="text-[13px] text-amber-700">
    Couldn't refresh this part; it may be out of date.{' '}
    <button type="button" onClick={onRetry} className={`inline-flex min-h-11 items-center align-middle ${LINK}`}>Try again</button>
  </p>
);

const NameList: React.FC<{ items: Named[]; onOpenMember?: (id: string) => void }> = ({ items, onOpenMember }) => (
  <ul className="flex flex-wrap gap-x-4">
    {items.map((m, i) => (
      <li key={`${m.userId}-${i}`}>
        {onOpenMember
          ? <button type="button" onClick={() => onOpenMember(m.userId)} className={`${NAME_BTN} text-[13.5px]`}>{m.name}</button>
          : <span className="text-[13.5px] text-slate-900">{m.name}</span>}
        {m.plan !== undefined && <span className="ml-1 text-[12.5px] text-slate-500">({m.plan ? getPlanLabel(m.plan) : 'no plan'})</span>}
      </li>
    ))}
  </ul>
);

/* ---------------------------------------------------------------- 1. payments */

const PaymentRow: React.FC<{ p: ReviewPayment; onOpenMember?: (id: string) => void; onDone: (id: string) => void }> = ({ p, onOpenMember, onDone }) => {
  const uid = useId();
  const [note, setNote] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const who = p.member?.name || 'Unknown member';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!note.trim()) { setInvalid(true); document.getElementById(`${uid}-note`)?.focus(); return; }
    setBusy(true); setError('');
    try {
      await getJson(`/api/payments/${p.id}/resolve-review`, { method: 'POST', body: JSON.stringify({ note: note.trim() }) });
      onDone(p.id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const meta = [KIND_TEXT[p.kind] || 'Payment', p.plan ? getPlanLabel(p.plan) : '', paidWhen(p.paidAt) ? `paid ${paidWhen(p.paidAt)}` : ''].filter(Boolean).join(' · ');

  return (
    <li aria-label={who} className="space-y-2 py-4" data-pay={p.id}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <div className="min-w-0">
          {p.member && onOpenMember
            ? <button id={`${uid}-who`} type="button" onClick={() => onOpenMember(p.member!.id)} className={`${NAME_BTN} -my-2.5 text-[15px]`}>{who}</button>
            : <span id={`${uid}-who`} className="text-[15px] font-semibold text-slate-900">{who}</span>}
          {p.member?.phone && <span className="ml-2 text-[12.5px] tabular-nums text-slate-500">{p.member.phone}</span>}
        </div>
        <span className="font-numeral text-[17px] font-semibold tabular-nums text-slate-900">{rupees(p.amount)}</span>
      </div>
      <p className="text-[13px] text-slate-500">
        {meta}
        {p.transactionRef && <> · UTR <span className="font-mono">{p.transactionRef}</span></>}
      </p>
      <p className="desk-note is-warn text-[14px] text-slate-800">
        {REASON_TEXT[p.reason] || 'It couldn’t be matched to a membership by itself.'}
      </p>
      <form onSubmit={submit} noValidate className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1">
          <label htmlFor={`${uid}-note`} className="sr-only">What you did</label>
          <input id={`${uid}-note`} data-note value={note} maxLength={500} autoComplete="off"
            placeholder="What you did, e.g. refunded, or added 1 month by hand"
            aria-invalid={invalid ? true : undefined}
            aria-describedby={invalid ? `${uid}-need` : `${uid}-hint`}
            onChange={(e) => { setNote(e.target.value); setInvalid(false); setError(''); }}
            className={INPUT} />
          {invalid
            ? <p id={`${uid}-need`} className="desk-error">Write what you did first.</p>
            : <p id={`${uid}-hint`} className="mt-1 text-[12.5px] text-slate-500">This only closes the item. It doesn’t move money or change the membership.</p>}
        </div>
        <button type="submit" aria-disabled={busy} aria-describedby={`${uid}-who`} className="btn-outline min-h-11 shrink-0 px-4 aria-disabled:opacity-60">
          {busy && <span className="btn-spinner" aria-hidden="true" />}
          Mark as handled
        </button>
      </form>
      {error && <p role="alert" className="text-[13.5px] text-rose-600">{error}</p>}
    </li>
  );
};

/* ---------------------------------------------------------------- panel */

const DataHealthSection: React.FC<Props> = ({ onOpenMember, onRecordsChanged }) => {
  const uid = useId();
  const pay = useSlot<ReviewPayment[]>('/api/payments/needs-review');
  const health = useSlot<HealthReport>('/api/migrate/data-health');
  const status = useSlot<BackfillStatus>('/api/migrate/status');
  const [showMembers, setShowMembers] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [repairNote, setRepairNote] = useState('');
  const [repairError, setRepairError] = useState('');
  const [preview, setPreview] = useState<BackfillPreview | null>(null);
  const [joinBusy, setJoinBusy] = useState<'' | 'preview' | 'apply'>('');
  const [joinNote, setJoinNote] = useState('');
  const [joinError, setJoinError] = useState('');
  const [joinShown, setJoinShown] = useState(false);
  const [announce, setAnnounce] = useState('');
  const payHeading = useRef<HTMLHeadingElement>(null);
  const recHeading = useRef<HTMLHeadingElement>(null);
  const joinHeading = useRef<HTMLHeadingElement>(null);
  const nextFocus = useRef<string | null>(null);

  const { load: loadPay, put: putPay } = pay;
  const { load: loadHealth, put: putHealth } = health;
  const { load: loadStatus } = status;

  const loadAll = useCallback(() => { loadPay(); loadHealth(); loadStatus(); }, [loadPay, loadHealth, loadStatus]);
  useEffect(() => { loadAll(); }, [loadAll]);

  const checkAgain = () => {
    setRepairNote(''); setRepairError(''); setJoinNote(''); setJoinError(''); setPreview(null); setAnnounce('');
    loadAll();
  };
  const focusLater = (el: React.RefObject<HTMLElement>) => requestAnimationFrame(() => el.current?.focus());
  const retry = (el: React.RefObject<HTMLElement>, load: () => void) => { el.current?.focus(); load(); };

  /* ---- 1. payments */
  const handled = (id: string) => {
    // Next row and count from the list on screen; the state change itself is functional, so two
    // rows finishing together can't bring one back
    const list = pay.slot.state === 'ready' ? pay.slot.data : [];
    const at = list.findIndex((p) => p.id === id);
    const rest = list.filter((p) => p.id !== id);
    const wasFull = list.length >= REVIEW_PAGE;
    const left = rest.length;
    nextFocus.current = left ? rest[Math.min(Math.max(at, 0), left - 1)].id : null;
    putPay((current) => current.filter((p) => p.id !== id));
    setAnnounce(left ? `Marked as handled. ${plural(left, 'payment', 'payments')} left.` : 'Marked as handled. No online payments waiting.');
    // Carry on with the next payment, or back to the heading when none are left
    requestAnimationFrame(() => {
      const el = nextFocus.current ? document.querySelector<HTMLInputElement>(`[data-pay="${nextFocus.current}"] [data-note]`) : null;
      (el || payHeading.current)?.focus();
    });
    if (wasFull && left === 0) loadPay(); // there may be more beyond the first page
  };

  /* ---- 2. member records */
  const repair = async (count: number) => {
    if (repairing) return;
    const ok = await uiConfirm({
      title: `Fix ${plural(count, 'record', 'records')} automatically?`,
      message: 'Only fixes where the right answer is certain: plan and payment status are set to match the latest payment, and missing plan lengths are filled in from the plan. Nothing else changes, and no money moves.',
      confirmLabel: 'Fix them',
    });
    if (!ok) return;
    setRepairing(true); setRepairError(''); setRepairNote('');
    try {
      const data = await getJson('/api/migrate/data-health/repair', { method: 'POST' });
      putHealth(data.after);
      const text = `Fixed ${plural(data.membersFixed, 'member', 'members')} and ${plural(data.durationsFixed, 'history entry', 'history entries')}.`;
      setRepairNote(text);
      setAnnounce(text);
      focusLater(recHeading);
      onRecordsChanged?.();
    } catch (err) {
      setRepairError((err as Error).message);
    } finally {
      setRepairing(false);
    }
  };

  /* ---- 3. join records: preview, then add */
  const runPreview = async () => {
    if (joinBusy) return;
    setJoinBusy('preview'); setJoinError(''); setJoinNote('');
    try {
      setPreview(await getJson('/api/migrate/backfill-membership-history?preview=true', { method: 'POST' }));
      focusLater(joinHeading);
    } catch (err) {
      setJoinError((err as Error).message);
    } finally {
      setJoinBusy('');
    }
  };
  const applyJoin = async () => {
    if (joinBusy) return;
    setJoinBusy('apply'); setJoinError('');
    try {
      const data = await getJson('/api/migrate/backfill-membership-history', { method: 'POST' });
      const text = `Added ${plural(data.backfilled, 'join record', 'join records')}.`;
      setPreview(null);
      setJoinNote(text);
      setAnnounce(text);
      focusLater(joinHeading);
      onRecordsChanged?.();
      loadStatus();
    } catch (err) {
      setJoinError((err as Error).message);
    } finally {
      setJoinBusy('');
    }
  };


  /* ---- member records body */
  const renderHealth = () => {
    if (health.slot.state === 'loading') return <Loading text="Checking member records…" />;
    if (health.slot.state === 'error') return <Retry text="Couldn't check member records." onRetry={() => retry(recHeading, loadHealth)} />;
    const r = health.slot.data;
    const fixable = r.durations.autoFixable + r.membership.autoFixable;
    const clean = r.durations.bad === 0 && r.membership.membersWithIssues === 0;
    const membersNeedYou = r.membership.members.filter((m) => m.issues.some((i) => !i.autoFix)).length;
    const needYou = [
      membersNeedYou ? plural(membersNeedYou, 'member', 'members') : '',
      r.durations.needAdmin ? plural(r.durations.needAdmin, 'history entry', 'history entries') : '',
    ].filter(Boolean).join(' and ');
    const listed = r.membership.members.length + r.durations.needAdminSamples.length;
    return (
      <div className="space-y-3">
        {health.refreshFailed && <Stale onRetry={loadHealth} />}
        {repairNote && <p className="text-[14px] text-emerald-500">{repairNote}</p>}
        {repairError && <p role="alert" className="text-[14px] text-rose-600">{repairError}</p>}
        {clean ? (
          <p className="text-[14px] text-slate-600">Every member’s record matches their payment history.</p>
        ) : (
          <>
            <div className="max-w-2xl space-y-1 text-[14px] text-slate-800">
              {r.membership.membersWithIssues > 0 && <p>{plural(r.membership.membersWithIssues, 'member has', 'members have')} a record that doesn’t match their payment history.</p>}
              {r.durations.bad > 0 && <p>{plural(r.durations.bad, 'history entry has', 'history entries have')} a plan length that can’t be read.</p>}
              {fixable > 0 && <p>{fixable} can be fixed for you.</p>}
              {needYou && <p>Needs you to open the member and correct it: {needYou}.</p>}
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
              {fixable > 0 && (
                <button type="button" onClick={() => repair(fixable)} aria-disabled={repairing} className="btn-primary min-h-11 px-4 aria-disabled:opacity-60">
                  {repairing && <span className="btn-spinner" aria-hidden="true" />}
                  Fix {fixable} automatically
                </button>
              )}
              {listed > 0 && (
                <button type="button" onClick={() => setShowMembers((v) => !v)} aria-expanded={showMembers}
                  aria-controls={showMembers ? `${uid}-members` : undefined}
                  className={`inline-flex min-h-11 items-center text-[13.5px] ${LINK}`}>
                  {showMembers ? 'Hide the list' : 'Show the list'}
                </button>
              )}
            </div>
            {showMembers && (
              <div id={`${uid}-members`} className="space-y-3">
                {r.membership.members.length > 0 && (
                  <ul className="divide-y divide-slate-100 overflow-hidden rounded-[12px] border border-slate-200 [&>li]:px-4">
                    {r.membership.members.map((m) => (
                      <li key={m.userId} className="py-2">
                        {onOpenMember
                          ? <button type="button" onClick={() => onOpenMember(m.userId)} className={`${NAME_BTN} text-[14px]`}>{m.name}</button>
                          : <span className="text-[14px] font-semibold text-slate-900">{m.name}</span>}
                        {m.phone && <span className="ml-2 text-[12.5px] tabular-nums text-slate-500">{m.phone}</span>}
                        {m.issues.map((i) => (
                          <p key={i.code} className={`text-[13px] ${i.autoFix ? 'text-slate-500' : 'text-amber-700'}`}>
                            {i.autoFix ? 'Can be fixed for you: ' : 'Needs you: '}{i.message}
                          </p>
                        ))}
                      </li>
                    ))}
                  </ul>
                )}
                {r.membership.membersWithIssues > r.membership.members.length && (
                  <p className="text-[13px] text-slate-500">Showing the first {r.membership.members.length}. Fix these, then check again for the rest.</p>
                )}
                {r.durations.needAdminSamples.length > 0 && (
                  <div>
                    <p className="text-[13.5px] text-slate-800">
                      {plural(r.durations.needAdmin, 'history entry has', 'history entries have')} a plan with no known length. Open the member and set the plan by hand:
                    </p>
                    <NameList onOpenMember={onOpenMember} items={r.durations.needAdminSamples.slice(0, 12).map((s) => ({ userId: s.userId, name: s.name, plan: s.plan || '' }))} />
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    );
  };

  /* ---- join records body */
  const missing = status.slot.state === 'ready' ? status.slot.data.needsBackfill : 0;
  const renewed = status.slot.state === 'ready' ? status.slot.data.renewedNoJoin : undefined;
  const wantJoin = missing > 0 || (renewed?.count ?? 0) > 0 || Boolean(preview || joinNote || joinError) || status.slot.state === 'error';
  // Once shown, the part stays put while it reloads, so focus inside it isn't lost
  useEffect(() => { if (wantJoin) setJoinShown(true); }, [wantJoin]);
  const showJoin = wantJoin || (joinShown && status.slot.state === 'loading');

  return (
    <section aria-labelledby={`${uid}-title`} className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 id={`${uid}-title`} className="text-[17px] font-semibold text-slate-900">Records check</h2>
          <p className="max-w-2xl text-[13.5px] text-slate-500">Where payments and member records disagree. Nothing here changes on its own.</p>
        </div>
        <button type="button" onClick={checkAgain} className="btn-outline press inline-flex !min-h-10 items-center gap-1.5 px-3.5 text-[13.5px]">
          <RefreshCw size={14} aria-hidden="true" /> Check again
        </button>
      </div>
      <p className="sr-only" aria-live="polite">{announce}</p>

      <section aria-labelledby={`${uid}-pay`} className="desk-card overflow-hidden">
        <div className="desk-card-head">
        <h3 id={`${uid}-pay`} ref={payHeading} tabIndex={-1} className={H3}>Online payments to look at</h3>
        <p className="text-[13px] text-slate-500">Money that arrived but couldn’t be applied to a membership by itself.</p>
        </div>
        <div className="space-y-2 px-5 py-3">
        {pay.refreshFailed && <Stale onRetry={loadPay} />}
        {pay.slot.state === 'loading' && <Loading text="Loading payments…" />}
        {pay.slot.state === 'error' && <Retry text="Couldn't load online payments." onRetry={() => retry(payHeading, loadPay)} />}
        {pay.slot.state === 'ready' && (pay.slot.data.length === 0
          ? <p className="flex items-center gap-2 py-3 text-[14px] text-slate-600"><span className="chip chip-ok">All clear</span> No online payments waiting.</p>
          : (
            <>
              <ul className="-mx-5 divide-y divide-slate-100 [&>li]:px-5">
                {pay.slot.data.map((p) => <PaymentRow key={p.id} p={p} onOpenMember={onOpenMember} onDone={handled} />)}
              </ul>
              {pay.slot.data.length >= REVIEW_PAGE && <p className="text-[13px] text-slate-500">Showing the latest {REVIEW_PAGE}. Older ones appear as these are handled.</p>}
            </>
          ))}
        </div>
      </section>

      <section aria-labelledby={`${uid}-rec`} className="desk-card overflow-hidden">
        <div className="desk-card-head">
          <h3 id={`${uid}-rec`} ref={recHeading} tabIndex={-1} className={H3}>Member records</h3>
          <p className="text-[13px] text-slate-500">Plans, dates and history that don’t add up.</p>
        </div>
        <div className="space-y-2 px-5 py-4">{renderHealth()}</div>
      </section>

      {showJoin && (
        <section aria-labelledby={`${uid}-join`} className="desk-card overflow-hidden">
          <div className="desk-card-head">
            <h3 id={`${uid}-join`} ref={joinHeading} tabIndex={-1} className={H3}>Paid members with no join record</h3>
            <p className="text-[13px] text-slate-500">Members whose joining payment is missing from revenue.</p>
          </div>
          <div className="space-y-3 px-5 py-4">
          {status.slot.state === 'loading' && <Loading text="Checking join records…" />}
          {status.slot.state === 'error' && <Retry text="Couldn't check for missing join records." onRetry={() => retry(joinHeading, loadStatus)} />}
          {joinNote && <p className="desk-note is-ok text-[14px] text-slate-800">{joinNote}</p>}
          {joinError && <p role="alert" className="desk-note is-bad text-[14px] text-slate-800">{joinError}</p>}

          {missing > 0 && !preview && (
            <>
              <p className="max-w-2xl text-[14px] text-slate-800">
                {plural(missing, 'paid member has', 'paid members have')} no payment on record at all, so revenue reports leave out what they paid.
                You can add a joining payment for each, at this gym’s price for their plan on the day they joined. You’ll see every amount before anything is saved.
              </p>
              <button type="button" onClick={runPreview} aria-disabled={Boolean(joinBusy)} className="btn-outline press inline-flex min-h-11 items-center gap-2 px-4 aria-disabled:opacity-60">
                {joinBusy === 'preview' && <span className="btn-spinner" aria-hidden="true" />}
                Check the amounts
              </button>
            </>
          )}

          {preview && (
            <div className="space-y-3">
              {preview.rows.length > 0 ? (
                <>
                  <p className="max-w-2xl text-[14px] text-slate-800">
                    These amounts come from your plan prices and price history. If someone paid a different amount, correct it on their page after adding.
                  </p>
                  <div className="max-h-80 overflow-y-auto rounded-[12px] border border-slate-200">
                    <table className="desk-table">
                      <caption className="sr-only">Join records to add</caption>
                      <thead>
                        <tr>
                          <th scope="col">Member</th>
                          <th scope="col" className="hidden sm:table-cell">Plan</th>
                          <th scope="col">Joined</th>
                          <th scope="col" className="num">Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.rows.map((row) => (
                          <tr key={row.userId}>
                            <td className="font-semibold text-slate-900">{row.name}<span className="block text-[12.5px] text-slate-500 sm:hidden">{getPlanLabel(row.plan)}</span></td>
                            <td className="hidden text-slate-600 sm:table-cell">{getPlanLabel(row.plan)}</td>
                            <td className="tabular-nums text-slate-600">{dayOf(row.joinedOn)}</td>
                            <td className="num font-semibold text-slate-900">{rupees(row.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-[14px] text-slate-800">Total <span className="font-numeral font-semibold tabular-nums">{rupees(preview.total)}</span>, counted in revenue on each member’s join day.</p>
                </>
              ) : (
                <p className="text-[14px] text-slate-600">There is nothing that can be added automatically.</p>
              )}
              {preview.noPrice.length > 0 && (
                <div>
                  <p className="text-[13.5px] text-amber-700">No price in Plan pricing for these plans, so they’ll be skipped:</p>
                  <NameList onOpenMember={onOpenMember} items={preview.noPrice} />
                </div>
              )}
              {preview.noLength.length > 0 && (
                <div>
                  <p className="text-[13.5px] text-amber-700">Their plan has no known length, so they’ll be skipped:</p>
                  <NameList onOpenMember={onOpenMember} items={preview.noLength} />
                </div>
              )}
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                {preview.rows.length > 0 && (
                  <button type="button" onClick={applyJoin} aria-disabled={Boolean(joinBusy)} className="btn-primary press inline-flex min-h-11 items-center gap-2 px-4 aria-disabled:opacity-60">
                    {joinBusy === 'apply' && <span className="btn-spinner" aria-hidden="true" />}
                    Add these {plural(preview.rows.length, 'join record', 'join records')}
                  </button>
                )}
                <button type="button" onClick={() => { setPreview(null); focusLater(joinHeading); }} className={`inline-flex min-h-11 items-center text-[13.5px] ${LINK}`}>
                  Not now
                </button>
              </div>
            </div>
          )}

          {renewed && renewed.count > 0 && (
            <div className="space-y-1">
              <p className="max-w-2xl text-[13.5px] text-slate-600">
                {plural(renewed.count, 'member has', 'members have')} renewals on record but no joining payment. Their joining fee isn’t in revenue; add it on their page if you know what they paid.
              </p>
              <NameList onOpenMember={onOpenMember} items={renewed.members.slice(0, 12)} />
            </div>
          )}
          </div>
        </section>
      )}
    </section>
  );
};

export default DataHealthSection;
