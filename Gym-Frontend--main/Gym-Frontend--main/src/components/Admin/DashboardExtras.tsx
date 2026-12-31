import React, { useEffect, useId, useRef, useState } from 'react';
import { Cake, MessageCircle, Pencil, Target, Trophy, UserCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient } from '../../utils/apiClient';
import { getPlanLabel } from '../../utils/helpers';
import { firstName, waLink } from '../../utils/dashboardWork';
import { Avatar, CardHead, inr } from './AdminPageHeader';
import type { MoneyState } from './DayStrip';

/* ───────────────────────── This month, against the monthly target ───────────────────────── */

/** Day of the month, days in the month and the straight-line share of the month gone by (IST date). */
export const monthPace = (todayYmd: string) => {
  const [y, m, d] = todayYmd.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { day: d, days, daysLeft: days - d, share: d / days };
};

export interface TargetView {
  pct: number;
  toGo: number;
  /** Where a steady month would be by the end of today. */
  pace: number;
  status: 'met' | 'onTrack' | 'behind';
}
export const targetView = (collected: number, target: number, todayYmd: string): TargetView => {
  const { share } = monthPace(todayYmd);
  const pace = Math.round(target * share);
  const status = collected >= target ? 'met' : collected >= pace ? 'onTrack' : 'behind';
  return { pct: Math.min(100, Math.floor((collected / target) * 100)), toGo: Math.max(0, target - collected), pace, status };
};

type TargetLoad = 'loading' | 'ready' | 'none' | 'error';
const MAX_TARGET = 100_000_000;

interface MonthCardProps {
  monthName: string;
  todayYmd: string;
  /** Confirmed membership fees this IST month (the same figure as Revenue). */
  collected: number;
  /** Same stretch of last month, for the comparison line. */
  lastMonthSoFar: number;
  moneyState: MoneyState;
  moneyStale?: boolean;
  onRetryMoney?: () => void;
  /** Owner only: may set the target. */
  canEditTarget: boolean;
}

/** "This month": collected so far, the comparison with last month, and the target bar. */
export const MonthCard: React.FC<MonthCardProps> = ({ monthName, todayYmd, collected, lastMonthSoFar, moneyState, moneyStale, onRetryMoney, canEditTarget }) => {
  const [target, setTarget] = useState(0);
  const [load, setLoad] = useState<TargetLoad>('loading');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const uid = useId();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiClient('/api/settings');
        const json = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok || json?.status !== 'success') { setLoad('error'); return; }
        // Staff without money access never get the field: no target for them
        const raw = json?.data && !Array.isArray(json.data) ? (json.data as { monthlyTarget?: unknown }).monthlyTarget : undefined;
        if (typeof raw !== 'number' || !Number.isFinite(raw)) { setLoad('none'); return; }
        setTarget(Math.max(0, Math.round(raw)));
        setLoad('ready');
      } catch {
        if (!cancelled) setLoad('error');
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => { if (editing) inputRef.current?.focus(); }, [editing]);

  const startEdit = () => { setDraft(target > 0 ? String(target) : ''); setFieldError(null); setEditing(true); };
  const cancel = () => { setEditing(false); setFieldError(null); requestAnimationFrame(() => editRef.current?.focus()); };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(draft.replace(/[,\s₹]/g, ''));
    if (draft.trim() === '' || !Number.isFinite(n) || n < 0 || n > MAX_TARGET) {
      setFieldError('Enter an amount from ₹0 to ₹10,00,00,000.');
      return;
    }
    setSaving(true);
    setFieldError(null);
    try {
      const res = await apiClient('/api/settings', { method: 'PATCH', body: JSON.stringify({ monthlyTarget: Math.round(n) }) });
      const json = await res.json().catch(() => ({}));
      if (res.status === 400 && json?.field === 'monthlyTarget') { setFieldError(json.message || 'That amount is not allowed.'); return; }
      if (res.status === 403) { toast.error('Only the owner can set the monthly target.'); return; }
      if (!res.ok || json?.status === 'error') throw new Error(json?.message || 'Could not save the target');
      const saved = typeof json?.data?.monthlyTarget === 'number' ? json.data.monthlyTarget : Math.round(n);
      setTarget(saved);
      setEditing(false);
      toast.success(saved > 0 ? 'Target saved' : 'Target removed');
      requestAnimationFrame(() => editRef.current?.focus());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save the target');
    } finally {
      setSaving(false);
    }
  };

  const diff = collected - lastMonthSoFar;
  const { daysLeft } = monthPace(todayYmd);
  const hasTarget = load === 'ready' && target > 0;
  const view = hasTarget ? targetView(collected, target, todayYmd) : null;
  const pacePct = view ? Math.min(100, (view.pace / target) * 100) : 0;
  const chip = view && moneyState === 'loaded' ? (
    view.status === 'met' ? <span className="chip chip-ok">Target met</span>
      : view.status === 'onTrack' ? <span className="chip chip-ok" title={`Ahead of the ${inr(view.pace)} a steady month would have by today`}>On track</span>
      : <span className="chip chip-warn" title={`${inr(view.pace - collected)} behind a steady month`}>Behind</span>
  ) : null;

  const form = editing && (
    <form onSubmit={save} className="mt-3 flex flex-wrap items-start gap-2" noValidate>
      <div className="min-w-0 flex-1">
        <label htmlFor={`${uid}-t`} className="sr-only">Monthly target (₹)</label>
        <div className="relative">
          <span aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[14px] text-[rgb(var(--surface-500))]">₹</span>
          <input id={`${uid}-t`} ref={inputRef} inputMode="numeric" value={draft} disabled={saving}
            onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cancel(); } }}
            aria-invalid={fieldError ? true : undefined} aria-describedby={fieldError ? `${uid}-e` : undefined}
            placeholder="e.g. 2,00,000" className="input-field h-10 w-full pl-7 pr-3 text-[14px] st-num" />
        </div>
        {fieldError && <p id={`${uid}-e`} role="alert" className="mt-1 text-[12.5px] text-[rgb(var(--c-rose-700))]">{fieldError}</p>}
      </div>
      <button type="submit" disabled={saving} className="st-act is-brand !h-10">
        {saving && <span className="btn-spinner !h-3.5 !w-3.5" aria-hidden="true" />}{saving ? 'Saving…' : 'Save'}
      </button>
      <button type="button" onClick={cancel} disabled={saving} className="st-act !h-10">Cancel</button>
    </form>
  );

  return (
    <section aria-labelledby="monthH" className="st-card">
      <CardHead id="monthH" title={`${monthName} so far`} note="membership fees"
        actions={hasTarget && canEditTarget && !editing ? (
          <button ref={editRef} type="button" onClick={startEdit} className="st-icon-btn" aria-label="Edit monthly target" title="Edit monthly target">
            <Pencil size={15} aria-hidden="true" />
          </button>
        ) : chip} />
      <div className="px-4 pb-4">
        {moneyStale && moneyState === 'loaded' && (
          <p className="st-note is-warn mb-3">
            <span>Couldn't refresh payments. These figures may be out of date.</span>
            {onRetryMoney && <button type="button" onClick={onRetryMoney} className="st-link">Retry</button>}
          </p>
        )}
        {moneyState === 'error' ? (
          <p className="st-note is-bad"><span>Couldn't load payments.</span>{onRetryMoney && <button type="button" onClick={onRetryMoney} className="st-link">Retry</button>}</p>
        ) : moneyState !== 'loaded' ? (
          <span role="status" className="block"><span className="sr-only">Loading this month</span><span aria-hidden="true" className="skeleton block h-8 w-36" /><span aria-hidden="true" className="skeleton mt-3 block h-2.5 w-full" /></span>
        ) : (
          <>
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="st-kpi-value !mt-0">{inr(collected)}</span>
              {hasTarget && <span className="text-[13.5px] text-[rgb(var(--surface-500))]">of <span className="st-num font-medium text-[rgb(var(--ink))]">{inr(target)}</span> target</span>}
              {hasTarget && canEditTarget && chip && <span className="ml-auto">{chip}</span>}
            </p>

            {view && (
              <div className="mt-3">
                <div className="relative">
                  <div role="progressbar" aria-label="Monthly target" aria-valuemin={0} aria-valuemax={100} aria-valuenow={view.pct}
                    aria-valuetext={`${view.pct}% of ${inr(target)}`} className="st-bar-track !h-2.5">
                    <span className="st-bar-fill" style={{ width: `${view.pct}%` }} />
                  </div>
                  {view.status !== 'met' && pacePct > 0 && pacePct < 100 && (
                    <span aria-hidden="true" title="Where a steady month would be today" className="absolute -top-1 h-[18px] w-0.5 rounded bg-[rgb(var(--ink)/.55)]" style={{ left: `calc(${pacePct}% - 1px)` }} />
                  )}
                </div>
                <p className="mt-2 flex flex-wrap justify-between gap-x-3 gap-y-0.5 text-[13px] text-[rgb(var(--surface-500))]">
                  <span><b className="st-num font-semibold text-[rgb(var(--ink))]">{view.pct}%</b> done{view.toGo > 0 && <> · <span className="st-num text-[rgb(var(--ink))]">{inr(view.toGo)}</span> to go</>}</span>
                  <span>{daysLeft === 0 ? 'Last day of the month' : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left`}</span>
                </p>
              </div>
            )}

            <p className="mt-2 text-[13px] text-[rgb(var(--surface-600))]">
              {lastMonthSoFar === 0 && collected === 0
                ? 'Nothing confirmed yet this month or by this date last month.'
                : lastMonthSoFar === 0
                  ? 'Nothing was confirmed by this date last month.'
                  : diff === 0
                    ? 'The same as by this date last month.'
                    : <><span className={`st-num font-semibold ${diff > 0 ? 'text-[rgb(var(--c-emerald-700))]' : 'text-[rgb(var(--c-rose-700))]'}`}>{inr(Math.abs(diff))}</span> {diff > 0 ? 'more' : 'less'} than by this date last month ({inr(lastMonthSoFar)}).</>}
            </p>

            {load === 'ready' && target === 0 && canEditTarget && !editing && (
              <div className="mt-3 flex flex-wrap items-center gap-3 rounded-[10px] border border-dashed border-[rgb(var(--surface-300))] px-3 py-2.5">
                <Target size={18} aria-hidden="true" className="shrink-0 text-[rgb(var(--brand-600))]" />
                <p className="min-w-0 flex-1 text-[13px] text-[rgb(var(--surface-600))]">
                  <b className="font-semibold text-[rgb(var(--ink))]">Set a monthly target</b> to see progress and whether the month is on track.
                </p>
                <button ref={editRef} type="button" onClick={startEdit} className="st-act">Set target</button>
              </div>
            )}
            {form}
          </>
        )}
      </div>
    </section>
  );
};

/* ───────────────────────── Not seen lately ───────────────────────── */

interface Absent { _id: string; name: string; phone?: string; plan?: string; lastCheckIn?: string | null; daysAbsent: number }
type AbsentLoad = 'loading' | 'ready' | 'denied' | 'error';
const ABSENT_ROWS = 5;
const WINDOWS = [7, 14, 30] as const;

export const absentLine = (a: Pick<Absent, 'lastCheckIn' | 'daysAbsent'>) =>
  !a.lastCheckIn ? 'No visits yet' : a.daysAbsent === 1 ? 'Last visit yesterday' : `Last visit ${a.daysAbsent} days ago`;

/** Active members who haven't checked in for a while, with a WhatsApp nudge. Hidden without attendance access. */
export const AbsentCard: React.FC<{ gymName: string; onSeeAll?: () => void }> = ({ gymName, onSeeAll }) => {
  const [days, setDays] = useState<(typeof WINDOWS)[number]>(7);
  const [rows, setRows] = useState<Absent[]>([]);
  const [count, setCount] = useState(0);
  const [load, setLoad] = useState<AbsentLoad>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoad((prev) => (prev === 'denied' ? prev : 'loading'));
    (async () => {
      try {
        const res = await apiClient(`/api/attendance/absent?days=${days}`);
        if (cancelled) return;
        if (res.status === 403) { setLoad('denied'); return; }
        const json = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok || json?.status !== 'success' || !Array.isArray(json.data)) throw new Error('bad response');
        setRows(json.data);
        setCount(typeof json.count === 'number' ? json.count : json.data.length);
        setLoad('ready');
      } catch {
        if (!cancelled) setLoad('error');
      }
    })();
    return () => { cancelled = true; };
  }, [days, attempt]);

  if (load === 'denied') return null;
  const nudge = (a: Absent) => waLink(a.phone, `Hi ${firstName(a.name)}, we haven't seen you at ${gymName} for a while. Your membership is still running, so come in this week and we'll help you get back on track! – ${gymName}`);

  return (
    <section aria-labelledby="absentH" className="st-card overflow-hidden">
      <CardHead id="absentH" title={`Not seen for ${days}+ days`}
        note={load === 'ready' ? <span className="chip chip-mute st-num">{count}</span> : undefined}
        actions={(
          <div className="segmented st-seg" role="group" aria-label="Away for at least">
            {WINDOWS.map((n) => <button key={n} type="button" aria-pressed={days === n} onClick={() => setDays(n)}>{n}d</button>)}
          </div>
        )} />
      {load === 'loading' ? (
        <div role="status" className="border-t border-[rgb(var(--surface-200))]">
          <span className="sr-only">Loading members not seen lately</span>
          <ul aria-hidden="true" className="st-rows">
            {[0, 1, 2].map((i) => (
              <li key={i} className="flex items-center gap-3 px-4 py-3"><span className="skeleton h-8 w-8 rounded-full" /><span className="flex-1 space-y-1.5"><span className="skeleton block h-3.5 w-32" /><span className="skeleton block h-3 w-24" /></span></li>
            ))}
          </ul>
        </div>
      ) : load === 'error' ? (
        <div className="px-4 pb-4"><p className="st-note is-bad"><span>Couldn't load who has been away.</span><button type="button" onClick={() => setAttempt((n) => n + 1)} className="st-link">Retry</button></p></div>
      ) : rows.length === 0 ? (
        <div className="empty border-t border-[rgb(var(--surface-200))] !py-6">
          <span className="empty-icon" aria-hidden="true"><UserCheck size={20} /></span>
          <b>Everyone has been in</b>
          <p className="text-[13px]">Every active member checked in within the last {days} days.</p>
        </div>
      ) : (
        <>
          <ul aria-labelledby="absentH" className="st-rows border-t border-[rgb(var(--surface-200))]">
            {rows.slice(0, ABSENT_ROWS).map((a) => {
              const href = nudge(a);
              return (
                <li key={a._id} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-[rgb(var(--surface-50))]">
                  <Avatar name={a.name} />
                  <span className="min-w-0 flex-1">
                    <span className="st-who-name text-[14px]">{a.name}</span>
                    <span className="st-who-sub">{absentLine(a)}{a.plan ? ` · ${getPlanLabel(a.plan)}` : ''}</span>
                  </span>
                  {href && (
                    <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Message ${a.name} on WhatsApp`} className="st-act">
                      <MessageCircle size={14} aria-hidden="true" /><span className="hidden sm:inline">Nudge</span>
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
          {(onSeeAll || count > ABSENT_ROWS) && (
            <div className="flex items-center justify-between gap-3 border-t border-[rgb(var(--surface-200))] px-4 py-1">
              <span className="text-[12.5px] text-[rgb(var(--surface-500))]">{count > ABSENT_ROWS ? `Showing ${ABSENT_ROWS} of ${count}, longest away first` : 'Longest away first'}</span>
              {onSeeAll && <button type="button" onClick={onSeeAll} className="st-link inline-flex min-h-10 items-center">See all</button>}
            </div>
          )}
        </>
      )}
    </section>
  );
};

/* ───────────────────────── Birthdays and milestones today ───────────────────────── */

export interface Birthday { _id: string; name: string; phone?: string; dob?: string }
export interface Milestone { _id: string; name: string; phone?: string; totalWorkouts: number }

/** Age they turn today (IST), or null when the year is missing or implausible. */
export const turningAge = (dob: string | undefined, todayYmd: string): number | null => {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  const year = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric' }).format(d));
  const age = Number(todayYmd.slice(0, 4)) - year;
  return age > 0 && age < 110 ? age : null;
};

export const CelebrationsCard: React.FC<{ birthdays: Birthday[]; milestones: Milestone[]; gymName: string; todayYmd: string }> = ({ birthdays, milestones, gymName, todayYmd }) => (
  <section aria-labelledby="forTodayH" className="st-card overflow-hidden">
    <CardHead id="forTodayH" title="Birthdays today" note={birthdays.length ? <span className="chip chip-brand st-num">{birthdays.length}</span> : undefined} />
    {birthdays.length === 0 ? (
      <p className="flex items-center gap-2 px-4 pb-4 text-[13.5px] text-[rgb(var(--surface-500))]">
        <Cake size={16} aria-hidden="true" className="shrink-0" /> No member birthdays today.
      </p>
    ) : (
      <ul className="st-rows border-t border-[rgb(var(--surface-200))]">
        {birthdays.map((m) => {
          const href = waLink(m.phone, `Happy birthday ${firstName(m.name)}! Wishing you strength, health and a great year ahead. – Team ${gymName}`);
          const age = turningAge(m.dob, todayYmd);
          return (
            <li key={`bday-${m._id}`} className="flex items-center gap-3 px-4 py-2.5">
              <Avatar name={m.name} />
              <span className="min-w-0 flex-1">
                <span className="st-who-name text-[14px]">{m.name}</span>
                <span className="st-who-sub">{age ? `Turns ${age} today` : 'Birthday today'}</span>
              </span>
              {href && (
                <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Send ${m.name} birthday wishes on WhatsApp`} className="st-act">
                  <Cake size={14} aria-hidden="true" /> Wish
                </a>
              )}
            </li>
          );
        })}
      </ul>
    )}
    {milestones.length > 0 && (
      <div className="border-t border-[rgb(var(--surface-200))]">
        <h3 className="px-4 pt-3 text-[12.5px] font-semibold text-[rgb(var(--surface-500))]">Workout milestones</h3>
        <ul className="st-rows">
          {milestones.map((m) => {
            const href = waLink(m.phone, `Congratulations ${firstName(m.name)} on ${m.totalWorkouts} workouts at ${gymName}! Keep going.`);
            return (
              <li key={`ms-${m._id}`} className="flex items-center gap-3 px-4 py-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[rgb(var(--c-amber-50))] text-[rgb(var(--c-amber-700))]" aria-hidden="true"><Trophy size={15} /></span>
                <span className="min-w-0 flex-1">
                  <span className="st-who-name text-[14px]">{m.name}</span>
                  <span className="st-who-sub">reached <span className="st-num">{m.totalWorkouts}</span> workouts today</span>
                </span>
                {href && (
                  <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Congratulate ${m.name} on WhatsApp`} className="st-act">
                    <MessageCircle size={14} aria-hidden="true" /> Congratulate
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    )}
  </section>
);
