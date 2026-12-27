import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronLeft, Phone, RefreshCw, Search } from 'lucide-react';
import { useFeatures } from '../../hooks/useFeatures';
import { User, hasPendingRenewal } from '../../types/user';
import { getDaysLeft, getPhotoUrl, getPlanLabel, handleImageError } from '../../utils/helpers';

const MemberPlansPanel = React.lazy(() => import('./plans/MemberPlansPanel'));

/**
 * Trainer view: the members assigned to them (the server only sends those), read-only, with each
 * member's diet and workout plans. Opening a member and coming back keeps the search and returns
 * focus to the same row.
 */
interface Props {
  users: User[];
  usersState?: 'loading' | 'error' | 'ready';
  onRetry?: () => void;
}

const LINK = 'font-semibold text-foil underline decoration-1 underline-offset-4 hover:text-slate-900';
const SEARCH_FROM = 6; // with fewer members a search box is just clutter

const longDate = (d?: string) => {
  const t = d ? new Date(d) : null;
  return t && !Number.isNaN(t.getTime())
    ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }).format(t)
    : '';
};

type Tone = 'ok' | 'due' | 'off';
const dates = (u: User): { text: string; tone: Tone } => {
  if (!u.endDate || Number.isNaN(new Date(u.endDate).getTime())) return { text: 'No end date', tone: 'off' };
  const left = getDaysLeft(u.endDate);
  if (left < 0) { const ago = -left; return { text: `Ended ${ago} ${ago === 1 ? 'day' : 'days'} ago`, tone: 'off' }; }
  if (left === 0) return { text: 'Ends today', tone: 'due' };
  if (left <= 7) return { text: `Ends in ${left} ${left === 1 ? 'day' : 'days'}`, tone: 'due' };
  return { text: `Till ${longDate(u.endDate)}`, tone: 'ok' };
};
const standing = (u: User): { text: string; tone: Tone } => {
  if (u.isFrozen) return { text: 'Paused', tone: 'off' };
  const d = dates(u);
  // A renewal request leaves the old dates in place: say it is waiting, alongside them
  if (hasPendingRenewal(u)) return { text: `${d.text}, renewal not confirmed yet`, tone: d.tone === 'ok' ? 'due' : d.tone };
  if (u.paymentStatus === 'pending') return { text: `${d.text}, payment not confirmed yet`, tone: d.tone === 'ok' ? 'due' : d.tone };
  return d;
};
const last10 = (v: string) => v.replace(/\D/g, '').slice(-10);
const TONE: Record<Tone, string> = { ok: 'text-slate-500', due: 'text-amber-500', off: 'text-oxblood' };

const TrainerMembersSection: React.FC<Props> = ({ users, usersState = 'ready', onRetry }) => {
  const features = useFeatures();
  const uid = useId();
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const returnTo = useRef<string | null>(null);
  const openName = useRef('');
  const nameRef = useRef<HTMLHeadingElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);

  const sorted = useMemo(() => [...users].sort((a, b) => a.name.localeCompare(b.name)), [users]);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    // Digits-only queries search phones (ignoring +91, a leading 0 and spaces); anything else searches names
    const phoneQuery = !/[a-z]/i.test(s) ? last10(s) : '';
    return sorted.filter((u) => !s
      || u.name.toLowerCase().includes(s)
      || (phoneQuery.length >= 3 && last10(u.phone || '').includes(phoneQuery)));
  }, [sorted, q]);

  // Always show the latest copy of the open member (the list refetches in the background)
  const open = openId ? users.find((u) => String(u._id) === openId) || null : null;
  const soon = users.filter((u) => !u.isFrozen && u.paymentStatus !== 'pending' && getDaysLeft(u.endDate) >= 0 && getDaysLeft(u.endDate) <= 7).length;

  // Keyed on the id, so a background refetch (a new copy of the same member) doesn't move focus
  const openKey = open ? String(open._id) : null;
  useEffect(() => {
    if (openKey) { nameRef.current?.focus(); return; }
    if (returnTo.current) {
      const row = document.querySelector<HTMLButtonElement>(`[data-member="${returnTo.current}"]`);
      (row || listHeading.current)?.focus(); // the row may be hidden by the search
      returnTo.current = null;
    }
  }, [openKey]);

  // The open member was unassigned (or removed) meanwhile: say so instead of silently switching views
  useEffect(() => {
    if (openId && !open && usersState === 'ready') {
      setNotice(`${openName.current || 'That member'} is no longer in your list.`);
      returnTo.current = null;
      setOpenId(null);
      requestAnimationFrame(() => listHeading.current?.focus());
    }
  }, [openId, open, usersState]);

  /* ---------------- one member */
  if (open) {
    const st = standing(open);
    return (
      <div className="max-w-4xl space-y-6 pb-12 animate-tabFade">
        <button type="button" onClick={() => setOpenId(null)}
          className="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-[3px] px-2 text-[13.5px] font-semibold text-slate-600 hover:bg-slate-200 hover:text-slate-900">
          <ChevronLeft size={16} aria-hidden="true" /> My members
        </button>
        <header className="flex items-center gap-4 border-b border-foil/50 pb-5">
          <img src={getPhotoUrl(open.photo)} onError={handleImageError} alt="" className="h-16 w-16 shrink-0 rounded-[2px] object-cover" />
          <div className="min-w-0 space-y-0.5">
            <h1 ref={nameRef} tabIndex={-1} className="truncate text-[22px] font-semibold text-slate-900 outline-none">{open.name}</h1>
            <p className="text-[13.5px] text-slate-600">
              {getPlanLabel(open.plan)} · <span className={TONE[st.tone]}>{st.text}</span>
            </p>
            {open.phone && (
              <a href={`tel:${open.phone.replace(/[^\d+]/g, '')}`} aria-label={`Call ${open.name}, ${open.phone}`}
                className="-ml-1 inline-flex min-h-11 items-center gap-1.5 rounded-[3px] px-1 font-mono text-[13.5px] text-slate-700 hover:text-slate-900">
                <Phone size={14} aria-hidden="true" /> {open.phone}
              </a>
            )}
          </div>
        </header>
        {features.plans ? (
          <React.Suspense fallback={<div role="status" className="space-y-2"><span className="sr-only">Loading plans…</span><span aria-hidden="true" className="skeleton block h-24" /></div>}>
            <MemberPlansPanel userId={String(open._id)} memberName={open.name} memberEmail={open.email} endDate={open.endDate} />
          </React.Suspense>
        ) : <p className="py-4 text-[14px] text-slate-500">Diet and workout plans are turned off at this gym.</p>}
      </div>
    );
  }

  /* ---------------- the list */
  const summary = usersState === 'ready' && users.length > 0
    ? `${users.length} ${users.length === 1 ? 'member is' : 'members are'} assigned to you.${soon ? ` ${soon} ${soon === 1 ? 'membership ends' : 'memberships end'} this week.` : ''}`
    : 'Members the owner or front desk has assigned to you.';

  return (
    <div className="max-w-4xl space-y-5 pb-12 animate-tabFade">
      <header className="space-y-1">
        <h1 ref={listHeading} tabIndex={-1} className="text-[22px] font-semibold text-slate-900 outline-none">My members</h1>
        <p className="text-[13.5px] text-slate-500">{summary}</p>
      </header>
      <p aria-live="polite" className={notice ? 'border-l-2 border-amber-500 pl-3 text-[14px] text-slate-800' : 'sr-only'}>{notice}</p>

      {usersState === 'ready' && (users.length >= SEARCH_FROM || q !== '') && (
        <div role="search" className="relative max-w-sm">
          <label htmlFor={`${uid}-q`} className="sr-only">Search your members</label>
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input id={`${uid}-q`} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or phone"
            autoComplete="off" className="input-field h-11 w-full pl-9 text-base sm:text-[14px]" />
        </div>
      )}

      {usersState === 'loading' && users.length === 0 && (
        <div role="status" className="divide-y divide-slate-200 border-t border-foil/50">
          <span className="sr-only">Loading your members…</span>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} aria-hidden="true" className="flex items-center gap-3 py-3">
              <span className="skeleton h-11 w-11 shrink-0 rounded-full" />
              <span className="flex-1 space-y-2"><span className="skeleton block h-3.5 w-40 max-w-full" /><span className="skeleton block h-3 w-28" /></span>
            </div>
          ))}
        </div>
      )}

      {usersState === 'error' && users.length === 0 && (
        <div className="border-l-2 border-amber-500 pl-4">
          <p className="text-[14px] font-semibold text-slate-900">Couldn't load your members.</p>
          <p className="text-[13.5px] text-slate-600">Check the connection, then try again.</p>
          {onRetry && (
            <button type="button" onClick={onRetry} className={`mt-1 inline-flex min-h-11 items-center gap-1.5 text-[13.5px] ${LINK}`}>
              <RefreshCw size={14} aria-hidden="true" /> Try again
            </button>
          )}
        </div>
      )}

      {usersState === 'ready' && users.length === 0 && (
        <p className="border-t border-foil/50 pt-4 text-[14px] text-slate-600">
          No members are assigned to you yet. The owner or front desk can assign one from the member’s page.
        </p>
      )}

      {users.length > 0 && (list.length === 0 ? (
        <p className="border-t border-foil/50 pt-4 text-[14px] text-slate-600">No member matches “{q.trim()}”.</p>
      ) : (
        <ul aria-label="Your members" className="divide-y divide-slate-200 border-t border-foil/50">
          {list.map((u) => {
            const st = standing(u);
            return (
              <li key={u._id}>
                <button type="button" data-member={u._id}
                  onClick={() => { returnTo.current = String(u._id); openName.current = u.name; setNotice(''); setOpenId(String(u._id)); }}
                  className="-mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center gap-3 rounded-[3px] px-2 py-3 text-left transition-colors hover:bg-slate-200">
                  <img src={getPhotoUrl(u.photo)} onError={handleImageError} alt="" loading="lazy"
                    className="h-11 w-11 shrink-0 rounded-[2px] object-cover" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-slate-900">{u.name}</span>
                    <span className="block text-[13px]">
                      <span className="text-slate-500">{getPlanLabel(u.plan)} · </span>
                      <span className={TONE[st.tone]}>{st.text}</span>
                    </span>
                  </span>
                  <ChevronLeft size={16} aria-hidden="true" className="shrink-0 rotate-180 text-slate-500" />
                </button>
              </li>
            );
          })}
        </ul>
      ))}
    </div>
  );
};

export default TrainerMembersSection;
