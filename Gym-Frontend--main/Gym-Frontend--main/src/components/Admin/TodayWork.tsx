import React, { useEffect, useRef, useState } from 'react';
import { Bell, CheckCircle2, MessageCircle } from 'lucide-react';
import type { User } from '../../types/user';
import { getPlanLabel } from '../../utils/helpers';
import { reminderText, waLink, whenText, type WorkItem, type Worklist } from '../../utils/dashboardWork';
import { Avatar } from './AdminPageHeader';

/**
 * "To call today": the people whose membership just ended or ends this week, as one table card,
 * each row with what the desk does about it: a WhatsApp reminder and a renewal.
 */
export type LoadState = 'loading' | 'ready' | 'error';

interface TodayWorkProps {
  work: Worklist;
  state: LoadState;
  onRetry: () => void;
  gymName: string;
  onSelectUser?: (user: User) => void;
  /** Left out for staff who may not renew. */
  onRenewUser?: (user: User) => void;
  /** The app's own reminder (for members without a WhatsApp number). Left out for staff who may not remind. */
  onRemindUser?: (user: User) => void;
  onOpenLapsed: () => void;
}

type Filter = 'all' | 'lapsed' | 'ending';
const ROWS = 6;
const GRID = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-4 sm:grid-cols-[minmax(0,1fr)_8rem_9.5rem_auto]';
const maskPhone = (p?: string) => {
  const d = String(p || '').replace(/\D/g, '').slice(-10);
  return d.length === 10 ? `${d.slice(0, 5)} ${d.slice(5)}` : '';
};

const Row: React.FC<{ item: WorkItem; gymName: string; onSelectUser?: (u: User) => void; onRenewUser?: (u: User) => void; onRemindUser?: (u: User) => void }> = ({ item, gymName, onSelectUser, onRenewUser, onRemindUser }) => {
  const { user, daysLeft } = item;
  const late = daysLeft < 0;
  const when = whenText(daysLeft, user.endDate);
  const tone = late ? 'chip-bad' : daysLeft <= 1 ? 'chip-warn' : 'chip-mute';
  const href = waLink(user.phone, reminderText(user.name, gymName, daysLeft, user.endDate));
  const phone = maskPhone(user.phone);
  const who = (
    <>
      <Avatar name={user.name} photo={user.photo} />
      <span className="min-w-0">
        <span className="st-who-name text-[14px]">{user.name}</span>
        <span className="st-who-sub">
          <span className="sm:hidden">{[phone, getPlanLabel(user.plan)].filter(Boolean).join(' · ')}</span>
          <span className="hidden sm:inline">{phone || getPlanLabel(user.plan)}</span>
        </span>
      </span>
    </>
  );
  return (
    <li className={`${GRID} py-2 transition-colors hover:bg-[rgb(var(--surface-50))]`}>
      <div className="min-w-0">
        {onSelectUser ? (
          <button type="button" onClick={() => onSelectUser(user)} className="st-who min-h-11 max-w-full">{who}</button>
        ) : (
          <div className="st-who min-h-11">{who}</div>
        )}
        <span className="mb-1 ml-[42px] block sm:hidden"><span className={`chip ${tone}`}>{when}</span></span>
      </div>
      <span className="hidden truncate text-[13.5px] text-[rgb(var(--surface-600))] sm:block">{getPlanLabel(user.plan)}</span>
      <span className="hidden sm:block"><span className={`chip ${tone}`}>{when}</span></span>
      <div className="flex items-center justify-end gap-1.5">
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Remind ${user.name} on WhatsApp`} className="st-act">
            <MessageCircle size={14} aria-hidden="true" /><span className="hidden sm:inline">Remind</span>
          </a>
        ) : onRemindUser ? (
          <button type="button" onClick={() => onRemindUser(user)} aria-label={`Send ${user.name} a reminder`} title="No WhatsApp number: send a reminder from the app" className="st-act">
            <Bell size={14} aria-hidden="true" /><span className="hidden sm:inline">Remind</span>
          </button>
        ) : (
          <span className="max-w-[5.5rem] text-right text-[12px] leading-tight text-[rgb(var(--surface-500))]">No WhatsApp number</span>
        )}
        {onRenewUser && (
          <button type="button" onClick={() => onRenewUser(user)} aria-label={`Renew ${user.name}`} className="st-act is-brand">Renew</button>
        )}
      </div>
    </li>
  );
};

const Group: React.FC<{
  id: string; title: string; items: WorkItem[]; footer?: React.ReactNode;
  gymName: string; onSelectUser?: (u: User) => void; onRenewUser?: (u: User) => void; onRemindUser?: (u: User) => void;
}> = ({ id, title, items, footer, ...rest }) => {
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const shown = open ? items : items.slice(0, ROWS);
  const toggle = () => {
    const opening = !open;
    setOpen(opening);
    // Opening: move to the first newly shown person, so keyboard users land on the new rows
    if (opening) requestAnimationFrame(() => listRef.current?.children[ROWS]?.querySelector<HTMLElement>('button, a')?.focus());
  };
  return (
    <div>
      <h3 id={id} className="flex items-center gap-2 border-y border-[rgb(var(--surface-200))] bg-[rgb(var(--surface-50))] px-4 py-2 text-[12.5px] font-semibold text-[rgb(var(--surface-600))]">
        {title} <span className="st-num font-medium text-[rgb(var(--surface-500))]">{items.length}</span>
      </h3>
      <ul ref={listRef} aria-labelledby={id} className="st-rows">
        {shown.map((item) => <Row key={item.user._id} item={item} {...rest} />)}
      </ul>
      {(items.length > ROWS || footer) && (
        <div className="flex flex-wrap items-center gap-x-5 border-t border-[rgb(var(--surface-200))] px-4 py-1">
          {items.length > ROWS && (
            <button type="button" onClick={toggle} aria-expanded={open} className="st-link inline-flex min-h-10 items-center">
              {open ? 'Show fewer' : `Show all ${items.length}`}
            </button>
          )}
          {footer}
        </div>
      )}
    </div>
  );
};

const TodayWork: React.FC<TodayWorkProps> = ({ work, state, onRetry, gymName, onSelectUser, onRenewUser, onRemindUser, onOpenLapsed }) => {
  const total = work.lapsed.length + work.endingSoon.length;
  const [filter, setFilter] = useState<Filter>('all');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const lastFocused = useRef<HTMLElement | null>(null);

  // After a renewal the row whose button had focus disappears: keep the keyboard user here
  useEffect(() => {
    const el = lastFocused.current;
    if (el && !el.isConnected && (document.activeElement === document.body || document.activeElement === null)) {
      headingRef.current?.focus();
      lastFocused.current = null;
    }
  }, [work]);

  const olderNote = work.olderLapsed > 0 && (
    <button type="button" onClick={onOpenLapsed} className="st-link inline-flex min-h-10 items-center">
      Open all lapsed members ({work.olderLapsed} more lapsed over 30 days ago)
    </button>
  );
  const endsToday = work.endingSoon.filter((w) => w.daysLeft === 0).length;
  const both = work.lapsed.length > 0 && work.endingSoon.length > 0;
  const showLapsed = (filter !== 'ending' || !both) && work.lapsed.length > 0;
  const showEnding = (filter !== 'lapsed' || !both) && work.endingSoon.length > 0;

  return (
    <section aria-labelledby="toCallH" className="st-card min-w-0 overflow-hidden" onFocusCapture={(e) => { lastFocused.current = e.target as HTMLElement; }}>
      <div className="st-card-head">
        <div className="min-w-0">
          <h2 id="toCallH" ref={headingRef} tabIndex={-1} className="st-card-title outline-none">
            {state !== 'ready' ? 'To call today' : total === 0 ? 'No one to call today' : `${total} ${total === 1 ? 'person' : 'people'} to call`}
          </h2>
          <p className="st-card-note mt-0.5">
            {state === 'ready' && total > 0
              ? `Renewals due: recently lapsed first, then memberships ending this week${endsToday ? ` (${endsToday} today)` : ''}.`
              : 'Memberships ending this week, and ones that just lapsed.'}
          </p>
        </div>
        {state === 'ready' && both && (
          <div role="group" aria-label="Show" className="st-chips ml-auto">
            {([['all', 'All', total], ['lapsed', 'Lapsed', work.lapsed.length], ['ending', 'Ending soon', work.endingSoon.length]] as const).map(([k, label, n]) => (
              <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>
                {label} <span className="st-chip-n">{n}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {state === 'loading' ? (
        <div role="status" className="border-t border-[rgb(var(--surface-200))]">
          <span className="sr-only">Loading members to call</span>
          <ul aria-hidden="true" className="st-rows">
            {[0, 1, 2, 3].map((i) => (
              <li key={i} className="flex items-center gap-3 px-4 py-3.5">
                <span className="skeleton h-8 w-8 rounded-full" />
                <span className="flex-1 space-y-1.5"><span className="skeleton block h-3.5 w-40" /><span className="skeleton block h-3 w-24" /></span>
                <span className="skeleton h-8 w-20 rounded-lg" />
              </li>
            ))}
          </ul>
        </div>
      ) : state === 'error' ? (
        <div role="alert" className="px-4 pb-4">
          <p className="st-note is-bad">
            <span>Couldn't load members, so this list may be missing people.</span>
            <button type="button" onClick={onRetry} className="st-link">Retry</button>
          </p>
        </div>
      ) : total === 0 ? (
        <div className="empty border-t border-[rgb(var(--surface-200))]">
          <span className="empty-icon" aria-hidden="true"><CheckCircle2 size={20} /></span>
          <b>All caught up</b>
          <p className="max-w-sm text-[13.5px]">Every membership runs past next week, and no one lapsed in the last 30 days.</p>
          {olderNote}
        </div>
      ) : (
        <div>
          <div aria-hidden="true" className={`${GRID} hidden border-t border-[rgb(var(--surface-200))] py-2 text-[12px] font-semibold text-[rgb(var(--surface-500))] sm:grid`}>
            <span>Member</span><span>Plan</span><span>Ends</span><span />
          </div>
          {showLapsed && (
            <Group id="lapsedH" title="Lapsed in the last 30 days" items={work.lapsed}
              gymName={gymName} onSelectUser={onSelectUser} onRenewUser={onRenewUser} onRemindUser={onRemindUser} footer={olderNote || undefined} />
          )}
          {showEnding && (
            <Group id="endingH" title="Ending within 7 days" items={work.endingSoon}
              gymName={gymName} onSelectUser={onSelectUser} onRenewUser={onRenewUser} onRemindUser={onRemindUser}
              footer={!showLapsed ? olderNote || undefined : undefined} />
          )}
        </div>
      )}
    </section>
  );
};

export default TodayWork;
