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

/** Solid bar on a pale track: the section's ink for the month in view, a quieter ink for the rest. */
const Hatch: React.FC<{ pct: number; strong?: boolean }> = ({ pct, strong }) => (
  <span className="relative block h-2.5 rounded-[2px] bg-[rgb(var(--surface-100))]" aria-hidden="true">
    <span
      className={`absolute inset-y-0 left-0 rounded-[2px] ${strong ? 'bg-[rgb(var(--hue-ink))]' : 'bg-[rgb(var(--hue))]'}`}
      style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
    />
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

  const selectCls =
    'h-10 rounded-[3px] border border-slate-300 bg-transparent px-3 text-[14px] text-slate-900 focus:border-foil focus:outline-none';

  return (
    <div className="space-y-10 animate-tabFade pb-12">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[22px] font-semibold text-slate-900">Revenue</h1>
          <p className="mt-1 text-[13.5px] text-slate-500">Confirmed membership payments, by the date they were paid (India time)</p>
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
            <select value={selectedYear} onChange={(e) => onYearChange(parseInt(e.target.value, 10))} className={`${selectCls} font-mono`}>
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
        <div className="border-t border-foil/50 py-16 text-center">
          <p className="text-[15px] text-slate-700">Payment history didn’t load, so these totals can’t be shown.</p>
          {onRetry && (
            <button type="button" onClick={onRetry} className="mt-4 text-[13px] font-semibold text-foil underline decoration-1 underline-offset-4 hover:text-slate-900">
              Try again
            </button>
          )}
        </div>
      ) : loadState !== 'loaded' && membershipEntries.length === 0 ? (
        <div role="status" className="space-y-4 border-t border-foil/50 pt-6">
          <span className="sr-only">Loading payment history</span>
          <span aria-hidden="true" className="skeleton block h-14 w-64" />
          {[0, 1, 2, 3].map((i) => <span key={i} aria-hidden="true" className="skeleton block h-9" />)}
        </div>
      ) : (<>
      <section aria-labelledby="monthH" className="grid gap-8 border-t border-foil/50 pt-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div>
          <h2 id="monthH" className="text-[14px] text-slate-500">
            {monthName} {selectedYear}{isCurrentMonth(selectedMonth) ? ', so far' : ''}
          </h2>
          <p className="mt-2 break-words font-numeral text-[clamp(40px,5vw,56px)] font-medium leading-none text-slate-900">
            {monthIsFuture ? <span className="text-slate-500">–</span> : rupees(month.total)}
          </p>
          <p className="mt-3 text-[13.5px] text-slate-600">
            {monthIsFuture ? 'This month hasn’t started yet.' : <><span className="font-mono">{month.count}</span> {month.count === 1 ? 'payment' : 'payments'}</>}
            {change !== null && (
              <>
                {' · '}
                <span className={change < 0 ? 'text-oxblood' : 'text-slate-900'}>
                  {change > 0 ? '+' : ''}{change}%
                </span>{' '}
                on {comparingPartMonth ? `1–${td} ` : ''}{monthName} {selectedYear - 1} (<span className="font-mono">{rupees(lastYearSameMonth)}</span>)
              </>
            )}
          </p>
          <p className="mt-6 text-[13.5px] text-slate-500">
            {selectedYear} to date <span className="ml-1 font-mono text-[15px] text-slate-900">{rupees(year.total)}</span>
            <span> · <span className="font-mono">{year.count}</span> {year.count === 1 ? 'payment' : 'payments'}</span>
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[22rem] text-[14px]">
            <caption className="sr-only">How payments were made, in {monthName} and across {selectedYear}</caption>
            <thead>
              <tr className="border-b border-slate-300 text-left text-[12.5px] text-slate-500">
                <th scope="col" className="py-2 pr-3 font-normal">Paid by</th>
                <th scope="col" className="py-2 pr-3 text-right font-normal">{monthName}</th>
                <th scope="col" className="w-[30%] py-2 font-normal"><span className="sr-only">Share of {monthName}</span></th>
                <th scope="col" className="py-2 pl-3 text-right font-normal">{selectedYear}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {splitRows.map((r) => {
                const pct = share(r.m, month.total);
                return (
                  <tr key={r.label}>
                    <th scope="row" className="py-3 pr-3 text-left font-normal text-slate-700">{r.label}</th>
                    <td className="py-3 pr-3 text-right font-mono tabular-nums text-slate-900">{rupees(r.m)}</td>
                    <td className="py-3">
                      <div className="flex items-center gap-2">
                        <span className="flex-1"><Hatch pct={pct} /></span>
                        <span className="w-12 text-right font-mono text-[12.5px] tabular-nums text-slate-500">{month.total > 0 ? `${pct}%` : '–'}</span>
                      </div>
                    </td>
                    <td className="py-3 pl-3 text-right font-mono tabular-nums text-slate-900">
                      {rupees(r.y)}
                      <span className="block text-[12px] text-slate-500">{year.total > 0 ? `${share(r.y, year.total)}%` : '–'}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* The year, month by month */}
      <section aria-labelledby="yearH">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-foil/50 pb-2.5">
          <h2 id="yearH" className="text-[17px] font-semibold text-slate-900">{selectedYear}, month by month</h2>
          {peak > 0 && (
            <p className="text-[13px] text-slate-500">
              Best month <span className="text-slate-900">{MONTHS[best]}</span> · <span className="font-mono">{rupees(peak)}</span>
            </p>
          )}
        </div>

        {year.count === 0 ? (
          <p className="py-12 text-center text-[15px] text-slate-700">No confirmed payments in {selectedYear}.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[14px] sm:min-w-[34rem]">
              <caption className="sr-only">Takings for each month of {selectedYear}. Choose a month to see it above.</caption>
              <thead>
                <tr className="text-left text-[12.5px] text-slate-500">
                  <th scope="col" className="py-2 pr-3 font-normal">Month</th>
                  <th scope="col" className="hidden w-[34%] py-2 pr-3 font-normal sm:table-cell"><span className="sr-only">Compared with the best month</span></th>
                  <th scope="col" className="hidden py-2 pr-3 text-right font-normal sm:table-cell">Cash</th>
                  <th scope="col" className="hidden py-2 pr-3 text-right font-normal sm:table-cell">{year.other > 0 ? 'Online/other' : 'Online'}</th>
                  <th scope="col" className="py-2 text-right font-normal">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {months.map((m, i) => {
                  const future = isFuture(i) && m.count === 0;
                  const selected = i === selectedMonth;
                  // Zero months stay legible but step back, so the months with takings carry the eye
                  const amt = (n: number, base: string) => (n === 0 ? 'text-slate-500' : base);
                  return (
                    <tr key={MONTHS[i]} className={selected ? 'bg-slate-200/60' : 'hover:bg-slate-200/40'}>
                      <th scope="row" className="py-0 pr-3 text-left font-normal">
                        <button
                          type="button"
                          onClick={() => onMonthChange(i)}
                          aria-current={selected ? 'true' : undefined}
                          className={`flex min-h-11 w-full items-center gap-2 text-left ${
                            selected ? 'font-semibold text-slate-900' : 'text-slate-700 hover:text-slate-900'
                          }`}
                        >
                          {selected && <span className="h-4 w-px bg-foil" aria-hidden="true" />}
                          {MONTHS[i]}
                          {isCurrentMonth(i) && <span className="text-[12px] font-normal text-slate-500">so far</span>}
                        </button>
                      </th>
                      <td className="hidden py-2 pr-3 sm:table-cell">{!future && <Hatch pct={peak > 0 ? (m.total / peak) * 100 : 0} strong={i === best && peak > 0} />}</td>
                      <td className={`hidden py-2 pr-3 text-right font-mono tabular-nums sm:table-cell ${amt(m.cash, 'text-slate-600')}`}>{future ? '' : rupees(m.cash)}</td>
                      <td className={`hidden py-2 pr-3 text-right font-mono tabular-nums sm:table-cell ${amt(m.online + m.other, 'text-slate-600')}`}>{future ? '' : rupees(m.online + m.other)}</td>
                      <td className={`py-2 text-right font-mono tabular-nums ${amt(m.total, 'text-slate-900')}`}>{future ? <><span aria-hidden="true" className="text-slate-500">–</span><span className="sr-only">not yet</span></> : rupees(m.total)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-foil/50 font-semibold">
                  <th scope="row" className="py-3 pr-3 text-left text-slate-900">Year</th>
                  <td className="hidden sm:table-cell" />
                  <td className="hidden py-3 pr-3 text-right font-mono tabular-nums text-slate-900 sm:table-cell">{rupees(year.cash)}</td>
                  <td className="hidden py-3 pr-3 text-right font-mono tabular-nums text-slate-900 sm:table-cell">{rupees(year.online + year.other)}</td>
                  <td className="py-3 text-right font-mono tabular-nums text-slate-900">{rupees(year.total)}</td>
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
