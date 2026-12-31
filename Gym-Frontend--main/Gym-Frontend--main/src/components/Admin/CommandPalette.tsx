import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, ExternalLink, RefreshCw, Search, UserPlus, X, type LucideIcon } from 'lucide-react';
import { hasPendingRenewal, type User } from '../../types/user';
import { useAuthStore, canOpenSection } from '../../store/useAuthStore';
import { useDialogStore } from '../../store/useDialogStore';
import { cleanIndianPhone, getPlanLabel, toISTDateString } from '../../utils/helpers';
import { Avatar } from './AdminPageHeader';
import { whenText } from '../../utils/dashboardWork';
import { NAV_GROUPS } from './adminNav';
import { useFeatures } from '../../hooks/useFeatures';
import { sectionAllowed } from '../../config/features';

/**
 * Ctrl+K: one box to find a member (by name, phone or the number on their receipt),
 * jump to any page this person may open, or start a common task.
 */
interface Props {
  isOpen: boolean;
  onClose: () => void;
  users: User[];
  usersState: 'loading' | 'ready' | 'error';
  onSelectUser: (user: User) => void;
  onNavigateSection: (sectionId: string) => void;
  onSyncData: () => void;
  /** Left out for staff who can't open Members */
  onAddMember?: () => void;
  /** 'pay': "Record payment" from the top line. Only members are listed, and the one picked goes to onPickForPayment. */
  mode?: 'find' | 'pay';
  onPickForPayment?: (user: User) => void;
}

type Action = { kind: 'action'; key: string; label: string; words: string; icon: LucideIcon; run: () => void };
type Page = { kind: 'page'; key: string; id: string; label: string; words: string; group: string; icon: LucideIcon };
type Item = { kind: 'member'; key: string; user: User } | Action | Page;

const MEMBER_LIMIT = 8;
const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const tokens = (s: string) => norm(s).split(/[\s&/,.-]+/).filter(Boolean);
/** Every word typed starts some word of the target: "add member", "check in", "mehta aarav" */
const allWordsMatch = (typed: string[], target: string) => {
  const words = tokens(target);
  return typed.length > 0 && typed.every((t) => words.some((w) => w.startsWith(t)));
};

/** Receipts print RCP-/MEM- plus the last 8 characters of the member's id (O typed for 0 is fine) */
const memberCode = (raw: string): string | null => {
  const c = raw.trim().toLowerCase().replace(/\s+/g, '');
  const m = c.match(/^(?:mem|rcp)-?([0-9a-fo]{8})$/) || c.match(/^([0-9a-fo]{8})$/);
  return m ? m[1].replace(/o/g, '0') : null;
};

/** The digits of a phone search, without +91 or a leading 0 */
const phoneDigits = (raw: string): string | null => {
  const t = raw.trim();
  if (!/^\+?[\d\s().-]+$/.test(t)) return null;
  let d = t.replace(/\D/g, '');
  if (t.startsWith('+91') || (d.length > 10 && d.startsWith('91'))) d = d.slice(2);
  d = d.replace(/^0+/, '');
  return d.length >= 3 ? d : null;
};

const dateFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const memberStatus = (u: User, today: string): { text: string; tone: string } => {
  if (u.isGuest) return { text: 'Shop customer', tone: 'chip-mute' };
  if (u.isFrozen) return { text: 'Frozen', tone: 'chip-info' };
  if (hasPendingRenewal(u)) return { text: 'Renewal waiting for approval', tone: 'chip-warn' };
  if (u.paymentStatus !== 'confirmed') return { text: 'Payment not confirmed', tone: 'chip-warn' };
  const end = new Date(u.endDate);
  if (Number.isNaN(end.getTime())) return { text: '', tone: '' };
  const left = Math.round((Date.parse(toISTDateString(end)) - Date.parse(today)) / 864e5);
  if (left > 30) return { text: `Active until ${dateFmt.format(end)}`, tone: 'chip-ok' };
  return { text: whenText(left, u.endDate), tone: left < 0 ? 'chip-bad' : left <= 7 ? 'chip-warn' : 'chip-ok' };
};

const CommandPalette: React.FC<Props> = ({ isOpen, onClose, users, usersState, onSelectUser, onNavigateSection, onSyncData, onAddMember, mode = 'find', onPickForPayment }) => {
  const paying = mode === 'pay' && Boolean(onPickForPayment);
  const uid = useId();
  const staff = useAuthStore((st) => st.staff);
  const features = useFeatures();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [viewportH, setViewportH] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const restoreFocus = useRef(true);
  const downOnBackdrop = useRef(false);

  // Fresh each time it opens; focus goes back where it came from, unless a page was opened
  useEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement as HTMLElement | null;
    restoreFocus.current = true;
    setQuery('');
    setActive(0);
    inputRef.current?.focus();
    return () => { if (restoreFocus.current && opener && document.contains(opener)) opener.focus(); };
  }, [isOpen]);

  // On phones the on-screen keyboard shrinks the visible area; size the sheet to what is left
  useEffect(() => {
    if (!isOpen || !window.visualViewport) return;
    const vv = window.visualViewport;
    const update = () => setViewportH(vv.height);
    update();
    vv.addEventListener('resize', update);
    return () => vv.removeEventListener('resize', update);
  }, [isOpen]);

  const typed = tokens(query);
  const q = typed.join(' ');

  const { members, memberTotal } = useMemo(() => {
    if (!q) return { members: [] as User[], memberTotal: 0 };
    const code = memberCode(query);
    const digits = phoneDigits(query);
    const ranked: Array<[number, User]> = [];
    for (const u of users) {
      let rank: number | null = null;
      if (code && String(u._id).toLowerCase().endsWith(code)) rank = 0;
      if (rank === null && digits) {
        const phone = cleanIndianPhone(u.phone) || (u.phone || '').replace(/\D/g, '');
        rank = phone.startsWith(digits) ? 0 : phone.includes(digits) ? 1 : null;
      }
      if (rank === null && !digits && !code) {
        const name = norm(u.name);
        if (name.startsWith(q)) rank = 0;
        else if (allWordsMatch(typed, u.name)) rank = 1;
        else if (name.includes(q)) rank = 2;
        else if (q.length >= 3 && norm(u.email || '').includes(q)) rank = 3;
      }
      // Current members first, then lapsed and guests
      if (rank !== null) ranked.push([rank * 2 + (u.isGuest || u.isFrozen ? 1 : 0), u]);
    }
    ranked.sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name));
    return { members: ranked.slice(0, MEMBER_LIMIT).map(([, u]) => u), memberTotal: ranked.length };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, query, users]);

  const actions = useMemo(() => {
    const list: Action[] = [];
    if (paying) return list;
    if (onAddMember) list.push({ kind: 'action', key: 'a-add', label: 'Add a member', words: 'add new member join register signup', icon: UserPlus, run: onAddMember });
    list.push({ kind: 'action', key: 'a-sync', label: 'Refresh the member list', words: 'refresh reload sync update member list', icon: RefreshCw, run: onSyncData });
    if (features.onlineJoin) list.push({ kind: 'action', key: 'a-join', label: 'Open the public join page', words: 'open public join page form signup website', icon: ExternalLink, run: () => { window.open('/join', '_blank', 'noopener,noreferrer'); } });
    return typed.length ? list.filter((a) => allWordsMatch(typed, `${a.label} ${a.words}`)) : list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, onAddMember, onSyncData, features.onlineJoin, paying]);

  const pages = useMemo(() => {
    const list: Page[] = [];
    if (paying) return list;
    for (const g of NAV_GROUPS) {
      for (const it of g.items) {
        if (!canOpenSection(staff, it.id) || !sectionAllowed(it.id, features)) continue;
        const words = `${it.label} ${it.keywords || ''}`;
        if (typed.length && !allWordsMatch(typed, words)) continue;
        list.push({ kind: 'page', key: `p-${it.id}`, id: it.id, label: it.label, words, group: g.title, icon: it.icon });
      }
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, staff, features, paying]);

  const items: Item[] = useMemo(
    () => [...members.map((user): Item => ({ kind: 'member', key: `m-${user._id}`, user })), ...actions, ...pages],
    [members, actions, pages],
  );
  const current = Math.min(active, Math.max(0, items.length - 1));
  const optionId = (key: string) => `${uid}-${key}`;
  const activeKey = items[current]?.key;

  useEffect(() => {
    if (isOpen && activeKey) document.getElementById(optionId(activeKey))?.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, items, isOpen]);

  const choose = (item: Item | undefined) => {
    if (!item) return;
    if (item.kind === 'page') restoreFocus.current = false;
    onClose();
    if (item.kind === 'member') (paying && onPickForPayment ? onPickForPayment : onSelectUser)(item.user);
    else if (item.kind === 'action') item.run();
    else onNavigateSection(item.id);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (useDialogStore.getState().active) return;
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const handled = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === 'Escape') { handled(); onClose(); return; }
    if (e.key === 'Tab') {
      // Keep focus inside: the search box, and the close button where it shows
      handled();
      const close = e.currentTarget.querySelector<HTMLElement>('[data-close]');
      // Close only shows below the sm breakpoint (640px)
      const wide = typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 640px)').matches;
      const stops = [inputRef.current, close && !wide ? close : null].filter(Boolean) as HTMLElement[];
      const i = stops.indexOf(document.activeElement as HTMLElement);
      stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
      return;
    }
    // Moving and choosing belong to the search box; Enter on Close should just close
    if (e.target !== inputRef.current) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      handled();
      if (items.length) setActive((current + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
    } else if (e.key === 'Home' && e.ctrlKey) { handled(); setActive(0); }
    else if (e.key === 'End' && e.ctrlKey) { handled(); setActive(items.length - 1); }
    else if (e.key === 'Enter') { handled(); choose(items[current]); }
  };

  if (!isOpen) return null;

  const today = toISTDateString(new Date());
  const membersNotReady = q.length > 0 && usersState !== 'ready' && members.length === 0;
  const status = !q
    ? (paying ? 'Type the name or phone of the member who is paying.' : '')
    : membersNotReady
      ? usersState === 'loading' ? 'Members are still loading. Try again in a moment.' : "Members couldn't load, so only pages are searched."
      : items.length === 0
        ? `Nothing matches “${query.trim()}”.`
        : `${items.length} ${items.length === 1 ? 'result' : 'results'}${members.length ? `, ${memberTotal} ${memberTotal === 1 ? 'member' : 'members'}` : ''}.`;

  const option = (item: Item, body: React.ReactNode, label?: string) => {
    const on = item.key === activeKey;
    return (
      <li key={item.key} id={optionId(item.key)} role="option" aria-selected={on} aria-label={label}
        onMouseMove={() => { if (!on) setActive(items.indexOf(item)); }}
        onClick={() => choose(item)}
        className={`mx-2 flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-3 py-1.5 ${on ? 'bg-[rgb(var(--surface-100))]' : ''}`}>
        {body}
        {on && <CornerDownLeft size={15} aria-hidden="true" className="hidden shrink-0 text-[rgb(var(--surface-400))] sm:block" />}
      </li>
    );
  };
  const group = (id: string, title: string, children: React.ReactNode) => (
    <li role="presentation">
      <p id={`${uid}-${id}`} className="px-5 pb-1 pt-3 text-[12px] font-semibold text-[rgb(var(--surface-500))]">{title}</p>
      <ul role="group" aria-labelledby={`${uid}-${id}`}>{children}</ul>
    </li>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink/40 animate-fadeIn sm:p-4 sm:pt-[12vh]"
      onPointerDown={(e) => { downOnBackdrop.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && downOnBackdrop.current) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={paying ? 'Record a payment: find the member' : 'Find a member or page'} tabIndex={-1}
        onKeyDown={onKeyDown}
        // Clicking anywhere but the box or a button keeps typing and the arrow keys working
        onMouseDown={(e) => { if (!(e.target as HTMLElement).closest('input, button')) { e.preventDefault(); inputRef.current?.focus(); } }}
        style={viewportH ? ({ '--vvh': `${viewportH}px` } as React.CSSProperties) : undefined}
        className="flex h-[var(--vvh,100dvh)] w-full flex-col overflow-hidden bg-white shadow-[var(--sh-2xl)] outline-none animate-slideUp sm:h-auto sm:max-h-[70vh] sm:max-w-[600px] sm:rounded-2xl sm:border sm:border-[rgb(var(--surface-200))]">
        {paying && (
          <p className="border-b border-[rgb(var(--surface-200))] bg-[rgb(var(--surface-50))] px-5 py-2.5 text-[13px] text-[rgb(var(--surface-600))]">
            <b className="font-semibold text-[rgb(var(--ink))]">Record a payment.</b> Pick the member; their renewal form opens with the plan and amount.
          </p>
        )}
        <div className="flex items-center gap-3 border-b border-[rgb(var(--surface-200))] pl-5 pr-1 sm:pr-4">
          <Search size={18} aria-hidden="true" className="shrink-0 text-[rgb(var(--surface-400))]" />
          <input
            ref={inputRef}
            role="combobox"
            aria-label={paying ? 'Find the member who is paying' : 'Find a member or page'}
            aria-expanded={items.length > 0}
            aria-controls={`${uid}-list`}
            aria-activedescendant={activeKey ? optionId(activeKey) : undefined}
            aria-autocomplete="list"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActive(0); }}
            placeholder={paying ? 'Member name or phone' : 'Name, phone, receipt number or page'}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            className="h-14 min-w-0 flex-1 bg-transparent text-[16px] text-[rgb(var(--ink))] placeholder:text-[rgb(var(--surface-400))] !outline-none"
          />
          <kbd aria-hidden="true" className="st-kbd hidden sm:inline-flex">Esc</kbd>
          <button type="button" data-close onClick={onClose} aria-label="Close" className="st-icon-btn !h-11 !w-11 sm:hidden">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <p role="status" className="sr-only">{status}</p>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2">
          {(membersNotReady || (paying && !q)) && <p className="px-5 pt-4 text-[13.5px] text-[rgb(var(--surface-500))]" aria-hidden="true">{status}</p>}

          {items.length > 0 && (
            <ul id={`${uid}-list`} role="listbox" aria-label="Results">
              {members.length > 0 && group('m', memberTotal > MEMBER_LIMIT ? `Members, best ${MEMBER_LIMIT} of ${memberTotal}` : 'Members', members.map((u) => {
                const st = memberStatus(u, today);
                return option({ kind: 'member', key: `m-${u._id}`, user: u }, (
                  <>
                    <Avatar name={u.name} photo={u.photo} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px] font-semibold text-[rgb(var(--ink))]">{u.name}</span>
                      <span className="st-num block truncate text-[12.5px] text-[rgb(var(--surface-500))]">
                        {[u.isGuest ? '' : getPlanLabel(u.plan), u.phone].filter(Boolean).join(' · ')}
                        {st.text && <span className="sm:hidden">{` · ${st.text}`}</span>}
                      </span>
                    </span>
                    {st.text && <span className="hidden shrink-0 sm:block"><span className={`chip ${st.tone}`}>{st.text}</span></span>}
                  </>
                ));
              }))}

              {actions.length > 0 && group('a', 'Do', actions.map((a) => option(a, (
                <>
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[rgb(var(--surface-100))] text-[rgb(var(--surface-600))]"><a.icon size={16} aria-hidden="true" /></span>
                  <span className="flex-1 text-[14.5px] text-[rgb(var(--ink))]">{a.label}</span>
                </>
              ), a.label)))}

              {pages.length > 0 && group('p', 'Go to', pages.map((p) => option(p, (
                <>
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[rgb(var(--surface-100))] text-[rgb(var(--surface-600))]"><p.icon size={16} aria-hidden="true" /></span>
                  <span className="flex-1 text-[14.5px] text-[rgb(var(--ink))]">{p.label}</span>
                  <span className="text-[12.5px] text-[rgb(var(--surface-500))]">{p.group}</span>
                </>
              ), p.label)))}
            </ul>
          )}

          {items.length === 0 && !membersNotReady && !(paying && !q) && (
            <div aria-hidden="true" className="empty">
              <span className="empty-icon"><Search size={20} /></span>
              <b>{status}</b>
              <span className="text-[13px]">{paying ? 'Try part of a name or the last digits of a phone number.' : 'Try part of a name, the last digits of a phone number, or a page like Renewals.'}</span>
            </div>
          )}
        </div>

        <p className="hidden items-center gap-x-4 gap-y-1 border-t border-[rgb(var(--surface-200))] bg-[rgb(var(--surface-50))] px-5 py-2.5 text-[12.5px] text-[rgb(var(--surface-500))] sm:flex">
          <span className="inline-flex items-center gap-1.5"><kbd className="st-kbd">↑</kbd><kbd className="st-kbd">↓</kbd> to move</span>
          <span className="inline-flex items-center gap-1.5"><kbd className="st-kbd">Enter</kbd> to {paying ? 'pick' : 'open'}</span>
          <span className="inline-flex items-center gap-1.5"><kbd className="st-kbd">Esc</kbd> to close</span>
          <span className="ml-auto inline-flex items-center gap-1.5"><kbd className="st-kbd">Ctrl K</kbd> from anywhere</span>
        </p>
      </div>
    </div>
  );
};

export default CommandPalette;
