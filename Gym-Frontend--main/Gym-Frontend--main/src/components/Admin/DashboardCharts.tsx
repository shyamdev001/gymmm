import React, { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { User } from '../../types/user';
import { apiClient, type MembershipEntry } from '../../utils/apiClient';
import { dailyTakings, dayLabel, memberMix, methodSplit, monthlyJoins, renewalOutcome, renewalsDue, type MixKey } from '../../utils/dashboardCharts';
import type { MoneyState } from './DayStrip';
import type { LoadState } from './TodayWork';
import { compactINR, niceTicks } from '../../utils/compactInr';
import { CardHead, changeChip, inr } from './AdminPageHeader';

/**
 * The dashboard's charts, in the gym's own colour: the newest bar in full colour, the rest a
 * paler step of it, hairline gridlines, real axes, and a dark hover card with the value.
 * SVG fills are attributes, so the colour is read from the theme variables at run time.
 * `part="money"` is the "Money collected" card; `part="insights"` the attendance, members and
 * renewals cards under the day's work.
 */

const AXIS = '#5b6676';
const GRID = 'rgba(18,38,66,0.07)';
const CURSOR = 'rgba(18,38,66,0.04)';
const TICK = { fill: AXIS, fontSize: 11.5 };
const HOUR_FROM = 5;
const hourText = (h: number) => (h === 0 ? '12 am' : h < 12 ? `${h} am` : h === 12 ? '12 pm' : `${h - 12} pm`);
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WEEKDAY_LONG = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'];
const DAY_MS = 864e5;
const shiftDay = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const weekdayOf = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });

/** The gym's colour as an rgb() string, refreshed when the theme changes. */
const readVar = (name: string, fallback: string) => {
  if (typeof window === 'undefined') return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v ? `rgb(${v.split(/[\s,]+/).join(' ')})` : fallback;
};
export const useBrandColour = () => {
  const [c, setC] = useState(() => readVar('--brand-500', '#3b4cc0'));
  useEffect(() => {
    const update = () => setC(readVar('--brand-500', '#3b4cc0'));
    const mo = new MutationObserver(update);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
    return () => mo.disconnect();
  }, []);
  return c;
};

interface Trend { days: Array<{ date: string; count: number }>; weekdays: number[]; hours: number[]; hoursDays: number }
const readTrend = (j: unknown): Trend | null => {
  const t = j as Partial<Trend> | null;
  return t && Array.isArray(t.days) && Array.isArray(t.weekdays) && Array.isArray(t.hours)
    ? { days: t.days, weekdays: t.weekdays, hours: t.hours, hoursDays: Number(t.hoursDays) || 0 } : null;
};

/** Hover card: dark, the value in bold. */
const Tip: React.FC<{ active?: boolean; payload?: Array<{ name?: string; value?: number; color?: string; payload?: { tipLabel?: string } }>; label?: string; format?: (v: number) => string }> = ({ active, payload, label, format = String }) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="st-tip">
      <p className="st-tip-sub">{payload[0]?.payload?.tipLabel || label}</p>
      {payload.map((p) => (
        <p key={p.name} className="st-tip-row mt-0.5">
          {payload.length > 1 && <span className="st-legend-dot" style={{ background: p.color }} />}
          {payload.length > 1 && <span className="st-tip-sub">{p.name}</span>}
          <b>{format(Number(p.value) || 0)}</b>
        </p>
      ))}
    </div>
  );
};

const Quiet: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="py-8 text-center text-[13.5px] text-[rgb(var(--surface-500))]">{children}</p>;
const Loading: React.FC<{ label: string; h?: number }> = ({ label, h = 200 }) => (
  <span role="status" className="skeleton block w-full" style={{ height: h }}><span className="sr-only">{label}</span></span>
);
const Problem: React.FC<{ text: string; onRetry?: () => void }> = ({ text, onRetry }) => (
  <p className="st-note is-bad"><span>{text}</span>{onRetry && <button type="button" onClick={onRetry} className="st-link">Retry</button>}</p>
);

/** The same figures as a table, for screen readers (the chart is the picture of it). */
const SrTable: React.FC<{ caption: string; head: string[]; rows: Array<Array<string | number>> }> = ({ caption, head, rows }) => (
  <table className="sr-only">
    <caption>{caption}</caption>
    <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
  </table>
);

/** A labelled bar: the label and value carry the meaning, the bar the share. */
const BarRow: React.FC<{ label: React.ReactNode; value: string; pct: number; quiet?: boolean; bad?: boolean }> = ({ label, value, pct, quiet, bad }) => (
  <li className="grid min-h-9 grid-cols-[minmax(0,8.5rem)_1fr_auto] items-center gap-3">
    <span className="truncate text-[13.5px] text-[rgb(var(--surface-700))]">{label}</span>
    <span className="st-bar-track" aria-hidden="true">
      <span className={`st-bar-fill ${quiet ? 'is-quiet' : ''} ${bad ? 'is-bad' : ''}`} style={{ width: `${Math.max(pct, pct > 0 ? 2 : 0)}%` }} />
    </span>
    <span className="st-num text-[13px] font-semibold text-[rgb(var(--ink))]">{value}</span>
  </li>
);

const MIX_CHIP: Record<MixKey, string> = { active: 'chip-ok', ending: 'chip-warn', unpaid: 'chip-warn', frozen: 'chip-info', lapsed: 'chip-bad' };

interface Props {
  part?: 'money' | 'insights';
  users: User[];
  usersState: LoadState;
  onRetryUsers: () => void;
  membershipEntries: MembershipEntry[];
  moneyState: MoneyState;
  onRetryMoney?: () => void;
  hideRevenue: boolean;
  todayYmd: string;
}

const axisProps = { tick: TICK, tickLine: false, axisLine: { stroke: GRID } } as const;

/* ───────────── Money collected ───────────── */

const MoneyCard: React.FC<Pick<Props, 'membershipEntries' | 'moneyState' | 'onRetryMoney' | 'todayYmd'>> = ({ membershipEntries, moneyState, onRetryMoney, todayYmd }) => {
  const brand = useBrandColour();
  const [range, setRange] = useState<7 | 30>(30);
  const takings = useMemo(
    () => dailyTakings(membershipEntries, todayYmd, range).map((d) => ({ ...d, tick: range === 7 ? `${weekdayOf(d.date)} ${Number(d.date.slice(8))}` : d.label, tipLabel: `${weekdayOf(d.date)}, ${d.label}` })),
    [membershipEntries, todayYmd, range],
  );
  const before = useMemo(() => dailyTakings(membershipEntries, shiftDay(todayYmd, -range), range), [membershipEntries, todayYmd, range]);
  const total = takings.reduce((s, d) => s + d.amount, 0);
  const beforeTotal = before.reduce((s, d) => s + d.amount, 0);
  const delta = changeChip(total, beforeTotal, `the ${range} days before`);
  const ticks = useMemo(() => niceTicks(Math.max(0, ...takings.map((d) => d.amount))), [takings]);
  const methods = useMemo(() => methodSplit(membershipEntries, `${todayYmd.slice(0, 7)}-01`, todayYmd), [membershipEntries, todayYmd]);
  const methodsTotal = methods.reduce((s, m) => s + m.amount, 0);
  const xTicks = range === 7 ? takings.map((d) => d.tick) : takings.filter((_, i) => (takings.length - 1 - i) % 7 === 0).map((d) => d.tick);
  const best = takings.reduce<(typeof takings)[number] | null>((b, d) => (d.amount > 0 && (!b || d.amount > b.amount) ? d : b), null);

  return (
    <section aria-labelledby="moneyChartH" className="st-card flex min-w-0 flex-col">
      <CardHead id="moneyChartH" title="Money collected" note="membership fees confirmed"
        actions={(
          <div className="segmented st-seg" role="group" aria-label="Period">
            {([7, 30] as const).map((n) => (
              <button key={n} type="button" aria-pressed={range === n} onClick={() => setRange(n)}>{n} days</button>
            ))}
          </div>
        )} />
      <div className="flex flex-1 flex-col gap-4 px-4 pb-4">
        {moneyState === 'error' ? <Problem text="Couldn't load payments." onRetry={onRetryMoney} />
          : moneyState !== 'loaded' ? <Loading label="Loading payments" h={240} />
          : (
            <>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <p className="st-kpi-value !mt-0">{inr(total)}</p>
                {delta && <span className={`chip chip-${delta.tone}`} title={delta.title}>{delta.text}<span className="sr-only">, {delta.title}</span></span>}
                <p className="text-[13px] text-[rgb(var(--surface-500))]">
                  last {range} days{best ? <> · best day {best.tipLabel}, <span className="st-num">{inr(best.amount)}</span></> : null}
                </p>
              </div>
              {total === 0 ? <Quiet>No confirmed payments in the last {range} days.</Quiet> : (
                <div className="h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={takings} margin={{ top: 6, right: 18, bottom: 0, left: -4 }} barCategoryGap={range === 7 ? '28%' : 3}>
                      <CartesianGrid vertical={false} stroke={GRID} />
                      <XAxis dataKey="tick" {...axisProps} ticks={xTicks} interval={0} />
                      <YAxis {...axisProps} axisLine={false} width={52} tickFormatter={compactINR} ticks={ticks} domain={[0, ticks[ticks.length - 1] || 1]} interval={0} />
                      <Tooltip cursor={{ fill: CURSOR }} content={<Tip format={inr} />} />
                      <Bar dataKey="amount" name="Collected" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                        {takings.map((d, i) => <Cell key={d.date} fill={brand} fillOpacity={i === takings.length - 1 ? 1 : 0.34} />)}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
              <SrTable caption="Money confirmed per day" head={['Day', 'Amount']} rows={takings.map((d) => [d.label, inr(d.amount)])} />
              {methods.length > 0 && (
                <div className="border-t border-[rgb(var(--surface-200))] pt-3">
                  <h3 className="text-[12.5px] font-semibold text-[rgb(var(--surface-500))]">This month, by payment method</h3>
                  <ul className="mt-1.5 grid gap-x-8 sm:grid-cols-2">
                    {methods.map((m, i) => (
                      <BarRow key={m.method} label={m.method} value={inr(m.amount)} pct={(m.amount / methodsTotal) * 100} quiet={i > 0} />
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
      </div>
    </section>
  );
};

/* ───────────── Attendance, members, renewals ───────────── */

const Insights: React.FC<Props> = ({ users, usersState, onRetryUsers, membershipEntries, moneyState, onRetryMoney, todayYmd }) => {
  const brand = useBrandColour();
  const [trend, setTrend] = useState<Trend | null>(null);
  const [trendState, setTrendState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [trendTry, setTrendTry] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setTrendState('loading');
    apiClient('/api/attendance/trend')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((json) => {
        if (cancelled) return;
        const t = readTrend(json);
        setTrend(t);
        setTrendState(t ? 'ready' : 'error');
      })
      .catch(() => { if (!cancelled) setTrendState('error'); });
    return () => { cancelled = true; };
  }, [todayYmd, trendTry]);

  const mix = useMemo(() => memberMix(users, todayYmd), [users, todayYmd]);
  const mixTotal = mix.reduce((s, m) => s + m.count, 0);
  const months = useMemo(() => monthlyJoins(membershipEntries, todayYmd, 6), [membershipEntries, todayYmd]);
  const due = useMemo(() => renewalsDue(users, todayYmd, 14).map((d) => ({ ...d, tipLabel: `${weekdayOf(d.date)}, ${d.label}` })), [users, todayYmd]);
  const dueTotal = due.reduce((s, d) => s + d.count, 0);
  const outcome = useMemo(() => renewalOutcome(users, membershipEntries, todayYmd, 30), [users, membershipEntries, todayYmd]);

  const checkDays = useMemo(() => (trend?.days ?? []).map((d) => ({ ...d, label: dayLabel(d.date), tipLabel: `${weekdayOf(d.date)}, ${dayLabel(d.date)}` })), [trend]);
  const checkTotal = checkDays.reduce((s, d) => s + d.count, 0);
  const perDay = checkDays.length ? Math.round(checkTotal / checkDays.length) : 0;
  const hours = useMemo(() => (trend?.hours ?? []).slice(HOUR_FROM).map((v, i) => ({ label: hourText(i + HOUR_FROM), value: v })), [trend]);
  const peakHour = hours.reduce<{ label: string; value: number } | null>((b, h) => (h.value > 0 && (!b || h.value > b.value) ? h : b), null);
  const weekdays = trend?.weekdays ?? [];
  const busiestDay = weekdays.reduce<number | null>((b, v, i) => (v > 0 && (b === null || v > weekdays[b]) ? i : b), null);
  const dayTicks = (rows: Array<{ label: string }>) => rows.filter((_, i) => (rows.length - 1 - i) % 7 === 0).map((r) => r.label);
  const moneyBusy = moneyState === 'error' ? <Problem text="Couldn't load payments." onRetry={onRetryMoney} /> : moneyState !== 'loaded' ? <Loading label="Loading payments" h={150} /> : null;
  const usersBusy = usersState === 'loading' ? <Loading label="Loading members" /> : usersState === 'error' ? <Problem text="Couldn't load members." onRetry={onRetryUsers} /> : null;

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      {/* Attendance */}
      <section aria-labelledby="plateAttendance" className="st-card flex min-w-0 flex-col">
        <CardHead id="plateAttendance" title="Check-ins" note="last 30 days" />
        <div className="flex flex-1 flex-col gap-3 px-4 pb-4">
          {trendState === 'loading' ? <Loading label="Loading attendance" /> : trendState === 'error' || !trend ? (
            <Problem text="Couldn't load attendance." onRetry={() => setTrendTry((n) => n + 1)} />
          ) : (
            <>
              <div className="flex flex-wrap items-baseline gap-x-3">
                <p className="st-kpi-value !mt-0">{checkTotal.toLocaleString('en-IN')}</p>
                <p className="text-[13px] text-[rgb(var(--surface-500))]">about <span className="st-num">{perDay}</span> a day</p>
              </div>
              {checkTotal === 0 ? <Quiet>No check-ins in the last 30 days yet.</Quiet> : (
                <div className="h-[150px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={checkDays} margin={{ top: 4, right: 14, bottom: 0, left: -22 }} barCategoryGap={2}>
                      <CartesianGrid vertical={false} stroke={GRID} />
                      <XAxis dataKey="label" {...axisProps} ticks={dayTicks(checkDays)} interval={0} />
                      <YAxis {...axisProps} axisLine={false} width={40} allowDecimals={false} />
                      <Tooltip cursor={{ fill: CURSOR }} content={<Tip format={(v) => `${v} check-ins`} />} />
                      <Bar dataKey="count" name="Check-ins" radius={[3, 3, 0, 0]} isAnimationActive={false}>
                        {checkDays.map((d, i) => <Cell key={d.date} fill={brand} fillOpacity={i === checkDays.length - 1 ? 1 : 0.34} />)}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
              <SrTable caption="Check-ins per day" head={['Day', 'Check-ins']} rows={checkDays.map((d) => [d.label, d.count])} />
              <SrTable caption="Average check-ins by weekday, last four weeks" head={['Day', 'Average']} rows={weekdays.map((v, i) => [WEEKDAYS[i], v])} />
              {(peakHour || busiestDay !== null) && (
                <dl className="mt-auto grid grid-cols-2 gap-3 border-t border-[rgb(var(--surface-200))] pt-3 text-[13px]">
                  {peakHour && <div><dt className="text-[rgb(var(--surface-500))]">Busiest hour</dt><dd className="font-semibold text-[rgb(var(--ink))]">{peakHour.label}</dd></div>}
                  {busiestDay !== null && <div><dt className="text-[rgb(var(--surface-500))]">Busiest day</dt><dd className="font-semibold text-[rgb(var(--ink))]">{WEEKDAY_LONG[busiestDay]}</dd></div>}
                </dl>
              )}
            </>
          )}
        </div>
      </section>

      {/* Members */}
      <section aria-labelledby="plateMembers" className="st-card flex min-w-0 flex-col">
        <CardHead id="plateMembers" title="Members" note="guests not counted" />
        <div className="flex flex-1 flex-col gap-3 px-4 pb-4">
          {usersBusy ?? (
            <>
              <p className="st-kpi-value !mt-0">{mixTotal.toLocaleString('en-IN')}</p>
              {mixTotal === 0 ? <Quiet>No members yet. They appear here once they join.</Quiet> : (
                <ul>
                  {mix.map((m) => (
                    <BarRow key={m.key} label={<span className={`chip ${MIX_CHIP[m.key]}`}>{m.label}</span>} value={String(m.count)} pct={(m.count / mixTotal) * 100}
                      quiet={m.key !== 'active'} bad={m.key === 'lapsed'} />
                  ))}
                </ul>
              )}
              <div className="mt-auto border-t border-[rgb(var(--surface-200))] pt-3">
                <h3 className="flex flex-wrap items-center gap-x-3 text-[12.5px] font-semibold text-[rgb(var(--surface-500))]">
                  Joins and renewals by month
                  <span className="inline-flex items-center gap-1.5 font-medium"><span className="st-legend-dot" style={{ background: brand }} />Joins</span>
                  <span className="inline-flex items-center gap-1.5 font-medium"><span className="st-legend-dot bg-[#cbd5e1]" />Renewals</span>
                </h3>
                {moneyBusy ?? (
                  <>
                    <div className="mt-2 h-[130px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={months} margin={{ top: 4, right: 4, bottom: 0, left: -24 }} barGap={2} barCategoryGap="24%">
                          <CartesianGrid vertical={false} stroke={GRID} />
                          <XAxis dataKey="label" {...axisProps} interval={0} />
                          <YAxis {...axisProps} axisLine={false} width={40} allowDecimals={false} />
                          <Tooltip cursor={{ fill: CURSOR }} content={<Tip />} />
                          <Bar dataKey="joins" name="Joins" fill={brand} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                          <Bar dataKey="renewals" name="Renewals" fill="#cbd5e1" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <SrTable caption="Joins and renewals by month" head={['Month', 'Joins', 'Renewals']} rows={months.map((m) => [m.label, m.joins, m.renewals])} />
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </section>

      {/* Renewals */}
      <section aria-labelledby="plateRenewals" className="st-card flex min-w-0 flex-col">
        <CardHead id="plateRenewals" title="Renewals" note="ending in the next 14 days" />
        <div className="flex flex-1 flex-col gap-3 px-4 pb-4">
          {usersBusy ?? (
            <>
              <p className="st-kpi-value !mt-0">{dueTotal.toLocaleString('en-IN')}</p>
              {dueTotal === 0 ? <Quiet>Nobody's membership ends in the next 14 days.</Quiet> : (
                <div className="h-[150px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={due} margin={{ top: 4, right: 14, bottom: 0, left: -24 }} barCategoryGap={3}>
                      <CartesianGrid vertical={false} stroke={GRID} />
                      <XAxis dataKey="label" {...axisProps} ticks={[due[0].label, due[7].label, due[13].label]} interval={0} />
                      <YAxis {...axisProps} axisLine={false} width={40} allowDecimals={false} />
                      <Tooltip cursor={{ fill: CURSOR }} content={<Tip format={(v) => `${v} ending`} />} />
                      <Bar dataKey="count" name="Ending" radius={[3, 3, 0, 0]} isAnimationActive={false}>
                        {due.map((d, i) => <Cell key={d.date} fill={brand} fillOpacity={i === 0 ? 1 : 0.34} />)}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
              <SrTable caption="Memberships ending per day" head={['Day', 'Ending']} rows={due.map((d) => [d.label, d.count])} />
              <div className="mt-auto border-t border-[rgb(var(--surface-200))] pt-3">
                <h3 className="text-[12.5px] font-semibold text-[rgb(var(--surface-500))]">Renewed in the last 30 days</h3>
                {moneyBusy ?? (outcome.rate === null ? (
                  <p className="pt-1.5 text-[13.5px] text-[rgb(var(--surface-500))]">No renewals or lapsed memberships in the last 30 days.</p>
                ) : (
                  <div className="pt-1.5">
                    <p className="flex flex-wrap items-baseline gap-x-3">
                      <span className="text-[20px] font-bold tabular-nums text-[rgb(var(--ink))]">{outcome.rate}%</span>
                      <span className="text-[13px] text-[rgb(var(--surface-600))]"><span className="st-num font-semibold text-[rgb(var(--ink))]">{outcome.renewed}</span> renewed · <span className="st-num font-semibold text-[rgb(var(--ink))]">{outcome.lapsed}</span> lapsed, not back yet</span>
                    </p>
                    <span className="st-bar-track mt-2" aria-hidden="true"><span className="st-bar-fill" style={{ width: `${outcome.rate}%` }} /></span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
};

const DashboardCharts: React.FC<Props> = (props) => {
  if (props.part === 'money') return props.hideRevenue ? null : <MoneyCard {...props} />;
  return <Insights {...props} />;
};

export default DashboardCharts;
