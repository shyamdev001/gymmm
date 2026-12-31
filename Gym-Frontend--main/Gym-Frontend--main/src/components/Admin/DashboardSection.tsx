import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { User, hasPendingRenewal } from '../../types/user';
import { apiClient, MembershipEntry } from '../../utils/apiClient';
import { useBrand } from '../../hooks/useBrand';
import { formatDateDMY, getPlanLabel, toISTDateString } from '../../utils/helpers';
import { activeByPlan, bookCounts, buildWorklist, takenBetween } from '../../utils/dashboardWork';
import { monthlyJoins } from '../../utils/dashboardCharts';
import DayStrip, { type MoneyState } from './DayStrip';
import TodayWork, { type LoadState } from './TodayWork';
import { Avatar, CardHead, KpiCard, changeChip, inr } from './AdminPageHeader';
import { AbsentCard, CelebrationsCard, MonthCard, type Birthday, type Milestone } from './DashboardExtras';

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
  /**
   * Reloads payments quietly (every few minutes, on return to the dashboard and at the start of a
   * new day). Uses the server's short cache: it must not force a rebuild of every member's
   * history. Only an explicit Retry (onRetryMoney) forces one.
   */
  onRefreshMoney: () => void;
  onNavigateToMembers: (tabFilter?: string) => void;
  onSelectUser?: (user: User) => void;
  /** Opens the member's edit form on "Renew membership". Left out for staff who may not renew. */
  onRenewUser?: (user: User) => void;
  /** The app's reminder flow, for members without a WhatsApp number. Left out for staff who may not remind. */
  onRemindUser?: (user: User) => void;
  /** Opens the Renewals page, where renewal requests are approved. */
  onOpenRenewals?: () => void;
  /** Kept for callers: "Add member" now lives in the top line. */
  onAddMember?: () => void;
  /** The owner may set the monthly target. */
  isOwner?: boolean;
  /** Opens the full list of members who stopped coming (follow-ups or attendance). */
  onSeeAbsent?: () => void;
  /** First name for the greeting. */
  staffName?: string;
}

const MONEY_REFRESH_MS = 5 * 60_000;
const DAY_MS = 864e5;
const shiftDay = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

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

const greeting = () => {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(new Date()));
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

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
  onRemindUser,
  onOpenRenewals,
  isOwner = false,
  onSeeAbsent,
  staffName,
}) => {
  const brand = useBrand();
  const gymName = brand.name || 'the gym';
  const [celebrations, setCelebrations] = useState<{ ok: boolean; birthdaysToday: Birthday[]; workoutMilestones: Milestone[] }>({ ok: false, birthdaysToday: [], workoutMilestones: [] });

  useEffect(() => {
    let cancelled = false;
    apiClient('/api/attendance/milestones')
      .then((res) => res.json())
      .then((json) => {
        if (!cancelled && json.status === 'success' && json.data) {
          setCelebrations({
            ok: true,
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
    // An online payment just came in (staff notification stream): show it now
    const onMoney = () => { if (!refresh.current.hideRevenue) refresh.current.onRefreshMoney(); };
    window.addEventListener('gym:money-changed', onMoney);
    return () => {
      window.removeEventListener('gym:money-changed', onMoney);
      window.clearInterval(dayTimer);
      window.clearInterval(moneyTimer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // Today's check-ins come from the live card; the key figure above repeats its count
  const [arrivals, setArrivals] = useState<{ load: 'loading' | 'ready' | 'denied' | 'error'; count: number; usualNote: string | null }>({ load: 'loading', count: 0, usualNote: null });
  const onArrivals = useCallback((s: typeof arrivals) => setArrivals(s), []);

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
    const weekAgo = shiftDay(todayYmd, -7);
    return {
      today: takenBetween(membershipEntries, todayYmd, todayYmd),
      sameDayLastWeek: takenBetween(membershipEntries, weekAgo, weekAgo),
      thisMonth: takenBetween(membershipEntries, r.thisFrom, todayYmd),
      lastMonthSoFar: takenBetween(membershipEntries, r.lastFrom, r.lastTo),
    };
  }, [membershipEntries, todayYmd]);
  const joinsThisMonth = useMemo(() => (moneyState === 'loaded' ? monthlyJoins(membershipEntries, todayYmd, 1)[0]?.joins ?? 0 : 0), [membershipEntries, todayYmd, moneyState]);

  const dayDate = new Date(`${todayYmd}T12:00:00+05:30`);
  const todayLabel = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(dayDate);
  const monthName = new Intl.DateTimeFormat('en-IN', { month: 'long', timeZone: 'Asia/Kolkata' }).format(dayDate);
  const weekdayName = new Intl.DateTimeFormat('en-IN', { weekday: 'long', timeZone: 'Asia/Kolkata' }).format(dayDate);
  const endsToday = work.endingSoon.filter((w) => w.daysLeft === 0).length;
  const first = (staffName || '').trim().split(/\s+/)[0];

  const goToCalls = () => {
    const h = document.getElementById('toCallH');
    h?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    h?.focus({ preventScroll: true });
  };

  /* ── Key figures ── */
  const kpis: React.ReactNode[] = [];
  if (!hideRevenue) {
    kpis.push(
      <KpiCard key="today" label="Collected today"
        loading={moneyState === 'loading' || moneyState === 'idle'} loadingLabel="Loading money taken today"
        value={moneyState === 'loaded' ? inr(money.today) : '–'}
        delta={moneyState === 'loaded' ? changeChip(money.today, money.sameDayLastWeek, `last ${weekdayName}`) : null}
        note={moneyState === 'error' ? (
          <span className="inline-flex flex-wrap items-center gap-x-2 text-[rgb(var(--c-rose-700))]">
            Couldn't load payments.
            {onRetryMoney && <button type="button" onClick={onRetryMoney} className="st-link !text-inherit underline">Retry</button>}
          </span>
        ) : money.sameDayLastWeek > 0 ? `${inr(money.sameDayLastWeek)} last ${weekdayName}` : `Membership fees confirmed today`} />,
    );
  }
  kpis.push(
    <KpiCard key="active" label="Active members"
      loading={usersState === 'loading'} loadingLabel="Loading members"
      value={usersState === 'ready' ? books.active.toLocaleString('en-IN') : '–'}
      delta={joinsThisMonth > 0 ? { text: `+${joinsThisMonth}`, tone: 'ok', title: `${joinsThisMonth} joined in ${monthName}` } : null}
      note={usersState === 'error' ? "Couldn't load members." : `${books.members.toLocaleString('en-IN')} on the books${books.frozen ? ` · ${books.frozen} frozen` : ''}`}
      onClick={usersReady ? () => onNavigateToMembers('all') : undefined} clickLabel={usersReady ? `Active members: ${books.active}. Open members` : undefined} />,
  );
  if (arrivals.load !== 'denied') {
    kpis.push(
      <KpiCard key="in" label="Checked in today"
        loading={arrivals.load === 'loading'} loadingLabel="Loading check-ins"
        value={arrivals.load === 'ready' ? arrivals.count.toLocaleString('en-IN') : '–'}
        note={arrivals.load === 'error' ? "Couldn't load check-ins." : arrivals.usualNote || 'Updates every minute'} />,
    );
  }
  kpis.push(
    <KpiCard key="due" label="Renewals due"
      loading={usersState === 'loading'} loadingLabel="Loading renewals due"
      value={usersState === 'ready' ? work.endingSoon.length.toLocaleString('en-IN') : '–'}
      delta={endsToday > 0 ? { text: `${endsToday} today`, tone: 'warn', title: `${endsToday} ending today` } : null}
      note={usersState === 'ready' ? `${work.lapsed.length} lapsed in the last 30 days` : undefined}
      onClick={usersReady ? goToCalls : undefined} clickLabel={usersReady ? `Renewals due this week: ${work.endingSoon.length}. Go to the call list` : undefined} />,
  );
  if (kpis.length < 4) {
    kpis.push(
      <KpiCard key="check" label="Payments to check"
        loading={usersState === 'loading'} loadingLabel="Loading payments to check"
        value={usersState === 'ready' ? work.toCheck.length.toLocaleString('en-IN') : '–'}
        note={usersState === 'ready' ? `${unpaidJoins} unpaid ${unpaidJoins === 1 ? 'join' : 'joins'} · ${renewalRequests} renewal ${renewalRequests === 1 ? 'request' : 'requests'}` : undefined} />,
    );
  }

  const ledger: Array<{ label: string; value: string | number; filter?: string; tone?: 'bad' | 'warn' }> = [
    { label: 'Members', value: books.members, filter: 'all' },
    { label: 'Active today', value: books.active },
    ...(books.frozen > 0 ? [{ label: 'Frozen', value: books.frozen }] : []),
    { label: 'Lapsed', value: books.lapsed, tone: books.lapsed > 0 ? 'bad' as const : undefined },
    { label: 'Payment due', value: books.unpaid, filter: 'pending', tone: books.unpaid > 0 ? 'warn' as const : undefined },
    ...(!hideRevenue && statsReady ? [{ label: 'Collected, all time', value: inr(dashboardStats.totalRevenue ?? 0) }] : []),
  ];

  const rowsSkeleton = (label: string, rows: number) => (
    <div role="status" className="space-y-2.5 px-4 pb-4"><span className="sr-only">{label}</span>{Array.from({ length: rows }, (_, i) => <span key={i} aria-hidden="true" className="skeleton block h-5" />)}</div>
  );
  const membersProblem = (
    <div className="px-4 pb-4"><p className="st-note is-bad"><span>Couldn't load members.</span><button type="button" onClick={onRetryUsers} className="st-link">Retry</button></p></div>
  );

  return (
    <div className="flex flex-col gap-4 pb-12 sm:gap-5">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
        <div className="min-w-0">
          <h1 tabIndex={-1} className="st-page-title">{greeting()}{first ? `, ${first}` : ''}</h1>
          <p className="st-page-sub">{todayLabel} · here is {gymName} today.</p>
        </div>
      </header>

      {/* Key figures */}
      <div className={`enter-stagger grid grid-cols-2 gap-3 sm:gap-4 ${kpis.length >= 4 ? 'xl:grid-cols-4' : 'xl:grid-cols-3'}`}>{kpis}</div>

      <div className="grid items-start gap-4 sm:gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        {/* Main column: money, the call list, the books */}
        <div className="flex min-w-0 flex-col gap-4 sm:gap-5">
          {!hideRevenue && (
            <Suspense fallback={<div role="status" className="skeleton h-[360px] w-full rounded-xl"><span className="sr-only">Loading charts</span></div>}>
              <DashboardCharts part="money" users={users} usersState={usersState} onRetryUsers={onRetryUsers} membershipEntries={membershipEntries}
                moneyState={moneyState} onRetryMoney={onRetryMoney} hideRevenue={hideRevenue} todayYmd={todayYmd} />
            </Suspense>
          )}

          <TodayWork
            work={work}
            state={usersState}
            onRetry={onRetryUsers}
            gymName={gymName}
            onSelectUser={onSelectUser}
            onRenewUser={onRenewUser}
            onRemindUser={onRemindUser}
            onOpenLapsed={() => onNavigateToMembers('expired')}
          />

          <div className="grid gap-4 sm:gap-5 md:grid-cols-2">
            {/* On the books */}
            <section aria-labelledby="booksH" className="st-card overflow-hidden">
              <CardHead id="booksH" title="On the books" note="guests not counted"
                actions={<button type="button" onClick={() => onNavigateToMembers('all')} className="st-link">All members</button>} />
              {usersState === 'loading' ? rowsSkeleton('Loading membership', 4)
                : usersState === 'error' ? membersProblem
                : (
                  <>
                    <ul className="st-rows border-t border-[rgb(var(--surface-200))]">
                      {ledger.map((row) => {
                        const value = (
                          <span className={`st-num text-[14px] font-semibold ${row.tone === 'bad' ? 'text-[rgb(var(--c-rose-700))]' : row.tone === 'warn' ? 'text-[rgb(var(--c-amber-700))]' : 'text-[rgb(var(--ink))]'}`}>
                            {row.value}
                          </span>
                        );
                        const cls = 'flex min-h-10 w-full items-center justify-between gap-3 px-4 text-left';
                        return (
                          <li key={row.label}>
                            {row.filter ? (
                              <button type="button" onClick={() => onNavigateToMembers(row.filter)} className={`${cls} transition-colors hover:bg-[rgb(var(--surface-50))]`}>
                                <span className="text-[13.5px] text-[rgb(var(--surface-700))]">{row.label}</span>{value}
                              </button>
                            ) : (
                              <div className={cls}><span className="text-[13.5px] text-[rgb(var(--surface-700))]">{row.label}</span>{value}</div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                    <div className="border-t border-[rgb(var(--surface-200))] px-4 pb-3 pt-3">
                      <h3 className="pb-1 text-[12.5px] font-semibold text-[rgb(var(--surface-500))]">Active by plan</h3>
                      {plans.plans.length === 0 ? (
                        <p className="py-1 text-[13px] text-[rgb(var(--surface-500))]">No active memberships yet. Plans appear here once members join.</p>
                      ) : (
                        <ul>
                          {plans.plans.map(([plan, count], i) => {
                            const pct = Math.round((count / plans.total) * 100);
                            return (
                              <li key={plan}>
                                <button type="button" onClick={() => onNavigateToMembers(plan)}
                                  className="grid min-h-9 w-full grid-cols-[minmax(0,6.5rem)_1fr_auto] items-center gap-3 rounded-md text-left transition-colors hover:bg-[rgb(var(--surface-50))]">
                                  <span className="truncate text-[13px] text-[rgb(var(--surface-700))]">{getPlanLabel(plan)}</span>
                                  <span className="st-bar-track !h-1.5" aria-hidden="true"><span className={`st-bar-fill ${i > 0 ? 'is-quiet' : ''}`} style={{ width: `${pct}%` }} /></span>
                                  <span className="st-num text-[12.5px] text-[rgb(var(--ink))]">{count} <span className="text-[rgb(var(--surface-500))]">· {pct}%</span></span>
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
            <section aria-labelledby="joinsH" className="st-card overflow-hidden">
              <CardHead id="joinsH" title="Recent joins" />
              {usersState === 'loading' ? rowsSkeleton('Loading recent joins', 4)
                : usersState === 'error' ? membersProblem
                : recentJoins.length === 0 ? <p className="px-4 pb-4 text-[13.5px] text-[rgb(var(--surface-500))]">No one has joined yet.</p>
                : (
                  <ul className="st-rows border-t border-[rgb(var(--surface-200))]">
                    {recentJoins.map((u) => (
                      <li key={u._id}>
                        <button type="button" disabled={!onSelectUser} onClick={() => onSelectUser?.(u)}
                          className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left transition-colors enabled:hover:bg-[rgb(var(--surface-50))] disabled:cursor-default">
                          <Avatar name={u.name} photo={u.photo} />
                          <span className="min-w-0 flex-1">
                            <span className="st-who-name text-[14px]">{u.name}</span>
                            <span className="st-who-sub">
                              {u.isGuest ? 'Guest' : getPlanLabel(u.plan)}
                            </span>
                          </span>
                          {u.paymentStatus === 'pending'
                            ? <span className="chip chip-warn">Payment due</span>
                            : <time className="st-num shrink-0 text-[12.5px] text-[rgb(var(--surface-500))]">{formatDateDMY(u.startDate)}</time>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
            </section>
          </div>
        </div>

        {/* Side column: the month, who is in, what needs checking, who to nudge, who to wish */}
        <div className="flex min-w-0 flex-col gap-4 sm:gap-5">
          {!hideRevenue && (
            <MonthCard monthName={monthName} todayYmd={todayYmd} collected={money.thisMonth} lastMonthSoFar={money.lastMonthSoFar}
              moneyState={moneyState} moneyStale={moneyStale} onRetryMoney={onRetryMoney} canEditTarget={isOwner} />
          )}

          <DayStrip takenToday={null} moneyState={moneyState} onRetryMoney={onRetryMoney} onStatus={onArrivals} />

          {/* Payments to check */}
          <section aria-labelledby="toCheckH" className="st-card overflow-hidden">
            <CardHead id="toCheckH" title="Payments to check"
              note={usersReady ? <span className={`chip st-num ${work.toCheck.length ? 'chip-warn' : 'chip-mute'}`}>{work.toCheck.length}</span> : undefined}
              actions={usersReady ? (
                <>
                  {unpaidJoins > 0 && <button type="button" onClick={() => onNavigateToMembers('pending')} className="st-link">See unpaid</button>}
                  {onOpenRenewals && renewalRequests > 0 && <button type="button" onClick={onOpenRenewals} className="st-link">Open Renewals</button>}
                </>
              ) : undefined} />
            {usersState === 'loading' ? rowsSkeleton('Loading payments to check', 2)
              : usersState === 'error' ? membersProblem
              : work.toCheck.length === 0 ? (
                <p className="flex items-center gap-2 px-4 pb-4 text-[13.5px] text-[rgb(var(--surface-500))]">
                  <CheckCircle2 size={16} aria-hidden="true" className="shrink-0 text-[rgb(var(--c-emerald-600))]" />
                  Nothing waiting. Every payment is confirmed.
                </p>
              ) : (
                <ul className="st-rows border-t border-[rgb(var(--surface-200))]">
                  {work.toCheck.slice(0, 5).map((u) => (
                    <li key={u._id}>
                      <button type="button" disabled={!onSelectUser} onClick={() => onSelectUser?.(u)}
                        className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left transition-colors enabled:hover:bg-[rgb(var(--surface-50))] disabled:cursor-default">
                        <Avatar name={u.name} photo={u.photo} />
                        <span className="st-who-name min-w-0 flex-1 text-[14px]">{u.name}</span>
                        <span className="chip chip-warn shrink-0">
                          {hasPendingRenewal(u) ? `Renewal, ${getPlanLabel(u.pendingRenewal?.requestedPlan || u.plan)}` : 'Joined, unpaid'}
                        </span>
                      </button>
                    </li>
                  ))}
                  {work.toCheck.length > 5 && (
                    <li className="px-4 py-2.5 text-[13px] text-[rgb(var(--surface-500))]">and {work.toCheck.length - 5} more</li>
                  )}
                </ul>
              )}
          </section>

          <AbsentCard gymName={gymName} onSeeAll={onSeeAbsent} />

          {celebrations.ok && (
            <CelebrationsCard birthdays={celebrations.birthdaysToday} milestones={celebrations.workoutMilestones} gymName={gymName} todayYmd={todayYmd} />
          )}
        </div>
      </div>

      {/* Attendance, members and renewals over time */}
      <Suspense fallback={<div role="status" className="skeleton h-[320px] w-full rounded-xl"><span className="sr-only">Loading charts</span></div>}>
        <DashboardCharts part="insights" users={users} usersState={usersState} onRetryUsers={onRetryUsers} membershipEntries={membershipEntries}
          moneyState={moneyState} onRetryMoney={onRetryMoney} hideRevenue={hideRevenue} todayYmd={todayYmd} />
      </Suspense>

      {/* Revenue over time */}
      {!hideRevenue && (moneyState === 'error' ? (
        <p className="st-note is-bad">
          <span>Couldn't load payments, so the revenue chart can't be drawn.</span>
          {onRetryMoney && <button type="button" onClick={onRetryMoney} className="st-link">Retry</button>}
        </p>
      ) : moneyState !== 'loaded' ? (
        <div role="status" className="skeleton h-80 w-full rounded-xl"><span className="sr-only">Loading revenue</span></div>
      ) : (
        <Suspense fallback={<div role="status" className="skeleton h-80 w-full rounded-xl"><span className="sr-only">Loading revenue</span></div>}>
          <section className="st-card p-4 sm:p-5"><RevenueTrendChart membershipEntries={membershipEntries} /></section>
        </Suspense>
      ))}
    </div>
  );
};

export default React.memo(DashboardSection);
