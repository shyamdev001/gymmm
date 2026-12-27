import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Cake, Trophy, MessageCircle, UserPlus } from 'lucide-react';
import { User, hasPendingRenewal } from '../../types/user';
import { apiClient, MembershipEntry } from '../../utils/apiClient';
import { useBrand } from '../../hooks/useBrand';
import { formatDateDMY, getPhotoUrl, getPlanLabel, handleImageError, toISTDateString } from '../../utils/helpers';
import { activeByPlan, bookCounts, buildWorklist, firstName, takenBetween, waLink } from '../../utils/dashboardWork';
import DayStrip, { type MoneyState } from './DayStrip';
import TodayWork, { type LoadState } from './TodayWork';

// Lazy load heavy chart bundle (recharts) on demand to avoid blocking main thread on boot
const RevenueTrendChart = React.lazy(() => import('./RevenueTrendChart'));
const DashboardCharts = React.lazy(() => import('./DashboardCharts'));

interface DashboardStats {
  total: number;
  paid: number;
  pending: number;
  expired: number;
  monthly: number;
  twoMonth: number;
  threeMonth: number;
  sixMonth: number;
  yearly: number;
  expiringSoon: number;
  totalRevenue: number;
}

interface DashboardSectionProps {
  users: User[];
  /** The member list: every list and count here is worked out from it. */
  usersState: LoadState;
  onRetryUsers: () => void;
  /** Only "Collected, all time" still comes from the server summary. */
  dashboardStats: DashboardStats;
  statsReady?: boolean;
  hideRevenue?: boolean;
  membershipEntries: MembershipEntry[];
  /** Load state of the payment history behind the money figures. */
  moneyState: MoneyState;
  /** True when the last background reload failed and the figures may be old. */
  moneyStale?: boolean;
  onRetryMoney?: () => void;
  /** Reloads payments quietly (every few minutes and at the start of a new day). */
  onRefreshMoney: () => void;
  onNavigateToMembers: (tabFilter?: string) => void;
  onSelectUser?: (user: User) => void;
  /** Opens the member's edit form on "Renew membership". Left out for staff who may not renew. */
  onRenewUser?: (user: User) => void;
  /** Opens the Renewals page, where renewal requests are approved. */
  onOpenRenewals?: () => void;
  /** Opens the add-member form. Left out for staff who may not add members. */
  onAddMember?: () => void;
}

/** Side heading: title, a quiet note, an optional link, then a foil rule. */
const SideHeading: React.FC<{ id: string; title: string; note?: React.ReactNode; action?: React.ReactNode }> = ({ id, title, note, action }) => (
  <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-foil/50 py-1">
    <h2 id={id} className="text-[16px] font-semibold text-slate-900">{title}</h2>
    {note && <p className="text-[13px] text-slate-500">{note}</p>}
    {action && <div className="ml-auto flex items-center gap-4">{action}</div>}
  </div>
);

const LINK = 'inline-flex min-h-11 items-center text-[13px] font-semibold text-foil underline decoration-1 underline-offset-4 hover:text-slate-900 transition-colors';
const ROW = 'flex min-h-11 w-full items-center justify-between gap-3 text-left transition-colors';
const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const MONEY_REFRESH_MS = 5 * 60_000;

/** First day of this IST month, and the same stretch of last month (day clamped to its length). */
const monthRanges = (todayYmd: string) => {
  const [y, m, d] = todayYmd.split('-').map(Number);
  const pad = (n: number) => String(n).padStart(2, '0');
  const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
  const prevLen = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  return {
    thisFrom: `${y}-${pad(m)}-01`,
    lastFrom: `${py}-${pad(pm)}-01`,
    lastTo: `${py}-${pad(pm)}-${pad(Math.min(d, prevLen))}`,
  };
};

const Problem: React.FC<{ text: string; onRetry?: () => void }> = ({ text, onRetry }) => (
  <p className="flex flex-wrap items-center gap-x-3 py-2 text-[13.5px] text-oxblood">
    {text}
    {onRetry && <button type="button" onClick={onRetry} className={LINK}>Retry</button>}
  </p>
);

const DashboardSection: React.FC<DashboardSectionProps> = ({
  users,
  usersState,
  onRetryUsers,
  dashboardStats,
  statsReady = false,
  hideRevenue = false,
  membershipEntries,
  moneyState,
  moneyStale = false,
  onRetryMoney,
  onRefreshMoney,
  onNavigateToMembers,
  onSelectUser,
  onRenewUser,
  onOpenRenewals,
  onAddMember,
}) => {
  const brand = useBrand();
  const gymName = brand.name || 'the gym';
  const [celebrations, setCelebrations] = useState<{
    birthdaysToday: Array<{ _id: string; name: string; phone?: string }>;
    workoutMilestones: Array<{ _id: string; name: string; phone?: string; totalWorkouts: number }>;
  }>({ birthdaysToday: [], workoutMilestones: [] });

  useEffect(() => {
    let cancelled = false;
    apiClient('/api/attendance/milestones')
      .then((res) => res.json())
      .then((json) => {
        if (!cancelled && json.status === 'success' && json.data) {
          setCelebrations({
            birthdaysToday: Array.isArray(json.data.birthdaysToday) ? json.data.birthdaysToday : [],
            workoutMilestones: Array.isArray(json.data.workoutMilestones) ? json.data.workoutMilestones : [],
          });
        }
      })
      .catch(() => { /* optional widget */ });
    return () => { cancelled = true; };
  }, []);

  // The IST day this screen is about. A desk screen stays open overnight: move to the new
  // day on a minute tick or when the tab comes back, and reload members and payments then.
  const [todayYmd, setTodayYmd] = useState(() => toISTDateString(new Date()));
  const dayRef = useRef(todayYmd);
  const refresh = useRef({ onRetryUsers, onRefreshMoney, hideRevenue, moneyState });
  refresh.current = { onRetryUsers, onRefreshMoney, hideRevenue, moneyState };
  useEffect(() => {
    // Back on the dashboard (it unmounts on other pages): payments may have changed meanwhile
    if (!refresh.current.hideRevenue && refresh.current.moneyState === 'loaded') refresh.current.onRefreshMoney();
    const check = () => {
      const day = toISTDateString(new Date());
      if (dayRef.current === day) return;
      dayRef.current = day;
      setTodayYmd(day);
      refresh.current.onRetryUsers();
      if (!refresh.current.hideRevenue) refresh.current.onRefreshMoney();
    };
    const dayTimer = window.setInterval(check, 60_000);
    const moneyTimer = window.setInterval(() => {
      if (!document.hidden && !refresh.current.hideRevenue) refresh.current.onRefreshMoney();
    }, MONEY_REFRESH_MS);
    const onVisible = () => { if (!document.hidden) check(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(dayTimer);
      window.clearInterval(moneyTimer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const usersReady = usersState === 'ready';
  const work = useMemo(() => buildWorklist(users, todayYmd), [users, todayYmd]);
  const books = useMemo(() => bookCounts(users, todayYmd), [users, todayYmd]);
  const plans = useMemo(() => activeByPlan(users, todayYmd), [users, todayYmd]);
  const recentJoins = useMemo(
    () => users
      // Started on or before today: a renewal booked ahead isn't a join yet
      .filter((u) => !Number.isNaN(new Date(u.startDate).getTime()) && toISTDateString(new Date(u.startDate)) <= todayYmd)
      .sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime())
      .slice(0, 5),
    [users, todayYmd],
  );
  const renewalRequests = work.toCheck.filter(hasPendingRenewal).length;
  const unpaidJoins = work.toCheck.length - renewalRequests;

  const money = useMemo(() => {
    const r = monthRanges(todayYmd);
    return {
      today: takenBetween(membershipEntries, todayYmd, todayYmd),
      thisMonth: takenBetween(membershipEntries, r.thisFrom, todayYmd),
      lastMonthSoFar: takenBetween(membershipEntries, r.lastFrom, r.lastTo),
    };
  }, [membershipEntries, todayYmd]);

  const dayDate = new Date(`${todayYmd}T12:00:00+05:30`);
  const todayLabel = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(dayDate);
  const monthName = new Intl.DateTimeFormat('en-IN', { month: 'long', timeZone: 'Asia/Kolkata' }).format(dayDate);
  const monthDiff = money.thisMonth - money.lastMonthSoFar;

  const ledger: Array<{ label: string; value: string | number; filter?: string; tone?: 'late' | 'due' }> = [
    { label: 'Members', value: books.members, filter: 'all' },
    { label: 'Active today', value: books.active },
    ...(books.frozen > 0 ? [{ label: 'Frozen', value: books.frozen }] : []),
    { label: 'Lapsed', value: books.lapsed, tone: books.lapsed > 0 ? 'late' as const : undefined },
    { label: 'Payment due', value: books.unpaid, filter: 'pending', tone: books.unpaid > 0 ? 'due' as const : undefined },
    ...(!hideRevenue && statsReady ? [{ label: 'Collected, all time', value: rupees(dashboardStats.totalRevenue ?? 0) }] : []),
  ];

  const skeleton = (label: string, rows: number) => (
    <div role="status" className="space-y-3 pt-3"><span className="sr-only">{label}</span>{Array.from({ length: rows }, (_, i) => <span key={i} aria-hidden="true" className="skeleton block h-5" />)}</div>
  );

  return (
    <div className="flex flex-col gap-8 pb-12 animate-tabFade">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-[22px] font-semibold text-slate-900">Dashboard</h1>
          <p className="label-sm text-slate-600">{todayLabel}</p>
        </div>
        {onAddMember && (
          <button type="button" onClick={onAddMember} className="btn-primary">
            <UserPlus size={16} aria-hidden="true" /> Add member
          </button>
        )}
      </header>

      <DayStrip takenToday={hideRevenue ? null : money.today} moneyState={moneyState} onRetryMoney={onRetryMoney} />

      <Suspense fallback={<div role="status" className="skeleton h-[420px] w-full"><span className="sr-only">Loading charts</span></div>}>
        <DashboardCharts users={users} usersState={usersState} onRetryUsers={onRetryUsers} membershipEntries={membershipEntries}
          moneyState={moneyState} onRetryMoney={onRetryMoney} hideRevenue={hideRevenue} todayYmd={todayYmd} />
      </Suspense>

      <div className="leaf grid gap-10 p-5 sm:p-7 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] lg:gap-12">
        <TodayWork
          work={work}
          state={usersState}
          onRetry={onRetryUsers}
          gymName={gymName}
          onSelectUser={onSelectUser}
          onRenewUser={onRenewUser}
          onOpenLapsed={() => onNavigateToMembers('expired')}
        />

        <div className="flex min-w-0 flex-col gap-9">
          {/* Payments to check */}
          <section aria-labelledby="toCheckH">
            <SideHeading id="toCheckH" title="Payments to check"
              note={usersReady ? <span className="font-mono">{work.toCheck.length}</span> : undefined}
              action={usersReady ? (
                <>
                  {unpaidJoins > 0 && <button type="button" onClick={() => onNavigateToMembers('pending')} className={LINK}>See unpaid</button>}
                  {onOpenRenewals && renewalRequests > 0 && <button type="button" onClick={onOpenRenewals} className={LINK}>Open Renewals</button>}
                </>
              ) : undefined} />
            {usersState === 'loading' ? skeleton('Loading payments to check', 2)
              : usersState === 'error' ? <Problem text="Couldn't load members." onRetry={onRetryUsers} />
              : work.toCheck.length === 0 ? (
                <p className="py-3 text-[13.5px] text-slate-500">Nothing waiting. Every payment is confirmed.</p>
              ) : (
                <ul className="divide-y divide-slate-200">
                  {work.toCheck.slice(0, 5).map((u) => (
                    <li key={u._id}>
                      <button type="button" disabled={!onSelectUser} onClick={() => onSelectUser?.(u)}
                        className={`${ROW} enabled:hover:bg-slate-100/60 disabled:cursor-default`}>
                        <span className="min-w-0 truncate text-[14px] font-semibold text-slate-900">{u.name}</span>
                        <span className="shrink-0 text-[13px] text-amber-500">
                          {hasPendingRenewal(u) ? `Renewal, ${getPlanLabel(u.pendingRenewal?.requestedPlan || u.plan)}` : 'Joined, unpaid'}
                        </span>
                      </button>
                    </li>
                  ))}
                  {work.toCheck.length > 5 && (
                    <li className="py-2.5 text-[13px] text-slate-500">and {work.toCheck.length - 5} more</li>
                  )}
                </ul>
              )}
          </section>

          {/* This month */}
          {!hideRevenue && (
            <section aria-labelledby="monthH">
              <SideHeading id="monthH" title={`${monthName} so far`} note="membership fees" />
              {moneyStale && moneyState === 'loaded' && (
                <p className="flex flex-wrap items-center gap-x-3 pt-2 text-[13px] text-amber-500">
                  Couldn't refresh payments. These figures may be out of date.
                  {onRetryMoney && <button type="button" onClick={onRetryMoney} className={LINK}>Retry</button>}
                </p>
              )}
              {moneyState === 'error' ? <Problem text="Couldn't load payments." onRetry={onRetryMoney} />
                : moneyState !== 'loaded' ? (
                  <span role="status" className="skeleton mt-3 block h-12 w-40"><span className="sr-only">Loading this month</span></span>
                ) : (
                  <div className="pt-3">
                    <p className="font-numeral text-[40px] font-medium leading-none text-slate-900">
                      <span className="mr-0.5 align-[0.35em] text-[0.5em]">₹</span>{money.thisMonth.toLocaleString('en-IN')}
                    </p>
                    <p className="mt-2 text-[13.5px] text-slate-600">
                      {money.lastMonthSoFar === 0 && money.thisMonth === 0
                        ? 'Nothing confirmed yet this month or by this date last month.'
                        : money.lastMonthSoFar === 0
                          ? 'Nothing was confirmed by this date last month.'
                          : monthDiff === 0
                            ? 'The same as by this date last month.'
                            : <><span className={`font-mono ${monthDiff > 0 ? 'text-emerald-500' : 'text-oxblood'}`}>{rupees(Math.abs(monthDiff))}</span> {monthDiff > 0 ? 'more' : 'less'} than by this date last month ({rupees(money.lastMonthSoFar)}).</>}
                    </p>
                  </div>
                )}
            </section>
          )}

          {/* On the books */}
          <section aria-labelledby="booksH">
            <SideHeading id="booksH" title="On the books" note="guests not counted"
              action={<button type="button" onClick={() => onNavigateToMembers('all')} className={LINK}>All members</button>} />
            {usersState === 'loading' ? skeleton('Loading membership', 3)
              : usersState === 'error' ? <Problem text="Couldn't load members." onRetry={onRetryUsers} />
              : (
                <>
                  <ul className="divide-y divide-slate-200">
                    {ledger.map((row) => {
                      const value = (
                        <span className={`font-mono text-[14.5px] font-semibold tabular-nums ${row.tone === 'late' ? 'text-oxblood' : row.tone === 'due' ? 'text-amber-500' : 'text-slate-900'}`}>
                          {row.value}
                        </span>
                      );
                      return (
                        <li key={row.label}>
                          {row.filter ? (
                            <button type="button" onClick={() => onNavigateToMembers(row.filter)} className={`${ROW} group hover:bg-slate-100/60`}>
                              <span className="text-[14px] text-slate-700 group-hover:text-slate-900">{row.label}</span>{value}
                            </button>
                          ) : (
                            <div className={ROW}><span className="text-[14px] text-slate-700">{row.label}</span>{value}</div>
                          )}
                        </li>
                      );
                    })}
                  </ul>

                  <div className="mt-6">
                    <h3 className="pb-1 text-[14px] font-semibold text-slate-700">Active by plan</h3>
                    {plans.plans.length === 0 ? (
                      <p className="py-2 text-[13px] text-slate-500">No active memberships yet. Plans appear here once members join.</p>
                    ) : (
                      <ul>
                        {plans.plans.map(([plan, count]) => {
                          const pct = Math.round((count / plans.total) * 100);
                          return (
                            <li key={plan}>
                              <button type="button" onClick={() => onNavigateToMembers(plan)}
                                className="grid min-h-11 w-full grid-cols-[minmax(0,6.5rem)_1fr_auto] items-center gap-3 text-left transition-colors hover:bg-slate-100/60">
                                <span className="truncate text-[13.5px] text-slate-700">{getPlanLabel(plan)}</span>
                                <span className="relative h-1.5 rounded-full bg-slate-200" aria-hidden="true">
                                  <span className="absolute inset-y-0 left-0 rounded-full bg-foil/80" style={{ width: `${pct}%` }} />
                                </span>
                                <span className="font-mono text-[13px] tabular-nums text-slate-900">
                                  {count} <span className="text-slate-500">· {pct}%</span>
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </>
              )}
          </section>

          {/* Recent joins */}
          {usersReady && recentJoins.length > 0 && (
            <section aria-labelledby="joinsH">
              <SideHeading id="joinsH" title="Recent joins" />
              <ul className="divide-y divide-slate-200">
                {recentJoins.map((u) => (
                  <li key={u._id}>
                    <button type="button" disabled={!onSelectUser} onClick={() => onSelectUser?.(u)}
                      className="grid min-h-11 w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 py-1.5 text-left transition-colors enabled:hover:bg-slate-100/60 disabled:cursor-default">
                      <img src={getPhotoUrl(u.photo)} alt="" className="h-8 w-8 rounded-[2px] object-cover" onError={handleImageError} />
                      <span className="min-w-0">
                        <span className="block truncate text-[14px] font-semibold text-slate-900">
                          {u.name}{u.isGuest && <span className="ml-2 text-xs font-medium text-slate-500">guest</span>}
                        </span>
                        <span className="block truncate text-xs text-slate-500">
                          {getPlanLabel(u.plan)}{u.paymentStatus === 'pending' && <span className="text-amber-500"> · payment due</span>}
                        </span>
                      </span>
                      <time className="font-mono text-xs text-slate-500">{formatDateDMY(u.startDate)}</time>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* For today: birthdays and milestones */}
          {(celebrations.birthdaysToday.length > 0 || celebrations.workoutMilestones.length > 0) && (
            <section aria-labelledby="forTodayH">
              <SideHeading id="forTodayH" title="For today" />
              <ul className="divide-y divide-slate-200">
                {celebrations.birthdaysToday.map((m) => {
                  const href = waLink(m.phone, `Happy birthday ${firstName(m.name)}! Wishing you strength, health and a great year ahead. – Team ${gymName}`);
                  return (
                    <li key={`bday-${m._id}`} className="flex min-h-11 items-center gap-3 py-1">
                      <Cake size={16} className="shrink-0 text-foil" aria-hidden="true" />
                      <p className="min-w-0 flex-1 text-[14px] text-slate-900">{m.name}'s birthday</p>
                      {href && (
                        <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Send ${m.name} birthday wishes on WhatsApp`}
                          className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-[13px] font-semibold text-slate-800 transition-colors hover:border-foil">
                          <MessageCircle size={14} aria-hidden="true" /> Wish
                        </a>
                      )}
                    </li>
                  );
                })}
                {celebrations.workoutMilestones.map((m) => {
                  const href = waLink(m.phone, `Congratulations ${firstName(m.name)} on ${m.totalWorkouts} workouts at ${gymName}! Keep going.`);
                  return (
                    <li key={`ms-${m._id}`} className="flex min-h-11 items-center gap-3 py-1">
                      <Trophy size={16} className="shrink-0 text-foil" aria-hidden="true" />
                      <p className="min-w-0 flex-1 text-[14px] text-slate-900">
                        {m.name} <span className="text-slate-500">reached <span className="font-mono">{m.totalWorkouts}</span> workouts</span>
                      </p>
                      {href && (
                        <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Congratulate ${m.name} on WhatsApp`}
                          className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-[13px] font-semibold text-slate-800 transition-colors hover:border-foil">
                          <MessageCircle size={14} aria-hidden="true" /> Congratulate
                        </a>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      </div>

      {/* Revenue over time */}
      {!hideRevenue && (moneyState === 'error' ? (
        <Problem text="Couldn't load payments, so the revenue chart can't be drawn." onRetry={onRetryMoney} />
      ) : moneyState !== 'loaded' ? (
        <div role="status" className="skeleton h-80 w-full"><span className="sr-only">Loading revenue</span></div>
      ) : (
        <Suspense fallback={<div role="status" className="skeleton h-80 w-full"><span className="sr-only">Loading revenue</span></div>}>
          <div className="leaf p-5 sm:p-6"><RevenueTrendChart membershipEntries={membershipEntries} /></div>
        </Suspense>
      ))}
    </div>
  );
};

export default React.memo(DashboardSection);
