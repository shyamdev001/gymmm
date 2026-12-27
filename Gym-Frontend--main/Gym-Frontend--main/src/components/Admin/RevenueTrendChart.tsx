import React from 'react';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { revenueDate, toISTDateString } from '../../utils/helpers';
import type { MembershipEntry } from '../../utils/apiClient';

interface RevenueTrendChartProps {
  membershipEntries: MembershipEntry[];
}

type TimeRange = 'calendar_year' | 'financial_year' | 'last_12m';

interface MonthPoint {
  month: string;
  revenue: number;
  membersCount: number;
  monthIndex: number;
  year: number;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// IST calendar month of a Date, as { y, m } with m 0-11
const istMonth = (d: Date) => {
  const [y, m] = toISTDateString(d).split('-').map(Number);
  return { y, m: m - 1 };
};
const monthKey = (y: number, m: number) => `${y}-${m}`;

// The 12 (year, month) slots for a range. `offsetYears` shifts it back for comparison.
const monthsForRange = (range: TimeRange, selectedYear: number, offsetYears = 0) => {
  const slots: Array<{ y: number; m: number }> = [];
  if (range === 'calendar_year') {
    for (let m = 0; m < 12; m++) slots.push({ y: selectedYear - offsetYears, m });
  } else if (range === 'financial_year') {
    // Indian FY: Apr (3) of startYear -> Mar (2) of startYear + 1
    const start = selectedYear - offsetYears;
    for (let i = 0; i < 12; i++) {
      const m = (3 + i) % 12;
      slots.push({ y: m >= 3 ? start : start + 1, m });
    }
  } else {
    const now = istMonth(new Date());
    for (let i = 11; i >= 0; i--) {
      const total = now.y * 12 + now.m - i - offsetYears * 12;
      slots.push({ y: Math.floor(total / 12), m: total % 12 });
    }
  }
  return slots;
};

const RevenueTrendChart: React.FC<RevenueTrendChartProps> = ({ membershipEntries }) => {
  const currentYear = istMonth(new Date()).y;
  const [selectedYear, setSelectedYear] = React.useState<number>(currentYear);
  const [timeRange, setTimeRange] = React.useState<TimeRange>('calendar_year');

  // One pass over all confirmed payments -> per IST month totals, bucketed by the
  // date the money was COLLECTED (paidAt), not the plan start date.
  const buckets = React.useMemo(() => {
    const map = new Map<string, { revenue: number; members: Set<string> }>();
    const years = new Set<number>();
    for (const entry of membershipEntries || []) {
      if (entry.paymentStatus !== 'confirmed' || !(entry.paidAt || entry.date)) continue;
      const d = revenueDate(entry);
      if (isNaN(d.getTime())) continue;
      const { y, m } = istMonth(d);
      years.add(y);
      const key = monthKey(y, m);
      const b = map.get(key) || { revenue: 0, members: new Set<string>() };
      b.revenue += Number(entry.amount) || 0;
      b.members.add(String(entry.userId));
      map.set(key, b);
    }
    return { map, years };
  }, [membershipEntries]);

  // Years with data, plus the last 3 for navigation; no empty future years
  const availableYears = React.useMemo(() => {
    const years = new Set<number>([currentYear, currentYear - 1, currentYear - 2, currentYear - 3]);
    buckets.years.forEach(y => { if (y > 2000 && y <= currentYear) years.add(y); });
    return Array.from(years).sort((a, b) => b - a);
  }, [buckets, currentYear]);

  const monthlyData: MonthPoint[] = React.useMemo(() =>
    monthsForRange(timeRange, selectedYear).map(({ y, m }) => {
      const b = buckets.map.get(monthKey(y, m));
      return {
        month: timeRange === 'calendar_year' ? MONTH_NAMES[m] : `${MONTH_NAMES[m]} ${String(y).slice(-2)}`,
        revenue: b?.revenue || 0,
        membersCount: b?.members.size || 0,
        monthIndex: m,
        year: y
      };
    }), [buckets, timeRange, selectedYear]);

  // Same-length previous period (previous year / FY / preceding 12 months)
  const previousTotal = React.useMemo(() =>
    monthsForRange(timeRange, selectedYear, 1)
      .reduce((sum, { y, m }) => sum + (buckets.map.get(monthKey(y, m))?.revenue || 0), 0),
  [buckets, timeRange, selectedYear]);

  const totalRevenue = monthlyData.reduce((acc, curr) => acc + curr.revenue, 0);
  // null when there is no previous-period revenue to compare against
  const growthPct = previousTotal > 0 ? ((totalRevenue - previousTotal) / previousTotal) * 100 : null;
  const comparisonLabel =
    timeRange === 'calendar_year' ? `than ${selectedYear - 1}`
    : timeRange === 'financial_year' ? `than FY ${selectedYear - 1}-${String(selectedYear).slice(-2)}`
    : 'than the 12 months before';

  const rangeLabel =
    timeRange === 'calendar_year'
      ? `Collected in ${selectedYear}`
      : timeRange === 'financial_year'
      ? `Collected in FY ${selectedYear}-${(selectedYear + 1).toString().slice(-2)}`
      : 'Collected in the last 12 months';

  const ranges: Array<{ id: TimeRange; label: string; title: string }> = [
    { id: 'calendar_year', label: 'Jan–Dec', title: 'January to December' },
    { id: 'financial_year', label: 'Apr–Mar', title: 'Financial year, April to March' },
    { id: 'last_12m', label: 'Last 12 months', title: 'Rolling twelve months' },
  ];

  return (
    <section aria-labelledby="revenueH">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2 border-b border-foil/50 pb-2.5">
        <h2 id="revenueH" className="text-[17px] font-semibold text-slate-900">Takings by month</h2>
        <p className="text-[13px] text-slate-500">Confirmed membership payments, by the month they were collected</p>
      </div>

      <div className="mt-5 grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-5">
          <div>
            <p className="text-sm font-semibold text-slate-600">{rangeLabel}</p>
            <p className="mt-1.5 font-numeral text-[44px] font-medium leading-none text-slate-900">
              <sup className="mr-0.5 align-[16px] text-[20px]">₹</sup>{totalRevenue.toLocaleString('en-IN')}
            </p>
            <p className="mt-2 text-[13px] text-slate-500">
              {growthPct === null ? (
                'Nothing recorded for the period before.'
              ) : (
                <>
                  <b className={`font-mono font-semibold ${growthPct >= 0 ? 'text-emerald-500' : 'text-oxblood'}`}>
                    {Math.abs(growthPct).toFixed(1)}%
                  </b>{' '}
                  {growthPct >= 0 ? 'more' : 'less'} {comparisonLabel}
                  <span className="block text-slate-500">Before: <span className="font-mono">₹{previousTotal.toLocaleString('en-IN')}</span></span>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-col gap-3">
            <div role="group" aria-label="Period" className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
              {ranges.map((r) => (
                <button key={r.id} type="button" aria-pressed={timeRange === r.id} title={r.title}
                  onClick={() => setTimeRange(r.id)}
                  className={`inline-flex min-h-11 items-center underline-offset-[6px] transition-colors ${timeRange === r.id ? 'font-semibold text-slate-900 underline decoration-foil decoration-1' : 'text-slate-500 hover:text-slate-800'}`}>
                  {r.label}
                </button>
              ))}
            </div>
            {(timeRange === 'calendar_year' || timeRange === 'financial_year') && (
              <label className="flex items-center gap-2 text-[13px] text-slate-500">
                Year
                <select value={selectedYear} onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="min-h-11 rounded-[3px] border border-slate-300 bg-transparent px-2 py-1 font-mono text-[13px] text-slate-900 outline-none focus-visible:border-foil">
                  {availableYears.map((yr) => (
                    <option key={yr} value={yr}>
                      {timeRange === 'financial_year' ? `FY ${yr}-${(yr + 1).toString().slice(-2)}` : yr}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>

        <div className="min-h-[260px] w-full" role="img" aria-label={`${rangeLabel}: ₹${totalRevenue.toLocaleString('en-IN')}, shown month by month.`}>
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={monthlyData} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <pattern id="revHatch" width="4" height="4" patternUnits="userSpaceOnUse">
                  <rect width="4" height="4" fill="#265CAA" opacity="0.25" />
                </pattern>
              </defs>
              <CartesianGrid vertical={false} stroke="rgb(var(--surface-200))" />
              <XAxis dataKey="month" tick={{ fontSize: 11, fill: 'rgb(var(--surface-500))', fontFamily: 'var(--font-ledger)' }} tickLine={false} axisLine={false} />
              <YAxis width={52} tick={{ fontSize: 11, fill: 'rgb(var(--surface-500))', fontFamily: 'var(--font-ledger)' }} tickLine={false} axisLine={false}
                tickFormatter={(v) => `₹${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`} />
              <Tooltip
                cursor={{ stroke: 'rgb(var(--foil))', strokeWidth: 1, strokeDasharray: '2 3' }}
                content={({ active, payload }) => {
                  if (!active || !payload || !payload.length) return null;
                  const data = payload[0].payload as MonthPoint;
                  return (
                    <div className="chart-tip text-xs">
                      <p className="text-slate-500">{data.month}</p>
                      <p className="mt-0.5 font-mono text-[15px] font-semibold text-slate-900">₹{data.revenue.toLocaleString('en-IN')}</p>
                      <p className="mt-0.5 text-slate-500"><span className="font-mono">{data.membersCount}</span> {data.membersCount === 1 ? 'member' : 'members'} paid</p>
                    </div>
                  );
                }}
              />
              <Area type="monotone" dataKey="revenue" stroke="#265CAA" strokeWidth={2} fill="url(#revHatch)" fillOpacity={1}
                activeDot={{ r: 4, fill: '#265CAA', stroke: 'rgb(var(--paper-hi, 255 255 255))', strokeWidth: 2 }} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
    </section>
  );
};

export default RevenueTrendChart;
