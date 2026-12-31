import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Loader2, Check, ArrowRight, Inbox } from 'lucide-react';
import { User, hasPendingRenewal } from '../../types/user';
import {
  formatDateDMY,
  getPlanLabel,
  getDaysLeft,
  normalizePlanKey,
  latestHistoryEntry,
} from '../../utils/helpers';
import { Avatar } from './AdminPageHeader';

const CHIP_TONE = { ok: 'chip-ok', due: 'chip-warn', late: 'chip-bad', paused: 'chip-info' } as const;
const StatusMark: React.FC<{ tone: keyof typeof CHIP_TONE; children: React.ReactNode }> = ({ tone, children }) => (
  <span className={`chip ${CHIP_TONE[tone]} self-start`}>{children}</span>
);
const ROW_GRID = 'grid gap-x-6 gap-y-3 px-4 lg:grid-cols-2 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1.1fr)_minmax(0,1.2fr)_15rem] xl:items-center';

interface RenewalsSectionProps {
  users: User[];
  isRefreshing: boolean;
  /** First load of the member list: the queue is unknown, not empty */
  isLoading?: boolean;
  /** The member list failed to load */
  isError?: boolean;
  loadingStates: { [key: string]: boolean };
  onRefresh: () => void;
  onApproveRenewal: (userId: string) => void;
  onRejectRenewal: (userId: string) => void;
  onSelectUser?: (user: User) => void;
}


/** "Online" / "cash" etc. arrive in whatever case the member app sent. */
const methodLabel = (m?: string) => {
  if (!m) return '';
  const v = m.toLowerCase();
  // A confirmed online payment clears the request, so a listed one has not been confirmed yet
  if (v.includes('online') || v.includes('razorpay') || v.includes('upi')) return 'Online, not confirmed';
  if (v.includes('cash')) return 'Cash';
  return m.charAt(0).toUpperCase() + m.slice(1);
};

/** Everything a row prints: from the request, or for a legacy pending member, from the member record. */
const describe = (user: User) => {
  const r = user.pendingRenewal;
  if (r?.requestedPlan) {
    return {
      legacy: false,
      fromPlan: r.previousPlan || user.plan,
      toPlan: r.requestedPlan,
      amount: typeof r.amount === 'number' ? r.amount : null,
      method: r.paymentMethod,
      newStart: r.requestedStartDate,
      newEnd: r.calculatedEndDate,
      askedAt: r.requestedAt,
    };
  }
  // Legacy: the whole membership is pending (subscriptionStatus + paymentStatus); the term itself is the request
  const entry = latestHistoryEntry(user.membershipHistory, 'pending');
  return {
    legacy: true,
    fromPlan: undefined as string | undefined,
    toPlan: entry?.plan || user.plan,
    amount: typeof entry?.amount === 'number' ? entry.amount : null,
    method: entry?.paymentMode || user.paymentMethod,
    newStart: user.startDate,
    newEnd: user.endDate,
    askedAt: entry?.date,
  };
};

/** Where the member stands today, printed the same way as on the Members page. */
const currentMark = (user: User, legacy: boolean) => {
  if (legacy) return <StatusMark tone="due">Awaiting approval</StatusMark>;
  if (user.isFrozen) return <StatusMark tone="paused">Frozen</StatusMark>;
  // endDate is untouched by a pending request, so it is today's truth; previousEndDate is a snapshot
  const end = user.endDate || user.pendingRenewal?.previousEndDate;
  if (!end) return null;
  const d = getDaysLeft(end);
  const on = <span className="st-num font-medium opacity-80"> · {formatDateDMY(end)}</span>;
  if (d < 0) {
    const ago = -d;
    return <StatusMark tone="late">{ago === 1 ? 'Lapsed yesterday' : `Lapsed ${ago} days ago`}{on}</StatusMark>;
  }
  if (d === 0) return <StatusMark tone="due">Ends today{on}</StatusMark>;
  if (d <= 7) return <StatusMark tone="due">Ends in {d} {d === 1 ? 'day' : 'days'}{on}</StatusMark>;
  return <StatusMark tone="ok">{d} days left{on}</StatusMark>;
};

/** Calendar days in IST, not 24-hour blocks: 11 pm yesterday reads "yesterday" at 9 am. */
const requestedAgo = (iso?: string) => {
  if (!iso || Number.isNaN(new Date(iso).getTime())) return null;
  const days = -getDaysLeft(iso);
  if (days <= 0) return 'Asked today';
  if (days === 1) return 'Asked yesterday';
  return `Asked ${days} days ago`;
};

type FocusIntent = { type: 'reject-trigger'; id: string } | { type: 'keep'; id: string } | { type: 'after-decision'; id: string; index: number };

const RenewalsSection: React.FC<RenewalsSectionProps> = ({
  users,
  isRefreshing,
  isLoading = false,
  isError = false,
  loadingStates,
  onRefresh,
  onApproveRenewal,
  onRejectRenewal,
  onSelectUser,
}) => {
  // Oldest request first: whoever has waited longest is at the top of the desk's queue
  const rows = useMemo(() => {
    const at = (iso?: string) => {
      const t = new Date(iso || 0).getTime();
      return Number.isNaN(t) ? 0 : t;
    };
    return users
      .filter(hasPendingRenewal)
      .map((user) => ({ user, d: describe(user) }))
      .sort((a, b) => at(a.d.askedAt) - at(b.d.askedAt));
  }, [users]);

  const total = rows.reduce((sum, row) => sum + (row.d.amount ?? 0), 0);
  const withoutAmount = rows.filter((row) => row.d.amount === null).length;

  // Rejecting drops the member's request (they may already have paid online): ask once, inline.
  // Keyed by request, so a new request from the same member never opens already confirmed.
  const [confirmingReject, setConfirmingReject] = useState<string | null>(null);

  // Focus: rows vanish on approve/reject, and the confirm buttons unmount on Keep
  const headingRef = useRef<HTMLHeadingElement>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const focusIntent = useRef<FocusIntent | null>(null);

  const openConfirm = (id: string, key: string) => {
    focusIntent.current = { type: 'keep', id };
    setConfirmingReject(key);
  };

  const cancelConfirm = (id: string) => {
    focusIntent.current = { type: 'reject-trigger', id };
    setConfirmingReject(null);
  };

  useEffect(() => {
    const want = focusIntent.current;
    if (!want) return;
    if (want.type === 'reject-trigger' || want.type === 'keep') {
      const sel = want.type === 'keep' ? '[data-keep]' : '[data-reject-trigger]';
      rowRefs.current.get(want.id)?.querySelector<HTMLButtonElement>(sel)?.focus();
      focusIntent.current = null;
      return;
    }
    const stillListed = rows.some((row) => row.user._id === want.id);
    if (stillListed) {
      // Still working: wait. Finished but the row stayed (the request failed): give up quietly.
      if (!loadingStates[want.id]) focusIntent.current = null;
      return;
    }
    const next = rows[Math.min(want.index, rows.length - 1)];
    const target = next ? rowRefs.current.get(next.user._id)?.querySelector<HTMLButtonElement>('[data-approve]') : null;
    (target || headingRef.current)?.focus();
    focusIntent.current = null;
  }, [rows, confirmingReject, loadingStates]);

  const decide = (id: string, index: number, action: () => void) => {
    focusIntent.current = { type: 'after-decision', id, index };
    action();
  };

  const showLoading = isLoading && rows.length === 0;
  const showError = !isLoading && isError && rows.length === 0;

  return (
    <div className="space-y-5 pb-12">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 ref={headingRef} tabIndex={-1} className="st-page-title">
            Renewals
          </h1>
          <p className="st-page-sub" aria-live="polite" aria-atomic="true">
            {showLoading ? (
              'Loading requests…'
            ) : showError ? (
              'Couldn’t load requests'
            ) : rows.length === 0 ? (
              'Nothing waiting for approval'
            ) : (
              <>
                <span className="st-num font-semibold text-[rgb(var(--ink))]">{rows.length}</span> {rows.length === 1 ? 'request' : 'requests'} waiting
                {total > 0 && (
                  <> · <span className="st-num font-semibold text-[rgb(var(--ink))]">₹{total.toLocaleString('en-IN')}</span> in total</>
                )}
                {total > 0 && withoutAmount > 0 && <> ({withoutAmount} without an amount)</>}
              </>
            )}
          </p>
        </div>
        <button type="button" onClick={onRefresh} disabled={isRefreshing} className="st-act !h-10 self-start sm:self-auto">
          <RefreshCw size={15} className={isRefreshing ? 'animate-spin' : ''} aria-hidden="true" />
          {isRefreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </header>

      {showLoading ? (
        <div role="status" className="st-card">
          <span className="sr-only">Loading renewal requests</span>
          <ul aria-hidden="true" className="st-rows">
            {[0, 1, 2].map((i) => (
              <li key={i} className="flex items-center gap-3 px-4 py-4">
                <span className="skeleton h-10 w-10 rounded-full" />
                <span className="flex-1 space-y-2"><span className="skeleton block h-3.5 w-40" /><span className="skeleton block h-3 w-56 max-w-full" /></span>
                <span className="skeleton hidden h-10 w-28 rounded-lg sm:block" />
              </li>
            ))}
          </ul>
        </div>
      ) : showError ? (
        <div className="st-card empty" role="alert">
          <b>The member list didn’t load, so renewal requests can’t be shown.</b>
          <button type="button" onClick={onRefresh} className="st-act mt-2">
            Try again
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="st-card empty">
          <span className="empty-icon" aria-hidden="true"><Inbox size={20} /></span>
          <b>No renewal requests right now.</b>
          <p className="max-w-sm text-[13.5px]">
            When a member renews from their phone, the request shows up here for you to approve.
          </p>
        </div>
      ) : (
        <div className="st-card overflow-hidden">
        <div aria-hidden="true" className={`${ROW_GRID} hidden border-b border-[rgb(var(--surface-200))] bg-[rgb(var(--surface-50))] py-2.5 text-[12px] font-semibold text-[rgb(var(--surface-500))] xl:grid`}>
          <span>Member</span><span>Plan and amount</span><span>Membership</span><span className="text-right">Decision</span>
        </div>
        <ol className="st-rows">
          {rows.map(({ user, d }, index) => {
            const busy = Boolean(loadingStates[user._id]);
            const asked = requestedAgo(d.askedAt);
            const key = `${user._id}:${d.askedAt ?? ''}`;
            const confirming = confirmingReject === key;
            const samePlan = Boolean(d.fromPlan && d.toPlan && normalizePlanKey(d.fromPlan) === normalizePlanKey(d.toPlan));
            const who = (
              <>
                <Avatar name={user.name} photo={user.photo} size="md" />
                <span className="min-w-0 text-left">
                  <span className="st-who-name text-[14.5px] group-hover/who:text-brand-700">
                    {user.name}
                  </span>
                  <span className="st-who-sub" title={user.email || undefined}>
                    <span className="st-num">{user.phone}</span>
                    {user.phone && user.email ? ' · ' : ''}
                    {user.email}
                  </span>
                  {asked && <span className="st-who-sub">{asked}</span>}
                </span>
              </>
            );
            return (
              <li
                key={user._id}
                ref={(el) => {
                  if (el) rowRefs.current.set(user._id, el);
                  else rowRefs.current.delete(user._id);
                }}
                className={`${ROW_GRID} py-4 transition-colors hover:bg-[rgb(var(--surface-50))]`}
              >
                {/* Who: photo and name together open the member */}
                {onSelectUser ? (
                  <button
                    type="button"
                    onClick={() => onSelectUser(user)}
                    className="group/who flex min-h-11 min-w-0 items-center gap-3 rounded-lg"
                  >
                    {who}
                  </button>
                ) : (
                  <div className="flex min-w-0 items-center gap-3">{who}</div>
                )}

                {/* What changes */}
                <div className="min-w-0 text-[14px]">
                  {d.legacy || samePlan ? (
                    <p className="text-[rgb(var(--ink))]">
                      <span className="font-semibold">{d.toPlan ? getPlanLabel(d.toPlan) : 'No plan'}</span>
                      {samePlan && <span className="text-[rgb(var(--surface-500))]"> again</span>}
                      {d.legacy && <span className="text-[rgb(var(--surface-500))]">, new membership</span>}
                    </p>
                  ) : (
                    <p className="flex flex-wrap items-center gap-x-2 text-[rgb(var(--ink))]">
                      <span className="text-[rgb(var(--surface-500))]">{d.fromPlan ? getPlanLabel(d.fromPlan) : 'No plan'}</span>
                      <ArrowRight size={14} className="text-[rgb(var(--surface-400))]" aria-hidden="true" />
                      <span className="sr-only">to</span>
                      <span className="font-semibold">{d.toPlan ? getPlanLabel(d.toPlan) : 'No plan'}</span>
                    </p>
                  )}
                  <p className="mt-1 text-[13px] text-[rgb(var(--surface-500))]">
                    {d.amount !== null ? (
                      <>
                        <span className="st-num font-semibold text-[rgb(var(--ink))]">₹{d.amount.toLocaleString('en-IN')}</span>
                        {d.method ? ` · ${methodLabel(d.method)}` : ''}
                      </>
                    ) : (
                      'Amount not set'
                    )}
                  </p>
                </div>

                {/* When */}
                <div className="flex min-w-0 flex-col gap-y-1 text-[13px]">
                  {currentMark(user, d.legacy)}
                  <p className="text-[rgb(var(--surface-500))]">
                    New dates{' '}
                    <span className="st-num whitespace-nowrap text-[rgb(var(--ink))]">
                      {d.newStart ? formatDateDMY(d.newStart) : 'from today'}
                      {d.newEnd ? <> – {formatDateDMY(d.newEnd)}</> : null}
                    </span>
                  </p>
                </div>

                {/* Decision. Keep takes the slot the Reject link was in, so a double tap can never confirm */}
                {confirming ? (
                  <div
                    role="group"
                    aria-label={`Drop ${user.name}'s renewal request?`}
                    className="flex flex-wrap items-center gap-2 xl:justify-end"
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') cancelConfirm(user._id);
                    }}
                  >
                    <p className="w-full text-[13px] font-medium text-[rgb(var(--ink))] xl:text-right">Drop this request?</p>
                    <button
                      type="button"
                      data-keep
                      onClick={() => cancelConfirm(user._id)}
                      className="st-act !h-10"
                    >
                      Keep
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setConfirmingReject(null);
                        decide(user._id, index, () => onRejectRenewal(user._id));
                      }}
                      className="btn-danger st-btn-sm"
                    >
                      Reject
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 xl:justify-end">
                    <button
                      type="button"
                      data-approve
                      onClick={() => decide(user._id, index, () => onApproveRenewal(user._id))}
                      disabled={busy}
                      aria-label={`Approve ${user.name}'s renewal`}
                      className="btn-primary st-btn-sm press"
                    >
                      {busy ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}
                      Approve
                    </button>
                    <button
                      type="button"
                      data-reject-trigger
                      onClick={() => openConfirm(user._id, key)}
                      disabled={busy}
                      aria-label={`Reject ${user.name}'s renewal`}
                      className="st-act is-danger !h-10"
                    >
                      Reject
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        </div>
      )}
    </div>
  );
};

export default React.memo(RenewalsSection);
