import React, { useEffect, useRef, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import type { User } from '../../types/user';
import { getPhotoUrl, getPlanLabel, handleImageError } from '../../utils/helpers';
import { reminderText, waLink, whenText, type WorkItem, type Worklist } from '../../utils/dashboardWork';

/**
 * "To call today": the people whose membership just ended or ends this week, each with the
 * two things the desk does about it, a WhatsApp reminder and a renewal.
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
  onOpenLapsed: () => void;
}

const ROWS = 6;
const LINK = 'inline-flex min-h-11 items-center text-[13px] font-semibold text-foil underline decoration-1 underline-offset-4 hover:text-slate-900 transition-colors';

const Row: React.FC<{ item: WorkItem; gymName: string; onSelectUser?: (u: User) => void; onRenewUser?: (u: User) => void }> = ({ item, gymName, onSelectUser, onRenewUser }) => {
  const { user, daysLeft } = item;
  const late = daysLeft < 0;
  const when = whenText(daysLeft, user.endDate);
  const href = waLink(user.phone, reminderText(user.name, gymName, daysLeft, user.endDate));
  return (
    <li className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-3 py-2 sm:grid-cols-[2.5rem_minmax(0,1fr)_9.5rem_auto]">
      <img src={getPhotoUrl(user.photo)} alt="" className="h-10 w-10 rounded-[2px] object-cover" onError={handleImageError} />
      <div className="min-w-0">
        {onSelectUser ? (
          <button type="button" onClick={() => onSelectUser(user)} className="flex min-h-11 max-w-full flex-col justify-center text-left">
            <span className="block max-w-full truncate text-[15px] font-semibold text-slate-900 underline-offset-4 hover:underline">{user.name}</span>
            <span className="block max-w-full text-[13px] text-slate-500">
              {getPlanLabel(user.plan)}<span className={`sm:hidden ${late ? 'text-oxblood' : 'text-amber-500'}`}> · {when}</span>
            </span>
          </button>
        ) : (
          <div className="flex min-h-11 flex-col justify-center">
            <span className="block truncate text-[15px] font-semibold text-slate-900">{user.name}</span>
            <span className="block text-[13px] text-slate-500">
              {getPlanLabel(user.plan)}<span className={`sm:hidden ${late ? 'text-oxblood' : 'text-amber-500'}`}> · {when}</span>
            </span>
          </div>
        )}
      </div>
      <span className={`hidden text-[14px] sm:block ${late ? 'text-oxblood' : daysLeft <= 1 ? 'text-amber-500' : 'text-slate-700'}`}>{when}</span>
      <div className="flex items-center justify-end gap-2">
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer"
            aria-label={`Remind ${user.name} on WhatsApp`}
            className="inline-flex h-11 w-11 items-center justify-center gap-1.5 rounded-lg border border-slate-300 text-[13.5px] font-semibold text-slate-800 transition-colors hover:border-foil hover:text-slate-900 sm:w-auto sm:px-3">
            <MessageCircle size={16} aria-hidden="true" /> <span className="hidden sm:inline">Remind</span>
          </a>
        ) : (
          <span className="max-w-[5.5rem] text-right text-[12px] leading-tight text-slate-500">No WhatsApp number</span>
        )}
        {onRenewUser && (
          <button type="button" onClick={() => onRenewUser(user)}
            aria-label={`Renew ${user.name}`}
            className="inline-flex h-11 items-center justify-center rounded-lg border border-foil/70 px-4 text-[13.5px] font-semibold text-foil transition-colors hover:bg-foil hover:text-[rgb(var(--paper))]">
            Renew
          </button>
        )}
      </div>
    </li>
  );
};

const Group: React.FC<{
  id: string; title: string; items: WorkItem[]; footer?: React.ReactNode;
  gymName: string; onSelectUser?: (u: User) => void; onRenewUser?: (u: User) => void;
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
      <div className="flex items-baseline gap-3 border-b border-foil/50 pb-1">
        <h3 id={id} className="text-[15px] font-semibold text-slate-900">
          {title} <span className="ml-1 font-mono text-[14px] font-medium text-slate-500">{items.length}</span>
        </h3>
      </div>
      <ul ref={listRef} aria-labelledby={id} className="divide-y divide-slate-200">
        {shown.map((item) => <Row key={item.user._id} item={item} {...rest} />)}
      </ul>
      {(items.length > ROWS || footer) && (
        <div className="flex flex-wrap items-center gap-x-5 pt-1">
          {items.length > ROWS && (
            <button type="button" onClick={toggle} aria-expanded={open} className={LINK}>
              {open ? 'Show fewer' : `Show all ${items.length}`}
            </button>
          )}
          {footer}
        </div>
      )}
    </div>
  );
};

const TodayWork: React.FC<TodayWorkProps> = ({ work, state, onRetry, gymName, onSelectUser, onRenewUser, onOpenLapsed }) => {
  const total = work.lapsed.length + work.endingSoon.length;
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
    <button type="button" onClick={onOpenLapsed} className={LINK}>
      Open all lapsed members ({work.olderLapsed} more lapsed over 30 days ago)
    </button>
  );

  return (
    <section aria-labelledby="toCallH" className="min-w-0" onFocusCapture={(e) => { lastFocused.current = e.target as HTMLElement; }}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id="toCallH" ref={headingRef} tabIndex={-1} className="text-[24px] font-semibold leading-tight text-slate-900 outline-none sm:text-[28px]">
          {state !== 'ready' ? 'To call today' : total === 0 ? 'No one to call today' : `${total} ${total === 1 ? 'person' : 'people'} to call`}
        </h2>
        {state === 'ready' && total > 0 && (
          <p className="text-[14px] text-slate-500">Recently lapsed first, then memberships ending this week.</p>
        )}
      </div>

      {state === 'loading' ? (
        <div role="status" className="mt-5 space-y-4">
          <span className="sr-only">Loading members to call</span>
          {[0, 1, 2, 3].map((i) => <span key={i} aria-hidden="true" className="skeleton block h-12" />)}
        </div>
      ) : state === 'error' ? (
        <div role="alert" className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1">
          <p className="text-[14px] text-oxblood">Couldn't load members, so this list may be missing people.</p>
          <button type="button" onClick={onRetry} className={LINK}>Retry</button>
        </div>
      ) : total === 0 ? (
        <div className="mt-3 max-w-prose text-[14px] text-slate-600">
          <p>Every membership runs past next week, and no one lapsed in the last 30 days.</p>
          {olderNote}
        </div>
      ) : (
        <div className="mt-5 flex flex-col gap-7">
          {work.lapsed.length > 0 && (
            <Group id="lapsedH" title="Lapsed in the last 30 days" items={work.lapsed}
              gymName={gymName} onSelectUser={onSelectUser} onRenewUser={onRenewUser} footer={olderNote || undefined} />
          )}
          {work.endingSoon.length > 0 && (
            <Group id="endingH" title="Ending within 7 days" items={work.endingSoon}
              gymName={gymName} onSelectUser={onSelectUser} onRenewUser={onRenewUser}
              footer={work.lapsed.length === 0 ? olderNote || undefined : undefined} />
          )}
        </div>
      )}
    </section>
  );
};

export default TodayWork;
