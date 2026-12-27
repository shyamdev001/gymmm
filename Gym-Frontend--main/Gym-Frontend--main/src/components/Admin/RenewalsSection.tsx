import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Loader2, Check, ArrowRight } from 'lucide-react';
import { User, hasPendingRenewal } from '../../types/user';
import {
  formatDateDMY,
  getPhotoUrl,
  handleImageError,
  getPlanLabel,
  getDaysLeft,
  normalizePlanKey,
  latestHistoryEntry,
} from '../../utils/helpers';
import StatusMark from '../pictogram/StatusMark';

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

const LINK = 'font-semibold text-foil underline decoration-1 underline-offset-4 hover:text-slate-900';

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
  const on = <span className="font-mono text-slate-500"> · {formatDateDMY(end)}</span>;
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
    <div className="space-y-8 animate-tabFade pb-12">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 ref={headingRef} tabIndex={-1} className="text-[22px] font-semibold text-slate-900 outline-none">
            Renewals
          </h1>
          <p className="mt-1 text-[13.5px] text-slate-500" aria-live="polite" aria-atomic="true">
            {showLoading ? (
              'Loading requests…'
            ) : showError ? (
              'Couldn’t load requests'
            ) : rows.length === 0 ? (
              'Nothing waiting for approval'
            ) : (
              <>
                <span className="font-mono">{rows.length}</span> {rows.length === 1 ? 'request' : 'requests'} waiting
                {total > 0 && (
                  <> · <span className="font-mono">₹{total.toLocaleString('en-IN')}</span> in total</>
                )}
                {total > 0 && withoutAmount > 0 && <> ({withoutAmount} without an amount)</>}
              </>
            )}
          </p>
        </div>
        <button type="button" onClick={onRefresh} disabled={isRefreshing} className="btn-outline self-start sm:self-auto">
          <RefreshCw size={15} className={isRefreshing ? 'animate-spin' : ''} aria-hidden="true" />
          {isRefreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </header>

      {showLoading ? (
        <div role="status" className="space-y-4 border-t border-foil/50 pt-5">
          <span className="sr-only">Loading renewal requests</span>
          {[0, 1, 2].map((i) => <span key={i} aria-hidden="true" className="skeleton block h-14" />)}
        </div>
      ) : showError ? (
        <div className="border-t border-foil/50 py-16 text-center">
          <p className="text-[15px] text-slate-700">The member list didn’t load, so renewal requests can’t be shown.</p>
          <button type="button" onClick={onRefresh} className={`mt-4 text-[13px] ${LINK}`}>
            Try again
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="border-t border-foil/50 py-16 text-center">
          <p className="text-[15px] text-slate-700">No renewal requests right now.</p>
          <p className="mx-auto mt-1 max-w-sm text-[13px] text-slate-500">
            When a member renews from their phone, the request shows up here for you to approve.
          </p>
        </div>
      ) : (
        <ol className="divide-y divide-slate-200 border-t border-foil/50">
          {rows.map(({ user, d }, index) => {
            const busy = Boolean(loadingStates[user._id]);
            const asked = requestedAgo(d.askedAt);
            const key = `${user._id}:${d.askedAt ?? ''}`;
            const confirming = confirmingReject === key;
            const samePlan = Boolean(d.fromPlan && d.toPlan && normalizePlanKey(d.fromPlan) === normalizePlanKey(d.toPlan));
            const who = (
              <>
                <img
                  className="h-11 w-11 shrink-0 rounded-[2px] object-cover"
                  src={getPhotoUrl(user.photo)}
                  alt=""
                  onError={handleImageError}
                />
                <span className="min-w-0 text-left">
                  <span className="block truncate text-[15px] font-semibold text-slate-900 group-hover/who:underline group-hover/who:decoration-foil group-hover/who:underline-offset-4">
                    {user.name}
                  </span>
                  <span className="block truncate text-xs text-slate-500" title={user.email || undefined}>
                    <span className="font-mono">{user.phone}</span>
                    {user.phone && user.email ? ' · ' : ''}
                    {user.email}
                  </span>
                  {asked && <span className="mt-0.5 block text-xs text-slate-500">{asked}</span>}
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
                className="grid gap-x-6 gap-y-4 py-5 lg:grid-cols-2 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1.1fr)_minmax(0,1.2fr)_17rem] xl:items-center"
              >
                {/* Who: photo and name together open the member */}
                {onSelectUser ? (
                  <button
                    type="button"
                    onClick={() => onSelectUser(user)}
                    className="group/who flex min-h-11 min-w-0 items-center gap-3 rounded-[3px]"
                  >
                    {who}
                  </button>
                ) : (
                  <div className="flex min-w-0 items-center gap-3">{who}</div>
                )}

                {/* What changes */}
                <div className="min-w-0 text-[14px]">
                  {d.legacy || samePlan ? (
                    <p className="text-slate-900">
                      <span className="font-semibold">{d.toPlan ? getPlanLabel(d.toPlan) : 'No plan'}</span>
                      {samePlan && <span className="text-slate-500"> again</span>}
                      {d.legacy && <span className="text-slate-500">, new membership</span>}
                    </p>
                  ) : (
                    <p className="flex flex-wrap items-center gap-x-2 text-slate-900">
                      <span className="text-slate-500">{d.fromPlan ? getPlanLabel(d.fromPlan) : 'No plan'}</span>
                      <ArrowRight size={14} className="text-foil" aria-hidden="true" />
                      <span className="sr-only">to</span>
                      <span className="font-semibold">{d.toPlan ? getPlanLabel(d.toPlan) : 'No plan'}</span>
                    </p>
                  )}
                  <p className="mt-1 text-[13px] text-slate-500">
                    {d.amount !== null ? (
                      <>
                        <span className="font-mono text-slate-900">₹{d.amount.toLocaleString('en-IN')}</span>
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
                  <p className="text-slate-500">
                    New dates{' '}
                    <span className="whitespace-nowrap font-mono text-slate-900">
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
                    <p className="w-full text-[13px] text-slate-700 xl:text-right">Drop this request?</p>
                    <button
                      type="button"
                      data-keep
                      onClick={() => cancelConfirm(user._id)}
                      className={`inline-flex min-h-11 items-center px-3 text-[13px] ${LINK}`}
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
                      className="btn-danger min-h-11"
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
                      className="btn-primary min-h-11"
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
                      className="inline-flex min-h-11 items-center px-3 text-[13px] font-semibold text-slate-500 hover:text-oxblood disabled:opacity-40"
                    >
                      Reject
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
};

export default React.memo(RenewalsSection);
