import React, { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { User } from '../../types/user';
import { apiClient, type MembershipEntry } from '../../utils/apiClient';
import { dailyTakings, dayLabel, memberMix, methodSplit, monthlyJoins, renewalOutcome, renewalsDue, type MixKey } from '../../utils/dashboardCharts';
import StatusMark, { type MarkTone } from '../pictogram/StatusMark';
import type { MoneyState } from './DayStrip';
import type { LoadState } from './TodayWork';

/**
 * The dashboard's four chart plates (Money, Attendance, Members, Renewals). Each plate carries
 * its section's divider colour; marks use a darker step of it so bars hold 3:1 on the leaf.
 * Colours are SVG attributes, so they are literal values here (validated with the dataviz checker).
 */
const MARK = { money: '#265CAA', attendance: '#1E7A4E', members: '#1C76B8', renewals: '#C26100', second: '#C26100' };
const TAB = { money: 'tab-yellow', attendance: 'tab-grass', members: 'tab-teal', renewals: 'tab-orange' };
const AXIS = '#445264';
const GRID = 'rgba(18,38,66,0.08)';
const CURSOR = 'rgba(18,38,66,0.05)';
const TICK = { fill: AXIS, fontSize: 11.5, fontFamily: 'Instrument Sans Variable, sans-serif' };

const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const compactRupees = (n: number) => (n >= 100000 ? `₹${(n / 100000).toFixed(n >= 1000000 ? 0 : 1)}L` : n >= 1000 ? `₹${Math.round(n / 1000)}k` : `₹${n}`);
const HOUR_FROM = 5;
const hourText = (h: number) => (h === 0 ? '12 am' : h < 12 ? `${h} am` : h === 12 ? '12 pm' : `${h - 12} pm`);
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface Trend { days: Array<{ date: string; count: number }>; weekdays: number[]; hours: number[]; hoursDays: number }
const readTrend = (j: unknown): Trend | null => {
  const t = j as Partial<Trend> | null;
  return t && Array.isArray(t.days) && Array.isArray(t.weekdays) && Array.isArray(t.hours)
    ? { days: t.days, weekdays: t.weekdays, hours: t.hours, hoursDays: Number(t.hoursDays) || 0 } : null;
};

/** Hover card: the value in ink, never in the series colour. */
const Tip: React.FC<{ active?: boolean; payload?: Array<{ name?: string; value?: number; color?: string }>; label?: string; format?: (v: number) => string }> = ({ active, payload, label, format = String }) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tip">
      <p className="label-sm text-slate-500">{label}</p>
      {payload.map((p) => (
        <p key={p.name} className="mt-1 flex items-center gap-2 font-mono text-[13px] font-semibold tabular-nums">
          {payload.length > 1 && <span className="plate-swatch" style={{ background: p.color }} />}
          {payload.length > 1 && <span className="font-sans font-medium text-slate-600">{p.name}</span>}
          {format(Number(p.value) || 0)}
        </p>
      ))}
    </div>
  );
};

const Plate: React.FC<{ id: string; tab: string; title: string; figure?: React.ReactNode; note?: string; children: React.ReactNode }> = ({ id, tab, title, figure, note, children }) => (
  <section aria-labelledby={id} className="leaf flex min-w-0 flex-col p-5 sm:p-6">
    <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
      <div className="flex items-center gap-2.5">
        <span aria-hidden="true" className={`${tab} block h-4 w-2.5 rounded-[2px] bg-[rgb(var(--tab))]`} />
        <h2 id={id} className="plate-title">{title}</h2>
      </div>
      {figure !== undefined && <p className="font-numeral text-[30px] leading-none text-slate-900">{figure}</p>}
    </header>
    {note && <p className="mt-1 text-[13px] text-slate-600">{note}</p>}
    <div className="mt-4 flex flex-1 flex-col gap-5">{children}</div>
  </section>
);

const Sub: React.FC<{ children: React.ReactNode }> = ({ children }) => <h3 className="label-sm text-slate-600">{children}</h3>;
const Quiet: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="py-6 text-center text-[13.5px] text-slate-600">{children}</p>;
const Loading: React.FC<{ label: string; h?: number }> = ({ label, h = 180 }) => (
  <span role="status" className="skeleton block w-full" style={{ height: h }}><span className="sr-only">{label}</span></span>
);
const Problem: React.FC<{ text: string; onRetry?: () => void }> = ({ text, onRetry }) => (
  <p className="flex flex-wrap items-center gap-x-3 py-4 text-[13.5px] text-oxblood">
    {text}
    {onRetry && <button type="button" onClick={onRetry} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">Retry</button>}
  </p>
);

/** The same figures as a table, for screen readers (the chart is the picture of it). */
const SrTable: React.FC<{ caption: string; head: string[]; rows: Array<Array<string | number>> }> = ({ caption, head, rows }) => (
  <table className="sr-only">
    <caption>{caption}</caption>
    <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
  </table>
);

/** A labelled horizontal bar: the label and value carry the meaning, the bar the proportion. */
const BarRow: React.FC<{ label: React.ReactNode; value: string; pct: number; color: string }> = ({ label, value, pct, color }) => (
  <li className="grid min-h-9 grid-cols-[minmax(0,8.5rem)_1fr_auto] items-center gap-3">
    <span className="truncate text-[13.5px] text-slate-800">{label}</span>
    <span className="relative h-2.5 rounded-[2px] bg-[rgb(var(--surface-100))]" aria-hidden="true">
      <span className="absolute inset-y-0 left-0 rounded-[2px]" style={{ width: `${Math.max(pct, pct > 0 ? 2 : 0)}%`, background: color }} />
    </span>
    <span className="font-mono text-[13px] font-semibold tabular-nums text-slate-900">{value}</span>
  </li>
);

const MIX_TONE: Record<MixKey, MarkTone> = { active: 'ok', ending: 'due', unpaid: 'due', frozen: 'paused', lapsed: 'late' };

interface Props {
  users: User[];
  usersState: LoadState;
  onRetryUsers: () => void;
  membershipEntries: MembershipEntry[];
  moneyState: MoneyState;
  onRetryMoney?: () => void;
  hideRevenue: boolean;
  todayYmd: string;
}

const DashboardCharts: React.FC<Props> = ({ users, usersState, onRetryUsers, membershipEntries, moneyState, onRetryMoney, hideRevenue, todayYmd }) => {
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

  const takings = useMemo(() => dailyTakings(membershipEntries, todayYmd, 30), [membershipEntries, todayYmd]);
  const takingsTotal = takings.reduce((s, d) => s + d.amount, 0);
  const methods = useMemo(() => methodSplit(membershipEntries, `${todayYmd.slice(0, 7)}-01`, todayYmd), [membershipEntries, todayYmd]);
  const methodsTotal = methods.reduce((s, m) => s + m.amount, 0);
  const mix = useMemo(() => memberMix(users, todayYmd), [users, todayYmd]);
  const mixTotal = mix.reduce((s, m) => s + m.count, 0);
  const months = useMemo(() => monthlyJoins(membershipEntries, todayYmd, 6), [membershipEntries, todayYmd]);
  const due = useMemo(() => renewalsDue(users, todayYmd, 14), [users, todayYmd]);
  const dueTotal = due.reduce((s, d) => s + d.count, 0);
  const outcome = useMemo(() => renewalOutcome(users, membershipEntries, todayYmd, 30), [users, membershipEntries, todayYmd]);

  const checkDays = useMemo(() => (trend?.days ?? []).map((d) => ({ ...d, label: dayLabel(d.date) })), [trend]);
  const checkTotal = checkDays.reduce((s, d) => s + d.count, 0);
  const weekdays = useMemo(() => (trend?.weekdays ?? []).map((v, i) => ({ label: WEEKDAYS[i], value: v })), [trend]);
  const hours = useMemo(() => (trend?.hours ?? []).slice(HOUR_FROM).map((v, i) => ({ label: hourText(i + HOUR_FROM), value: v })), [trend]);
  const peakHour = hours.reduce<{ label: string; value: number } | null>((best, h) => (h.value > 0 && (!best || h.value > best.value) ? h : best), null);

  const axisProps = { tick: TICK, tickLine: false, axisLine: { stroke: GRID } } as const;
  const dayTicks = (rows: Array<{ label: string }>) => rows.filter((_, i) => (rows.length - 1 - i) % 7 === 0).map((r) => r.label);
  const usersBusy = usersState === 'loading' ? <Loading label="Loading members" /> : usersState === 'error' ? <Problem text="Couldn't load members." onRetry={onRetryUsers} /> : null;
  const moneyBusy = moneyState === 'error' ? <Problem text="Couldn't load payments." onRetry={onRetryMoney} /> : moneyState !== 'loaded' ? <Loading label="Loading payments" /> : null;

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {!hideRevenue && (
        <Plate id="plateMoney" tab={TAB.money} title="Money" figure={moneyState === 'loaded' ? rupees(takingsTotal) : undefined} note="Membership fees confirmed, last 30 days">
          {moneyBusy ?? (
            <>
              {takingsTotal === 0 ? <Quiet>No confirmed payments in the last 30 days.</Quiet> : (
                <div className="h-[190px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={takings} margin={{ top: 4, right: 14, bottom: 0, left: -6 }} barCategoryGap={2}>
                      <CartesianGrid vertical={false} stroke={GRID} />
                      <XAxis dataKey="label" {...axisProps} ticks={dayTicks(takings)} interval={0} />
                      <YAxis {...axisProps} axisLine={false} width={52} tickFormatter={compactRupees} allowDecimals={false} />
                      <Tooltip cursor={{ fill: CURSOR }} content={<Tip format={rupees} />} />
                      <Bar dataKey="amount" name="Taken" fill={MARK.money} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
              <SrTable caption="Money confirmed per day" head={['Day', 'Amount']} rows={takings.map((d) => [d.label, rupees(d.amount)])} />
              <div>
                <Sub>This month, by payment method</Sub>
                {methods.length === 0 ? <p className="pt-2 text-[13.5px] text-slate-600">Nothing confirmed yet this month.</p> : (
                  <ul className="mt-2 space-y-0.5">
                    {methods.map((m) => (
                      <BarRow key={m.method} label={m.method} value={rupees(m.amount)} pct={(m.amount / methodsTotal) * 100} color={MARK.money} />
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </Plate>
      )}

      <Plate id="plateAttendance" tab={TAB.attendance} title="Attendance" figure={trendState === 'ready' ? checkTotal.toLocaleString('en-IN') : undefined} note="Check-ins, last 30 days">
        {trendState === 'loading' ? <Loading label="Loading attendance" /> : trendState === 'error' || !trend ? (
          <Problem text="Couldn't load attendance." onRetry={() => setTrendTry((n) => n + 1)} />
        ) : (
          <>
            {checkTotal === 0 ? <Quiet>No check-ins in the last 30 days yet.</Quiet> : (
              <div className="h-[190px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={checkDays} margin={{ top: 4, right: 14, bottom: 0, left: -18 }} barCategoryGap={2}>
                    <CartesianGrid vertical={false} stroke={GRID} />
                    <XAxis dataKey="label" {...axisProps} ticks={dayTicks(checkDays)} interval={0} />
                    <YAxis {...axisProps} axisLine={false} width={40} allowDecimals={false} />
                    <Tooltip cursor={{ fill: CURSOR }} content={<Tip format={(v) => `${v} check-ins`} />} />
                    <Bar dataKey="count" name="Check-ins" fill={MARK.attendance} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
            <SrTable caption="Check-ins per day" head={['Day', 'Check-ins']} rows={checkDays.map((d) => [d.label, d.count])} />
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <Sub>Usual day of the week</Sub>
                <div className="mt-2 h-[110px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={weekdays} margin={{ top: 4, right: 0, bottom: 0, left: 0 }} barCategoryGap={4}>
                      <XAxis dataKey="label" {...axisProps} interval={0} />
                      <YAxis hide allowDecimals={false} />
                      <Tooltip cursor={{ fill: CURSOR }} content={<Tip format={(v) => `${v} on average`} />} />
                      <Bar dataKey="value" name="Average" fill={MARK.attendance} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <SrTable caption="Average check-ins by weekday, last four weeks" head={['Day', 'Average']} rows={weekdays.map((d) => [d.label, d.value])} />
              </div>
              <div>
                <Sub>{peakHour ? `Busiest around ${peakHour.label}` : 'Busy hours'}</Sub>
                <div className="mt-2 h-[110px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={hours} margin={{ top: 4, right: 0, bottom: 0, left: 0 }} barCategoryGap={1}>
                      <XAxis dataKey="label" {...axisProps} ticks={['6 am', '12 pm', '6 pm']} interval={0} />
                      <YAxis hide allowDecimals={false} />
                      <Tooltip cursor={{ fill: CURSOR }} content={<Tip format={(v) => `${v} on a usual day`} />} />
                      <Bar dataKey="value" name="Average" fill={MARK.attendance} radius={[2, 2, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <SrTable caption="Average check-ins by hour, last four weeks" head={['Hour', 'Average']} rows={hours.map((d) => [d.label, d.value])} />
              </div>
            </div>
          </>
        )}
      </Plate>

      <Plate id="plateMembers" tab={TAB.members} title="Members" figure={usersState === 'ready' ? mixTotal.toLocaleString('en-IN') : undefined} note="Everyone on the books today, guests not counted">
        {usersBusy ?? (
          <>
            {mixTotal === 0 ? <Quiet>No members yet. They appear here once they join.</Quiet> : (
              <ul className="space-y-0.5">
                {mix.map((m) => (
                  <BarRow key={m.key} label={<StatusMark tone={MIX_TONE[m.key]}>{m.label}</StatusMark>} value={String(m.count)} pct={(m.count / mixTotal) * 100} color={MARK.members} />
                ))}
              </ul>
            )}
            <div>
              <Sub>Joins and renewals by month</Sub>
              {moneyBusy ?? (
                <>
                  <div className="mt-2 h-[160px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={months} margin={{ top: 4, right: 4, bottom: 0, left: -18 }} barGap={2} barCategoryGap="22%">
                        <CartesianGrid vertical={false} stroke={GRID} />
                        <XAxis dataKey="label" {...axisProps} interval={0} />
                        <YAxis {...axisProps} axisLine={false} width={40} allowDecimals={false} />
                        <Tooltip cursor={{ fill: CURSOR }} content={<Tip />} />
                        <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12.5, color: AXIS, paddingTop: 4 }} />
                        <Bar dataKey="joins" name="Joins" fill={MARK.members} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                        <Bar dataKey="renewals" name="Renewals" fill={MARK.second} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <SrTable caption="Joins and renewals by month" head={['Month', 'Joins', 'Renewals']} rows={months.map((m) => [m.label, m.joins, m.renewals])} />
                </>
              )}
            </div>
          </>
        )}
      </Plate>

      <Plate id="plateRenewals" tab={TAB.renewals} title="Renewals" figure={usersState === 'ready' ? dueTotal.toLocaleString('en-IN') : undefined} note="Memberships ending in the next 14 days">
        {usersBusy ?? (
          <>
            {dueTotal === 0 ? <Quiet>Nobody's membership ends in the next 14 days.</Quiet> : (
              <div className="h-[170px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={due} margin={{ top: 4, right: 14, bottom: 0, left: -18 }} barCategoryGap={3}>
                    <CartesianGrid vertical={false} stroke={GRID} />
                    <XAxis dataKey="label" {...axisProps} ticks={[due[0].label, due[7].label, due[13].label]} interval={0} />
                    <YAxis {...axisProps} axisLine={false} width={40} allowDecimals={false} />
                    <Tooltip cursor={{ fill: CURSOR }} content={<Tip format={(v) => `${v} ending`} />} />
                    <Bar dataKey="count" name="Ending" fill={MARK.renewals} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
            <SrTable caption="Memberships ending per day" head={['Day', 'Ending']} rows={due.map((d) => [d.label, d.count])} />
            <div>
              <Sub>Last 30 days</Sub>
              {moneyBusy ?? (outcome.rate === null ? (
                <p className="pt-2 text-[13.5px] text-slate-600">No renewals or lapsed memberships in the last 30 days.</p>
              ) : (
                <div className="pt-2">
                  <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
                    <p className="font-numeral text-[30px] leading-none text-slate-900">{outcome.rate}%<span className="ml-2 font-sans text-[13px] font-medium text-slate-600">renewed</span></p>
                    <p className="text-[13.5px] text-slate-700"><span className="font-mono font-semibold text-slate-900">{outcome.renewed}</span> renewed · <span className="font-mono font-semibold text-slate-900">{outcome.lapsed}</span> lapsed, not yet back</p>
                  </div>
                  <span className="relative mt-3 block h-2.5 rounded-[2px] bg-[rgb(var(--surface-100))]" aria-hidden="true">
                    <span className="absolute inset-y-0 left-0 rounded-[2px]" style={{ width: `${outcome.rate}%`, background: MARK.renewals }} />
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </Plate>
    </div>
  );
};

export default DashboardCharts;
