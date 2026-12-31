import React, { useMemo } from 'react';
import { CalendarX2, ChevronLeft, ChevronRight, RotateCw } from 'lucide-react';
import { istParts } from '../../utils/helpers';
import { TweenNumber } from './parts';

/**
 * Visits tab: three counts, a month calendar with the days the member came, then the plain list
 * of those days (the list is what screen readers use; the calendar is the picture of it).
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
  const monthOnly = month.toLocaleDateString('en-GB', { month: 'long' });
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

  const stats: Array<[string, number | null]> = [
    ['This month', currentMonthRecords ? currentMonthRecords.length : null],
    ['In a row this month', streak],
    ['All time', totalDays],
  ];

  return (
    <div className="space-y-4">
      <h1 className="text-[24px] font-bold tracking-[-.02em] text-slate-900">Visits</h1>

      <dl className="grid grid-cols-3 gap-2">
        {stats.map(([k, v]) => (
          <div key={k} className="m-card !p-3">
            <dt className="text-[12.5px] leading-tight text-slate-500">{k}</dt>
            <dd className="font-numeral mt-1 text-[24px] leading-none text-slate-900">{v === null ? '—' : <TweenNumber value={v} />}</dd>
          </div>
        ))}
      </dl>

      <section aria-labelledby="month-h" className="m-card">
        <div className="m-head">
          <h2 id="month-h" aria-live="polite">{monthName}</h2>
          <div className="-mr-2 flex">
            <button type="button" aria-label="Previous month" onClick={() => onMonth(new Date(year, m - 1, 1))} className="m-icon-btn press">
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <button type="button" aria-label="Next month" aria-disabled={isCurrent} onClick={() => { if (!isCurrent) onMonth(new Date(year, m + 1, 1)); }} className="m-icon-btn press">
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* the picture of the month; the list below carries the same facts for screen readers */}
        <div aria-hidden="true" className="mt-2">
          <div className="grid grid-cols-7 pb-1 text-center text-[12px] font-medium text-slate-500">
            {WEEK.map((w) => <span key={w}>{w}</span>)}
          </div>
          <div className={`grid grid-cols-7 gap-y-1 transition-opacity ${loading ? 'opacity-40' : ''}`}>
            {Array.from({ length: firstIndex }, (_, i) => <span key={`pad${i}`} />)}
            {Array.from({ length: daysInMonth }, (_, i) => {
              const d = i + 1;
              const key = `${year}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
              const hit = byDay.has(key);
              const isToday = key === todayKey;
              const future = key > todayKey;
              return (
                <span key={key} className="flex h-10 items-center justify-center">
                  <span className={`m-cal-day ${hit ? 'is-hit' : ''} ${isToday ? 'is-today' : ''} ${future ? 'is-future' : ''}`}>{d}</span>
                </span>
              );
            })}
          </div>
        </div>
      </section>

      <section aria-labelledby="came-h" className="m-card m-card-flush">
        <div className="m-head px-4 pb-2 pt-4">
          <h2 id="came-h">Days you came</h2>
          {!error && !loading && visits.length > 0 && <span className="m-sub tabular-nums">{visits.length} in {monthOnly}</span>}
        </div>
        {error ? (
          <div role="alert" className="flex items-center justify-between gap-3 px-4 pb-4">
            <p className="text-[14px] text-slate-700">Couldn’t load {monthOnly}’s visits.</p>
            <button type="button" onClick={onRetry} className="btn-outline press min-h-11 shrink-0 px-4"><RotateCw size={15} aria-hidden="true" /> Try again</button>
          </div>
        ) : loading && records.length === 0 ? (
          <div role="status" className="space-y-2 px-4 pb-4">
            <span className="sr-only">Loading your visits…</span>
            {[0, 1, 2].map((i) => <div key={i} className="skeleton h-11" aria-hidden="true" />)}
          </div>
        ) : visits.length === 0 ? (
          <div className="empty !py-8">
            <span className="empty-icon"><CalendarX2 size={20} aria-hidden="true" /></span>
            <p className="text-[14px]">No visits in {monthOnly}.</p>
          </div>
        ) : (
          <ul aria-label="Days you came" className="m-rows border-t border-[rgb(var(--surface-200))]">
            {visits.map((v) => (
              <li key={v.date} className="flex min-h-12 items-center justify-between px-4 py-3 text-[14px]">
                <span className="font-medium text-slate-800">{dayLabel(v.date)}</span>
                <span className="tabular-nums text-[13.5px] text-slate-500">{time(v.checkInTime)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};

export default VisitsTab;
