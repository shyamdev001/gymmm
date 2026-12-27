import React from 'react';
import { CalendarDays, CheckCircle2, Dumbbell, Loader2, QrCode, Ticket, User } from 'lucide-react';

export type MemberTab = 'home' | 'fitness' | 'attendance' | 'profile';

/**
 * The fixed dock (DESIGN.md): Check in above four tabs. Once the member has checked in today
 * the button gives way to the time it was recorded, at the same height, so nothing jumps.
 */
interface Props {
  tab: MemberTab;
  onTab: (t: MemberTab) => void;
  checkedInToday: boolean;
  checkInTime?: string;
  checkingIn: boolean;
  onCheckIn: () => void;
  /** Me needs attention: 'late' (expired) or 'soon' (ending, or payment waiting) */
  attention?: 'late' | 'soon' | null;
  /** The gym uses wall-code check-in (off: no scan button) */
  canScan?: boolean;
}

const TABS: Array<{ id: MemberTab; label: string; Icon: typeof Ticket }> = [
  { id: 'home', label: 'Pass', Icon: Ticket },
  { id: 'fitness', label: 'Fitness', Icon: Dumbbell },
  { id: 'attendance', label: 'Visits', Icon: CalendarDays },
  { id: 'profile', label: 'Me', Icon: User },
];

const time = (iso?: string) =>
  iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }) : 'today';

const MemberDock: React.FC<Props> = ({ tab, onTab, checkedInToday, checkInTime, checkingIn, onCheckIn, attention, canScan = true }) => (
  <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-[rgb(var(--paper-lo)/.9)] backdrop-blur-md">
    <div className="mx-auto max-w-md px-4 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-2.5">
      {checkedInToday ? (
        <p className="flex h-[54px] items-center justify-center gap-2 text-[14.5px] text-slate-700">
          <CheckCircle2 size={18} className="text-brand-700" aria-hidden="true" />
          Checked in at <span className="font-mono text-slate-900">{time(checkInTime)}</span>
        </p>
      ) : canScan && (
        <button
          type="button"
          onClick={() => { if (!checkingIn) onCheckIn(); }}
          aria-disabled={checkingIn}
          className="btn-primary flex h-[54px] w-full items-center justify-center gap-2.5 rounded-[4px] text-[15.5px] font-bold aria-disabled:opacity-70"
        >
          {checkingIn ? (
            <><Loader2 size={18} className="animate-spin" aria-hidden="true" /> Checking you in…</>
          ) : (
            <><QrCode size={18} aria-hidden="true" /> Check in <small className="text-[12.5px] font-medium opacity-80">scan the wall code</small></>
          )}
        </button>
      )}
      <nav aria-label="Member app" className="mt-1.5 grid grid-cols-4">
        {TABS.map(({ id, label, Icon }) => {
          const on = tab === id;
          const flag = id === 'profile' ? attention : null;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onTab(id)}
              aria-current={on ? 'page' : undefined}
              aria-label={flag ? `${label}, ${flag === 'late' ? 'membership ended' : 'needs a look'}` : undefined}
              className={`relative flex min-h-12 flex-col items-center justify-center gap-0.5 text-[12px] font-semibold ${on ? 'text-foil' : 'text-slate-500 hover:text-slate-800'}`}
            >
              <span className="relative">
                <Icon size={19} strokeWidth={1.6} aria-hidden="true" />
                {flag && <span aria-hidden="true" className={`absolute -right-1.5 -top-0.5 h-2 w-2 rounded-full ${flag === 'late' ? 'bg-oxblood' : 'bg-amber-500'}`} />}
              </span>
              {label}
            </button>
          );
        })}
      </nav>
    </div>
  </div>
);

export default MemberDock;
