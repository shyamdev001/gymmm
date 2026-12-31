import React, { useId, useMemo, useRef, useState } from 'react';
import { PriceHistoryEntry } from '../../utils/apiClient';
import { comparePlanKeys, getPlanLabel, toISTDateString } from '../../utils/helpers';
import { describeChange, pricesOn, sortedHistory } from '../../utils/priceHistory';

// All in India time, whatever the browser's timezone
const TZ = 'Asia/Kolkata';
const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric' });
const fmtTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true });
const fmtYmd = (ymd: string) => fmtDate(`${ymd}T12:00:00+05:30`);
// The server accepts paise, so don't round them into a fake "+₹0" change
const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const FIRST_SHOWN = 5;
const EARLIEST = '2000-01-01';
const INPUT = 'input-field h-10 w-full min-w-0 px-3 text-base sm:text-[14px]';
const LINK = 'min-h-10 rounded-[8px] px-2 font-semibold text-brand-700 hover:bg-brand-500/10';
const QUIET = 'min-h-10 text-[13px] rounded-[8px] px-2 font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900';

interface Props {
  priceHistory: PriceHistoryEntry[];
  /** Prices on sale now: used for today, and for any date when no change was ever logged */
  currentPrices: Record<string, number>;
}

const PriceHistorySection: React.FC<Props> = ({ priceHistory, currentPrices }) => {
  const uid = useId();
  const [expanded, setExpanded] = useState(false);
  const [lookupDate, setLookupDate] = useState('');
  const dateRef = useRef<HTMLInputElement>(null);
  const firstHiddenRef = useRef<HTMLLIElement>(null);

  const entries = useMemo(() => sortedHistory(priceHistory || []), [priceHistory]);
  const visible = expanded ? entries : entries.slice(0, FIRST_SHOWN);
  const today = toISTDateString(new Date());

  // A year being typed ("0002-…") is not a date to answer yet
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(lookupDate) && lookupDate >= EARLIEST && lookupDate <= today;
  const lookup = useMemo(() => {
    if (!dateOk) return null;
    const { periods, unlogged } = pricesOn(entries, lookupDate, currentPrices, today);
    const plans = [...new Set(periods.flatMap((p) => Object.keys(p.prices)))].sort(comparePlanKeys);
    return { periods, unlogged, plans, partial: periods.some((p) => p.partial) };
  }, [dateOk, lookupDate, entries, currentPrices, today]);

  const toggleList = () => {
    if (expanded) { setExpanded(false); return; }
    setExpanded(true);
    // Land keyboard and screen reader users on the first newly shown change
    requestAnimationFrame(() => firstHiddenRef.current?.focus());
  };

  const status = !lookupDate ? '' : !dateOk ? '' : lookup && lookup.plans.length
    ? `${lookup.plans.length} plan prices shown for ${fmtYmd(lookupDate)}${lookup.periods.length > 1 ? `, prices changed that day` : ''}.`
    : `No prices recorded for ${fmtYmd(lookupDate)}.`;

  return (
    <section className="desk-card overflow-hidden" aria-labelledby={`${uid}-h`}>
      <div className="desk-card-head">
        <h2 id={`${uid}-h`} className="text-[15px] font-semibold text-slate-900">Price changes</h2>
        <p className="mt-0.5 max-w-[70ch] text-[13.5px] text-slate-500">
          Every change to plan prices, newest first. A member who joined or renewed before a change was charged the earlier list price.
        </p>
      </div>

      <div className="border-b border-slate-200 bg-slate-50/60 px-5 py-4 sm:px-6">
        <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
          <div className="w-44">
            <label htmlFor={`${uid}-date`} className="desk-label">Prices on a date</label>
            <input ref={dateRef} id={`${uid}-date`} type="date" min={EARLIEST} max={today} value={lookupDate}
              onChange={(e) => setLookupDate(e.target.value)} className={INPUT}
              aria-invalid={lookupDate && lookupDate > today ? true : undefined}
              aria-describedby={`${uid}-hint`} />
          </div>
          {lookupDate && (
            <button type="button" className={QUIET} onClick={() => { setLookupDate(''); dateRef.current?.focus(); }}>Clear</button>
          )}
        </div>
        <p id={`${uid}-hint`} className={`mt-2 text-[13px] ${lookupDate > today ? 'text-rose-600' : 'text-slate-500'}`}>
          {lookupDate > today
            ? 'Pick today or an earlier date.'
            : 'See each plan’s list price on a day, before any offer or discount. Useful when a member asks what they were charged.'}
        </p>
        <p role="status" className="sr-only">{status}</p>

        {lookup && (lookup.plans.length === 0 ? (
          <p className="mt-3 text-[13.5px] text-slate-500">No prices were recorded for {fmtYmd(lookupDate)}.</p>
        ) : (
          <div className="mt-3 max-w-xl rounded-[12px] border border-slate-200 bg-white p-4 text-[13.5px]">
            <p className="text-slate-600">
              {lookup.unlogged
                ? 'No price changes are recorded yet, so these are today’s prices.'
                : lookup.periods.length > 1
                  ? <>Prices changed on <span className="text-slate-900">{fmtYmd(lookupDate)}</span>. Use the column for the time the member joined or renewed.</>
                  : <>List prices on <span className="text-slate-900">{fmtYmd(lookupDate)}</span>{lookupDate === today ? ' (today)' : ''}</>}
            </p>
            {/* Several changes in a day make several columns: let them scroll sideways on a phone */}
            <div className="-mx-1 mt-1.5 overflow-x-auto px-1 outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600"
              tabIndex={lookup.periods.length > 2 ? 0 : undefined}
              role={lookup.periods.length > 2 ? 'region' : undefined}
              aria-label={lookup.periods.length > 2 ? `List prices on ${fmtYmd(lookupDate)}, scrolls sideways` : undefined}>
            <table className="w-full">
              <caption className="sr-only">List prices on {fmtYmd(lookupDate)}</caption>
              {lookup.periods.length > 1 && (
                <thead>
                  <tr className="text-[12.5px] text-slate-500">
                    <th scope="col" className="sticky left-0 bg-white py-1 pr-3 text-left font-normal"><span className="sr-only">Plan</span></th>
                    {lookup.periods.map((p, i) => (
                      <th key={p.from ?? 'open'} scope="col" className="whitespace-nowrap py-1 pl-3 text-right font-normal">
                        {p.from === null
                          ? `Until ${fmtTime(lookup.periods[1].from as string)}`
                          : i === lookup.periods.length - 1
                            ? `From ${fmtTime(p.from)}`
                            : `${fmtTime(p.from)} to ${fmtTime(lookup.periods[i + 1].from as string)}`}
                      </th>
                    ))}
                  </tr>
                </thead>
              )}
              <tbody>
                {lookup.plans.map((k) => (
                  <tr key={k}>
                    <th scope="row" className="sticky left-0 whitespace-nowrap bg-white py-1 pr-3 text-left font-normal text-slate-700">{getPlanLabel(k)}</th>
                    {lookup.periods.map((p) => (
                      <td key={p.from ?? 'open'} className="whitespace-nowrap py-1 pl-3 text-right font-numeral font-semibold tabular-nums text-slate-900">
                        {p.prices[k] !== undefined ? rupees(p.prices[k]) : <span className="text-slate-500">not sold</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            {lookup.partial && (
              <p className="mt-1.5 text-[12.5px] text-amber-700">An older record is incomplete, so only the plans that changed are known for this date.</p>
            )}
          </div>
        ))}
      </div>

      {entries.length === 0 ? (
        <p className="empty text-[14px]">
          No price changes yet. When you change a price above, it’s logged here with the date and time.
        </p>
      ) : (
        <div className="px-5 pb-5 sm:px-6">
          <ol id={`${uid}-list`} className="divide-y divide-slate-100" aria-label="Price changes, newest first">
            {visible.map((entry, i) => (
              <li key={entry._id ?? `${entry.changedAt}-${i}`} ref={i === FIRST_SHOWN ? firstHiddenRef : undefined} tabIndex={i === FIRST_SHOWN ? -1 : undefined}
                className="grid gap-x-6 gap-y-2 py-4 outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 sm:grid-cols-[9.5rem_1fr]">
                <p className="text-[14px]">
                  <time dateTime={entry.changedAt} className="block text-slate-900">{fmtDate(entry.changedAt)}</time>
                  <span className="text-[12.5px] text-slate-500">{fmtTime(entry.changedAt)}</span>
                </p>
                <table className="w-full max-w-xl text-[14px]">
                  <caption className="sr-only">Changes at {fmtTime(entry.changedAt)}</caption>
                  <tbody>
                    {[...entry.changes].sort((a, b) => comparePlanKeys(a.plan, b.plan)).map((c) => {
                      const v = describeChange(c, entry.previousPrices);
                      const note = v.kind === 'added' ? 'New plan'
                        : v.kind === 'removed' ? 'Removed'
                        : v.kind === 'raised' || v.kind === 'lowered'
                          ? `${v.diff > 0 ? '+' : '−'}${rupees(Math.abs(v.diff))}${v.pct !== 0 ? ` (${Math.abs(v.pct)}%)` : ''}`
                          : '';
                      return (
                        <tr key={c.plan}>
                          <th scope="row" className="py-0.5 pr-4 text-left align-top font-normal text-slate-700">{getPlanLabel(c.plan)}</th>
                          <td className="py-0.5 text-right align-top font-numeral tabular-nums sm:pr-4">
                            <span className="whitespace-nowrap">
                              {v.kind === 'added' && <span className="text-slate-900">{rupees(v.to)}</span>}
                              {v.kind === 'removed' && <span className="text-slate-500 line-through">{rupees(v.from)}</span>}
                              {(v.kind === 'raised' || v.kind === 'lowered' || v.kind === 'same') && (
                                <><span className="text-slate-500">{rupees(v.from)}</span><span className="text-slate-500" aria-hidden="true"> → </span><span className="sr-only"> to </span><span className="font-semibold text-slate-900">{rupees(v.to)}</span></>
                              )}
                            </span>
                            {/* On phones the note sits under the price instead of in its own column */}
                            {note && <span className={`mt-0.5 block text-[12.5px] sm:hidden ${v.kind === 'raised' ? 'text-amber-700' : v.kind === 'lowered' ? 'text-emerald-700' : 'text-slate-500'}`}>{note}</span>}
                          </td>
                          <td className="hidden whitespace-nowrap py-0.5 text-right align-top text-[12.5px] text-slate-500 sm:table-cell sm:w-28">
                            {note && <span className={`chip ${v.kind === 'raised' ? 'chip-warn' : v.kind === 'lowered' ? 'chip-ok' : v.kind === 'added' ? 'chip-brand' : 'chip-mute'} tabular-nums`}>{note}</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </li>
            ))}
          </ol>
          {entries.length > FIRST_SHOWN && (
            <button type="button" onClick={toggleList} aria-expanded={expanded} aria-controls={`${uid}-list`} className={`${LINK} mt-1 text-[13.5px]`}>
              {expanded ? 'Show only the latest' : `Show ${entries.length - FIRST_SHOWN} older change${entries.length - FIRST_SHOWN > 1 ? 's' : ''}`}
            </button>
          )}
        </div>
      )}
    </section>
  );
};

export default PriceHistorySection;
