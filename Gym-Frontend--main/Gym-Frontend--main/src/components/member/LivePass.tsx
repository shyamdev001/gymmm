import React, { useEffect, useId, useState } from 'react';
import { FadeImg, TweenNumber } from './parts';

/**
 * The member's pass (DESIGN.md "Member app"): a card on the gym's own photo (a calm dark block
 * when the gym has none) with the plan, the days left as the one big figure, how much of the
 * plan is left, the end date and what renewing costs. The seconds tick, so a screenshot cannot
 * pass for the live pass. Paused or ended passes turn grey and say so in words.
 */
interface Props {
  name: string;
  planLabel: string;
  memberId: string;
  daysLeft: number;
  endDate: string;
  startDate?: string;
  state: 'active' | 'expiring' | 'expired';
  frozenAt?: string | null;
  isFrozen?: boolean;
  gymName?: string;
  /** The gym's own photo (Gallery → Home); none = neutral block */
  photoUrl?: string | null;
  /** What renewing the current plan costs, when known */
  renewPrice?: number | null;
}

const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const clockNow = () =>
  new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });
const daysWord = (n: number) => (n === 1 ? 'day' : 'days');
const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

const STATE_WORD = { active: 'Active', expiring: 'Ending soon', expired: 'Not active', paused: 'On hold' } as const;

const LivePass: React.FC<Props> = ({ name, planLabel, memberId, daysLeft, endDate, startDate, state, isFrozen, frozenAt, gymName, photoUrl, renewPrice }) => {
  const nameId = useId();
  const [clock, setClock] = useState(clockNow);

  useEffect(() => {
    const t = window.setInterval(() => setClock(clockNow()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const expired = state === 'expired';
  const serial = memberId.slice(-6).toUpperCase();
  const look = isFrozen ? 'paused' : state;
  const live = look === 'active' || look === 'expiring';

  // How much of this plan is left (the bar), from its own start and end
  const totalDays = startDate ? Math.max(1, Math.round((new Date(endDate).getTime() - new Date(startDate).getTime()) / 864e5)) : null;
  const leftPct = totalDays && live ? Math.max(3, Math.min(100, Math.round((Math.max(0, daysLeft) / totalDays) * 100))) : 0;

  return (
    <article aria-labelledby={nameId} className={`m-pass photo-scrim side ${live ? '' : 'is-muted'}`}>
      {photoUrl && <FadeImg src={photoUrl} alt="" decoding="async" />}

      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 truncate pt-0.5 text-[12.5px] font-medium text-white/85">
          {gymName ? `${gymName} · ` : ''}{planLabel}
        </p>
        <span className={`m-pass-chip ${look === 'expiring' ? 'is-warn' : look === 'expired' ? 'is-bad' : ''}`}>{STATE_WORD[look]}</span>
      </div>

      <div className="mt-4 flex items-baseline gap-2">
        {isFrozen ? (
          <>
            <strong className="font-numeral text-[40px] leading-none">Paused</strong>
            {frozenAt && <span className="text-[15px] font-medium text-white/80">since {shortDate(frozenAt)}</span>}
          </>
        ) : expired ? (
          <>
            <span className="sr-only">{daysLeft === 0 ? 'Ended today' : `Ended ${Math.abs(daysLeft)} ${daysWord(Math.abs(daysLeft))} ago`}</span>
            <strong aria-hidden="true" className="font-numeral text-[40px] leading-none">Ended</strong>
            <span aria-hidden="true" className="text-[15px] font-medium text-white/80">
              {daysLeft === 0 ? 'today' : `${Math.abs(daysLeft)} ${daysWord(Math.abs(daysLeft))} ago`}
            </span>
          </>
        ) : (
          <>
            <strong className="font-numeral text-[48px] leading-none"><TweenNumber value={daysLeft} /></strong>
            <span className="text-[15px] font-medium text-white/85">{daysWord(daysLeft)} left</span>
          </>
        )}
      </div>

      {live && totalDays && (
        <div className={`m-pass-bar mt-3 ${look === 'expiring' ? 'is-warn' : ''}`} role="img" aria-label={`${Math.max(0, daysLeft)} of ${totalDays} days left`}>
          <i style={{ width: `${leftPct}%` }} />
        </div>
      )}

      <p className="mt-2 text-[12.5px] text-white/85">
        {expired ? 'Ended on' : isFrozen ? 'Was valid until' : 'Valid until'} <b className="font-semibold text-white">{longDate(endDate)}</b>
        {renewPrice ? <> · renews at {inr(renewPrice)}</> : null}
      </p>

      <div className="mt-auto flex items-end justify-between gap-3 border-t border-white/15 pt-3">
        <div className="min-w-0">
          <h2 id={nameId} className="truncate text-[15px] font-semibold leading-tight text-white">{name}</h2>
          <p className="text-[12px] tabular-nums text-white/70"><span className="sr-only">Membership number </span>No. {serial}</p>
        </div>
        <p className="flex shrink-0 items-center gap-2 text-[12px] font-medium tabular-nums text-white/80">
          <i aria-hidden="true" className={live ? 'live-dot' : 'inline-block h-2 w-2 rounded-full bg-white/40'} />
          Live pass · <time>{clock}</time>
        </p>
      </div>
    </article>
  );
};

export default LivePass;
