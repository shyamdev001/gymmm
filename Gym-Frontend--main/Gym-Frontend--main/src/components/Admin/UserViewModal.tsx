import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Download, Loader2, PauseCircle, PlayCircle, RefreshCw, X, ZoomIn } from 'lucide-react';
import { useFeatures } from '../../hooks/useFeatures';
import { toast } from 'react-hot-toast';
import { User } from '../../types/user';
import { hasPendingRenewal as hasPendingRenewalFn } from '../../types/user';
import { apiClient } from '../../utils/apiClient';
import { monthKeyOf, useMemberAttendanceStats } from '../../hooks/useAdminData';
import {
  formatDateDMY,
  getDaysLeft,
  getPhotoUrl,
  getPlanAmountDisplayStatic,
  getPlanLabel,
  handleImageError,
  isSubscriptionExpired,
  isSubscriptionExpiring,
  latestHistoryEntry,
} from '../../utils/helpers';
import { Avatar } from './AdminPageHeader';

const CHIP_TONE = { ok: 'chip-ok', due: 'chip-warn', late: 'chip-bad', paused: 'chip-info', quiet: 'chip-mute' } as const;
const StatusMark: React.FC<{ tone: keyof typeof CHIP_TONE; children: React.ReactNode }> = ({ tone, children }) => (
  <span className={`chip ${CHIP_TONE[tone]}`}>{children}</span>
);
import { uiConfirm } from '../../store/useDialogStore';
import { useCanDo } from '../../store/useAuthStore';
import { STAFF_FREEZE_REASON } from '../../utils/freezeReason';

interface UserViewModalProps {
  user: User | null;
  onClose: () => void;
  onRefresh?: () => void;
  /** Opens the full member page (all actions + history) */
  onOpenFullPage?: (user: User) => void;
  /** Opens the renew form. Without it, "Renew" opens the full member page. */
  onRenew?: (user: User) => void;
}

const TOOL =
  'inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-semibold text-[rgb(var(--surface-600))] transition-colors hover:bg-[rgb(var(--surface-100))] hover:text-[rgb(var(--ink))] disabled:opacity-40';
const RECENT_RENEWALS = 3;

/** Keep Tab inside a container. */
const trapTab = (e: KeyboardEvent, box: HTMLElement | null) => {
  if (e.key !== 'Tab' || !box) return;
  const stops = [...box.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')];
  if (!stops.length) return;
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (!box.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
};

/**
 * Quick look at a member from any list: who they are, where they stand, how to reach them.
 * Everything else lives on the full member page.
 */
const UserViewModal: React.FC<UserViewModalProps> = ({ user, onClose, onRefresh, onOpenFullPage, onRenew }) => {
  const features = useFeatures();
  const [isFreezing, setIsFreezing] = useState(false);
  const canFreeze = useCanDo('freezeMember');
  const canRenew = useCanDo('renewMember');
  const [isPhotoZoomed, setIsPhotoZoomed] = useState(false);
  const titleId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);
  const lightboxRef = useRef<HTMLDivElement>(null);
  const photoButtonRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const zoomedRef = useRef(false);
  useLayoutEffect(() => { zoomedRef.current = isPhotoZoomed; }, [isPhotoZoomed]);
  const backdropDownRef = useRef(false);

  // Cached and shared with MemberDetailPage (same query key); never shows another member's stats
  const { data: attendanceStats, isError: attendanceFailed } = useMemberAttendanceStats(user?.isGuest ? undefined : user?._id, monthKeyOf(new Date()));

  // Open: focus the close button. Close: focus goes back to whatever opened us.
  useEffect(() => {
    if (!user) return;
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => { opener?.focus?.(); };
  }, [user]);

  // Escape closes the photo first, then the profile; Tab stays inside whichever is on top
  useEffect(() => {
    if (!user) return;
    const onKey = (e: KeyboardEvent) => {
      const active = document.activeElement;
      const inOurLayers = !active || active === document.body
        || sheetRef.current?.contains(active) || lightboxRef.current?.contains(active);
      if (!inOurLayers) return;
      if (e.key === 'Escape') {
        if (zoomedRef.current) setIsPhotoZoomed(false);
        else onClose();
        return;
      }
      trapTab(e, zoomedRef.current ? lightboxRef.current : sheetRef.current);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [user, onClose]);

  // Photo opened: focus moves into it; closed: back to the photo
  useEffect(() => {
    if (!isPhotoZoomed) return;
    lightboxRef.current?.querySelector<HTMLElement>('button')?.focus();
    const opener = photoButtonRef.current;
    return () => { opener?.focus(); };
  }, [isPhotoZoomed]);

  if (!user) return null;

  const isMember = !user.isGuest;
  const isConfirmed = user.paymentStatus === 'confirmed';
  const pendingRenewal = hasPendingRenewalFn(user);
  const hasEndDate = Boolean(user.endDate) && !Number.isNaN(Date.parse(String(user.endDate)));
  const daysLeft = getDaysLeft(user.endDate);
  const expired = isSubscriptionExpired(user.endDate);
  const expiring = isSubscriptionExpiring(user.endDate);
  const lapsedText = !hasEndDate ? 'No end date set' : daysLeft === -1 ? 'Lapsed yesterday' : `Lapsed ${-daysLeft} days ago`;

  // Same order as the full page
  const statusMark = user.isGuest ? <StatusMark tone="quiet">Store customer, not a member</StatusMark>
    : user.isFrozen ? <StatusMark tone="paused">Frozen</StatusMark>
      : pendingRenewal ? <StatusMark tone="due">Renewal waiting for approval</StatusMark>
        : !isConfirmed ? <StatusMark tone="due">Payment due</StatusMark>
          : expired ? <StatusMark tone="late">{lapsedText}</StatusMark>
            : expiring ? <StatusMark tone="due">{daysLeft === 0 ? 'Ends today' : `Ends in ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}`}</StatusMark>
              : <StatusMark tone="ok">Current</StatusMark>;
  const alsoLapsed = isMember && expired && !user.isFrozen && (pendingRenewal || !isConfirmed);
  // The server only pauses a paid membership that hasn't ended; an ended one is renewed instead
  const showFreeze = isMember && canFreeze && (user.isFrozen || (isConfirmed && hasEndDate && !expired));
  const renewTarget = onRenew ?? onOpenFullPage;
  const showRenew = isMember && canRenew && !user.isFrozen && !pendingRenewal && (expired || !hasEndDate) && Boolean(renewTarget);

  // The amount actually stored on their latest payment, else the plan's list price
  const latestEntry = latestHistoryEntry(user.membershipHistory);
  const displayAmount = latestEntry ? `₹${(Number(latestEntry.amount) || 0).toLocaleString('en-IN')}` : getPlanAmountDisplayStatic(user.plan);

  const renewalsNewestFirst = [...(user.renewals || [])].reverse();
  const recentRenewals = renewalsNewestFirst.slice(0, RECENT_RENEWALS);
  const moreRenewals = renewalsNewestFirst.length - recentRenewals.length;

  const handleToggleFreeze = async () => {
    // Same question as the member page: one tap shouldn't pause a membership
    const ok = await uiConfirm({
      title: user.isFrozen ? 'Resume Membership' : 'Freeze Membership',
      subtitle: user.name,
      message: `Are you sure you want to ${user.isFrozen ? 'resume' : 'freeze'} ${user.name}'s membership?`,
      confirmLabel: user.isFrozen ? 'Resume' : 'Freeze',
      tone: user.isFrozen ? 'success' : 'brand',
      icon: 'question',
    });
    if (!ok) return;
    try {
      setIsFreezing(true);
      const endpoint = user.isFrozen ? `/api/users/${user._id}/unfreeze` : `/api/users/${user._id}/freeze`;
      const res = await apiClient(endpoint, {
        method: 'POST',
        body: JSON.stringify({ reason: STAFF_FREEZE_REASON })
      });
      const data = await res.json();
      if (res.ok) {
        toast.success(data.message);
        if (onRefresh) onRefresh();
        onClose();
      } else {
        toast.error(data.message || 'Operation failed');
      }
    } catch (err) {
      toast.error((err as Error).message || 'Error updating freeze status');
    } finally {
      setIsFreezing(false);
    }
  };

  const photoUrl = getPhotoUrl(user.photo);
  // getPhotoUrl returns a 200px crop for Cloudinary; the zoom shows the original
  const fullPhotoUrl = user.photo?.startsWith('http') ? user.photo : photoUrl;

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-end justify-center bg-ink/70 p-0 animate-fadeIn sm:items-center sm:p-4"
        onPointerDown={(e) => { backdropDownRef.current = e.target === e.currentTarget; }}
        onClick={(e) => { if (e.target === e.currentTarget && backdropDownRef.current) onClose(); }}
      >
        <div
          ref={sheetRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className="flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-[rgb(var(--surface-200))] bg-[rgb(var(--paper-hi))] shadow-[var(--sh-2xl)] animate-slideUp sm:max-h-[85dvh] sm:max-w-lg sm:rounded-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Who */}
          <div className="flex items-start gap-4 border-b border-[rgb(var(--surface-200))] px-5 pb-4 pt-5">
            <button
              ref={photoButtonRef}
              type="button"
              onClick={() => setIsPhotoZoomed(true)}
              aria-label={`View ${user.name}'s photo`}
              className="group relative shrink-0 rounded-full"
            >
              <Avatar name={user.name} photo={user.photo} size="lg" />
              <span className="absolute inset-0 flex items-center justify-center rounded-full bg-ink/40 text-white opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true">
                <ZoomIn size={18} />
              </span>
            </button>
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="break-words text-[20px] font-semibold leading-tight text-[rgb(var(--ink))]">{user.name}</h2>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[13.5px]">
                {statusMark}
                {alsoLapsed && <StatusMark tone="late">{lapsedText}</StatusMark>}
              </div>
              {isMember && (
                <p className="mt-1 text-[13.5px] text-[rgb(var(--surface-600))]">
                  {getPlanLabel(user.plan)} · <span className="st-num text-[rgb(var(--ink))]">{displayAmount}</span>
                </p>
              )}
            </div>
            <button ref={closeRef} type="button" onClick={onClose} className={`${TOOL} -mr-2 -mt-1 min-w-11 min-h-11 justify-center px-2`} aria-label="Close">
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4">
            {user.isFrozen && (
              <p className="st-note is-warn mb-3">
                Frozen{user.frozenAt ? <> since <span className="st-num">{formatDateDMY(user.frozenAt)}</span></> : ''}. Days don’t count down until it’s resumed.
              </p>
            )}

            <dl className="divide-y divide-[rgb(var(--surface-100))] text-[14px]">
              <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 py-2.5">
                <dt className="text-[13px] text-[rgb(var(--surface-500))]">Phone</dt>
                <dd>
                  {user.phone
                    ? <a href={`tel:${user.phone}`} className="-my-2 inline-flex min-h-10 items-center st-num text-[rgb(var(--ink))] underline decoration-[rgb(var(--surface-300))] underline-offset-4 hover:decoration-brand-500">{user.phone}</a>
                    : <span className="text-[rgb(var(--surface-500))]">Not given</span>}
                </dd>
              </div>
              {user.email && (
                <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 py-2.5">
                  <dt className="text-[13px] text-[rgb(var(--surface-500))]">Email</dt>
                  <dd className="break-all text-[rgb(var(--surface-700))]">{user.email}</dd>
                </div>
              )}
              {isMember && (
                <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 py-2.5">
                  <dt className="text-[13px] text-[rgb(var(--surface-500))]">Membership</dt>
                  <dd className="st-num text-[rgb(var(--ink))]">{formatDateDMY(user.startDate)} – {formatDateDMY(user.endDate)}</dd>
                </div>
              )}
              {isMember && (
                <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 py-2.5">
                  <dt className="text-[13px] text-[rgb(var(--surface-500))]">Visits</dt>
                  <dd className="text-[rgb(var(--ink))]">
                    {attendanceStats
                      ? <><span className="st-num">{attendanceStats.monthDays}</span> this month <span className="text-[rgb(var(--surface-500))]">· <span className="st-num">{attendanceStats.totalDays}</span> in all</span></>
                      : <span className="text-[rgb(var(--surface-500))]">{attendanceFailed ? 'Couldn’t load' : '–'}</span>}
                  </dd>
                </div>
              )}
              {isMember && features.checkinKiosk && (
                <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 py-2.5">
                  <dt className="text-[13px] text-[rgb(var(--surface-500))]">Kiosk PIN</dt>
                  <dd className="text-[rgb(var(--ink))]">
                    Last 4 of their phone, <span className="st-num">{user.phone ? user.phone.slice(-4) : '—'}</span>
                  </dd>
                </div>
              )}
              <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 py-2.5">
                <dt className="text-[13px] text-[rgb(var(--surface-500))]">Address</dt>
                <dd className="break-words text-[rgb(var(--surface-700))]">{user.address || '—'}</dd>
              </div>
            </dl>

            {isMember && recentRenewals.length > 0 && (
              <section aria-labelledby={`${titleId}-renewals`} className="mt-5">
                <h3 id={`${titleId}-renewals`} className="border-b border-[rgb(var(--surface-200))] pb-1.5 text-[13px] font-semibold text-[rgb(var(--ink))]">
                  Recent renewals
                </h3>
                <ol className="divide-y divide-[rgb(var(--surface-100))]">
                  {recentRenewals.map((r, i) => (
                    <li key={`${r.renewedAt || r.startDate}-${i}`} className="flex items-baseline justify-between gap-3 py-2 text-[13.5px]">
                      <span className="min-w-0 text-[rgb(var(--surface-700))]">
                        {getPlanLabel(r.plan)}{' '}
                        <span className="st-num text-[12.5px] text-[rgb(var(--surface-500))]">{formatDateDMY(r.startDate)} – {formatDateDMY(r.endDate)}</span>
                      </span>
                      <span className="shrink-0 st-num text-[rgb(var(--ink))]">₹{(r.newAmount || 0).toLocaleString('en-IN')}</span>
                    </li>
                  ))}
                </ol>
                {moreRenewals > 0 && (
                  <p className="pt-1 text-[12.5px] text-[rgb(var(--surface-500))]">
                    {moreRenewals} older {moreRenewals === 1 ? 'renewal' : 'renewals'} on the full page.
                  </p>
                )}
              </section>
            )}
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[rgb(var(--surface-200))] px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">
            {showFreeze ? (
              <button type="button" onClick={handleToggleFreeze} disabled={isFreezing} className={`${TOOL} -ml-2.5`}>
                {isFreezing ? <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                  : user.isFrozen ? <PlayCircle size={15} aria-hidden="true" /> : <PauseCircle size={15} aria-hidden="true" />}
                {user.isFrozen ? 'Resume membership' : 'Freeze membership'}
              </button>
            ) : <span />}
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              <button type="button" onClick={onClose} className="btn-outline st-btn-sm">Close</button>
              {onOpenFullPage && (
                <button type="button" onClick={() => { onOpenFullPage(user); onClose(); }} className={`${showRenew ? 'btn-outline' : 'btn-primary'} st-btn-sm`}>
                  Open full page
                </button>
              )}
              {showRenew && renewTarget && (
                <button type="button" onClick={() => { renewTarget(user); onClose(); }} className="btn-primary st-btn-sm press">
                  <RefreshCw size={15} aria-hidden="true" /> Renew
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Photo, full size */}
      {isPhotoZoomed && (
        <div
          ref={lightboxRef}
          role="dialog"
          aria-modal="true"
          aria-label={`${user.name}'s photo`}
          className="fixed inset-0 z-[70] flex flex-col items-center justify-center bg-ink/90 p-4 animate-fadeIn"
          onClick={() => setIsPhotoZoomed(false)}
        >
          <div className="flex w-full max-w-lg items-center justify-between pb-4" onClick={(e) => e.stopPropagation()}>
            <p className="font-semibold text-white">{user.name}</p>
            <div className="flex gap-1">
              <button type="button" onClick={() => setIsPhotoZoomed(false)} className={`${TOOL} min-w-11 min-h-11 justify-center`} aria-label="Close photo">
                <X size={18} aria-hidden="true" />
              </button>
              <a
                href={fullPhotoUrl}
                target="_blank"
                rel="noopener noreferrer"
                download={`${user.name.replace(/\s+/g, '_')}_photo.jpg`}
                className={`${TOOL} min-w-11 min-h-11 justify-center`}
                aria-label="Open the original photo"
              >
                <Download size={18} aria-hidden="true" />
              </a>
            </div>
          </div>
          <img
            src={fullPhotoUrl}
            alt={user.name}
            className="max-h-[75vh] max-w-full rounded-lg object-contain"
            onError={handleImageError}
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </>
  );
};

export default UserViewModal;
