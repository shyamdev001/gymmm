import React, { useEffect, useId, useState } from 'react';
import { SnapFigure } from '../kit/Kit';

/**
 * The member's pass (DESIGN.md, Studio): a card the desk can read from across the counter.
 * The top panel is the gym's colour while the membership runs and a soft grey once it has ended
 * or is paused; the days left are its one large figure. The seconds tick and a slow light moves
 * across the coloured panel, so a screenshot cannot pass for the live pass.
 */
interface Props {
  name: string;
  planLabel: string;
  memberId: string;
  daysLeft: number;
  endDate: string;
  state: 'active' | 'expiring' | 'expired';
  frozenAt?: string | null;
  isFrozen?: boolean;
}

const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const clockNow = () =>
  new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });
const daysWord = (n: number) => (n === 1 ? 'day' : 'days');

const STATE_WORD = { active: 'Active', expiring: 'Ending soon', expired: 'Not active', paused: 'On hold' } as const;

const LivePass: React.FC<Props> = ({ name, planLabel, memberId, daysLeft, endDate, state, isFrozen, frozenAt }) => {
  const nameId = useId();
  const [clock, setClock] = useState(clockNow);

  useEffect(() => {
    const t = window.setInterval(() => setClock(clockNow()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const expired = state === 'expired';
  const serial = memberId.slice(-6).toUpperCase();
  const look = isFrozen ? 'paused' : state;
  const dyed = look === 'active' || look === 'expiring';

  return (
    <article aria-labelledby={nameId} className="overflow-hidden rounded-[22px] border border-[rgb(var(--surface-200))] bg-white shadow-[var(--sh-lg)]">
      <div className={`relative isolate overflow-hidden px-5 pb-6 pt-5 ${dyed ? 'bg-brand-500 text-brand-contrast' : 'bg-[rgb(var(--surface-100))] text-slate-900'}`}>
        {dyed && <span aria-hidden="true" className="pass-sheen" />}
        <div className="flex items-center justify-between gap-3 text-[13px] font-semibold">
          <span className={`inline-flex items-center gap-2 rounded-full px-2.5 py-1 ${dyed ? 'bg-brand-contrast/15' : 'bg-white text-slate-700'} ${look === 'expiring' ? '!bg-amber-50 !text-amber-700' : ''}`}>
            <i aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${look === 'expiring' ? 'bg-amber-600' : dyed ? 'bg-current' : 'bg-slate-400'}`} />
            {STATE_WORD[look]}
          </span>
          <span className={`tabular-nums ${dyed ? 'opacity-80' : 'text-slate-500'}`}><span className="sr-only">Membership number </span>No. {serial}</span>
        </div>
        <h1 id={nameId} className="mt-9 text-[24px] font-semibold leading-tight tracking-[-.01em]">
          {name}
          <span className={`mt-1 block text-[14px] font-medium tracking-normal ${dyed ? 'opacity-80' : 'text-slate-600'}`}>{planLabel}</span>
        </h1>
      </div>
      <div className="px-5 pb-5 pt-6">
        <div className="flex items-baseline gap-3">
          {isFrozen ? (
            <>
              <strong className="font-numeral text-[56px] leading-[.9] text-slate-900">Paused</strong>
              {frozenAt && <em className="text-[16px] not-italic font-medium text-slate-600">since {shortDate(frozenAt)}</em>}
            </>
          ) : expired ? (
            <>
              <span className="sr-only">{daysLeft === 0 ? 'Ended today' : `Ended ${Math.abs(daysLeft)} ${daysWord(Math.abs(daysLeft))} ago`}</span>
              <strong aria-hidden="true" className="font-numeral text-[56px] leading-[.9] text-slate-900">Ended</strong>
              <em aria-hidden="true" className="text-[16px] not-italic font-medium text-slate-600">
                {daysLeft === 0 ? 'today' : `${Math.abs(daysLeft)} ${daysWord(Math.abs(daysLeft))} ago`}
              </em>
            </>
          ) : (
            <>
              <strong className="font-numeral text-[112px] leading-[.78] text-slate-900"><SnapFigure value={daysLeft} /></strong>
              <em className={`text-[18px] not-italic font-semibold ${state === 'expiring' ? 'text-amber-700' : 'text-slate-600'}`}>{daysWord(daysLeft)} left</em>
            </>
          )}
        </div>

        <p className="mt-6 flex justify-between gap-3 border-t border-[rgb(var(--surface-200))] pt-3.5 text-[14px]">
          <span className="text-slate-500">{expired ? 'Ended on' : isFrozen ? 'Was valid until' : 'Valid until'}</span>
          <b className="font-semibold text-slate-900">{longDate(endDate)}</b>
        </p>
        <p className="mt-2.5 flex items-center gap-2 text-[13px] font-medium tabular-nums text-slate-500">
          <i aria-hidden="true" className={`h-2 w-2 rounded-full ${expired || isFrozen ? 'bg-slate-300' : 'bg-emerald-600 motion-safe:animate-pulse'}`} />
          Live pass · <time>{clock}</time>
        </p>
      </div>
    </article>
  );
};

export default LivePass;
