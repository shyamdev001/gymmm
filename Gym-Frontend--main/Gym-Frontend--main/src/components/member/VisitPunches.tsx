import React, { useMemo } from 'react';
import { istParts } from '../../utils/helpers';

/**
 * This month's visits as punch marks (DESIGN.md "Punch Marks"): one ring per day so far,
 * punched when the member came, dashed when they did not, today in foil.
 */
interface Props {
  /** This month's check-ins (date as YYYY-MM-DD); undefined while loading */
  records?: Array<{ date: string }>;
  /** Fallback count while the month is loading */
  monthDays: number;
  checkedInToday: boolean;
  onOpen?: () => void;
}

const VisitPunches: React.FC<Props> = ({ records, monthDays, checkedInToday, onOpen }) => {
  const now = istParts(new Date());
  const monthName = new Date(Date.UTC(now.year, now.month, 15)).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });

  const { visited, count, streak } = useMemo(() => {
    const prefix = `${now.year}-${String(now.month + 1).padStart(2, '0')}-`;
    const days = new Set<number>();
    (records || []).forEach((r) => { if (r.date?.startsWith(prefix)) days.add(Number(r.date.slice(8, 10))); });
    if (checkedInToday) days.add(now.day);
    // Days in a row, counting back from today (or yesterday, if today is still to come)
    let run = 0;
    for (let d = days.has(now.day) ? now.day : now.day - 1; d >= 1 && days.has(d); d--) run++;
    return { visited: days, count: records ? days.size : monthDays, streak: run };
  }, [records, checkedInToday, monthDays, now.year, now.month, now.day]);

  const summary = `${count} of ${now.day} ${now.day === 1 ? 'day' : 'days'}${streak > 1 ? ` · ${streak} in a row` : ''}`;
  const label = `${count} ${count === 1 ? 'visit' : 'visits'} this month, ${checkedInToday ? 'including today' : 'today not yet'}`;

  return (
    <section aria-labelledby="visits-h">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="visits-h" className="text-[16px] font-semibold text-slate-900">{monthName} visits</h2>
        <p className="font-mono text-[12.5px] text-slate-500">{summary}</p>
      </div>
      {records ? (
        <div role="img" aria-label={label} className="mt-3 grid max-w-[340px] grid-cols-11 gap-2">
          {Array.from({ length: now.day }, (_, i) => {
            const d = i + 1;
            const hit = visited.has(d);
            const today = d === now.day;
            return (
              <i
                key={d}
                className={`block aspect-square rounded-full ${
                  today ? 'border-[1.5px] border-foil' : hit ? 'border border-slate-500' : 'border border-dashed border-slate-400'
                }`}
                style={hit ? { background: 'radial-gradient(circle, rgb(var(--surface-800)) 0 2.2px, transparent 2.6px)' } : undefined}
              />
            );
          })}
        </div>
      ) : (
        <div className="skeleton mt-3 h-14 max-w-[340px]" aria-hidden="true" />
      )}
      {onOpen && (
        <button type="button" onClick={onOpen} className="mt-1 inline-flex min-h-11 items-center text-[13.5px] font-semibold text-foil underline-offset-4 hover:underline">
          See every visit
        </button>
      )}
    </section>
  );
};

export default VisitPunches;
