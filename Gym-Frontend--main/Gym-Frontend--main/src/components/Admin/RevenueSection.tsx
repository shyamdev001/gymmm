import React, { useMemo } from 'react';
import { MembershipEntry } from '../../utils/apiClient';
import { revenueDate, istParts, todayIST } from '../../utils/helpers';

interface RevenueSectionProps {
  membershipEntries: MembershipEntry[];
  selectedMonth: number;
  selectedYear: number;
  onMonthChange: (month: number) => void;
  onYearChange: (year: number) => void;
  currentYear: number;
  /** State of the payment history load: totals are unknown, not ₹0, until it has loaded */
  loadState?: 'idle' | 'loading' | 'loaded' | 'error';
  onRetry?: () => void;
}

type Mode = 'cash' | 'online' | 'other';
type Bucket = { cash: number; online: number; other: number; total: number; count: number };

const empty = (): Bucket => ({ cash: 0, online: 0, other: 0, total: 0, count: 0 });
const MONTHS = Array.from({ length: 12 }, (_, i) =>
  new Date(2000, i, 1).toLocaleString('en-IN', { month: 'long' })
);
const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

const modeOf = (m?: string): Mode => {
  const v = (m || '').toLowerCase();
  if (v === 'cash') return 'cash';
  if (v === 'online') return 'online';
  // The schema only allows cash/online; anything else still counts, on its own line, so the split adds up
  return 'other';
};

/** A bar on a pale track: full brand for the month in view or the best month, a quieter brand for the rest. */
const Hatch: React.FC<{ pct: number; strong?: boolean }> = ({ pct, strong }) => (
  <span className="st-bar-track" aria-hidden="true">
    <span className={`st-bar-fill ${strong ? '' : 'is-quiet'}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
  </span>
);


const RevenueSection: React.FC<RevenueSectionProps> = ({
  membershipEntries,
  selectedMonth,
  selectedYear,
  onMonthChange,
  onYearChange,
  currentYear,
  loadState = 'loaded',
  onRetry,
}) => {
  const [ty, tm, td] = todayIST().split('-').map(Number);
  const comparingPartMonth = selectedYear === ty && selectedMonth === tm - 1;
  // One pass: twelve monthly buckets for the selected year, plus the same month last year, in the IST calendar
  const { months, lastYearSameMonth } = useMemo(() => {
    const out = Array.from({ length: 12 }, empty);
    let prev = 0;
    for (const e of membershipEntries) {
      if (e.paymentStatus !== 'confirmed') continue;
      const p = istParts(revenueDate(e));
      if (Number.isNaN(p.month)) continue;
      const amt = e.amount || 0;
      // Running month: compare with the same days of last year's month, not the whole of it
      if (p.year === selectedYear - 1 && p.month === selectedMonth && (!comparingPartMonth || p.day <= td)) prev += amt;
      if (p.year !== selectedYear) continue;
      const b = out[p.month];
      b[modeOf(e.paymentMode)] += amt;
      b.total += amt;
      b.count += 1;
    }
    return { months: out, lastYearSameMonth: prev };
  }, [membershipEntries, selectedYear, selectedMonth, comparingPartMonth, td]);

  const year = useMemo(
    () =>
      months.reduce<Bucket>((acc, m) => ({
        cash: acc.cash + m.cash,
        online: acc.online + m.online,
        other: acc.other + m.other,
        total: acc.total + m.total,
        count: acc.count + m.count,
      }), empty()),
    [months]
  );

  const month = months[selectedMonth] ?? empty();
  const monthName = MONTHS[selectedMonth];

  // Months that haven't happened yet print as blanks, not as ₹0
  const isFuture = (i: number) => selectedYear > ty || (selectedYear === ty && i > tm - 1);
  const monthIsFuture = isFuture(selectedMonth) && month.count === 0;
  const isCurrentMonth = (i: number) => selectedYear === ty && i === tm - 1;

  const best = months.reduce((bi, m, i) => (m.total > months[bi].total ? i : bi), 0);
  const peak = months[best].total;

  const change = !monthIsFuture && lastYearSameMonth > 0 ? Math.round(((month.total - lastYearSameMonth) / lastYearSameMonth) * 100) : null;

  const splitRows: Array<{ label: string; m: number; y: number }> = [
    { label: 'Cash', m: month.cash, y: year.cash },
    { label: 'Online', m: month.online, y: year.online },
    ...(year.other > 0 ? [{ label: 'Other', m: month.other, y: year.other }] : []),
  ];

  const selectCls = 'st-select !h-10 !text-[14px]';
  const ink = 'text-[rgb(var(--ink))]';
  const quiet = 'text-[rgb(var(--surface-500))]';

  return (
    <div className="space-y-5 pb-12">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="st-page-title">Revenue</h1>
          <p className="st-page-sub">Confirmed membership payments, by the date they were paid (India time)</p>
        </div>
        <div className="flex items-center gap-2">
          <label>
            <span className="sr-only">Month</span>
            <select value={selectedMonth} onChange={(e) => onMonthChange(parseInt(e.target.value, 10))} className={selectCls}>
              {MONTHS.map((name, i) => (
                <option key={name} value={i}>{name}</option>
              ))}
            </select>
          </label>
          <label>
            <span className="sr-only">Year</span>
            <select value={selectedYear} onChange={(e) => onYearChange(parseInt(e.target.value, 10))} className={`${selectCls} st-num`}>
              {Array.from({ length: 6 }, (_, i) => currentYear - 5 + i).map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </label>
        </div>
      </header>

      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {loadState === 'loaded' ? `${monthName} ${selectedYear}: ${monthIsFuture ? 'not started yet' : `${rupees(month.total)} from ${month.count} payments`}` : ''}
      </p>

      {/* The figure, and how it was paid */}
      {loadState === 'error' && membershipEntries.length === 0 ? (
        <div className="st-card empty">
          <b>Payment history didn’t load, so these totals can’t be shown.</b>
          {onRetry && (
            <button type="button" onClick={onRetry} className="st-act mt-2">
              Try again
            </button>
          )}
        </div>
      ) : loadState !== 'loaded' && membershipEntries.length === 0 ? (
        <div role="status" className="st-card space-y-4 p-5">
          <span className="sr-only">Loading payment history</span>
          <span aria-hidden="true" className="skeleton block h-12 w-64 max-w-full" />
          {[0, 1, 2, 3].map((i) => <span key={i} aria-hidden="true" className="skeleton block h-9" />)}
        </div>
      ) : (<>
      <section aria-labelledby="monthH" className="st-card grid overflow-hidden lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <div className="p-5 lg:border-r lg:border-[rgb(var(--surface-200))]">
          <h2 id="monthH" className="text-[14px] font-medium text-[rgb(var(--surface-500))]">
            {monthName} {selectedYear}{isCurrentMonth(selectedMonth) ? ', so far' : ''}
          </h2>
          <p className={`st-num mt-1.5 break-words text-[clamp(34px,4vw,44px)] font-bold leading-tight tracking-tight ${ink}`}>
            {monthIsFuture ? <span className={quiet}>–</span> : rupees(month.total)}
          </p>
          <p className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13.5px] text-[rgb(var(--surface-600))]">
            {monthIsFuture ? 'This month hasn’t started yet.' : <span><span className="st-num">{month.count}</span> {month.count === 1 ? 'payment' : 'payments'}</span>}
            {change !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span className={`chip ${change < 0 ? 'chip-bad' : change > 0 ? 'chip-ok' : 'chip-mute'}`}>
                  {change > 0 ? '+' : ''}{change}%
                </span>
                <span>
                  on {comparingPartMonth ? `1–${td} ` : ''}{monthName} {selectedYear - 1} (<span className="st-num">{rupees(lastYearSameMonth)}</span>)
                </span>
              </>
            )}
          </p>
          <p className="mt-5 border-t border-[rgb(var(--surface-200))] pt-4 text-[13.5px] text-[rgb(var(--surface-500))]">
            {selectedYear} to date <span className={`st-num ml-1 text-[15px] font-semibold ${ink}`}>{rupees(year.total)}</span>
            <span> · <span className="st-num">{year.count}</span> {year.count === 1 ? 'payment' : 'payments'}</span>
          </p>
        </div>

        <div className="st-scroll-x border-t border-[rgb(var(--surface-200))] lg:border-t-0">
          <table className="st-table sm:min-w-[22rem]">
            <caption className="sr-only">How payments were made, in {monthName} and across {selectedYear}</caption>
            <thead>
              <tr>
                <th scope="col">Paid by</th>
                <th scope="col" className="r">{monthName}</th>
                <th scope="col" className="hidden w-[30%] sm:table-cell"><span className="sr-only">Share of {monthName}</span></th>
                <th scope="col" className="r">{selectedYear}</th>
              </tr>
            </thead>
            <tbody>
              {splitRows.map((r) => {
                const pct = share(r.m, month.total);
                return (
                  <tr key={r.label}>
                    <th scope="row" className="text-left">{r.label}</th>
                    <td className="money">
                      {rupees(r.m)}
                      {/* phones: the share bar column is hidden, so the share sits under the amount */}
                      <span className="block text-[12px] font-normal text-[rgb(var(--surface-500))] sm:hidden">{month.total > 0 ? `${pct}%` : '–'}</span>
                    </td>
                    <td className="hidden sm:table-cell">
                      <div className="flex items-center gap-2">
                        <span className="flex-1"><Hatch pct={pct} strong /></span>
                        <span className="st-num w-12 text-right text-[12.5px] text-[rgb(var(--surface-500))]">{month.total > 0 ? `${pct}%` : '–'}</span>
                      </div>
                    </td>
                    <td className="money">
                      {rupees(r.y)}
                      <span className="block text-[12px] font-normal text-[rgb(var(--surface-500))]">{year.total > 0 ? `${share(r.y, year.total)}%` : '–'}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* The year, month by month */}
      <section aria-labelledby="yearH" className="st-card overflow-hidden">
        <div className="st-card-head">
          <h2 id="yearH" className="st-card-title">{selectedYear}, month by month</h2>
          {peak > 0 && (
            <p className="st-card-note ml-auto">
              Best month <span className={`font-medium ${ink}`}>{MONTHS[best]}</span> · <span className="st-num">{rupees(peak)}</span>
            </p>
          )}
        </div>

        {year.count === 0 ? (
          <div className="empty"><b>No confirmed payments in {selectedYear}.</b></div>
        ) : (
          <div className="st-scroll-x">
            <table className="st-table sm:min-w-[34rem]">
              <caption className="sr-only">Takings for each month of {selectedYear}. Choose a month to see it above.</caption>
              <thead>
                <tr>
                  <th scope="col">Month</th>
                  <th scope="col" className="hidden w-[34%] sm:table-cell"><span className="sr-only">Compared with the best month</span></th>
                  <th scope="col" className="r hidden sm:table-cell">Cash</th>
                  <th scope="col" className="r hidden sm:table-cell">{year.other > 0 ? 'Online/other' : 'Online'}</th>
                  <th scope="col" className="r">Total</th>
                </tr>
              </thead>
              <tbody>
                {months.map((m, i) => {
                  const future = isFuture(i) && m.count === 0;
                  const selected = i === selectedMonth;
                  // Zero months stay legible but step back, so the months with takings carry the eye
                  const amt = (n: number) => (n === 0 ? `${quiet} !font-normal` : '');
                  return (
                    <tr key={MONTHS[i]} className={selected ? 'is-selected' : ''}>
                      <th scope="row" className="!py-0 text-left">
                        <button
                          type="button"
                          onClick={() => onMonthChange(i)}
                          aria-current={selected ? 'true' : undefined}
                          className={`flex min-h-11 w-full items-center gap-2 text-left ${
                            selected ? `font-semibold ${ink}` : 'font-medium text-[rgb(var(--surface-700))] hover:text-brand-700'
                          }`}
                        >
                          {MONTHS[i]}
                          {isCurrentMonth(i) && <span className="chip chip-info">so far</span>}
                        </button>
                      </th>
                      <td className="hidden sm:table-cell">{!future && <Hatch pct={peak > 0 ? (m.total / peak) * 100 : 0} strong={(i === best && peak > 0) || selected} />}</td>
                      <td className={`money hidden !font-medium sm:table-cell ${amt(m.cash)}`}>{future ? '' : rupees(m.cash)}</td>
                      <td className={`money hidden !font-medium sm:table-cell ${amt(m.online + m.other)}`}>{future ? '' : rupees(m.online + m.other)}</td>
                      <td className={`money ${amt(m.total)}`}>{future ? <><span aria-hidden="true" className={quiet}>–</span><span className="sr-only">not yet</span></> : rupees(m.total)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" className="text-left">Year</th>
                  <td className="hidden sm:table-cell" />
                  <td className="money hidden sm:table-cell">{rupees(year.cash)}</td>
                  <td className="money hidden sm:table-cell">{rupees(year.online + year.other)}</td>
                  <td className="money">{rupees(year.total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
      </>)}
    </div>
  );
};

export default React.memo(RevenueSection);
