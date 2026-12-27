import React, { useEffect, useId, useMemo, useState } from 'react';
import { MembershipEntry, Expense } from '../utils/apiClient';
import AdminPageHeader from './Admin/AdminPageHeader';
import { StoreSale, saleReceipts } from '../utils/storeApi';
import { useExpensesYear, useStoreSalesYear } from '../hooks/useAdminData';
import { numberCodec, useSessionState } from '../hooks/useSessionState';
import { getDaysLeft, revenueDate, istParts, getPlanLabel } from '../utils/helpers';

const reportMonthCodec = {
  encode: (m: number | 'all') => m,
  decode: (raw: unknown) => (raw === 'all' || (typeof raw === 'number' && raw >= 0 && raw <= 11) ? raw : undefined),
};

interface ReportsProps {
  membershipEntries: MembershipEntry[];
  users: any[];
  /** Whether the membership payment history (membershipEntries) has loaded */
  revenueState?: 'idle' | 'loading' | 'loaded' | 'error';
  onRetryRevenue?: () => void;
  /** Membership history loaded, but a later refresh failed (figures may be out of date) */
  revenueStale?: boolean;
  /** Whether the member list (users) has loaded */
  usersState?: 'loading' | 'error' | 'ready';
  onRetryUsers?: () => void;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const round2 = (n: number) => Math.round(n * 100) / 100;
const inr = (n: number) => `${n < 0 ? '−' : ''}₹${Math.abs(round2(n)).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const signed = (n: number) => (n === 0 ? '₹0' : `${n > 0 ? '+' : '−'}${inr(Math.abs(n))}`);
const H2 = 'text-[19px] font-semibold text-slate-900';

type Row = { name: string; revenue: number; membershipRevenue: number; storeRevenue: number; expenses: number; members: number };

/** Two bars per period (came in / spent) on one shared scale */
const MoneyBars: React.FC<{ rows: Row[] }> = ({ rows }) => {
  const max = Math.max(1, ...rows.map((r) => Math.max(r.revenue, r.expenses)));
  const every = rows.length > 12 ? 5 : 1;
  return (
    <div aria-hidden="true">
      <div className="flex h-44 items-end gap-[3px] border-b border-slate-300 sm:gap-1.5">
        {rows.map((r) => (
          <div key={r.name} className="flex h-full min-w-0 flex-1 items-end justify-center gap-px" title={`${r.name}: in ${inr(r.revenue)}, spent ${inr(r.expenses)}`}>
            <div className="w-1/2 max-w-[14px] bg-foil" style={{ height: `${(r.revenue / max) * 100}%` }} />
            <div className="w-1/2 max-w-[14px] bg-oxblood" style={{ height: `${(r.expenses / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <Axis rows={rows} every={every} />
    </div>
  );
};

const Axis: React.FC<{ rows: Row[]; every: number }> = ({ rows, every }) => (
  <div className="mt-1.5 flex gap-[3px] sm:gap-1.5">
    {rows.map((r, i) => (
      <span key={r.name} className="min-w-0 flex-1 text-center font-mono text-[11px] text-slate-500">
        {i % every === 0 || i === rows.length - 1 ? r.name : ''}
      </span>
    ))}
  </div>
);

/** Left over per period: up for kept, down for short */
const LeftOverBars: React.FC<{ rows: Row[] }> = ({ rows }) => {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.revenue - r.expenses)));
  return (
    <div aria-hidden="true">
      <div className="flex h-40 gap-[3px] sm:gap-1.5">
        {rows.map((r) => {
          const v = r.revenue - r.expenses;
          const h = `${(Math.abs(v) / max) * 100}%`;
          return (
            <div key={r.name} className="flex h-full min-w-0 flex-1 flex-col" title={`${r.name}: ${v < 0 ? 'short by' : 'left over'} ${inr(Math.abs(v))}`}>
              <div className="flex h-1/2 items-end justify-center border-b border-slate-300">{v > 0 && <div className="w-full max-w-[22px] bg-foil" style={{ height: h }} />}</div>
              <div className="flex h-1/2 items-start justify-center">{v < 0 && <div className="w-full max-w-[22px] bg-oxblood" style={{ height: h }} />}</div>
            </div>
          );
        })}
      </div>
      <Axis rows={rows} every={rows.length > 12 ? 5 : 1} />
    </div>
  );
};

const Reports: React.FC<ReportsProps> = ({ membershipEntries, users: allUsers, revenueState = 'loaded', onRetryRevenue, revenueStale = false, usersState = 'ready', onRetryUsers }) => {
  const uid = useId();
  // getAllUsers appends walk-in supplement buyers (isGuest): they are not gym members
  const users = useMemo(() => (allUsers || []).filter((u) => !u?.isGuest), [allUsers]);
  const [selectedMonth, setSelectedMonth] = useSessionState<number | 'all'>('reports.month', 'all', reportMonthCodec);
  const [selectedYear, setSelectedYear] = useSessionState<number>('reports.year', () => new Date().getFullYear(), numberCodec);

  const curExpensesQ = useExpensesYear(selectedYear);
  // 'revenue' view carries each sale's payments, so partial payments are dated correctly
  const curSalesQ = useStoreSalesYear(selectedYear, { view: 'revenue' });
  const prevExpensesQ = useExpensesYear(selectedYear - 1);
  const prevSalesQ = useStoreSalesYear(selectedYear - 1, { view: 'revenue' });

  // Data counts only when it is this year's real answer (not a previous year's placeholder)
  const got = <T,>(q: { data?: T; isPlaceholderData: boolean }) => (q.isPlaceholderData ? undefined : q.data);
  const curExp = got(curExpensesQ), curSales = got(curSalesQ), prevExp = got(prevExpensesQ), prevSales = got(prevSalesQ);
  const failedQ = (q: { isError: boolean }, d: unknown) => q.isError && d === undefined;

  const memKnown = revenueState === 'loaded';
  const memFailed = revenueState === 'error';
  const incomeKnown = memKnown && curSales !== undefined;
  const incomeFailed = memFailed || failedQ(curSalesQ, curSales);
  const spentKnown = curExp !== undefined;
  const spentFailed = failedQ(curExpensesQ, curExp);
  const periodKnown = incomeKnown && spentKnown;
  const usersKnown = usersState === 'ready';
  const usersFailed = usersState === 'error';

  const expenses = useMemo<Expense[]>(() => [...(prevExp ?? []), ...(curExp ?? [])], [prevExp, curExp]);
  // A sale ordered last year but paid this year is returned by both year queries: dedupe
  const storeSales = useMemo<StoreSale[]>(() => {
    const byId = new Map<string, StoreSale>();
    for (const sale of [...(prevSales ?? []), ...(curSales ?? [])]) byId.set(sale._id, sale);
    return [...byId.values()];
  }, [prevSales, curSales]);
  const storeReceipts = useMemo(() => storeSales.flatMap(saleReceipts), [storeSales]);

  const years = useMemo(() => {
    const now = istParts(new Date()).year;
    const list = Array.from({ length: now - 2015 + 1 }, (_, i) => now - i);
    return (list.includes(selectedYear) ? list : [...list, selectedYear]).sort((a, b) => b - a);
  }, [selectedYear]);

  const periodName = selectedMonth === 'all' ? String(selectedYear) : `${MONTHS[selectedMonth]} ${selectedYear}`;
  const unit = selectedMonth === 'all' ? 'month' : 'day';

  // Per period (months of the year, or days of the month), dated in IST
  const chartData = useMemo<Row[]>(() => {
    const data: Record<string, Omit<Row, 'name'>> = {};
    const blank = () => ({ revenue: 0, membershipRevenue: 0, storeRevenue: 0, expenses: 0, members: 0 });
    const keyFor = (date: Date | string): string | null => {
      const p = istParts(date);
      if (p.year !== selectedYear) return null;
      if (selectedMonth === 'all') return MONTHS[p.month]?.slice(0, 3) ?? null;
      return p.month === selectedMonth ? String(p.day) : null;
    };
    if (selectedMonth === 'all') MONTHS.forEach((m) => { data[m.slice(0, 3)] = blank(); });
    else for (let d = 1; d <= new Date(selectedYear, selectedMonth + 1, 0).getDate(); d++) data[String(d)] = blank();

    const add = (date: Date | string, type: 'mem' | 'store' | 'exp' | 'user', amount = 0) => {
      const k = keyFor(date);
      if (!k || !data[k]) return;
      if (type === 'mem') { data[k].membershipRevenue += amount; data[k].revenue += amount; }
      else if (type === 'store') { data[k].storeRevenue += amount; data[k].revenue += amount; }
      else if (type === 'exp') data[k].expenses += amount;
      else data[k].members += 1;
    };
    membershipEntries.forEach((e) => e.paymentStatus === 'confirmed' && add(revenueDate(e), 'mem', e.amount || 0));
    storeReceipts.forEach((r) => add(r.date, 'store', r.amount));
    expenses.forEach((e) => add(e.date, 'exp', e.amount || 0));
    users.forEach((u) => add(u.createdAt || u.startDate, 'user'));
    return Object.entries(data).map(([name, v]) => ({ name, ...v }));
  }, [membershipEntries, expenses, storeReceipts, users, selectedYear, selectedMonth]);

  const totals = useMemo(() => {
    const sum = (k: keyof Omit<Row, 'name'>) => round2(chartData.reduce((s, d) => s + d[k], 0));
    const expenseCount = expenses.filter((e) => {
      const p = istParts(e.date);
      return p.year === selectedYear && (selectedMonth === 'all' || p.month === selectedMonth);
    }).length;
    return {
      revenue: sum('revenue'), membership: sum('membershipRevenue'), store: sum('storeRevenue'),
      expenses: sum('expenses'), joined: sum('members'), expenseCount,
      activeNow: users.filter((u) => u.paymentStatus === 'confirmed' && getDaysLeft(u.endDate) >= 0).length,
    };
  }, [chartData, expenses, users, selectedYear, selectedMonth]);
  const left = round2(totals.revenue - totals.expenses);

  const plans = useMemo(() => {
    const counts: Record<string, number> = {};
    membershipEntries.forEach((e) => {
      if (e.paymentStatus !== 'confirmed') return;
      const p = istParts(revenueDate(e));
      if (p.year !== selectedYear || (selectedMonth !== 'all' && p.month !== selectedMonth)) return;
      // Group by the display label so "1month", "1 Month", " 1month " are one row
      const key = typeof e.plan === 'string' && e.plan.trim() ? getPlanLabel(e.plan.trim()) : '';
      if (key) counts[key] = (counts[key] || 0) + 1;
    });
    const list = Object.entries(counts).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
    return { list, total: list.reduce((s, p) => s + p.value, 0) };
  }, [membershipEntries, selectedYear, selectedMonth]);

  const year = (y: number) => {
    const mem = membershipEntries.filter((e) => e.paymentStatus === 'confirmed' && istParts(revenueDate(e)).year === y).reduce((s, e) => s + (e.amount || 0), 0);
    const store = storeReceipts.filter((r) => istParts(r.date).year === y).reduce((s, r) => s + r.amount, 0);
    const exp = expenses.filter((e) => istParts(e.date).year === y).reduce((s, e) => s + (e.amount || 0), 0);
    return { revenue: round2(mem + store), expenses: round2(exp), left: round2(mem + store - exp) };
  };
  const thisYear = year(selectedYear);
  const lastYear = year(selectedYear - 1);
  // Each row of the year table needs only its own data
  const rowState = (k: 'revenue' | 'expenses' | 'left', y: 'cur' | 'prev') => {
    const sales = y === 'cur' ? curSales : prevSales, exp = y === 'cur' ? curExp : prevExp;
    const salesQ = y === 'cur' ? curSalesQ : prevSalesQ, expQ = y === 'cur' ? curExpensesQ : prevExpensesQ;
    const inKnown = memKnown && sales !== undefined, inFailed = memFailed || failedQ(salesQ, sales);
    const outKnown = exp !== undefined, outFailed = failedQ(expQ, exp);
    if (k === 'revenue') return { known: inKnown, failed: inFailed };
    if (k === 'expenses') return { known: outKnown, failed: outFailed };
    return { known: inKnown && outKnown, failed: inFailed || outFailed };
  };

  const best = periodKnown ? [...chartData].sort((a, b) => b.revenue - a.revenue)[0] : undefined;

  // What failed, in plain words (one alert, one retry)
  const failures = [
    memFailed && 'membership payments',
    usersFailed && 'the member list',
    (failedQ(curSalesQ, curSales) || failedQ(prevSalesQ, prevSales)) && 'store sales',
    (failedQ(curExpensesQ, curExp) || failedQ(prevExpensesQ, prevExp)) && 'expenses',
  ].filter(Boolean) as string[];
  // While retrying, keep the message (and its focused button) in place
  const [retrying, setRetrying] = useState<string[] | null>(null);
  const anyLoading = revenueState === 'loading' || usersState === 'loading' || [curExpensesQ, curSalesQ, prevExpensesQ, prevSalesQ].some((q) => q.isFetching);
  useEffect(() => { if (retrying && !anyLoading) setRetrying(null); }, [retrying, anyLoading]);
  const shownFailures = failures.length ? failures : retrying && anyLoading ? retrying : [];
  const isRetrying = !!retrying && anyLoading;
  const staleBackground = !failures.length && (revenueStale || [curExpensesQ, curSalesQ, prevExpensesQ, prevSalesQ].some((q) => q.isError && q.data !== undefined));
  const retry = () => {
    if (isRetrying) return;
    setRetrying(failures.length ? failures : ['the latest figures']);
    if (memFailed || revenueStale) onRetryRevenue?.();
    if (usersFailed) onRetryUsers?.();
    [curExpensesQ, curSalesQ, prevExpensesQ, prevSalesQ].forEach((q) => { if (q.isError) q.refetch(); });
  };

  const money = (v: number, known: boolean, failed: boolean) => (known ? inr(v) : failed ? '—' : 'Working it out…');

  const handleExport = () => {
    if (!periodKnown || !usersKnown) return;
    const cell = (val: string | number) => {
      let s = String(val);
      if (typeof val === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; // no spreadsheet formulas (numbers stay numbers)
      return `"${s.replace(/"/g, '""')}"`;
    };
    const head = [selectedMonth === 'all' ? 'Month' : 'Day', 'Memberships', 'Store', 'Came in', 'Spent', 'Left over', 'New members'];
    const rows = chartData.map((d) => [d.name, round2(d.membershipRevenue), round2(d.storeRevenue), round2(d.revenue), round2(d.expenses), round2(d.revenue - d.expenses), d.members].map(cell));
    const csv = '\uFEFF' + [head.map(cell).join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `Report_${selectedYear}_${selectedMonth === 'all' ? 'Full_year' : MONTHS[selectedMonth]}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const SELECT = 'input-field min-h-11 w-auto py-2 pr-9 text-[14px]';

  return (
    <div className="animate-tabFade space-y-10 pb-16">
      <AdminPageHeader
        title="Reports"
        subtitle="What came in, what went out, and how it compares with last year."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={`${uid}-y`} className="sr-only">Year</label>
            <select id={`${uid}-y`} value={selectedYear} onChange={(e) => setSelectedYear(Number(e.target.value))} className={SELECT}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <label htmlFor={`${uid}-m`} className="sr-only">Period</label>
            <select id={`${uid}-m`} value={selectedMonth} onChange={(e) => setSelectedMonth(e.target.value === 'all' ? 'all' : Number(e.target.value))} className={SELECT}>
              <option value="all">Whole year</option>
              {MONTHS.map((m, i) => <option key={m} value={i}>{m}</option>)}
            </select>
            <button type="button" onClick={handleExport} aria-disabled={!periodKnown || !usersKnown} className="btn-outline min-h-11 px-4 aria-disabled:opacity-50">Download CSV</button>
          </div>
        }
      />

      {shownFailures.length > 0 && (
        <div role="alert" className="space-y-3 border-l-2 border-oxblood pl-4">
          <p className="text-[14px] text-slate-800">Couldn’t load {shownFailures.join(' and ')}. Figures that depend on them are left blank rather than shown as ₹0.</p>
          <button type="button" onClick={retry} aria-disabled={isRetrying} className="btn-outline min-h-11 px-4 aria-disabled:opacity-60">{isRetrying ? 'Trying again…' : 'Try again'}</button>
        </div>
      )}
      {staleBackground && (
        <p className="text-[13.5px] text-slate-500">
          Couldn’t check for the latest figures, so some may be out of date.{' '}
          <button type="button" onClick={retry} className="inline-flex min-h-11 items-center font-semibold text-foil underline underline-offset-4">{isRetrying ? 'Trying again…' : 'Try again'}</button>
        </p>
      )}

      <section aria-label={`Totals for ${periodName}`} className="space-y-4">
        <dl className="grid grid-cols-1 border-y border-foil/50 sm:grid-cols-2 xl:grid-cols-4 [&>div]:border-foil/30 [&>div]:py-4 [&>div:nth-child(n+2)]:border-t sm:[&>div:nth-child(2)]:border-t-0 sm:[&>div:nth-child(even)]:border-l sm:[&>div:nth-child(even)]:pl-5 xl:[&>div:nth-child(n+2)]:border-l xl:[&>div:nth-child(n+2)]:border-t-0 xl:[&>div:nth-child(n+2)]:pl-5">
          <div>
            <dt className="text-[13.5px] text-slate-500">Came in</dt>
            <dd className="font-mono text-[26px] font-semibold text-slate-900">{money(totals.revenue, incomeKnown, incomeFailed)}</dd>
            {incomeKnown && <dd className="text-[13px] text-slate-500">Memberships {inr(totals.membership)} · Store {inr(totals.store)}</dd>}
          </div>
          <div>
            <dt className="text-[13.5px] text-slate-500">Spent</dt>
            <dd className="font-mono text-[26px] font-semibold text-slate-900">{money(totals.expenses, spentKnown, spentFailed)}</dd>
            {spentKnown && <dd className="text-[13px] text-slate-500">{totals.expenseCount} {totals.expenseCount === 1 ? 'expense' : 'expenses'}</dd>}
          </div>
          <div>
            <dt className="text-[13.5px] text-slate-500">{periodKnown && left < 0 ? 'Short by' : 'Left over'}</dt>
            <dd className={`font-mono text-[26px] font-semibold ${periodKnown && left < 0 ? 'text-oxblood' : 'text-slate-900'}`}>
              {money(Math.abs(left), periodKnown, incomeFailed || spentFailed)}
            </dd>
            {periodKnown && totals.revenue > 0 && <dd className="text-[13px] text-slate-500">{left >= 0 ? `Kept ₹${Math.round((left / totals.revenue) * 100)} of every ₹100` : 'Spent more than came in'}</dd>}
          </div>
          <div>
            <dt className="text-[13.5px] text-slate-500">Members right now</dt>
            <dd className="font-mono text-[26px] font-semibold text-slate-900">{usersKnown ? totals.activeNow : usersFailed ? '—' : 'Working it out…'}</dd>
            {usersKnown && <dd className="text-[13px] text-slate-500">{totals.joined} joined in {periodName}</dd>}
          </div>
        </dl>
        {best && best.revenue > 0 && (
          <p className="text-[14px] text-slate-600">
            Best {unit}: <span className="text-slate-900">{selectedMonth === 'all' ? MONTHS[MONTHS.findIndex((m) => m.startsWith(best.name))] : `${best.name} ${MONTHS[selectedMonth]}`}</span>, with {inr(best.revenue)} coming in.
          </p>
        )}
      </section>

      <section aria-labelledby={`${uid}-flow`} className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id={`${uid}-flow`} className={H2}>Money in and out, {unit} by {unit}</h2>
          <p className="flex items-center gap-4 text-[13px] text-slate-500">
            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 bg-foil" aria-hidden="true" />Came in</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 bg-oxblood" aria-hidden="true" />Spent</span>
          </p>
        </div>
        {periodKnown ? (
          <>
            <MoneyBars rows={chartData} />
            <details className="group">
              <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-foil underline decoration-1 underline-offset-4 hover:text-slate-900">See the numbers</summary>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[28rem] text-[14px]">
                  <caption className="sr-only">Money in and out for {periodName}</caption>
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-[13px] text-slate-500">
                      <th scope="col" className="py-2 font-normal">{selectedMonth === 'all' ? 'Month' : 'Day'}</th>
                      <th scope="col" className="py-2 text-right font-normal">Came in</th>
                      <th scope="col" className="py-2 text-right font-normal">Spent</th>
                      <th scope="col" className="py-2 text-right font-normal">Left over</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 font-mono">
                    {chartData.filter((d) => d.revenue || d.expenses).map((d) => (
                      <tr key={d.name}>
                        <th scope="row" className="py-2 text-left font-sans font-normal text-slate-800">{selectedMonth === 'all' ? d.name : `${d.name} ${MONTHS[selectedMonth].slice(0, 3)}`}</th>
                        <td className="py-2 text-right text-slate-900">{inr(d.revenue)}</td>
                        <td className="py-2 text-right text-slate-900">{inr(d.expenses)}</td>
                        <td className={`py-2 text-right ${d.revenue - d.expenses < 0 ? 'text-oxblood' : 'text-slate-900'}`}>{signed(round2(d.revenue - d.expenses))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {chartData.every((d) => !d.revenue && !d.expenses) && <p className="py-2 text-[14px] text-slate-500">Nothing came in or went out in {periodName}.</p>}
              </div>
            </details>
          </>
        ) : incomeFailed || spentFailed ? (
          <p className="text-[14px] text-slate-500">Shown once everything has loaded.</p>
        ) : (
          <div role="status"><span className="sr-only">Loading…</span><div className="skeleton h-44 w-full" aria-hidden="true" /></div>
        )}
      </section>

      <div className="grid gap-10 lg:grid-cols-2">
        <section aria-labelledby={`${uid}-plans`} className="space-y-4">
          <h2 id={`${uid}-plans`} className={H2}>Plans bought</h2>
          {!memKnown ? (
            <p className="text-[14px] text-slate-500">{memFailed ? 'Shown once membership payments load.' : 'Working it out…'}</p>
          ) : plans.list.length === 0 ? (
            <p className="text-[14px] text-slate-500">No membership payments in {periodName}.</p>
          ) : (
            <ul className="space-y-3">
              {plans.list.map((p) => {
                const pct = Math.round((p.value / plans.total) * 100);
                return (
                  <li key={p.name}>
                    <div className="flex items-baseline justify-between text-[14px]">
                      <span className="text-slate-800">{p.name}</span>
                      <span className="font-mono text-slate-900">{p.value} <span className="text-slate-500">· {pct}%</span></span>
                    </div>
                    <div className="mt-1 h-1.5 bg-slate-200" aria-hidden="true"><div className="h-full bg-foil" style={{ width: `${pct}%` }} /></div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-labelledby={`${uid}-join`} className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id={`${uid}-join`} className={H2}>New members</h2>
            {usersKnown && <p className="text-[13px] text-slate-500">{totals.joined} joined in {periodName}</p>}
          </div>
          {!usersKnown ? (
            <p className="text-[14px] text-slate-500">{usersFailed ? 'Shown once the member list loads.' : 'Working it out…'}</p>
          ) : totals.joined === 0 ? (
            <p className="text-[14px] text-slate-500">Nobody joined in {periodName}.</p>
          ) : (
            <>
              <ul className="sr-only">
                {chartData.filter((d) => d.members > 0).map((d) => (
                  <li key={d.name}>{selectedMonth === 'all' ? d.name : `${d.name} ${MONTHS[selectedMonth]}`}: {d.members} joined</li>
                ))}
              </ul>
              <div aria-hidden="true">
                {chartData.length <= 12 && (
                  <div className="flex gap-[3px] sm:gap-1.5">
                    {chartData.map((d) => <span key={d.name} className="min-w-0 flex-1 text-center font-mono text-[11px] text-slate-500">{d.members > 0 ? d.members : ''}</span>)}
                  </div>
                )}
                <div className="flex h-32 items-end gap-[3px] border-b border-slate-300 sm:gap-1.5">
                  {chartData.map((d) => {
                    const max = Math.max(1, ...chartData.map((x) => x.members));
                    return (
                      <div key={d.name} className="flex h-full min-w-0 flex-1 items-end justify-center" title={`${d.name}: ${d.members}`}>
                        <div className="w-full max-w-[22px] bg-slate-400" style={{ height: `${(d.members / max) * 100}%` }} />
                      </div>
                    );
                  })}
                </div>
                <Axis rows={chartData} every={chartData.length > 12 ? 5 : 1} />
              </div>
            </>
          )}
        </section>
      </div>

      <section aria-labelledby={`${uid}-left`} className="space-y-4">
        <h2 id={`${uid}-left`} className={H2}>Left over, {unit} by {unit}</h2>
        {periodKnown ? <LeftOverBars rows={chartData} /> : <p className="text-[14px] text-slate-500">{incomeFailed || spentFailed ? 'Shown once everything has loaded.' : 'Working it out…'}</p>}
      </section>

      <section aria-labelledby={`${uid}-yoy`} className="space-y-4">
        <h2 id={`${uid}-yoy`} className={H2}>{selectedYear} against {selectedYear - 1}</h2>
        <div className="overflow-x-auto">
          <table aria-labelledby={`${uid}-yoy`} className="w-full min-w-[26rem] text-[14px]">
            <thead>
              <tr className="border-b border-foil/50 text-left text-[13px] text-slate-500">
                <th scope="col" className="py-2 font-normal"><span className="sr-only">Figure</span></th>
                <th scope="col" className="py-2 text-right font-normal">{selectedYear}</th>
                <th scope="col" className="py-2 text-right font-normal">{selectedYear - 1}</th>
                <th scope="col" className="py-2 text-right font-normal">Change</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 font-mono">
              {([['Came in', 'revenue'], ['Spent', 'expenses'], ['Left over', 'left']] as const).map(([label, k]) => {
                const a = thisYear[k], b = lastYear[k];
                const cur = rowState(k, 'cur'), prev = rowState(k, 'prev');
                const cell = (v: number, known: boolean, failed: boolean) => (known ? inr(v) : failed ? 'Couldn’t load' : 'Working it out…');
                return (
                  <tr key={k}>
                    <th scope="row" className="py-2.5 text-left font-sans font-normal text-slate-800">{label}</th>
                    <td className={`py-2.5 text-right ${a < 0 && cur.known ? 'text-oxblood' : 'text-slate-900'}`}>{cell(a, cur.known, cur.failed)}</td>
                    <td className="py-2.5 text-right text-slate-900">{cell(b, prev.known, prev.failed)}</td>
                    <td className="py-2.5 text-right text-slate-500">{cur.known && prev.known ? signed(round2(a - b)) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};

export default Reports;
