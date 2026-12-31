import React from 'react';
import { CalendarDays, Dumbbell, Home, User } from 'lucide-react';

export type MemberTab = 'home' | 'fitness' | 'attendance' | 'profile';

/**
 * The bottom tab bar (DESIGN.md "Member app"): four tabs with icons, the current one in the
 * gym's colour, kept clear of the phone's home indicator. Check in lives on Home, under the pass.
 */
interface Props {
  tab: MemberTab;
  onTab: (t: MemberTab) => void;
  /** Me needs attention: 'late' (expired) or 'soon' (ending, or payment waiting) */
  attention?: 'late' | 'soon' | null;
}

const TABS: Array<{ id: MemberTab; label: string; Icon: typeof Home }> = [
  { id: 'home', label: 'Home', Icon: Home },
  { id: 'fitness', label: 'Fitness', Icon: Dumbbell },
  { id: 'attendance', label: 'Visits', Icon: CalendarDays },
  { id: 'profile', label: 'Me', Icon: User },
];

const MemberDock: React.FC<Props> = ({ tab, onTab, attention }) => (
  <div className="m-tabbar">
    <nav aria-label="Member app" className="m-shell grid grid-cols-4 px-2">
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
            className="m-tab press"
          >
            <span className="relative">
              <Icon size={22} strokeWidth={on ? 2.1 : 1.7} aria-hidden="true" />
              {flag && <span aria-hidden="true" className={`m-tab-flag ${flag === 'late' ? 'bg-oxblood' : 'bg-amber-500'}`} />}
            </span>
            {label}
          </button>
        );
      })}
    </nav>
  </div>
);

export default MemberDock;
