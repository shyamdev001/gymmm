import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import { ArrowLeft, Mail, MessageCircle, Phone, Plus, RefreshCw, Search, Trash2, UserPlus, X } from 'lucide-react';
import { useHasAction } from '../../store/useAuthStore';
import {
  ContactInquiry, InquiryCounts, InquirySource, InquiryStatus,
  getContactInquiries, updateInquiry, deleteInquiry, createLead,
} from '../../utils/apiClient';
import { useBrand } from '../../hooks/useBrand';
import { uiConfirm, useDialogStore } from '../../store/useDialogStore';
import { setLeaveGuard } from '../../store/leaveGuard';
import { cleanIndianPhone, todayIST } from '../../utils/helpers';
import { firstName, waLink } from '../../utils/dashboardWork';
import { typePhone } from '../../utils/helpers';

type FilterId = 'open' | 'unread' | 'followup' | 'replied' | 'joined' | 'closed';
const FILTERS: { id: FilterId; label: string }[] = [
  { id: 'open', label: 'Open' },
  { id: 'unread', label: 'New' },
  { id: 'followup', label: 'Follow up today' },
  { id: 'replied', label: 'Replied' },
  { id: 'joined', label: 'Joined' },
  { id: 'closed', label: 'Not interested' },
];

const STATUS_WORD: Record<InquiryStatus, string> = {
  unread: 'New', read: 'Seen', replied: 'Replied', joined: 'Joined', closed: 'Not interested',
};
const STATUS_TONE: Record<InquiryStatus, string> = {
  unread: 'text-brand-700 font-semibold', read: 'text-slate-500', replied: 'text-slate-500', joined: 'text-emerald-500', closed: 'text-slate-500',
};
const SOURCE_LABEL: Record<InquirySource, string> = {
  website: 'Website', 'walk-in': 'Walk-in', phone: 'Phone call', instagram: 'Instagram', referral: 'Referral', other: 'Other',
};

const LINK = 'font-semibold text-brand-700 underline decoration-brand-500/30 decoration-1 underline-offset-4 hover:decoration-brand-500';
const TOOL = 'inline-flex min-h-11 min-w-11 items-center justify-center rounded-[10px] text-slate-600 transition-colors hover:bg-slate-200 hover:text-slate-900';
const INPUT = 'input-field h-11 w-full min-w-0 px-3 text-base sm:text-[14px] aria-[invalid=true]:border-rose-500';
const LABEL = 'desk-label';
const CONTACT = 'inline-flex min-h-11 max-w-full items-center gap-2 rounded-[10px] border border-slate-300 px-3.5 text-[13.5px] font-semibold text-slate-800 transition-colors hover:border-slate-400';

// ---------------------------------------------------------------- dates (IST)

const IST_MS = 5.5 * 3600 * 1000;
const istYmd = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
const dateInput = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : istYmd(d);
};
const daysFromToday = (n: number) => {
  const d = new Date(Date.now() + IST_MS);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
// Follow-ups are stored at IST noon so the date never shifts across time zones
const toFollowUpIso = (ymd: string) => (ymd ? `${ymd}T12:00:00+05:30` : null);
const shortDate = (ymd: string) =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(`${ymd}T12:00:00+05:30`));

const receivedAgo = (iso: string) => {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const mins = Math.floor((Date.now() - t) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60) return `${Math.floor(mins / 60)} hr ago`;
  const days = Math.floor(mins / (24 * 60));
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return shortDate(istYmd(new Date(t)));
};

/** "Follow up today", "Follow up tomorrow", "Overdue since 12 Dec", "Follow up 26 Dec". */
const followUpText = (iso?: string | null): { text: string; due: boolean } | null => {
  const ymd = dateInput(iso);
  if (!ymd) return null;
  const today = daysFromToday(0);
  if (ymd === today) return { text: 'Follow up today', due: true };
  if (ymd < today) return { text: `Overdue since ${shortDate(ymd)}`, due: true };
  if (ymd === daysFromToday(1)) return { text: 'Follow up tomorrow', due: false };
  return { text: `Follow up ${shortDate(ymd)}`, due: false };
};

const isOpen = (s: InquiryStatus) => s !== 'joined' && s !== 'closed';

// ---------------------------------------------------------------- the page

interface Props {
  /** Called after any change so the sidebar badge can refresh */
  onCountsChange?: (counts: InquiryCounts) => void;
  /** Opens Add Member pre-filled with this lead's details */
  onConvertToMember?: (lead: ContactInquiry) => void;
  /** A lead changed outside this page (e.g. marked joined after "Add as member"). */
  updatedLead?: ContactInquiry | null;
}

type Load = 'loading' | 'ready' | 'error';

const InboxSection: React.FC<Props> = ({ onCountsChange, onConvertToMember, updatedLead }) => {
  const brand = useBrand();
  const canDelete = useHasAction('deleteInquiries');
  const [filter, setFilter] = useState<FilterId>('open');
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [items, setItems] = useState<ContactInquiry[]>([]);
  const [counts, setCounts] = useState<InquiryCounts | null>(null);
  const [load, setLoad] = useState<Load>('loading');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  // The open inquiry is kept as its own copy, so a search that hides it doesn't close it
  const [selected, setSelected] = useState<ContactInquiry | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const reqRef = useRef(0);
  // Which filter and search the list on screen belongs to: a different one shows loading, not old rows
  const itemsKeyRef = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const detailHeadingRef = useRef<HTMLHeadingElement>(null);
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const countsCb = useRef(onCountsChange);
  countsCb.current = onCountsChange;

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  const takeCounts = (c: InquiryCounts | null) => {
    if (!c) return;
    setCounts(c);
    countsCb.current?.(c);
  };

  const fetchList = useCallback(async () => {
    const id = ++reqRef.current;
    const key = `${filter}|${debounced}`;
    const sameList = itemsKeyRef.current === key;
    if (!sameList) setLoad('loading');
    setRefreshing(true);
    try {
      const res = await getContactInquiries({ status: filter, q: debounced });
      if (id !== reqRef.current) return;
      itemsKeyRef.current = key;
      setItems(res.items);
      // The open inquiry follows the server too (status, note), when it is in this list
      setSelected((prev) => (prev ? res.items.find((i) => i._id === prev._id) ?? prev : null));
      takeCounts(res.counts);
      setLoad('ready');
      setRefreshFailed(false);
    } catch {
      if (id !== reqRef.current) return;
      // Keep the same list on screen when only a refresh failed; a new filter or search shows the error
      setLoad(sameList ? 'ready' : 'error');
      setRefreshFailed(true);
    } finally {
      if (id === reqRef.current) setRefreshing(false);
    }
  }, [filter, debounced]);

  useEffect(() => { fetchList(); }, [fetchList]);

  useEffect(() => {
    if (!updatedLead) return;
    setItems((prev) => prev.map((i) => (i._id === updatedLead._id ? updatedLead : i)));
    setSelected((prev) => (prev && prev._id === updatedLead._id ? updatedLead : prev));
  }, [updatedLead]);

  /** Ask before throwing away a changed note or follow-up date. */
  const okToLeave = async (name: string) => {
    if (!dirtyRef.current) return true;
    const ok = await uiConfirm({
      title: 'Discard your note?',
      subtitle: name,
      message: `The note or follow-up date you changed for ${name} isn't saved yet.`,
      confirmLabel: 'Discard',
      tone: 'danger',
    });
    if (ok) dirtyRef.current = false;
    return ok;
  };

  // Leaving the inbox through the sidebar asks about an unsaved note too
  const leaveCheck = useRef<() => Promise<boolean>>(async () => true);
  leaveCheck.current = () => (selected ? okToLeave(selected.name) : Promise.resolve(true));
  useEffect(() => setLeaveGuard(() => leaveCheck.current()), []);

  const applyUpdate = async (id: string, patch: Parameters<typeof updateInquiry>[1], success?: string) => {
    try {
      const updated = await updateInquiry(id, patch);
      setItems((prev) => prev.map((i) => (i._id === updated._id ? updated : i)));
      setSelected((prev) => (prev && prev._id === updated._id ? updated : prev));
      if (success) toast.success(success);
      // Status changes move items between tabs: reload the list and counts (sequenced, so
      // an older answer can't overwrite this change)
      fetchList();
      return updated;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save the change.");
      return null;
    }
  };

  const isNarrow = () => typeof window !== 'undefined' && !window.matchMedia?.('(min-width: 1024px)').matches;

  const openItem = async (item: ContactInquiry) => {
    if (selected?._id === item._id) return;
    if (selected && !(await okToLeave(selected.name))) return;
    setSelected(item);
    // On a phone the list gives way to the inquiry: move focus with it
    if (isNarrow()) requestAnimationFrame(() => detailHeadingRef.current?.focus());
    if (item.status === 'unread') applyUpdate(item._id, { status: 'read' });
  };

  const closeItem = async () => {
    if (!selected || !(await okToLeave(selected.name))) return;
    const id = selected._id;
    setSelected(null);
    requestAnimationFrame(() => (rowRefs.current.get(id) ?? headingRef.current)?.focus());
  };

  const changeFilter = async (id: FilterId) => {
    if (id === filter) return;
    if (selected && !(await okToLeave(selected.name))) return;
    setSelected(null);
    setFilter(id);
  };

  const handleDelete = async (item: ContactInquiry) => {
    const ok = await uiConfirm({
      title: 'Delete inquiry',
      subtitle: item.name,
      message: `Delete the inquiry from ${item.name}? This can't be undone.`,
      confirmLabel: 'Delete',
      tone: 'danger',
      icon: 'danger',
    });
    if (!ok) return;
    try {
      await deleteInquiry(item._id);
      setItems((prev) => prev.filter((i) => i._id !== item._id));
      // Someone else may have been opened while the delete was on its way: leave that one alone
      let closed = false;
      setSelected((prev) => {
        if (prev?._id !== item._id) return prev;
        closed = true;
        return null;
      });
      if (closed) {
        dirtyRef.current = false;
        headingRef.current?.focus();
      }
      toast.success('Inquiry deleted');
      fetchList();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't delete the inquiry.");
    }
  };

  const openAdd = async () => {
    if (selected && dirtyRef.current) {
      if (!(await okToLeave(selected.name))) return;
      setSelected(null); // the discarded note goes with it
    }
    setShowAdd(true);
  };

  const countFor = (id: FilterId): number | null => {
    if (!counts) return null;
    switch (id) {
      case 'open': return counts.unread + counts.read + counts.replied;
      case 'unread': return counts.unread;
      case 'followup': return counts.followUpDue;
      default: return counts[id];
    }
  };

  const summary = (() => {
    if (!counts) return load === 'error' ? 'Not loaded' : 'Loading…';
    const parts: React.ReactNode[] = [];
    if (counts.unread) parts.push(<span key="n"><span className="font-mono text-slate-900">{counts.unread}</span> new</span>);
    if (counts.followUpDue) parts.push(<span key="f"><span className="font-mono text-rose-600">{counts.followUpDue}</span> to follow up today</span>);
    if (!parts.length) return 'Nothing new to answer';
    return parts.reduce<React.ReactNode[]>((acc, p, i) => (i ? [...acc, ', ', p] : [p]), []);
  })();

  const emptyText = (() => {
    if (debounced) return { title: `No inquiries match “${debounced}”.`, hint: 'Try a name, phone number or a word from the message.' };
    switch (filter) {
      case 'open': return { title: 'No open inquiries.', hint: 'Website inquiries arrive here on their own. Add walk-ins and calls with Add lead.' };
      case 'unread': return { title: 'Nothing new.', hint: 'Every inquiry has been opened.' };
      case 'followup': return { title: 'No follow-ups due today.', hint: 'Set a follow-up date on an inquiry and it shows here on the day.' };
      case 'replied': return { title: 'None replied to yet.', hint: 'Replying by WhatsApp, phone or email marks an inquiry replied.' };
      case 'joined': return { title: 'No one has joined from an inquiry yet.', hint: '' };
      default: return { title: 'No one marked not interested.', hint: '' };
    }
  })();

  return (
    <div className="space-y-6 pb-12 enter">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 ref={headingRef} tabIndex={-1} className="text-[22px] font-semibold text-slate-900 outline-none">Inquiries</h1>
          <p className="mt-1 text-[13.5px] text-slate-500">{summary}</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={fetchList} disabled={refreshing} className="btn-outline min-h-11">
            <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          <button type="button" onClick={openAdd} className="btn-primary min-h-11">
            <Plus size={16} aria-hidden="true" /> Add lead
          </button>
        </div>
      </header>

      {/* Filters and search */}
      <div className="flex flex-col gap-3 border-b border-slate-200 lg:flex-row lg:items-end lg:justify-between">
        <div className="desk-tabs border-b-0" role="group" aria-label="Show">
          {FILTERS.map((f) => {
            const n = countFor(f.id);
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                aria-pressed={active}
                onClick={() => changeFilter(f.id)}
                className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap border-b text-[14px] transition-colors focus-visible:-outline-offset-2 ${
                  active ? 'border-brand-500 font-semibold text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                {f.label}
                {n !== null && n > 0 && (
                  <span className={`font-mono text-[12.5px] ${f.id === 'followup' ? 'text-rose-600' : f.id === 'unread' ? 'text-brand-700' : 'text-slate-500'}`}>{n}</span>
                )}
              </button>
            );
          })}
        </div>
        <label className="relative mb-3 block w-full lg:w-72">
          <span className="sr-only">Search inquiries</span>
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Name, phone or message"
            className={`${INPUT} h-11 pl-9`}
          />
        </label>
      </div>

      {refreshFailed && load === 'ready' && (
        <p role="status" className="flex flex-wrap items-center gap-x-3 text-[13px] text-amber-500">
          Couldn't refresh. Showing the last list.
          <button type="button" onClick={fetchList} className={`min-h-11 ${LINK}`}>Try again</button>
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,23rem)_minmax(0,1fr)]">
        {/* The list */}
        <section aria-label="Inquiries" className={`desk-card self-start overflow-hidden ${selected ? 'hidden lg:block' : ''}`}>
          {load === 'loading' ? (
            <div role="status" className="space-y-3 p-4">
              <span className="sr-only">Loading inquiries</span>
              {[0, 1, 2, 3].map((i) => <span key={i} aria-hidden="true" className="skeleton block h-[76px]" />)}
            </div>
          ) : load === 'error' ? (
            <div className="empty">
              <p className="text-[15px] font-semibold text-slate-900">Couldn't load inquiries.</p>
              <p className="mx-auto mt-1 max-w-xs text-[13px] text-slate-500">Check the connection, then try again.</p>
              <button type="button" onClick={fetchList} className={`mt-3 min-h-11 text-[13.5px] ${LINK}`}>Try again</button>
            </div>
          ) : items.length === 0 ? (
            <div className="empty">
              <p className="text-[15px] font-semibold text-slate-900">{emptyText.title}</p>
              {emptyText.hint && <p className="mx-auto mt-1 max-w-xs text-[13px] text-slate-500">{emptyText.hint}</p>}
              {!query.trim() && (
                <button type="button" onClick={openAdd} className="btn-outline press mt-3 inline-flex min-h-11 items-center gap-2 px-4 text-[14px]">
                  <Plus size={16} aria-hidden="true" /> Add a walk-in or call
                </button>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 lg:max-h-[calc(100dvh-17rem)] lg:overflow-y-auto">
              {items.map((it) => {
                const active = selected?._id === it._id;
                const fu = isOpen(it.status) ? followUpText(it.followUpAt) : null;
                const unread = it.status === 'unread';
                return (
                  <li key={it._id}>
                    <button
                      ref={(el) => { if (el) rowRefs.current.set(it._id, el); else rowRefs.current.delete(it._id); }}
                      type="button"
                      aria-current={active ? 'true' : undefined}
                      onClick={() => openItem(it)}
                      className="block w-full px-4 py-3.5 text-left transition-colors hover:bg-slate-50 aria-[current=true]:bg-brand-500/[.07] aria-[current=true]:shadow-[inset_3px_0_0_rgb(var(--brand-500))]"
                    >
                      <span className="flex items-baseline gap-2">
                        {unread && <span aria-hidden="true" className="h-2 w-2 shrink-0 self-center rounded-full bg-brand-500" />}
                        <span className={`min-w-0 truncate text-[15px] ${unread ? 'font-semibold text-slate-900' : 'font-medium text-slate-800'}`}>{it.name}</span>
                        <span className="ml-auto shrink-0 font-mono text-[12px] text-slate-500">{receivedAgo(it.createdAt)}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-[13.5px] text-slate-600">{it.subject}</span>
                      <span className="mt-1 flex flex-wrap gap-x-1.5 text-[12.5px] text-slate-500">
                        <span className={STATUS_TONE[it.status]}>{STATUS_WORD[it.status]}</span>
                        <span aria-hidden="true">·</span>
                        <span>{SOURCE_LABEL[it.source || 'website']}</span>
                        {fu && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className={fu.due ? 'font-semibold text-rose-600' : ''}>{fu.text}</span>
                          </>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* The open inquiry */}
        <div className={selected ? '' : 'hidden lg:block'}>
          {selected ? (
            <InquiryDetail
              key={selected._id}
              item={selected}
              gymName={brand.name || 'the gym'}
              headingRef={detailHeadingRef}
              onBack={closeItem}
              onUpdate={applyUpdate}
              onDirtyChange={(d) => { dirtyRef.current = d; }}
              onDelete={canDelete ? handleDelete : undefined}
              onConvertToMember={onConvertToMember}
            />
          ) : (
            load === 'ready' && items.length > 0 && (
              <p className="desk-card empty py-16 text-[14px]">Pick an inquiry to read it and reply.</p>
            )
          )}
        </div>
      </div>

      {showAdd && (
        <AddLeadDialog
          onClose={() => setShowAdd(false)}
          onCreated={(lead) => {
            setShowAdd(false);
            toast.success(`Lead added: ${lead.name}`);
            setSelected(lead);
            if (isNarrow()) requestAnimationFrame(() => detailHeadingRef.current?.focus());
            if (filter !== 'open') setFilter('open');
            else fetchList();
          }}
        />
      )}
    </div>
  );
};

// ---------------------------------------------------------------- the open inquiry

interface DetailProps {
  item: ContactInquiry;
  gymName: string;
  headingRef: React.RefObject<HTMLHeadingElement>;
  onBack: () => void;
  onUpdate: (id: string, patch: Parameters<typeof updateInquiry>[1], success?: string) => Promise<ContactInquiry | null>;
  onDirtyChange: (dirty: boolean) => void;
  onDelete?: (item: ContactInquiry) => void;
  onConvertToMember?: (lead: ContactInquiry) => void;
}

const STAGES: { status: InquiryStatus; label: string }[] = [
  { status: 'read', label: 'Seen' },
  { status: 'replied', label: 'Replied' },
  { status: 'joined', label: 'Joined' },
  { status: 'closed', label: 'Not interested' },
];

const InquiryDetail: React.FC<DetailProps> = ({ item, gymName, headingRef, onBack, onUpdate, onDirtyChange, onDelete, onConvertToMember }) => {
  const uid = useId();
  const fromItem = () => ({ note: item.adminNote || '', followUp: dateInput(item.followUpAt) });
  const [note, setNote] = useState(item.adminNote || '');
  const [followUp, setFollowUp] = useState(dateInput(item.followUpAt));
  // What the fields were last filled from: changes against this are "not saved yet"
  const [base, setBase] = useState(fromItem);
  const [saving, setSaving] = useState(false);
  const pendingSave = useRef<{ note: string; followUp: string } | null>(null);
  const live = useRef({ note, followUp, base });
  live.current = { note, followUp, base };
  const greeting = `Hi ${firstName(item.name)}, thanks for your interest in ${gymName}! `;
  const wa = waLink(item.phone, greeting);
  const received = new Date(item.createdAt);

  const dirty = note !== base.note || followUp !== base.followUp;

  // The server's copy changed (a save, a refresh, another screen): refill the fields unless
  // the person has typed something since, which is theirs to keep
  useEffect(() => {
    const next = { note: item.adminNote || '', followUp: dateInput(item.followUpAt) };
    const cur = live.current;
    const untouched = cur.note === cur.base.note && cur.followUp === cur.base.followUp;
    const p = pendingSave.current;
    const justSaved = p !== null && p.note === cur.note && p.followUp === cur.followUp;
    pendingSave.current = null;
    if (!untouched && !justSaved) return;
    setNote(next.note);
    setFollowUp(next.followUp);
    setBase(next);
  }, [item.adminNote, item.followUpAt]);

  // Closing the tab or reloading with an unsaved note asks first
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const dirtyCb = useRef(onDirtyChange);
  dirtyCb.current = onDirtyChange;
  useEffect(() => { dirtyCb.current(dirty); }, [dirty]);
  useEffect(() => () => dirtyCb.current(false), []);

  // Replying through a channel marks the lead replied (unless it's already further along)
  const markReplied = () => {
    if (item.status === 'unread' || item.status === 'read') onUpdate(item._id, { status: 'replied' });
  };

  const save = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    pendingSave.current = { note, followUp };
    const u = await onUpdate(item._id, { adminNote: note, followUpAt: toFollowUpIso(followUp) }, 'Note saved');
    if (!u) pendingSave.current = null;
    setSaving(false);
  };

  const setStage = async (s: InquiryStatus) => {
    if (item.status === s) return;
    const word = STAGES.find((x) => x.status === s)?.label.toLowerCase();
    // The follow-up date is cleared by the server's answer, never before it (a failed change keeps it)
    await onUpdate(item._id, { status: s, ...(isOpen(s) ? {} : { followUpAt: null }) }, `Marked ${word}`);
  };

  return (
    <article aria-labelledby={`${uid}-h`} className="border-t border-slate-200 pt-4 lg:border-t-0 lg:pt-0">
      <div className="flex items-start gap-2">
        <button type="button" onClick={onBack} className={`${TOOL} -ml-2 lg:hidden`} aria-label="Back to the list">
          <ArrowLeft size={18} aria-hidden="true" />
        </button>
        <div className="min-w-0 flex-1 pt-1.5 lg:pt-0">
          <h2 id={`${uid}-h`} ref={headingRef} tabIndex={-1} className="truncate text-[22px] font-semibold text-slate-900 outline-none">{item.name}</h2>
          <p className="mt-0.5 text-[13px] text-slate-500">
            {SOURCE_LABEL[item.source || 'website']}
            {!Number.isNaN(received.getTime()) && (
              <> · <time dateTime={item.createdAt}>{received.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })}</time></>
            )}
          </p>
        </div>
        {onDelete && (
          <button type="button" onClick={() => onDelete(item)} className={`${TOOL} -mr-2 hover:text-rose-600`} aria-label={`Delete the inquiry from ${item.name}`}>
            <Trash2 size={17} aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Reach them */}
      <div className="mt-5 flex flex-wrap gap-2">
        {wa && (
          <a href={wa} target="_blank" rel="noopener noreferrer" onClick={markReplied} className={CONTACT}>
            <MessageCircle size={15} aria-hidden="true" /> WhatsApp
          </a>
        )}
        {item.phone && (
          <a href={`tel:${cleanIndianPhone(item.phone).length === 10 ? cleanIndianPhone(item.phone) : item.phone.replace(/[^\d+]/g, '')}`} onClick={markReplied} className={CONTACT} aria-label={`Call ${item.phone}`}>
            <Phone size={15} aria-hidden="true" /> <span className="font-mono font-normal">{item.phone}</span>
          </a>
        )}
        {item.email && (
          <a
            href={`mailto:${item.email}?subject=${encodeURIComponent(`Re: ${item.subject}`)}&body=${encodeURIComponent(`${greeting}\n\n`)}`}
            onClick={markReplied}
            className={CONTACT}
            aria-label={`Email ${item.email}`}
          >
            <Mail size={15} className="shrink-0" aria-hidden="true" /> <span className="truncate font-normal">{item.email}</span>
          </a>
        )}
        {onConvertToMember && item.status !== 'joined' && (
          <button type="button" onClick={() => onConvertToMember(item)} className="btn-primary min-h-11">
            <UserPlus size={15} aria-hidden="true" /> Add as member
          </button>
        )}
      </div>
      {!item.phone && !item.email && <p className="mt-3 text-[13px] text-slate-500">No phone number or email was left.</p>}

      {/* What they wrote */}
      <blockquote className="mt-6 border-l-2 border-brand-500 pl-4">
        <p className="text-[15px] font-semibold text-slate-900">{item.subject}</p>
        {item.message
          ? <p className="mt-1.5 whitespace-pre-line break-words text-[14.5px] leading-relaxed text-slate-700">{item.message}</p>
          : <p className="mt-1.5 text-[13.5px] text-slate-500">No message.</p>}
      </blockquote>

      {/* Where it stands */}
      <fieldset className="mt-7">
        <legend className="mb-2 text-[14px] font-semibold text-slate-900">Where this stands</legend>
        <div className="inline-flex flex-wrap overflow-hidden rounded-[10px] border border-slate-300">
          {STAGES.map((s, i) => (
            <button
              key={s.status}
              type="button"
              aria-pressed={item.status === s.status}
              onClick={() => setStage(s.status)}
              className={`min-h-11 px-3.5 text-[13.5px] transition-colors ${i ? 'border-l border-slate-300' : ''} ${
                item.status === s.status ? 'bg-slate-200 font-semibold text-slate-900' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
        {item.status === 'joined' && (
          <p className="mt-2 text-[13px] text-slate-600">
            {onConvertToMember
              ? <>If they aren't a member yet, <button type="button" onClick={() => onConvertToMember(item)} className={LINK}>add them</button> so their membership starts.</>
              : 'If they aren’t a member yet, add them from Members.'}
          </p>
        )}
      </fieldset>

      {/* Note and follow-up */}
      <div className="mt-7 space-y-4 border-t border-slate-200 pt-5">
        <div>
          <label htmlFor={`${uid}-note`} className={LABEL}>
            Staff note <span className="text-slate-500">(only staff see this)</span>
          </label>
          <textarea
            id={`${uid}-note`}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            maxLength={1000}
            placeholder="Interested in the 3-month plan, will visit Saturday evening"
            className={`${INPUT} h-auto resize-none py-2`}
          />
        </div>
        {isOpen(item.status) && (
          <div>
            <label htmlFor={`${uid}-fu`} className={LABEL}>Follow up on</label>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <input id={`${uid}-fu`} type="date" value={followUp} onChange={(e) => setFollowUp(e.target.value)} className={INPUT.replace('w-full', 'w-44')} />
              {([['Tomorrow', 1], ['In 3 days', 3], ['In a week', 7]] as const).map(([label, n]) => (
                <button key={label} type="button" onClick={() => setFollowUp(daysFromToday(n))} className={`min-h-11 text-[13px] ${LINK}`}>{label}</button>
              ))}
              {followUp && (
                <button type="button" onClick={() => setFollowUp('')} className="min-h-11 text-[13px] rounded-[8px] px-2 font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900">Clear</button>
              )}
            </div>
          </div>
        )}
        <div className="flex items-center gap-3">
          <button type="button" onClick={save} aria-disabled={!dirty || saving} className="btn-primary min-h-11 aria-disabled:cursor-default aria-disabled:opacity-40">
            {saving ? 'Saving…' : 'Save note'}
          </button>
          {dirty && !saving && <p className="text-[13px] text-amber-500">Not saved yet</p>}
        </div>
      </div>
    </article>
  );
};

// ---------------------------------------------------------------- add a lead

type LeadField = 'name' | 'contact' | 'phone' | 'email';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const AddLeadDialog: React.FC<{ onClose: () => void; onCreated: (lead: ContactInquiry) => void }> = ({ onClose, onCreated }) => {
  const uid = useId();
  const blank = useRef({
    name: '', phone: '', email: '', source: 'walk-in' as InquirySource,
    subject: 'Membership inquiry', message: '', followUpAt: daysFromToday(1),
  }).current;
  const [form, setForm] = useState(blank);
  const [errors, setErrors] = useState<Partial<Record<LeadField, string>>>({});
  const [serverError, setServerError] = useState('');
  const [saving, setSaving] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const backdropDown = useRef(false);

  const dirty = (Object.keys(blank) as (keyof typeof blank)[]).some((k) => form[k] !== blank[k]);
  const state = useRef({ dirty, saving, onClose });
  state.current = { dirty, saving, onClose };

  const requestClose = useCallback(async () => {
    const s = state.current;
    if (s.saving) return;
    if (s.dirty) {
      const ok = await uiConfirm({ title: 'Discard this lead?', message: "What you typed hasn't been added.", confirmLabel: 'Discard', tone: 'danger' });
      if (!ok) return;
    }
    s.onClose();
  }, []);

  // Open: focus the name. Close: focus back to whatever opened the form.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    nameRef.current?.focus();
    return () => { opener?.focus?.(); };
  }, []);

  // Escape closes (asks first when something was typed); Tab stays inside
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const box = boxRef.current;
      if (!box) return;
      const active = document.activeElement;
      if (useDialogStore.getState().active) return; // a confirm on top owns the keys
      if (active && active !== document.body && !box.contains(active)) return; // another layer owns the keys
      if (e.key === 'Escape') { e.preventDefault(); requestClose(); return; }
      if (e.key !== 'Tab') return;
      const stops = [...box.querySelectorAll<HTMLElement>('input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])')];
      if (!stops.length) return;
      const first = stops[0];
      const last = stops[stops.length - 1];
      if (!box.contains(active)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [requestClose]);

  const set = <K extends keyof typeof blank>(k: K, v: (typeof blank)[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setServerError('');
    setErrors((prev) => {
      const next = { ...prev };
      delete next[k as LeadField];
      if (k === 'phone' || k === 'email') delete next.contact;
      return next;
    });
  };

  const validate = () => {
    const e: Partial<Record<LeadField, string>> = {};
    if (!form.name.trim()) e.name = 'Enter their name.';
    const phone = form.phone.trim();
    const email = form.email.trim();
    if (!phone && !email) e.contact = 'Add a phone number or an email so you can reach them.';
    if (phone && (/[^\d\s+()-]/.test(phone) || cleanIndianPhone(phone).length !== 10)) e.phone = 'Enter a 10-digit mobile number.';
    if (email && !EMAIL_RE.test(email)) e.email = 'Enter an email like name@example.com.';
    return e;
  };

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (saving) return;
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) {
      const firstBad = (['name', 'contact', 'phone', 'email'] as LeadField[]).find((k) => e[k]);
      const target = firstBad === 'contact' ? 'phone' : firstBad;
      document.getElementById(`${uid}-${target}`)?.focus();
      return;
    }
    setSaving(true);
    try {
      const phone = form.phone.trim() ? cleanIndianPhone(form.phone) : '';
      const lead = await createLead({
        ...form, name: form.name.trim(), phone, email: form.email.trim(),
        followUpAt: toFollowUpIso(form.followUpAt) || undefined,
      });
      onCreated(lead);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Couldn't add the lead. Try again.");
      setSaving(false);
    }
  };

  const err = (k: LeadField) => (errors[k] ? <p id={`${uid}-${k}-err`} className="mt-1 text-[12.5px] text-rose-600">{errors[k]}</p> : null);
  const a11y = (k: LeadField, also?: LeadField) => {
    const bad = Boolean(errors[k] || (also && errors[also]));
    const ids = [errors[k] && `${uid}-${k}-err`, also && errors[also] && `${uid}-${also}-err`].filter(Boolean).join(' ');
    return { 'aria-invalid': bad || undefined, 'aria-describedby': ids || undefined };
  };

  return createPortal(
    <div
      className="desk-backdrop fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
      onPointerDown={(e) => { backdropDown.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && backdropDown.current) requestClose(); }}
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${uid}-title`}
        className="flex max-h-[94dvh] w-full flex-col overflow-hidden desk-modal sm:max-w-lg"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 pb-3 pt-4 sm:px-6">
          <div>
            <h2 id={`${uid}-title`} className="text-[20px] font-semibold text-slate-900">Add a lead</h2>
            <p className="mt-0.5 text-[13px] text-slate-500">Someone who walked in, called or messaged.</p>
          </div>
          <button type="button" onClick={requestClose} disabled={saving} className={`${TOOL} -mr-2 disabled:opacity-40`} aria-label="Close">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-6">
            <div>
              <label htmlFor={`${uid}-name`} className={LABEL}>Name</label>
              <input id={`${uid}-name`} ref={nameRef} className={INPUT} value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={100} autoComplete="off" {...a11y('name')} />
              {err('name')}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor={`${uid}-phone`} className={LABEL}>Mobile</label>
                <input id={`${uid}-phone`} type="tel" className={`${INPUT} font-mono`} value={form.phone} onChange={(e) => set('phone', typePhone(e.target.value))} inputMode="numeric" maxLength={20} autoComplete="off" {...a11y('phone', 'contact')} />
                {err('phone')}
              </div>
              <div>
                <label htmlFor={`${uid}-email`} className={LABEL}>Email</label>
                <input id={`${uid}-email`} type="email" inputMode="email" spellCheck={false} className={INPUT} value={form.email} onChange={(e) => set('email', e.target.value)} maxLength={120} autoComplete="off" {...a11y('email', 'contact')} />
                {err('email')}
              </div>
            </div>
            {err('contact')}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor={`${uid}-source`} className={LABEL}>How they reached you</label>
                <select id={`${uid}-source`} className={INPUT} value={form.source} onChange={(e) => set('source', e.target.value as InquirySource)}>
                  {(Object.keys(SOURCE_LABEL) as InquirySource[]).filter((s) => s !== 'website').map((s) => (
                    <option key={s} value={s}>{SOURCE_LABEL[s]}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor={`${uid}-fu`} className={LABEL}>Follow up on</label>
                <input id={`${uid}-fu`} type="date" min={todayIST()} className={INPUT} value={form.followUpAt} onChange={(e) => set('followUpAt', e.target.value)} />
              </div>
            </div>
            <div>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <label htmlFor={`${uid}-subject`} className={LABEL}>Interested in</label>
                <p className="flex gap-4 text-[13px]">
                  {([['1-day trial', 1], ['3-day trial', 3]] as const).map(([label, days]) => (
                    <button key={label} type="button" className={`min-h-11 ${LINK}`}
                      onClick={() => setForm((f) => ({ ...f, subject: label.replace(/^./, (c) => c.toUpperCase()), followUpAt: daysFromToday(days) }))}>
                      {label}
                    </button>
                  ))}
                </p>
              </div>
              <input id={`${uid}-subject`} className={INPUT} value={form.subject} onChange={(e) => set('subject', e.target.value)} maxLength={100} />
            </div>
            <div>
              <label htmlFor={`${uid}-msg`} className={LABEL}>What they asked <span className="text-slate-500">(optional)</span></label>
              <textarea id={`${uid}-msg`} className={`${INPUT} h-auto resize-none py-2`} rows={3} value={form.message} onChange={(e) => set('message', e.target.value)} maxLength={2000}
                placeholder="Budget, timing, goals" />
            </div>
            {serverError && <p role="alert" className="text-[13.5px] text-rose-600">{serverError}</p>}
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4 sm:px-6">
            <button type="button" onClick={requestClose} disabled={saving} className="btn-outline min-h-11">Cancel</button>
            <button type="submit" aria-disabled={saving} className="btn-primary min-h-11 aria-disabled:opacity-60">{saving ? 'Adding…' : 'Add lead'}</button>
          </div>
        </form>
      </div>
    </div>
  , document.body);
};

export default InboxSection;
