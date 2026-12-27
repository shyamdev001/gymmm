import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { SnapFigure } from '../kit/Kit';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { apiClient } from '../../utils/apiClient';
import { toISTDateString } from '../../utils/helpers';
import {
  arrivalMarks, clockText, istMinuteOfDay, readUsualDay, STRIP_END_H, STRIP_MINUTES, STRIP_START_H, usualLine, usualSoFar,
  type ArrivalMark, type UsualDay,
} from '../../utils/dashboardWork';

/**
 * The day note: today's count printed in a rosette (one petal per person, as on a banknote's
 * seal), and the gym's day from 5 am to 11 pm as one engraved line. Every check-in is a tick at
 * the minute it happened; the stepped line is the running total, shaded with a fine hatch, and
 * the dashed line is a usual day of the same weekday. Point, tap or drag across it, or focus it
 * and use the arrow keys (it is a slider), to read who came in and when.
 */
type Load = 'loading' | 'ready' | 'denied' | 'error';
export type MoneyState = 'idle' | 'loading' | 'loaded' | 'error';
interface Arrival { _id?: string; userName?: string; checkInTime?: string }

interface DayStripProps {
  /** Membership fees confirmed today; null hides the figure (no revenue access). */
  takenToday: number | null;
  moneyState: MoneyState;
  onRetryMoney?: () => void;
}

const POLL_MS = 60_000;
const W = STRIP_MINUTES; // one viewBox unit per minute
const H = 120;
const HOURS = [5, 8, 11, 14, 17, 20, 23];
const hourText = (h: number) => (h === 12 ? '12 pm' : h > 12 ? `${h - 12} pm` : `${h} am`);
const markKey = (m: ArrivalMark) => m.id;

/** Tick height: how many people arrived within 10 minutes either side. */
const heights = (marks: ArrivalMark[]): number[] =>
  marks.map((m) => {
    const near = marks.filter((o) => Math.abs(o.minute - m.minute) <= 10).length;
    return Math.min(40, 14 + (near - 1) * 6);
  });

const busiestHour = (marks: ArrivalMark[]) => {
  const counts = new Map<number, number>();
  for (const m of marks) {
    const h = STRIP_START_H + Math.floor(m.minute / 60);
    counts.set(h, (counts.get(h) || 0) + 1);
  }
  let best: { hour: number; count: number } | null = null;
  counts.forEach((count, hour) => { if (!best || count > best.count) best = { hour, count }; });
  return best as { hour: number; count: number } | null;
};

const RETRY = 'inline-flex min-h-11 items-center text-[13px] font-semibold text-foil underline decoration-1 underline-offset-4 hover:text-slate-900';

const DayStrip: React.FC<DayStripProps> = ({ takenToday, moneyState, onRetryMoney }) => {
  const [arrivals, setArrivals] = useState<Arrival[]>([]);
  const [load, setLoad] = useState<Load>('loading');
  const [stale, setStale] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const seq = useRef(0);
  const stripRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const uid = useId().replace(/:/g, '');
  // The usual day is fetched once per date; until a fetch succeeds, each minute's tick tries again
  const usualOk = useRef(false);
  const [usualTry, setUsualTry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let denied = false;
    let day = toISTDateString(new Date());
    const timer = { id: 0 };
    const fetchToday = async () => {
      if (denied) return;
      const mine = ++seq.current;
      const isCurrent = () => !cancelled && mine === seq.current;
      try {
        const res = await apiClient('/api/attendance/today');
        if (!isCurrent()) return;
        if (res.status === 403) {
          denied = true;
          setLoad('denied');
          return;
        }
        const json = await res.json().catch(() => ({}));
        if (!isCurrent()) return;
        if (!res.ok || json.status !== 'success' || !Array.isArray(json.data)) throw new Error('bad response');
        setArrivals(json.data);
        setLoad('ready');
        setStale(false);
      } catch {
        if (!isCurrent()) return;
        setLoad((prev) => (prev === 'ready' ? prev : 'error'));
        setStale(true);
      }
    };
    const tick = () => {
      const d = new Date();
      setNow(d);
      // A new IST day: yesterday's list must not stand in for today's if the next fetch fails
      if (toISTDateString(d) !== day) {
        day = toISTDateString(d);
        seq.current += 1;
        setArrivals([]);
        setActiveKey(null);
        setLoad('loading');
      }
      if (!document.hidden) {
        fetchToday();
        if (!usualOk.current) setUsualTry((n) => n + 1);
      }
    };
    const onVisible = () => { if (!document.hidden) tick(); };
    fetchToday();
    timer.id = window.setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer.id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // The usual day: it only changes when the date does, so it is not polled
  const [usual, setUsual] = useState<UsualDay | null>(null);
  const today = toISTDateString(now);
  const usualFor = useRef('');
  useEffect(() => {
    if (usualFor.current !== today) {
      usualFor.current = today;
      usualOk.current = false;
      setUsual(null);
    }
    if (usualOk.current) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiClient('/api/attendance/usual-day');
        const body = res.ok ? await res.json().catch(() => null) : null;
        // A server still on yesterday (clocks a minute apart at midnight) would describe the wrong weekday
        if (cancelled || body?.status !== 'success' || (body.date && body.date !== today)) return;
        usualOk.current = true;
        setUsual(readUsualDay(body));
      } catch {
        // No comparison until the next minute's try; today's line still works
      }
    })();
    return () => { cancelled = true; };
  }, [today, usualTry]);
  // Depends only on the IST date (today), though it reads the clock
  const weekday = useMemo(() => new Intl.DateTimeFormat('en-IN', { weekday: 'long', timeZone: 'Asia/Kolkata' }).format(now), [today]); // eslint-disable-line react-hooks/exhaustive-deps

  const marks = useMemo(() => arrivalMarks(arrivals), [arrivals]);
  const tall = useMemo(() => heights(marks), [marks]);
  const busiest = useMemo(() => busiestHour(marks), [marks]);
  // Everyone with a readable time, newest first, including arrivals outside 5 am to 11 pm
  const everyone = useMemo(() => arrivals
    .flatMap((a) => {
      const t = a.checkInTime ? new Date(a.checkInTime) : null;
      return t && !Number.isNaN(t.getTime()) ? [{ name: a.userName || 'Member', at: t.getTime(), minuteOfDay: istMinuteOfDay(t) }] : [];
    })
    .sort((a, b) => b.at - a.at), [arrivals]);
  const early = useMemo(() => everyone.filter((p) => p.minuteOfDay < STRIP_START_H * 60).length, [everyone]);
  const late = everyone.length - marks.length - early;
  const count = arrivals.length;

  const nowMod = istMinuteOfDay(now);
  const beforeOpen = nowMod < STRIP_START_H * 60;
  const afterClose = nowMod >= STRIP_END_H * 60;
  const nowMinute = beforeOpen ? 0 : afterClose ? W : nowMod - STRIP_START_H * 60;

  // Selection follows the person (minute + name), so a refresh never points at someone else
  const active = activeKey === null ? -1 : marks.findIndex((m) => markKey(m) === activeKey);
  const shown = active >= 0 ? marks[active] : null;
  const select = (i: number | null) => setActiveKey(i === null || !marks[i] ? null : markKey(marks[i]));

  // Running total: steps up by one at every check-in, starting from those in before 5 am
  // Only beside today's line, where the status sentence explains it
  const showUsual = load === 'ready' && Boolean(usual && usual.days >= 2 && usualSoFar(usual, W) >= 1);
  const usualNote = load === 'ready' ? usualLine(usual, nowMinute, afterClose, beforeOpen) : null;
  // One scale for today and the usual day, so the two lines can be compared by eye
  const top = Math.max(8, early + marks.length, showUsual && usual ? usualSoFar(usual, W) : 0);
  const y = (v: number) => H - (v / top) * (H - 18);
  const stairs = useMemo(() => {
    if (!marks.length && !early) return null;
    let v = early;
    let d = `M0 ${y(v)}`;
    for (const m of marks) d += ` H${m.minute} V${y(++v)}`;
    d += ` H${Math.max(nowMinute, marks.length ? marks[marks.length - 1].minute : 0)}`;
    return { line: d, area: `${d} V${H} H0 Z` };
  }, [marks, early, nowMinute, top]); // eslint-disable-line react-hooks/exhaustive-deps -- y() depends only on top and the constant H
  const usualPath = useMemo(() => {
    if (!showUsual || !usual) return null;
    let d = `M0 ${y(usual.early).toFixed(1)}`;
    for (let i = 1; i <= usual.bins.length; i++) {
      const x = Math.min(W, i * usual.binMinutes);
      d += ` L${x} ${y(usualSoFar(usual, x)).toFixed(1)}`;
    }
    return d;
  }, [usual, showUsual, top]); // eslint-disable-line react-hooks/exhaustive-deps -- y() depends only on top and the constant H

  /** Nearest tick to a pointer. A mouse must be within 24px; a finger takes the nearest. */
  const nearestTo = (clientX: number, touch: boolean): number | null => {
    const el = stripRef.current;
    if (!el || !marks.length) return null;
    const r = el.getBoundingClientRect();
    const minute = ((clientX - r.left) / r.width) * W;
    let best = 0;
    marks.forEach((m, i) => { if (Math.abs(m.minute - minute) < Math.abs(marks[best].minute - minute)) best = i; });
    if (touch) return best;
    const px = (Math.abs(marks[best].minute - minute) / W) * r.width;
    return px <= 24 ? best : null;
  };

  const step = (to: number) => select(Math.max(0, Math.min(marks.length - 1, to)));

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!marks.length) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); step(active + 1); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); step(active < 0 ? marks.length - 1 : active - 1); }
    else if (e.key === 'Home') { e.preventDefault(); step(0); }
    else if (e.key === 'End') { e.preventDefault(); step(marks.length - 1); }
    else if (e.key === 'Escape') { select(null); }
  };

  const pct = (minute: number) => `${(minute / W) * 100}%`;
  const interactive = load === 'ready' && marks.length > 0;

  const status = (() => {
    if (load === 'denied') return 'Check-ins show here for staff with attendance access.';
    if (load === 'error') return "Couldn't load today's check-ins. Trying again every minute.";
    if (load !== 'ready') return '\u00a0';
    if (count === 0) {
      const dashed = showUsual ? ` The dashed line is a usual ${weekday}.` : '';
      if (afterClose) return `No one checked in today.${dashed}`;
      return `No one has checked in yet. The first check-in appears on this line.${dashed}`;
    }
    return showUsual
      ? `Each tick is a check-in. The stepped line is the running total; the dashed line is a usual ${weekday}.`
      : 'Each tick is a check-in. The stepped line is the running total.';
  })();

  return (
    <section aria-labelledby="dayStripH" className="leaf relative overflow-hidden">

      <div className="relative grid gap-6 p-6 sm:p-8 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] lg:gap-10">
        {/* The count */}
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3 lg:flex-col lg:flex-nowrap lg:items-start lg:justify-between">
          <div>
            <h2 id="dayStripH" className="label-sm text-slate-600">Checked in today</h2>
            {load === 'loading' ? (
              <span role="status" className="skeleton mt-3 block h-[92px] w-[140px]"><span className="sr-only">Loading today's check-ins</span></span>
            ) : (
              <p className="mt-3 flex items-end gap-3 font-numeral text-[96px] leading-[.8] text-slate-900 sm:text-[128px]">
                {load === 'ready' ? <SnapFigure value={count} /> : '–'}
              </p>
            )}
            {usualNote && <p className="mt-2 max-w-[15rem] text-[13.5px] text-slate-600">{usualNote}</p>}
          </div>
          {takenToday !== null && (
            <div className="pb-2 lg:pb-0">
              <p className="label-sm text-slate-600">Membership fees today</p>
              {moneyState === 'loaded' ? (
                <p className="mt-1.5 font-numeral text-[44px] leading-none text-slate-900 sm:text-[52px]">
                  <span className="mr-0.5 align-[0.35em] text-[0.5em]">₹</span><SnapFigure value={takenToday.toLocaleString('en-IN')} />
                </p>
              ) : moneyState === 'error' ? (
                <p className="flex flex-wrap items-center gap-x-3 text-[13.5px] text-oxblood">
                  Couldn't load payments.
                  {onRetryMoney && <button type="button" onClick={onRetryMoney} className={RETRY}>Retry</button>}
                </p>
              ) : (
                <span role="status" className="skeleton mt-1 block h-10 w-32"><span className="sr-only">Loading money taken today</span></span>
              )}
            </div>
          )}
        </div>

        {/* The strip */}
        <div className="min-w-0">
          <p className="text-[14px] text-slate-600">{status}</p>
          {stale && load === 'ready' && (
            <p className="text-[13px] text-amber-500">Couldn't refresh. Showing the last list.</p>
          )}

          {/* Who is selected: its own line, fixed height, so the strip never moves under the pointer */}
          <div className="mt-2 flex h-11 items-center gap-2">
            {interactive && (
              <button type="button" onClick={() => { if (active !== 0) step(active < 0 ? marks.length - 1 : active - 1); }} aria-disabled={active === 0}
                aria-label="Previous check-in"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[3px] border border-[rgb(var(--ink)/.3)] text-slate-700 transition-colors hover:border-foil aria-disabled:opacity-40">
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
            )}
            <p className="min-w-0 flex-1 line-clamp-2 text-[14px] text-slate-600" aria-hidden="true">
              {shown ? (
                <><b className="font-semibold text-slate-900">{shown.name}</b> at <span className="font-mono text-slate-900">{shown.time}</span></>
              ) : busiest && busiest.count > 1 ? (
                <>Busiest <span className="text-slate-800">{hourText(busiest.hour)} to {hourText(busiest.hour + 1)}</span>, <span className="font-mono text-slate-800">{busiest.count}</span> people</>
              ) : interactive ? 'Tap, drag or point along the line to see who.' : null}
            </p>
            {interactive && (
              <button type="button" onClick={() => { if (active !== marks.length - 1) step(active + 1); }} aria-disabled={active === marks.length - 1}
                aria-label="Next check-in"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[3px] border border-[rgb(var(--ink)/.3)] text-slate-700 transition-colors hover:border-foil aria-disabled:opacity-40">
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            )}
          </div>

          <div
            ref={stripRef}
            {...(interactive ? {
              tabIndex: 0,
              role: 'slider',
              'aria-label': `Check-ins today between 5 am and 11 pm, ${marks.length} in all`,
              'aria-valuemin': 0,
              'aria-valuemax': marks.length,
              'aria-valuenow': active + 1,
              'aria-valuetext': shown ? `${shown.name}, ${shown.time}, ${active + 1} of ${marks.length}` : 'No check-in selected. Use the arrow keys to go through them.',
            } : { 'aria-hidden': true })}
            onKeyDown={onKeyDown}
            onPointerDown={(e) => {
              if (e.pointerType === 'touch') dragging.current = true;
              select(nearestTo(e.clientX, e.pointerType === 'touch'));
            }}
            onPointerMove={(e) => {
              if (e.pointerType === 'touch') { if (dragging.current) select(nearestTo(e.clientX, true)); return; }
              select(nearestTo(e.clientX, false));
            }}
            onPointerUp={() => { dragging.current = false; }}
            onPointerCancel={() => { dragging.current = false; select(null); }}
            onPointerLeave={(e) => { if (e.pointerType !== 'touch') select(null); }}
            className="relative mt-5 h-[104px] touch-pan-y select-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-foil/70 focus-visible:ring-offset-4 focus-visible:ring-offset-white sm:h-[120px]"
          >
            {load === 'loading' && <div className="skeleton absolute inset-0" />}
            {load !== 'loading' && (
              <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 h-full w-full overflow-visible">
                {/* What's still ahead today: a faint hatch */}
                <defs>
                  <pattern id={`${uid}-ahead`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <line x1="0" y1="0" x2="0" y2="6" stroke="rgb(var(--surface-300))" strokeWidth="1" />
                  </pattern>
                  {/* Flat fill under the running total, in the open section's colour */}
                  <pattern id={`${uid}-hatch`} width="3" height="3" patternUnits="userSpaceOnUse">
                    <rect width="3" height="3" fill="rgb(var(--hue))" opacity=".5" />
                  </pattern>
                </defs>
                {nowMinute < W && <rect x={nowMinute} y="0" width={W - nowMinute} height={H} fill={`url(#${uid}-ahead)`} opacity=".25" />}
                {HOURS.map((h) => {
                  const x = (h - STRIP_START_H) * 60;
                  return <line key={h} x1={x} x2={x} y1="0" y2={H} stroke="rgb(var(--surface-200))" strokeWidth="1" vectorEffect="non-scaling-stroke" />;
                })}
                <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} stroke="rgb(var(--foil))" strokeOpacity=".55" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                {usualPath && (
                  <path d={usualPath} fill="none" stroke="rgb(var(--surface-500))" strokeWidth="1" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
                )}
                {stairs && (
                  <>
                    <path d={stairs.area} fill={`url(#${uid}-hatch)`} opacity=".5" />
                    <path d={stairs.line} fill="none" stroke="rgb(var(--foil))" strokeWidth="1.75" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                  </>
                )}
                {marks.map((m, i) => (
                  <line
                    key={`${markKey(m)}-${i}`}
                    className="strip-mark"
                    style={{ animationDelay: `${Math.min(i * 18, 900)}ms` }}
                    x1={m.minute} x2={m.minute} y1={H} y2={H - tall[i]}
                    stroke={active === i ? 'rgb(var(--surface-900))' : 'rgb(var(--foil))'}
                    strokeOpacity={active < 0 || active === i ? 1 : 0.35}
                    strokeWidth={active === i ? 2.5 : 1.5}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {!beforeOpen && !afterClose && (
                  <line x1={nowMinute} x2={nowMinute} y1="0" y2={H} stroke="rgb(var(--ink))" strokeWidth="1.25" vectorEffect="non-scaling-stroke" />
                )}
              </svg>
            )}
            {!beforeOpen && !afterClose && load !== 'loading' && (
              <span aria-hidden="true" className="absolute -top-1 -translate-x-1/2 -translate-y-full whitespace-nowrap font-mono text-[11px] font-semibold text-slate-900" style={{ left: pct(nowMinute) }}>
                {clockText(nowMod)}
              </span>
            )}
            {shown && (
              <span aria-hidden="true" className="pointer-events-none absolute top-0 h-full w-px bg-slate-900/80" style={{ left: pct(shown.minute) }} />
            )}
          </div>


          <div aria-hidden="true" className="relative mt-2 h-4 font-mono text-[11px] text-slate-500">
            {HOURS.map((h, i) => (
              <span key={h} className={`absolute whitespace-nowrap ${i % 2 === 1 ? 'hidden sm:inline' : ''} ${i === 0 ? '' : i === HOURS.length - 1 ? '-translate-x-full' : '-translate-x-1/2'}`} style={{ left: pct((h - STRIP_START_H) * 60) }}>
                {hourText(h)}
              </span>
            ))}
          </div>

          {(early > 0 || late > 0) && (
            <p className="mt-3 text-[13px] text-slate-500">
              {early > 0 && <><span className="font-mono text-slate-800">{early}</span> came in before 5 am{late > 0 ? ', ' : '.'}</>}
              {late > 0 && <><span className="font-mono text-slate-800">{late}</span> after 11 pm.</>}
            </p>
          )}

          {load === 'ready' && everyone.length > 0 && (
            <details className="group mt-2">
              <summary className="inline-flex min-h-11 cursor-pointer list-none items-center text-[13.5px] font-semibold text-foil underline decoration-1 underline-offset-4 hover:text-slate-900 [&::-webkit-details-marker]:hidden">
                <span className="group-open:hidden">See all {everyone.length} names</span>
                <span className="hidden group-open:inline">Hide names</span>
              </summary>
              <ol className="mt-2 grid gap-x-8 sm:grid-cols-2 xl:grid-cols-3">
                {everyone.map((m, i) => (
                  <li key={`${m.at}-${i}`} className="flex items-baseline justify-between gap-4 border-b border-slate-200 py-2 text-[14px]">
                    <span className="truncate text-slate-900">{m.name}</span>
                    <span className="shrink-0 font-mono text-[13px] text-slate-500">{clockText(m.minuteOfDay)}</span>
                  </li>
                ))}
              </ol>
            </details>
          )}
        </div>
      </div>
      <span aria-hidden="true" className="reflective reflect-in absolute inset-x-0 bottom-0" />
    </section>
  );
};

export default DayStrip;
