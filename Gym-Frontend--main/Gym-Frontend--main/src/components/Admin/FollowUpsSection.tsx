import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { MessageCircle, Phone, RefreshCw, Search } from 'lucide-react';
import { hasPendingRenewal, type User } from '../../types/user';
import { cleanIndianPhone, getPhotoUrl, getPlanLabel, handleImageError, toISTDateString } from '../../utils/helpers';
import { firstName, reminderText, waLink, whenText } from '../../utils/dashboardWork';
import { useBrand } from '../../hooks/useBrand';
import { apiClient } from '../../utils/apiClient';

/**
 * Who the desk should message today. Each list is worked top to bottom: a reminder opens
 * WhatsApp with the message written, and the row drops into "Messaged today".
 */
type Tab = 'ending' | 'lapsed' | 'dues' | 'absent';
type Load = 'loading' | 'ready' | 'error';

interface AbsentMember {
  _id: string; name: string; phone: string; plan: string; endDate: string;
  lastCheckIn: string | null; daysAbsent: number;
}

interface Row {
  id: string;
  name: string;
  phone: string;
  plan: string;
  photo?: string;
  user?: User;
  /** Sort key within its list, smallest first */
  rank: number;
  status: string;
  tone: string;
  message: string;
}

interface Props {
  users: User[];
  usersState: Load;
  onRetryUsers: () => void;
  onSelectUser: (user: User) => void;
}

const DAY_MS = 864e5;
const istToday = () => toISTDateString(new Date());
const daysFrom = (today: string, iso: string): number | null => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : Math.round((Date.parse(toISTDateString(d)) - Date.parse(today)) / DAY_MS);
};
const dayMonth = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }).format(new Date(iso));
const timeText = (ms: number) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' }).format(new Date(ms));
const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

// Reminders sent today on this device, one key per IST day; older days are cleared on write
const SENT_PREFIX = 'followups.sent.';
const readSent = (day: string): Record<string, number> => {
  try {
    const raw = JSON.parse(localStorage.getItem(SENT_PREFIX + day) || '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch { return {}; }
};
const writeSent = (day: string, value: Record<string, number>) => {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith(SENT_PREFIX) && k !== SENT_PREFIX + day) localStorage.removeItem(k);
    }
    localStorage.setItem(SENT_PREFIX + day, JSON.stringify(value));
  } catch { /* storage blocked: the marks last until reload */ }
};
/** A guest's shop account is named "Name (Guest)"; the message should just say Name */
const plainName = (name: string) => name.replace(/\s*\(guest\)\s*$/i, '');

const TOOL = 'inline-flex min-h-11 min-w-11 items-center justify-center rounded-[10px] text-slate-600 transition-colors hover:bg-slate-200 hover:text-slate-900';
const SEG = 'relative flex min-h-10 cursor-pointer items-center justify-center rounded-[8px] px-3 text-[13.5px] transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-600';

function Segmented<T extends string | number>({ legend, name, value, options, onChange }: {
  legend: string; name: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void;
}) {
  return (
    <fieldset className="flex min-w-0 items-center gap-3">
      <legend className="sr-only">{legend}</legend>
      <span aria-hidden="true" className="shrink-0 text-[13px] text-slate-500">{legend}</span>
      <div className="segmented">
        {options.map(([v, label]) => (
          <label key={String(v)} className={`${SEG} ${value === v ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
            <input type="radio" name={name} checked={value === v} onChange={() => onChange(v)} className="sr-only" />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const TABS: Array<[Tab, string]> = [['ending', 'Ending soon'], ['lapsed', 'Lapsed'], ['dues', 'Store dues'], ['absent', 'Not coming in']];

const FollowUpsSection: React.FC<Props> = ({ users, usersState, onRetryUsers, onSelectUser }) => {
  const uid = useId();
  const gym = useBrand().name;
  const [tab, setTab] = useState<Tab>('ending');
  // Phones: the tab row scrolls sideways; a fade on the right says there is more
  const tabsRef = useRef<HTMLDivElement>(null);
  const [moreTabs, setMoreTabs] = useState(false);
  const checkTabsOverflow = useCallback(() => {
    const el = tabsRef.current;
    setMoreTabs(Boolean(el && el.scrollLeft + el.clientWidth < el.scrollWidth - 4));
  }, []);
  // Counts load later and widen the tabs: check again after each render (no-op when unchanged)
  useEffect(() => { checkTabsOverflow(); });
  useEffect(() => {
    window.addEventListener('resize', checkTabsOverflow);
    return () => window.removeEventListener('resize', checkTabsOverflow);
  }, [checkTabsOverflow]);
  const [endingDays, setEndingDays] = useState<3 | 7>(3);
  const [lapsedDays, setLapsedDays] = useState<30 | 0>(30);
  const [awayDays, setAwayDays] = useState<7 | 14>(7);
  const [query, setQuery] = useState('');
  const [today, setToday] = useState(istToday);
  const [sent, setSent] = useState<Record<string, number>>(() => readSent(istToday()));
  const [moved, setMoved] = useState('');
  /** undefined: nothing to move; null: go to the heading; a key: that row's Message link */
  const focusAfter = useRef<string | null | undefined>(undefined);
  const rootRef = useRef<HTMLDivElement>(null);
  const [absent, setAbsent] = useState<AbsentMember[]>([]);
  const [absentLoad, setAbsentLoad] = useState<Load>('loading');
  const absentSeq = useRef(0);

  const loadAbsent = useCallback(async () => {
    const id = ++absentSeq.current;
    setAbsentLoad('loading');
    try {
      const res = await apiClient(`/api/attendance/absent?days=${awayDays}`);
      const body = await res.json().catch(() => ({}));
      if (id !== absentSeq.current) return;
      if (!res.ok || body.status !== 'success' || !Array.isArray(body.data)) throw new Error('bad answer');
      setAbsent(body.data);
      setAbsentLoad('ready');
    } catch {
      if (id === absentSeq.current) setAbsentLoad('error');
    }
  }, [awayDays]);

  // Loaded up front so the tab can show its count
  useEffect(() => { loadAbsent(); }, [loadAbsent]);

  // A desk tab stays open for days: roll over to the new IST day when it comes
  useEffect(() => {
    const tick = () => setToday(istToday());
    const timer = window.setInterval(tick, 60_000);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, []);
  useEffect(() => { setSent(readSent(today)); }, [today]);

  const markSent = (key: string, name: string, nextKey: string | null) => {
    const next = { ...readSent(today), [key]: Date.now() };
    writeSent(today, next);
    setSent(next);
    setMoved(`${name} moved to Messaged today.`);
    focusAfter.current = nextKey;
  };

  // The row just messaged leaves the list, so carry focus to the next one (or the heading)
  useEffect(() => {
    if (focusAfter.current === undefined) return;
    const target = focusAfter.current
      ? rootRef.current?.querySelector<HTMLElement>(`[data-msg="${CSS.escape(focusAfter.current)}"]`)
      : rootRef.current?.querySelector<HTMLElement>('h1');
    focusAfter.current = undefined;
    target?.focus();
  }, [sent]);

  const lists = useMemo(() => {
    const ending: Row[] = [];
    const lapsed: Row[] = [];
    const dues: Row[] = [];
    const byId = new Map(users.map((u) => [String(u._id), u]));

    for (const u of users) {
      const base = { id: String(u._id), name: u.name, phone: u.phone, plan: u.plan, photo: u.photo, user: u };
      const due = Number(u.storeBalance) || 0;
      // Shop buyers without a membership are kept as guests, and they can owe too
      if (due > 0) {
        dues.push({
          ...base, rank: -due, status: rupees(due), tone: 'font-numeral font-semibold tabular-nums text-slate-900',
          message: `Hi ${firstName(plainName(u.name))}, a reminder from ${gym}: ${rupees(due)} is due on your shop account. You can clear it at the front desk on your next visit. – ${gym}`,
        });
      }
      if (u.isGuest) continue;
      // Unpaid joins and renewal requests belong to Renewals; a frozen membership isn't running out
      if (u.paymentStatus !== 'confirmed' || u.isFrozen || hasPendingRenewal(u)) continue;
      const left = daysFrom(today, u.endDate);
      if (left === null) continue;
      const row: Row = {
        ...base, rank: Math.abs(left), status: whenText(left, u.endDate),
        tone: left < 0 ? 'chip chip-bad' : left <= 1 ? 'chip chip-warn' : 'chip chip-mute',
        message: reminderText(u.name, gym, left, u.endDate),
      };
      if (left >= 0 && left <= endingDays) ending.push(row);
      else if (left < 0 && (lapsedDays === 0 || left >= -lapsedDays)) lapsed.push(row);
    }

    // The absent list comes from the server once; members changed here since (frozen, deleted,
    // renewed) are checked against the live list before anyone is messaged
    const away: Row[] = [];
    for (const m of absent) {
      const user = byId.get(String(m._id));
      if (users.length > 0 && (!user || user.isFrozen || user.paymentStatus !== 'confirmed')) continue;
      const endDate = user?.endDate || m.endDate;
      const name = user?.name || m.name;
      away.push({
        id: String(m._id), name, phone: user?.phone || m.phone, plan: user?.plan || m.plan, photo: user?.photo, user, rank: -m.daysAbsent,
        status: m.lastCheckIn ? `Last in ${m.daysAbsent} days ago` : `No check-in recorded, ${m.daysAbsent} days`,
        tone: m.daysAbsent >= 14 ? 'chip chip-warn' : 'chip chip-mute',
        message: m.lastCheckIn
          ? `Hi ${firstName(name)}, we haven't seen you at ${gym} for ${m.daysAbsent} days. Everything all right? Your membership runs until ${dayMonth(endDate)}, so come back in whenever suits you. – ${gym}`
          : `Hi ${firstName(name)}, checking in from ${gym}. Your membership runs until ${dayMonth(endDate)} and we'd love to see you in soon. – ${gym}`,
      });
    }

    const byRank = (rows: Row[]) => rows.sort((a, b) => a.rank - b.rank);
    return { ending: byRank(ending), lapsed: byRank(lapsed), dues: byRank(dues), absent: byRank(away) };
  }, [users, absent, gym, endingDays, lapsedDays, today]);

  const isSent = (t: Tab, r: Row) => Boolean(sent[`${t}:${r.id}`]);
  const left = (t: Tab) => lists[t].filter((r) => !isSent(t, r)).length;
  const ready = (t: Tab) => (t === 'absent' ? absentLoad : usersState) === 'ready';

  const load: Load = tab === 'absent' ? absentLoad : usersState;
  const q = query.trim().toLowerCase();
  const all = lists[tab];
  const shown = q ? all.filter((r) => r.name.toLowerCase().includes(q) || (r.phone || '').includes(q)) : all;
  const todo = shown.filter((r) => !isSent(tab, r));
  const done = shown.filter((r) => isSent(tab, r)).sort((a, b) => sent[`${tab}:${b.id}`] - sent[`${tab}:${a.id}`]);
  const headline = (() => {
    if (usersState !== 'ready' || absentLoad === 'loading') return 'People to remind today.';
    const people = new Set<string>();
    let anySent = false;
    for (const t of TABS.map(([id]) => id)) {
      if (t === 'absent' && absentLoad !== 'ready') continue;
      for (const r of lists[t]) {
        if (isSent(t, r)) anySent = true;
        else if (waLink(r.phone, '')) people.add(r.id);
      }
    }
    const note = absentLoad === 'error' ? ' (not counting Not coming in, which didn’t load)' : '';
    if (people.size > 0) return `${people.size} ${people.size === 1 ? 'person' : 'people'} to remind today${note}.`;
    return anySent ? `Everyone with a mobile number has been messaged today${note}.` : `No one to remind today${note}.`;
  })();

  const empty: Record<Tab, string> = {
    ending: `Nobody's membership ends in the next ${endingDays} days.`,
    lapsed: lapsedDays ? `Nobody's membership ended in the last ${lapsedDays} days.` : 'Nobody has a lapsed membership.',
    dues: 'Nobody owes the shop anything.',
    absent: `Nobody with a running membership has been away ${awayDays} days or more.`,
  };

  const renderRow = (r: Row, isDone: boolean, nextKey: string | null) => {
    const key = `${tab}:${r.id}`;
    const href = waLink(r.phone, r.message);
    const user = r.user;
    return (
      <li key={key} className={`grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-2.5 transition-colors hover:bg-slate-50 sm:grid-cols-[2.5rem_minmax(0,1fr)_13rem_auto] sm:px-5 ${isDone ? 'opacity-70' : ''}`}>
        <img src={getPhotoUrl(r.photo || '')} alt="" className="h-10 w-10 rounded-full object-cover ring-1 ring-slate-200" onError={handleImageError} />
        <div className="min-w-0">
          {user ? (
            <button type="button" onClick={() => onSelectUser(user)}
              className="-my-2.5 block min-h-11 max-w-full truncate py-2.5 text-left text-[15px] font-semibold text-slate-900 underline-offset-4 hover:underline">
              {r.name}
            </button>
          ) : (
            <span className="block truncate text-[15px] font-semibold text-slate-900">{r.name}</span>
          )}
          <p className="truncate text-[13px] text-slate-500">
            {getPlanLabel(r.plan)}
            {isDone && <span className="hidden sm:inline"> · Messaged {timeText(sent[key])}</span>}
          </p>
          <p className="text-[13px] sm:hidden">
            <span className={r.tone}>{r.status}</span>
            {isDone && <span className="text-slate-500"> · Messaged {timeText(sent[key])}</span>}
          </p>
        </div>
        <span className="hidden sm:block"><span className={`text-[14px] ${r.tone}`}>{r.status}</span></span>
        <div className="flex items-center justify-end gap-1">
          {href ? (
            <>
              <a href={`tel:+91${cleanIndianPhone(r.phone)}`} aria-label={`Call ${r.name}`} className={TOOL}>
                <Phone size={16} aria-hidden="true" />
              </a>
              <a href={href} target="_blank" rel="noopener noreferrer" data-msg={key} onClick={() => markSent(key, r.name, nextKey)}
                aria-label={`${isDone ? 'Message again' : 'Message'} ${r.name} on WhatsApp`}
                className="btn-outline press inline-flex !min-h-10 h-10 w-10 items-center justify-center gap-1.5 !px-0 text-[13.5px] sm:w-auto sm:!px-3">
                <MessageCircle size={16} aria-hidden="true" />
                <span className="hidden sm:inline">{isDone ? 'Again' : 'Message'}</span>
              </a>
            </>
          ) : (
            <span className="text-[13px] text-slate-500">No mobile number</span>
          )}
        </div>
      </li>
    );
  };

  return (
    <div ref={rootRef} className="max-w-5xl space-y-5 pb-12 enter">
      <p className="sr-only" aria-live="polite">{moved}</p>
      <header className="space-y-1">
        <h1 tabIndex={-1} className="text-[22px] font-semibold text-slate-900 outline-none">Follow-ups</h1>
        <p className="max-w-2xl text-[13.5px] text-slate-500">
          {headline}{' '}Message opens WhatsApp with the reminder written for you. It goes when you press send there.
        </p>
      </header>

      <div className="relative">
      <div ref={tabsRef} onScroll={checkTabsOverflow} className="desk-tabs" role="group" aria-label="List">
        {TABS.map(([id, label]) => {
          const n = ready(id) ? left(id) : 0;
          return (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => { setTab(id); setQuery(''); }}
              className="focus-visible:-outline-offset-2">
              {label}
              {n > 0 && <span className="chip chip-mute">{n}</span>}
            </button>
          );
        })}
      </div>
      {moreTabs && <span aria-hidden="true" data-testid="tabs-more" className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-white to-transparent" />}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-h-11">
          {tab === 'ending' && <Segmented legend="Ending within" name={`${uid}-end`} value={endingDays} options={[[3, '3 days'], [7, '7 days']]} onChange={setEndingDays} />}
          {tab === 'lapsed' && <Segmented legend="Ended within" name={`${uid}-lapse`} value={lapsedDays} options={[[30, '30 days'], [0, 'Any time']]} onChange={setLapsedDays} />}
          {tab === 'absent' && <Segmented legend="Away for" name={`${uid}-away`} value={awayDays} options={[[7, '7+ days'], [14, '14+ days']]} onChange={setAwayDays} />}
          {tab === 'dues' && <p className="flex min-h-11 items-center text-[13px] text-slate-500">Unpaid shop purchases on members' accounts, largest first.</p>}
        </div>
        <label className="relative block w-full sm:w-64">
          <span className="sr-only">Search this list</span>
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name or phone"
            className="input-field h-11 w-full min-w-0 pl-9 pr-3 text-base sm:text-[14px]" />
        </label>
      </div>

      {load === 'loading' && (
        <div role="status" className="desk-card space-y-3 p-4">
          <span className="sr-only">Loading {tab === 'absent' ? 'attendance' : 'members'}…</span>
          {[0, 1, 2, 3].map((i) => <span key={i} aria-hidden="true" className="skeleton block h-12" />)}
        </div>
      )}

      {load === 'error' && (
        <div role="alert" className="desk-card empty">
          <p className="text-[14px] font-semibold text-slate-900">Couldn't load {tab === 'absent' ? 'who has been coming in' : 'members'}.</p>
          <p className="text-[13.5px] text-slate-600">Check the connection, then try again.</p>
          <button type="button" onClick={tab === 'absent' ? loadAbsent : onRetryUsers} className="btn-outline press mt-3 inline-flex min-h-11 items-center gap-1.5 px-4 text-[14px]">
            <RefreshCw size={14} aria-hidden="true" /> Try again
          </button>
        </div>
      )}

      {load === 'ready' && (
        <>
          {todo.length > 0 ? (
            <>
              <div className="desk-card overflow-hidden">
              <div className="desk-card-head">
                <h2 className="text-[15px] font-semibold text-slate-900">To message <span className="ml-1 font-numeral text-[13px] font-normal text-slate-500">{todo.length}</span></h2>
                <p className="mt-0.5 max-w-3xl text-[13px] text-slate-500">Reads like: <q className="text-slate-600">{todo[0].message}</q></p>
              </div>
              <ol aria-label="To message" className="divide-y divide-slate-100">
                {todo.map((r, i) => renderRow(r, false, todo[i + 1] ? `${tab}:${todo[i + 1].id}` : todo[i - 1] ? `${tab}:${todo[i - 1].id}` : null))}
              </ol>
              </div>
            </>
          ) : (
            <div className="desk-card empty text-[14px] text-slate-600">
              {q && shown.length === 0 ? `Nobody here matches “${query.trim()}”.` : q ? `Nobody left to message matches “${query.trim()}”.` : done.length > 0 ? 'Everyone on this list has been messaged today.' : empty[tab]}
              {!q && done.length === 0 && tab === 'ending' && endingDays === 3 && (
                <span className="mt-3 block"><button type="button" onClick={() => setEndingDays(7)} className="btn-outline press min-h-11 px-4 text-[14px]">Look 7 days ahead</button></span>
              )}
              {!q && done.length === 0 && tab === 'absent' && awayDays === 14 && (
                <span className="mt-3 block"><button type="button" onClick={() => setAwayDays(7)} className="btn-outline press min-h-11 px-4 text-[14px]">Show people away 7+ days</button></span>
              )}
              {q && <span className="mt-3 block"><button type="button" onClick={() => setQuery('')} className="btn-outline press min-h-11 px-4 text-[14px]">Clear the search</button></span>}
            </div>
          )}

          {done.length > 0 && (
            <section aria-labelledby={`${uid}-done`} className="desk-card overflow-hidden">
              <h2 id={`${uid}-done`} className="desk-card-head text-[15px] font-semibold text-slate-900">
                Messaged today <span className="font-numeral text-[13px] font-normal text-slate-500">{done.length}</span>
              </h2>
              <ol aria-label="Messaged today" className="divide-y divide-slate-100">
                {done.map((r) => renderRow(r, true, todo[0] ? `${tab}:${todo[0].id}` : null))}
              </ol>
            </section>
          )}
        </>
      )}
    </div>
  );
};

export default FollowUpsSection;
