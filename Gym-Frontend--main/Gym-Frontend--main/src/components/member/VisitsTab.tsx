import React, { useMemo } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { istParts } from '../../utils/helpers';

/**
 * Visits tab: a month of punch marks, then the plain list of days the member came
 * (the list is what screen readers use; the calendar is the picture of it).
 */
interface Props {
  month: Date;
  onMonth: (d: Date) => void;
  records: Array<{ date: string; checkInTime: string }>;
  loading: boolean;
  totalDays: number;
  /** Loaded check-ins for the current month (for the streak), undefined until loaded */
  currentMonthRecords?: Array<{ date: string }>;
  /** The viewed month failed to load */
  error?: boolean;
  onRetry?: () => void;
}

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
const dayLabel = (ymd: string) => new Date(`${ymd}T12:00:00+05:30`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });

const VisitsTab: React.FC<Props> = ({ month, onMonth, records, loading, totalDays, currentMonthRecords, error, onRetry }) => {
  const year = month.getFullYear();
  const m = month.getMonth();
  const today = istParts(new Date());
  const isCurrent = year === today.year && m === today.month;
  const monthName = month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const todayKey = `${today.year}-${String(today.month + 1).padStart(2, '0')}-${String(today.day).padStart(2, '0')}`;

  const byDay = useMemo(() => new Map(records.map((r) => [r.date, r.checkInTime])), [records]);
  const visits = useMemo(() => [...records].sort((a, b) => b.date.localeCompare(a.date)), [records]);

  const streak = useMemo(() => {
    if (!currentMonthRecords) return null;
    const days = new Set(currentMonthRecords.map((r) => Number(r.date.slice(8, 10))));
    let run = 0;
    for (let d = days.has(today.day) ? today.day : today.day - 1; d >= 1 && days.has(d); d--) run++;
    return run;
  }, [currentMonthRecords, today.day]);

  const firstIndex = (new Date(year, m, 1).getDay() + 6) % 7; // Monday first
  const daysInMonth = new Date(year, m + 1, 0).getDate();

  return (
    <div className="space-y-7">
      <h2 className="text-[20px] font-semibold text-slate-900">Visits</h2>

      <dl className="grid grid-cols-3 border-y border-foil/50 [&>div+div]:border-l [&>div+div]:border-foil/30 [&>div+div]:pl-4 [&>div]:py-3">
        <div>
          <dt className="text-[13px] text-slate-500">This month</dt>
          <dd className="font-mono text-[22px] font-semibold text-slate-900">{currentMonthRecords ? currentMonthRecords.length : '—'}</dd>
        </div>
        <div>
          <dt className="text-[13px] text-slate-500">In a row this month</dt>
          <dd className="font-mono text-[22px] font-semibold text-slate-900">{streak ?? '—'}</dd>
        </div>
        <div>
          <dt className="text-[13px] text-slate-500">All time</dt>
          <dd className="font-mono text-[22px] font-semibold text-slate-900">{totalDays}</dd>
        </div>
      </dl>

      <section aria-labelledby="month-h">
        <div className="flex items-center justify-between gap-3">
          <h3 id="month-h" className="text-[16px] font-semibold text-slate-900" aria-live="polite">{monthName}</h3>
          <div className="flex">
            <button type="button" aria-label="Previous month" onClick={() => onMonth(new Date(year, m - 1, 1))}
              className="inline-flex h-11 w-11 items-center justify-center rounded-[3px] text-slate-600 hover:bg-slate-100 hover:text-slate-900">
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <button type="button" aria-label="Next month" aria-disabled={isCurrent} onClick={() => { if (!isCurrent) onMonth(new Date(year, m + 1, 1)); }}
              className="inline-flex h-11 w-11 items-center justify-center rounded-[3px] text-slate-600 hover:bg-slate-100 hover:text-slate-900 aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent">
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* the picture of the month; the list below carries the same facts for screen readers */}
        <div aria-hidden="true" className="mt-3">
          <div className="grid grid-cols-7 border-b border-slate-200 pb-1.5 text-center text-[12px] font-semibold text-slate-500">
            {WEEK.map((w) => <span key={w}>{w}</span>)}
          </div>
          <div className={`mt-2 grid grid-cols-7 gap-y-1.5 ${loading ? 'opacity-40' : ''}`}>
            {Array.from({ length: firstIndex }, (_, i) => <span key={`pad${i}`} />)}
            {Array.from({ length: daysInMonth }, (_, i) => {
              const d = i + 1;
              const key = `${year}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
              const hit = byDay.has(key);
              const isToday = key === todayKey;
              const future = key > todayKey;
              return (
                <span key={key} className="flex h-11 flex-col items-center justify-center">
                  <span className={`flex h-9 w-9 flex-col items-center justify-center rounded-full font-mono text-[13px] ${
                    isToday ? 'border-[1.5px] border-foil text-slate-900' : hit ? 'border border-slate-500 text-slate-900' : future ? 'text-slate-300' : 'text-slate-400'
                  }`}>
                    {d}
                    {hit && <i className="mt-px block h-1 w-1 rounded-full bg-slate-800" />}
                  </span>
                </span>
              );
            })}
          </div>
        </div>
      </section>

      <section aria-labelledby="came-h">
        <h3 id="came-h" className="border-b border-foil/50 pb-2 text-[16px] font-semibold text-slate-900">Days you came</h3>
        {error ? (
          <div role="alert" className="flex items-center justify-between gap-3 pt-3">
            <p className="text-[14px] text-slate-700">Couldn’t load {month.toLocaleDateString('en-GB', { month: 'long' })}’s visits.</p>
            <button type="button" onClick={onRetry} className="btn-outline min-h-11 shrink-0 px-4">Try again</button>
          </div>
        ) : loading && records.length === 0 ? (
          <div role="status" className="space-y-2 pt-3">
            <span className="sr-only">Loading your visits…</span>
            {[0, 1, 2].map((i) => <div key={i} className="skeleton h-10" aria-hidden="true" />)}
          </div>
        ) : visits.length === 0 ? (
          <p className="pt-3 text-[14px] text-slate-500">No visits in {month.toLocaleDateString('en-GB', { month: 'long' })}.</p>
        ) : (
          <ul aria-label="Days you came" className="divide-y divide-slate-200">
            {visits.map((v) => (
              <li key={v.date} className="flex items-center justify-between py-3 text-[14px]">
                <span className="text-slate-800">{dayLabel(v.date)}</span>
                <span className="font-mono text-[13px] text-slate-500">{time(v.checkInTime)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};

export default VisitsTab;
