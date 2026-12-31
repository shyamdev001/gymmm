import React, { useMemo } from 'react';
import { Check } from 'lucide-react';
import { istParts } from '../../utils/helpers';

/**
 * This week's visits as seven day tiles (DESIGN.md "Member app"): a tick on the days the member
 * came, today outlined, days still to come left quiet. Below, this month's count and the run.
 */
interface Props {
  /** Check-ins (date as YYYY-MM-DD) for this month, plus last month when the week starts there; undefined while loading */
  records?: Array<{ date: string }>;
  /** Fallback count while the month is loading */
  monthDays: number;
  checkedInToday: boolean;
  onOpen?: () => void;
}

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const ymd = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m, d));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
};

const VisitPunches: React.FC<Props> = ({ records, monthDays, checkedInToday, onOpen }) => {
  const now = istParts(new Date());
  const todayKey = ymd(now.year, now.month, now.day);

  const { week, weekCount, monthCount, streak } = useMemo(() => {
    const days = new Set((records || []).map((r) => r.date?.slice(0, 10)).filter(Boolean));
    if (checkedInToday) days.add(todayKey);
    const weekday = (new Date(Date.UTC(now.year, now.month, now.day)).getUTCDay() + 6) % 7; // Monday = 0
    const list = Array.from({ length: 7 }, (_, i) => {
      const offset = i - weekday;
      const key = ymd(now.year, now.month, now.day + offset);
      return { key, date: Number(key.slice(8, 10)), name: DAY_NAMES[i], hit: days.has(key), today: offset === 0, future: offset > 0 };
    });
    const prefix = todayKey.slice(0, 8);
    let run = 0;
    for (let d = days.has(todayKey) ? 0 : -1; days.has(ymd(now.year, now.month, now.day + d)); d--) run++;
    return {
      week: list,
      weekCount: list.filter((d) => d.hit).length,
      monthCount: records ? [...days].filter((k) => k.startsWith(prefix)).length : monthDays,
      streak: run,
    };
  }, [records, checkedInToday, monthDays, todayKey, now.year, now.month, now.day]);

  const cameOn = week.filter((d) => d.hit).map((d) => d.name);
  const label = `${weekCount} ${weekCount === 1 ? 'visit' : 'visits'} this week${cameOn.length ? `: ${cameOn.join(', ')}` : ''}. ${checkedInToday ? 'Today counted.' : 'Not yet today.'}`;

  return (
    <section aria-labelledby="visits-h" className="m-card">
      <div className="m-head">
        <h2 id="visits-h">This week</h2>
        {onOpen && <button type="button" onClick={onOpen} className="m-link">See every visit</button>}
      </div>
      {records ? (
        <div role="img" aria-label={label} className="m-week mt-3">
          {week.map((d) => (
            <div key={d.key}>
              {d.name.charAt(0)}
              <span className={`m-day ${d.hit ? 'is-hit' : ''} ${d.today ? 'is-today' : ''} ${d.future ? 'is-future' : ''}`}>
                {d.hit ? <Check size={16} strokeWidth={2.6} /> : d.date}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="m-week mt-3" aria-hidden="true">
          {Array.from({ length: 7 }, (_, i) => <div key={i}><span className="skeleton mx-auto block h-3 w-3" /><span className="skeleton mt-1 block h-10 rounded-[10px]" /></div>)}
        </div>
      )}
      <p className="mt-3 text-[13px] tabular-nums text-slate-500">
        <b className="font-semibold text-slate-800">{monthCount}</b> {monthCount === 1 ? 'visit' : 'visits'} this month
        {streak > 1 && <> · <b className="font-semibold text-slate-800">{streak}</b> days in a row</>}
      </p>
    </section>
  );
};

export default VisitPunches;
