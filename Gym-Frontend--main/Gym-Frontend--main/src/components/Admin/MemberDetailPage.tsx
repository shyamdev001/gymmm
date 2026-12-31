import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Pager, { usePagination } from './Pager';
import { useAuthStore, useCanDo } from '../../store/useAuthStore';
import { useFeatures } from '../../hooks/useFeatures';
import {
  ArrowLeft, Bell, CheckCircle, ChevronLeft, ChevronRight, Download, Edit, Eye, Loader2, MessageCircle,
  PauseCircle, PlayCircle, Printer, RefreshCw, Trash2, UserCheck, X, ZoomIn,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { monthDateCodec, useSessionState } from '../../hooks/useSessionState';
import { monthKeyOf, useAdminInvalidate, useMemberAttendanceStats } from '../../hooks/useAdminData';
import { User } from '../../types/user';
import { hasPendingRenewal as hasPendingRenewalFn } from '../../types/user';
import { apiClient } from '../../utils/apiClient';
import {
  formatDateDMY, formatDateTimeDMY, getDaysLeft, getPhotoUrl, getPlanLabel, handleImageError,
  isSubscriptionExpired, isSubscriptionExpiring, revenueDate, toISTDateString
} from '../../utils/helpers';
import { downloadMemberReceipt, previewMemberReceipt } from '../../utils/memberReceipt';
import AssignTrainer from './AssignTrainer';
import MemberAppPinButton from './MemberAppPinButton';
import MemberFingerprintStatus from './MemberFingerprintStatus';
import { Avatar } from './AdminPageHeader';
import { uiConfirm } from '../../store/useDialogStore';
import { STAFF_FREEZE_REASON, freezeReasonText } from '../../utils/freezeReason';

interface AttendanceLog {
  _id: string;
  date: string;
  checkInTime: string;
  method?: string;
  status?: string;
}

const viewModeCodec = {
  encode: (v: 'calendar' | 'list') => v,
  decode: (raw: unknown) => (raw === 'calendar' || raw === 'list' ? raw : undefined),
};

export interface MemberDetailPageProps {
  user: User | null;
  /** Shown while the members list is still loading */
  isLoading?: boolean;
  backLabel: string;
  onBack: () => void;
  onRefresh: () => void;
  /** Opens the edit form (which also contains "Renew membership") */
  onEdit: (user: User) => void;
  onNotify: (user: User) => void;
  onPrintThermal: (user: User) => void;
  onApprovePayment: (user: User) => void;
  onApproveRenewal: (user: User) => void;
  onRejectRenewal: (user: User) => void;
  onDelete?: (user: User) => void;
}

const METHOD_LABEL: Record<string, string> = {
  qr_scan: 'QR scan', face_scan: 'Face', hybrid: 'Hybrid', manual_punch: 'Desk',
  pin: 'PIN', fingerprint: 'Fingerprint', photo_onboarding: 'Photo onboarding'
};
const methodLabel = (m?: string) => (m ? METHOD_LABEL[m] || m.replace(/_/g, ' ') : '—');
const timeOf = (iso?: string) => formatDateTimeDMY(iso || '').split(' ').slice(1).join(' ') || '—';
const dayKey = (d: string) => (d.includes('T') ? d.split('T')[0] : d);
/** Today's IST calendar date as a local Date, for month navigation */
const istToday = () => new Date(`${toISTDateString(new Date())}T00:00:00`);
const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;

const LINK = 'st-link';
const TOOL = 'st-act !h-10';
/** Card heading row; the card itself pads 16px, the head spans its full width */
const SECTION_HEAD = 'st-card-head is-ruled -mx-4 mb-1';
const CARD = 'st-card px-4 pb-4';

/** A status chip (tone names kept from the earlier status marks). */
const CHIP_TONE = { ok: 'chip-ok', due: 'chip-warn', late: 'chip-bad', paused: 'chip-info', quiet: 'chip-mute' } as const;
const StatusMark: React.FC<{ tone: keyof typeof CHIP_TONE; children: React.ReactNode }> = ({ tone, children }) => (
  <span className={`chip ${CHIP_TONE[tone]}`}>{children}</span>
);

/** A label/value pair in the membership record. */
const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

/**
 * Full-page member profile for admins: every member operation in one place
 * (edit, renew, approve, renewal approve/reject, reminder, receipts, freeze,
 * PIN reset, manual check-in, delete) plus complete history.
 */
const MemberPlansPanel = React.lazy(() => import('./plans/MemberPlansPanel'));

const MemberDetailPage: React.FC<MemberDetailPageProps> = ({
  user, isLoading, backLabel, onBack, onRefresh, onEdit, onNotify, onPrintThermal,
  onApprovePayment, onApproveRenewal, onRejectRenewal, onDelete
}) => {
  const features = useFeatures();
  // Trainers have no access to member records on the server, so the line would only ever fail
  const isTrainer = useAuthStore((st) => st.staff?.role === 'trainer');
  // Only offer what the server would accept from this staff member (it answers 403 otherwise)
  const canEdit = useCanDo('editMember');
  const canRenew = useCanDo('renewMember');
  const canApprove = useCanDo('approvePayment');
  const canRejectRenewal = useCanDo('rejectRenewal');
  const canFreeze = useCanDo('freezeMember');
  const canRemind = useCanDo('remindMember');
  const canReceipts = useCanDo('memberReceipts');
  const canAssignTrainer = useCanDo('assignTrainer');
  const canIssuePin = useCanDo('memberPin');
  const [isFreezing, setIsFreezing] = useState(false);
  const [receiptBusy, setReceiptBusy] = useState<'view' | 'download' | null>(null);
  const [isPunching, setIsPunching] = useState(false);
  const [photoZoomed, setPhotoZoomed] = useState(false);
  const photoButtonRef = useRef<HTMLButtonElement>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement>(null);
  const lightboxRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLHeadingElement>(null);

  // Kept across refresh / reopening (sessionStorage)
  const [attendanceViewMode, setAttendanceViewMode] = useSessionState<'calendar' | 'list'>('memberDetail.view', 'calendar', viewModeCodec);
  const [calendarMonth, setCalendarMonth] = useSessionState<Date>('memberDetail.month', istToday, monthDateCodec);
  const [selectedDayLog, setSelectedDayLog] = useState<AttendanceLog | null>(null);

  const userId = user?._id;
  const calendarMonthKey = monthKeyOf(calendarMonth);

  // Cached per member + month (shared with UserViewModal): reopening a member shows the last
  // data instantly and refreshes in the background; switching months keeps the old grid
  // until the new one arrives.
  const statsQuery = useMemberAttendanceStats(userId, calendarMonthKey);
  const stats = statsQuery.data;
  const statsLoading = statsQuery.isFetching;
  const invalidate = useAdminInvalidate();
  const loadStats = useCallback(() => invalidate.memberAttendance(userId), [invalidate, userId]);

  // Lightbox: Escape closes, focus moves in, and back to the photo afterwards
  useEffect(() => {
    if (!photoZoomed) return;
    lightboxCloseRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setPhotoZoomed(false); return; }
      if (e.key !== 'Tab' || !lightboxRef.current) return;
      const stops = [...lightboxRef.current.querySelectorAll<HTMLElement>('a[href], button')];
      if (!stops.length) return;
      const first = stops[0]; const last = stops[stops.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (!lightboxRef.current.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    const opener = photoButtonRef.current;
    return () => {
      window.removeEventListener('keydown', onKey);
      opener?.focus();
    };
  }, [photoZoomed]);

  // Arriving here (e.g. from the quick profile) puts focus on the member's name, not on <body>
  useEffect(() => {
    if (user?._id) nameRef.current?.focus({ preventScroll: true });
  }, [user?._id]);

  const history = useMemo(
    () => [...(user?.membershipHistory || [])].sort((a, b) => revenueDate(b).getTime() - revenueDate(a).getTime()),
    [user?.membershipHistory]
  );
  // Memoized aggregates / lists (hooks must stay above the `!user` return)
  const totalPaid = useMemo(
    () => history.filter(h => h.paymentStatus === 'confirmed').reduce((s, h) => s + (Number(h.amount) || 0), 0),
    [history]
  );
  const historyPages = usePagination(history, 10, user?._id);
  const renewalsNewestFirst = useMemo(() => [...(user?.renewals || [])].reverse(), [user?.renewals]);
  const freezesNewestFirst = useMemo(() => [...(user?.freezeHistory || [])].reverse(), [user?.freezeHistory]);

  if (!user) {
    return (
      <div className="space-y-5">
        <button type="button" onClick={onBack} className={`inline-flex min-h-10 items-center gap-2 text-[14px] ${LINK}`}>
          <ArrowLeft size={16} aria-hidden="true" /> Back to {backLabel}
        </button>
        <div className="st-card">
          {isLoading ? (
            <div role="status" className="flex items-center gap-4 p-5">
              <span className="sr-only">Loading member</span>
              <span aria-hidden="true" className="skeleton h-[72px] w-[72px] shrink-0 rounded-full" />
              <span aria-hidden="true" className="flex-1 space-y-2.5"><span className="skeleton block h-6 w-52" /><span className="skeleton block h-4 w-72 max-w-full" /><span className="skeleton block h-4 w-40" /></span>
            </div>
          ) : (
            <div className="empty">
              <b>This member can’t be found.</b>
              <p className="text-[13.5px]">They may have been deleted, or the link is out of date.</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  const hasEndDate = Boolean(user.endDate) && !Number.isNaN(Date.parse(String(user.endDate)));
  const daysLeft = getDaysLeft(user.endDate);
  // Frozen: the server adds the frozen days back on resume, so what's left is end minus the freeze date
  const frozenDaysLeft = user.isFrozen && user.frozenAt && hasEndDate
    ? Math.max(0, Math.round((Date.parse(toISTDateString(user.endDate)) - Date.parse(toISTDateString(user.frozenAt))) / 864e5))
    : null;
  const expired = isSubscriptionExpired(user.endDate);
  const expiring = isSubscriptionExpiring(user.endDate);
  const isConfirmed = user.paymentStatus === 'confirmed';
  const hasPendingRenewal = hasPendingRenewalFn(user);
  const photoUrl = getPhotoUrl(user.photo);
  // getPhotoUrl returns a 200px crop for Cloudinary; the zoom shows the original
  const fullPhotoUrl = user.photo?.startsWith('http') ? user.photo : photoUrl;
  const whatsappNumber = user.phone ? `91${user.phone.replace(/\D/g, '').slice(-10)}` : '';
  const todayStr = toISTDateString(new Date());
  const checkedInToday = Boolean(stats?.recentLogs?.some(l => dayKey(l.date) === todayStr));
  const isMember = !user.isGuest;

  // One mark, in the order the front desk cares about
  const lapsedText = !hasEndDate ? 'No end date set' : daysLeft === -1 ? 'Lapsed yesterday' : `Lapsed ${-daysLeft} days ago`;
  const statusMark = user.isGuest ? <StatusMark tone="quiet">Store customer, not a member</StatusMark>
    : user.isFrozen ? <StatusMark tone="paused">Frozen</StatusMark>
      : hasPendingRenewal ? <StatusMark tone="due">Renewal waiting for approval</StatusMark>
        : !isConfirmed ? <StatusMark tone="due">Payment due</StatusMark>
          : expired ? <StatusMark tone="late">{lapsedText}</StatusMark>
            : expiring ? <StatusMark tone="due">{daysLeft === 0 ? 'Ends today' : `Ends in ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}`}</StatusMark>
              : <StatusMark tone="ok">Current</StatusMark>;

  const handleToggleFreeze = async () => {
    const verb = user.isFrozen ? 'resume' : 'freeze';
    const ok = await uiConfirm({
      title: user.isFrozen ? 'Resume Membership' : 'Freeze Membership',
      subtitle: user.name,
      message: `Are you sure you want to ${verb} ${user.name}'s membership?`,
      confirmLabel: user.isFrozen ? 'Resume' : 'Freeze',
      tone: user.isFrozen ? 'success' : 'brand',
      icon: 'question',
    });
    if (!ok) return;
    setIsFreezing(true);
    try {
      const res = await apiClient(`/api/users/${user._id}/${user.isFrozen ? 'unfreeze' : 'freeze'}`, {
        method: 'POST',
        body: JSON.stringify({ reason: STAFF_FREEZE_REASON })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Operation failed');
      toast.success(data.message);
      onRefresh();
    } catch (err) {
      toast.error((err as Error).message || 'Error updating freeze status');
    } finally {
      setIsFreezing(false);
    }
  };

  const runReceipt = async (kind: 'view' | 'download') => {
    if (receiptBusy) return;
    setReceiptBusy(kind);
    try {
      await (kind === 'view' ? previewMemberReceipt(user._id) : downloadMemberReceipt(user._id));
    } finally {
      setReceiptBusy(null);
    }
  };

  const handleMarkPresent = async () => {
    setIsPunching(true);
    try {
      const res = await apiClient('/api/attendance/check-in', {
        method: 'POST',
        body: JSON.stringify({ identifier: user._id, method: 'manual_punch' })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Check-in failed');
      if (data.alreadyCheckedIn) toast(data.message || 'Already checked in today', { icon: 'ℹ️' });
      else toast.success(data.message || 'Marked present');
      loadStats();
    } catch (err) {
      toast.error((err as Error).message || 'Check-in failed');
    } finally {
      setIsPunching(false);
    }
  };

  const shiftMonth = (delta: number) => {
    setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + delta, 1));
    setSelectedDayLog(null);
  };
  const monthLabel = calendarMonth.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const statsForShownMonth = Boolean(stats && stats.calendarMonth === calendarMonthKey);
  // monthDays is always the current month on the server; count the shown month's own visits
  const shownMonthVisits = statsForShownMonth && stats?.monthLogs ? new Set(stats.monthLogs.map(l => dayKey(l.date))).size : null;

  const figures: Array<{ label: string; value: string; tone?: string }> = [
    {
      label: user.isFrozen ? 'Days left (paused)' : 'Days left',
      value: user.isGuest || !hasEndDate ? '–' : frozenDaysLeft !== null ? String(frozenDaysLeft) : expired ? '0' : String(Math.max(daysLeft, 0)),
      tone: isMember && hasEndDate && (frozenDaysLeft !== null ? frozenDaysLeft === 0 : expired) ? 'text-oxblood' : undefined,
    },
    { label: 'Visits this month', value: stats ? String(stats.monthDays) : '–' },
    { label: 'Visits in all', value: stats ? String(stats.totalDays) : '–' },
    { label: 'Paid in all', value: rupees(totalPaid) },
  ];

  return (
    <div className="space-y-5 pb-12">
      {/* Way back */}
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={onBack} className={`inline-flex min-h-10 items-center gap-2 text-[14px] ${LINK}`}>
          <ArrowLeft size={16} aria-hidden="true" /> Back to {backLabel}
        </button>
        <button type="button" onClick={() => { onRefresh(); loadStats(); }} className={TOOL} aria-label="Refresh this member">
          <RefreshCw size={15} className={statsLoading ? 'animate-spin' : ''} aria-hidden="true" /> Refresh
        </button>
      </div>

      {/* Who */}
      <header className="st-card overflow-hidden">
        {user.isFrozen && (
          <p className="st-note is-warn m-4 mb-0">
            Membership is frozen{user.frozenAt ? <> since <span className="font-mono">{formatDateDMY(user.frozenAt)}</span></> : ''}
            {freezeReasonText(user.freezeReason) ? <span> · {freezeReasonText(user.freezeReason)}</span> : null}.
            {' '}Days don’t count down until it’s resumed.
          </p>
        )}

        <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:p-5">
          <button
            ref={photoButtonRef}
            type="button"
            onClick={() => setPhotoZoomed(true)}
            aria-label={`View ${user.name}'s photo`}
            className="group relative shrink-0 self-start rounded-full"
          >
            <Avatar name={user.name} photo={user.photo} size="xl" />
            <span className="absolute inset-0 flex items-center justify-center rounded-full bg-ink/40 text-white opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true">
              <ZoomIn size={20} />
            </span>
          </button>
          <div className="min-w-0 flex-1">
            <h1 ref={nameRef} tabIndex={-1} className="st-page-title break-words">{user.name}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[14px]">
              {statusMark}
              {isMember && expired && !user.isFrozen && (hasPendingRenewal || !isConfirmed) && <StatusMark tone="late">{lapsedText}</StatusMark>}
              {checkedInToday && <StatusMark tone="ok">In today</StatusMark>}
            </div>
            {isMember && (
              <p className="mt-1.5 text-[14px] text-[rgb(var(--surface-600))]">
                {getPlanLabel(user.plan)} · ends <span className="st-num text-[rgb(var(--ink))]">{formatDateDMY(user.endDate)}</span>
              </p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-x-5 text-[14px] [&>a]:inline-flex [&>a]:min-h-10 [&>a]:items-center">
              {user.phone && (
                <a href={`tel:${user.phone}`} className="st-num text-[rgb(var(--ink))] underline decoration-[rgb(var(--surface-300))] underline-offset-4 hover:decoration-brand-500">
                  {user.phone}
                </a>
              )}
              {whatsappNumber && (
                <a href={`https://wa.me/${whatsappNumber}`} target="_blank" rel="noopener noreferrer" className={`inline-flex items-center gap-1.5 ${LINK}`}>
                  <MessageCircle size={14} aria-hidden="true" /> WhatsApp
                </a>
              )}
              {user.email && (
                <a href={`mailto:${user.email}`} className="max-w-full text-[rgb(var(--surface-700))] underline decoration-[rgb(var(--surface-300))] underline-offset-4 hover:decoration-brand-500">
                  <span className="truncate">{user.email}</span>
                </a>
              )}
              {canIssuePin && <MemberAppPinButton key={user._id} memberId={user._id} memberName={user.name} phone={user.phone} />}
            </div>
          </div>
        </div>

        {/* Four key figures */}
        <dl className="grid grid-cols-2 border-t border-[rgb(var(--surface-200))] bg-[rgb(var(--surface-50))] md:grid-cols-4">
          {figures.map((f, i) => (
            <div key={f.label} className={`px-4 py-3.5 sm:px-5 ${i % 2 === 1 ? 'border-l border-[rgb(var(--surface-200))]' : ''} ${i >= 2 ? 'border-t border-[rgb(var(--surface-200))] md:border-l md:border-t-0' : ''}`}>
              <dt className="text-[13px] font-medium text-[rgb(var(--surface-500))]">{f.label}</dt>
              <dd className={`st-kpi-value !text-[24px] ${f.tone || ''}`}>{f.value}</dd>
            </div>
          ))}
        </dl>
      </header>

      {/* What you can do: the decision first, everyday tools next, the destructive one last */}
      <section aria-label="Actions" className="st-card space-y-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          {hasPendingRenewal ? (
            <>
              {canApprove && (
                <button type="button" className="btn-primary st-btn-sm press" onClick={() => onApproveRenewal(user)}>
                  <CheckCircle size={15} aria-hidden="true" /> Approve renewal
                </button>
              )}
              {canRejectRenewal && (
                <button type="button" className={`${TOOL} is-danger`} onClick={() => onRejectRenewal(user)}>
                  Reject renewal
                </button>
              )}
            </>
          ) : !isConfirmed && canApprove && (
            <button type="button" className="btn-primary st-btn-sm press" onClick={() => onApprovePayment(user)}>
              <CheckCircle size={15} aria-hidden="true" /> Approve payment
            </button>
          )}
          {(canEdit || (isMember && canRenew)) && (
            <button type="button" className={`${(hasPendingRenewal || !isConfirmed) && canApprove ? 'btn-outline' : 'btn-primary'} st-btn-sm press`} onClick={() => onEdit(user)}>
              <Edit size={15} aria-hidden="true" /> {!isMember ? 'Edit' : canEdit ? 'Edit or renew' : 'Renew'}
            </button>
          )}
          {isMember && (
            <button type="button" className="btn-outline st-btn-sm" onClick={handleMarkPresent} disabled={isPunching || checkedInToday || user.isFrozen} title={user.isFrozen ? 'Resume the membership to check them in' : undefined}>
              {isPunching ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <UserCheck size={15} aria-hidden="true" />}
              {checkedInToday ? 'Already in today' : 'Mark present'}
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 border-t border-[rgb(var(--surface-200))] pt-3">
          {isMember && canRemind && (expired || expiring) && (
            <button type="button" className={TOOL} onClick={() => onNotify(user)}>
              <Bell size={15} aria-hidden="true" /> Send a renewal reminder
            </button>
          )}
          {isConfirmed && isMember && (
            <>
              <button type="button" className={TOOL} onClick={() => onPrintThermal(user)}>
                <Printer size={15} aria-hidden="true" /> Print slip
              </button>
              {canReceipts && (
                <>
                  <button type="button" className={TOOL} onClick={() => { void runReceipt('view'); }} disabled={receiptBusy !== null} aria-busy={receiptBusy === 'view'}>
                    {receiptBusy === 'view' ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />} View receipt
                  </button>
                  <button type="button" className={TOOL} onClick={() => { void runReceipt('download'); }} disabled={receiptBusy !== null} aria-busy={receiptBusy === 'download'}>
                    {receiptBusy === 'download' ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Download size={15} aria-hidden="true" />} Download receipt
                  </button>
                </>
              )}
            </>
          )}
          {isMember && canFreeze && (user.isFrozen || (isConfirmed && !expired)) && (
            <button type="button" className={TOOL} onClick={handleToggleFreeze} disabled={isFreezing}>
              {isFreezing ? <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                : user.isFrozen ? <PlayCircle size={15} aria-hidden="true" /> : <PauseCircle size={15} aria-hidden="true" />}
              {user.isFrozen ? 'Resume membership' : 'Freeze membership'}
            </button>
          )}
          {isMember && onDelete && (
            <button type="button" className={`${TOOL} is-danger ml-auto`} onClick={() => onDelete(user)}>
              <Trash2 size={15} aria-hidden="true" /> Delete member
            </button>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        {/* The record */}
        <section aria-labelledby="recordH" className="st-card overflow-hidden">
          <div className="st-card-head is-ruled">
            <h2 id="recordH" className="st-card-title">Membership</h2>
          </div>
          <dl className="st-dl">
            {isMember && (
              <>
                <Row label="Plan">{getPlanLabel(user.plan)}</Row>
                <Row label="Dates">
                  <span className="font-mono">{formatDateDMY(user.startDate)} – {formatDateDMY(user.endDate)}</span>
                </Row>
              </>
            )}
            <Row label="Payment">
              <span className="inline-flex flex-wrap items-center gap-x-2">
                {isConfirmed ? <StatusMark tone="ok">Paid</StatusMark> : <StatusMark tone="due">Payment due</StatusMark>}
                {user.paymentMethod && <span className="capitalize text-[rgb(var(--surface-500))]">· {user.paymentMethod}</span>}
              </span>
            </Row>
            {typeof user.storeBalance === 'number' && user.storeBalance > 0 && (
              <Row label="Store balance">
                <span className="font-mono text-oxblood">{rupees(user.storeBalance)}</span> <span className="text-slate-500">owed</span>
              </Row>
            )}
            <Row label="Member since"><span className="font-mono">{formatDateDMY(user.originalJoinDate || user.startDate)}</span></Row>
            {isMember && <Row label="Renewals"><span className="font-mono">{user.renewalCount ?? user.renewals?.length ?? 0}</span></Row>}
            <Row label="Gender"><span className="capitalize">{user.gender || '—'}</span></Row>
            <Row label="Address">{user.address || '—'}</Row>
            {isMember && features.checkinKiosk && (
              <Row label="Kiosk check-in">
                Last 4 digits of their phone, <span className="font-mono">{user.phone ? user.phone.slice(-4) : '—'}</span>
                <span className="mt-0.5 block text-[12.5px] text-slate-500">If another member shares them, the kiosk asks for 5, then 6.</span>
              </Row>
            )}
            {isMember && features.checkinFingerprint && !isTrainer && (
              <Row label="Fingerprint check-in">
                <MemberFingerprintStatus key={user._id} memberId={String(user._id)} memberName={user.name} />
              </Row>
            )}
          </dl>
        </section>

        {/* Attendance */}
        {isMember && (
        <section aria-labelledby="attendH" className={CARD}>
          <div className={SECTION_HEAD}>
            <h2 id="attendH" className="st-card-title">Attendance</h2>
            <div role="group" aria-label="Show attendance as" className="segmented st-seg ml-auto">
              {(['calendar', 'list'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={attendanceViewMode === mode}
                  onClick={() => setAttendanceViewMode(mode)}
                  className="capitalize"
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          {statsQuery.isError && !stats ? (
            <p className="py-6 text-[14px] text-slate-600">
              Attendance didn’t load.{' '}
              <button type="button" onClick={() => { void statsQuery.refetch(); }} className={LINK}>Try again</button>
            </p>
          ) : statsLoading && !stats ? (
            <div role="status" className="space-y-2 pt-4">
              <span className="sr-only">Loading attendance</span>
              {[0, 1, 2, 3, 4].map((i) => <span key={i} aria-hidden="true" className="skeleton block h-8" />)}
            </div>
          ) : attendanceViewMode === 'calendar' ? (
            <div className="pt-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-[14px] text-slate-900" aria-live="polite">
                  {monthLabel}
                  {shownMonthVisits !== null && (
                    <span className="text-slate-500"> · <span className="font-mono">{shownMonthVisits}</span> {shownMonthVisits === 1 ? 'visit' : 'visits'}</span>
                  )}
                </p>
                <div className="flex items-center">
                  <button type="button" onClick={() => shiftMonth(-1)} className={TOOL} aria-label="Previous month">
                    <ChevronLeft size={16} aria-hidden="true" />
                  </button>
                  <button type="button" onClick={() => { setCalendarMonth(istToday()); setSelectedDayLog(null); }} className={TOOL}>
                    This month
                  </button>
                  <button type="button" onClick={() => shiftMonth(1)} className={TOOL} aria-label="Next month">
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-7 border-b border-slate-300 pb-1 text-center text-[11.5px] text-slate-500" aria-hidden="true">
                {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <span key={d}>{d}</span>)}
              </div>

              {(() => {
                const year = calendarMonth.getFullYear();
                const month = calendarMonth.getMonth();
                const firstDayIndex = (new Date(year, month, 1).getDay() + 6) % 7; // Monday = 0
                const daysInMonth = new Date(year, month + 1, 0).getDate();

                // monthLogs = every visit in the shown month (recentLogs stops at 30)
                const logMap = new Map<string, AttendanceLog>();
                if (stats?.monthLogs && statsForShownMonth) {
                  stats.monthLogs.forEach(l => logMap.set(dayKey(l.date), l));
                }

                const cells: React.ReactNode[] = [];
                for (let i = 0; i < firstDayIndex; i++) cells.push(<span key={`empty-${i}`} aria-hidden="true" />);

                for (let d = 1; d <= daysInMonth; d++) {
                  const dayString = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                  const log = logMap.get(dayString);
                  const isToday = dayString === todayStr;
                  const isSelected = Boolean(selectedDayLog && dayKey(selectedDayLog.date) === dayString);
                  const label = `${d} ${monthLabel}${log ? `, in at ${timeOf(log.checkInTime)}` : ', no visit'}${isToday ? ', today' : ''}`;
                  cells.push(
                    <button
                      key={dayString}
                      type="button"
                      aria-label={label}
                      aria-pressed={log ? isSelected : undefined}
                      disabled={!log}
                      onClick={() => log && setSelectedDayLog(isSelected ? null : log)}
                      className={`relative mx-auto flex h-10 w-10 items-center justify-center rounded-full text-[13px] tabular-nums transition-colors ${
                        isSelected ? 'bg-brand-500 font-semibold text-[rgb(var(--brand-contrast))]'
                          : log ? 'bg-brand-500/10 font-semibold text-brand-700 hover:bg-brand-500/20'
                            : 'text-[rgb(var(--surface-400))] disabled:cursor-default'
                      }`}
                    >
                      {d}
                      {isToday && <span className="absolute bottom-1 left-1/2 h-px w-3 -translate-x-1/2 bg-current" aria-hidden="true" />}
                    </button>
                  );
                }
                return <div className="mt-2 grid grid-cols-7 gap-y-1">{cells}</div>;
              })()}

              <p className="mt-3 min-h-6 text-[13px] text-slate-600" aria-live="polite">
                {selectedDayLog ? (
                  <>
                    <span className="font-mono text-slate-900">{formatDateDMY(selectedDayLog.date)}</span>, in at{' '}
                    <span className="font-mono text-slate-900">{timeOf(selectedDayLog.checkInTime)}</span> · {methodLabel(selectedDayLog.method)}
                    <button type="button" onClick={() => setSelectedDayLog(null)} className="ml-1 inline-flex h-8 w-8 items-center justify-center align-middle text-slate-500 hover:text-slate-900" aria-label="Clear the selected day">
                      <X size={14} aria-hidden="true" />
                    </button>
                  </>
                ) : (
                  <span className="text-[rgb(var(--surface-500))]">Shaded days are visits. Choose one to see the time.</span>
                )}
              </p>
            </div>
          ) : stats && stats.recentLogs?.length ? (
            <>
              <ol className="max-h-80 divide-y divide-slate-200 overflow-y-auto">
                {stats.recentLogs.map(log => (
                  <li key={log._id} className="grid grid-cols-[6.5rem_5rem_minmax(0,1fr)] gap-3 py-2.5 text-[13.5px]">
                    <span className="font-mono text-slate-900">{formatDateDMY(log.date)}</span>
                    <span className="whitespace-nowrap font-mono text-slate-500">{timeOf(log.checkInTime)}</span>
                    <span className="truncate text-slate-500">{methodLabel(log.method)}</span>
                  </li>
                ))}
              </ol>
              {stats.recentLogs.length >= 30 && <p className="mt-2 text-[12.5px] text-slate-500">The latest 30 visits.</p>}
            </>
          ) : (
            <p className="py-6 text-[14px] text-slate-500">No visits recorded yet.</p>
          )}
        </section>
        )}
      </div>

      {/* Money */}
      <section aria-labelledby="payH" className="st-card overflow-hidden">
        <div className="st-card-head">
          <h2 id="payH" className="st-card-title">Payments</h2>
          <p className="st-card-note">
            <span className="st-num">{history.length}</span> {history.length === 1 ? 'entry' : 'entries'} · <span className="st-num font-semibold text-[rgb(var(--ink))]">{rupees(totalPaid)}</span> paid
          </p>
        </div>
        {history.length ? (
          <div className="st-scroll-x">
            <table className="st-table sm:min-w-[34rem]">
              <caption className="sr-only">Payments by {user.name}, newest first</caption>
              <thead>
                <tr>
                  <th scope="col">Paid on</th>
                  <th scope="col">For</th>
                  <th scope="col" className="hidden sm:table-cell">By</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="r">Amount</th>
                </tr>
              </thead>
              <tbody>
                {historyPages.pageItems.map((h, i) => (
                  <tr key={`${revenueDate(h).getTime()}-${i}`}>
                    <td className="st-num whitespace-nowrap text-[rgb(var(--ink))]">{formatDateDMY(revenueDate(h))}</td>
                    <td>
                      {getPlanLabel(h.plan)}{' '}
                      <span className="text-[rgb(var(--surface-500))]">{h.type === 'join' ? '· joined' : h.type === 'renewal' ? '· renewal' : ''}</span>
                    </td>
                    <td className="hidden capitalize sm:table-cell">{h.paymentMode}</td>
                    <td>
                      {h.paymentStatus === 'confirmed' ? <StatusMark tone="ok">Paid</StatusMark> : <StatusMark tone="due">Pending</StatusMark>}
                    </td>
                    <td className="money">{rupees(Number(h.amount) || 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager {...historyPages} noun="payments" />
          </div>
        ) : <p className="px-4 pb-5 text-[14px] text-[rgb(var(--surface-500))]">No payments recorded.</p>}
      </section>

      {isMember && (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
          <section aria-labelledby="renewH" className={CARD}>
            <div className={SECTION_HEAD}>
              <h2 id="renewH" className="st-card-title">Renewals</h2>
              <span className="chip chip-mute st-num">{user.renewals?.length || 0}</span>
            </div>
            {user.renewals?.length ? (
              <ol className="divide-y divide-slate-200">
                {renewalsNewestFirst.map((r, i) => (
                  <li key={`${r.renewedAt || r.startDate}-${i}`} className="py-3 text-[14px]">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-slate-900">
                        {r.previousPlan && r.previousPlan !== r.plan ? <><span className="text-slate-500">{getPlanLabel(r.previousPlan)}</span> → </> : null}
                        <span className="font-semibold">{getPlanLabel(r.plan)}</span>
                      </span>
                      <span className="font-mono text-slate-900">{rupees(r.newAmount || 0)}</span>
                    </div>
                    <p className="mt-0.5 text-[12.5px] text-slate-500">
                      <span className="font-mono">{formatDateDMY(r.startDate)} – {formatDateDMY(r.endDate)}</span>
                      {r.paymentMethod ? <span className="capitalize"> · {r.paymentMethod}</span> : null}
                      {r.renewedAt ? <> · renewed <span className="font-mono">{formatDateDMY(r.renewedAt)}</span></> : null}
                    </p>
                  </li>
                ))}
              </ol>
            ) : <p className="py-6 text-[14px] text-slate-500">No renewals yet.</p>}
          </section>

          <section aria-labelledby="freezeH" className={CARD}>
            <div className={SECTION_HEAD}>
              <h2 id="freezeH" className="st-card-title">Freezes</h2>
              <span className="chip chip-mute st-num">{user.freezeHistory?.length || 0}</span>
            </div>
            {user.freezeHistory?.length ? (
              <ol className="divide-y divide-slate-200">
                {freezesNewestFirst.map((f, i) => (
                  <li key={`${f.frozenAt}-${i}`} className="py-3 text-[14px]">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="font-mono text-slate-900">
                        {formatDateDMY(f.frozenAt)} – {f.resumedAt ? formatDateDMY(f.resumedAt) : <span className="font-sans text-amber-500">still frozen</span>}
                      </span>
                      {f.daysFrozen != null && <span className="text-slate-600"><span className="font-mono">{f.daysFrozen}</span> days</span>}
                    </div>
                    <p className="mt-0.5 text-[12.5px] text-slate-500">
                      {freezeReasonText(f.reason) || 'No reason given'}
                      {f.originalEndDate && f.newEndDate && <> · end moved <span className="font-mono">{formatDateDMY(f.originalEndDate)}</span> → <span className="font-mono">{formatDateDMY(f.newEndDate)}</span></>}
                    </p>
                  </li>
                ))}
              </ol>
            ) : <p className="py-6 text-[14px] text-slate-500">Never frozen.</p>}
          </section>
        </div>
      )}

      {isMember && canAssignTrainer && <AssignTrainer userId={String(user._id)} current={user.assignedTrainer} onChanged={onRefresh} />}

      {isMember && features.plans && (
        <React.Suspense fallback={<span className="skeleton block h-32" aria-hidden="true" />}>
          <MemberPlansPanel userId={String(user._id)} memberName={user.name} memberEmail={user.email} endDate={user.endDate as any} />
        </React.Suspense>
      )}

      {/* Photo lightbox */}
      {photoZoomed && (
        <div
          ref={lightboxRef}
          role="dialog"
          aria-modal="true"
          aria-label={`${user.name}'s photo`}
          className="fixed inset-0 z-[70] !mt-0 flex flex-col items-center justify-center bg-ink/90 p-4"
          onClick={() => setPhotoZoomed(false)}
        >
          <div className="flex w-full max-w-lg items-center justify-between pb-4" onClick={e => e.stopPropagation()}>
            <p className="font-semibold text-white">{user.name}</p>
            <div className="flex gap-1">
              <a href={fullPhotoUrl} target="_blank" rel="noopener noreferrer" className="st-icon-btn !h-11 !w-11 !text-white hover:!bg-white/15" aria-label="Open the original photo">
                <Download size={18} aria-hidden="true" />
              </a>
              <button ref={lightboxCloseRef} type="button" onClick={() => setPhotoZoomed(false)} className="st-icon-btn !h-11 !w-11 !text-white hover:!bg-white/15" aria-label="Close photo">
                <X size={18} aria-hidden="true" />
              </button>
            </div>
          </div>
          <img src={fullPhotoUrl} alt={user.name} onError={handleImageError} onClick={e => e.stopPropagation()}
            className="max-h-[75vh] max-w-full rounded-[3px] object-contain" />
        </div>
      )}
    </div>
  );
};

export default MemberDetailPage;
