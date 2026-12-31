import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, Loader2, X } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { User, hasPendingRenewal } from '../../types/user';

import { useGymInfoStore } from '../../store/useGymInfoStore';
import {
  cleanIndianPhone,
  comparePlanKeys,
  formatDateDMY,
  getDaysLeft,
  getPlanLabel,
  planEndDateString,
  toISTDateString,
} from '../../utils/helpers';
import { memberEditSchema } from '../../schemas/memberSchemas';
import { apiClient } from '../../utils/apiClient';
import { useCanDo, useHasAction } from '../../store/useAuthStore';
import { LIMITS, addDaysYmd, dateError } from '../../utils/validate';
import { typePhone } from '../../utils/helpers';

interface EditUserModalProps {
  user: User | null;
  onClose: () => void;
  onSave: (updatedUser: User) => void;
  /** Open on "Renew membership" (from the dashboard's Renew) instead of the name field. */
  startOnRenew?: boolean;
}

type FieldKey = 'name' | 'email' | 'phone' | 'gender' | 'dob' | 'address' | 'plan' | 'paymentStatus' | 'paymentMethod' | 'startDate' | 'endDate';

const VISUAL_ORDER: FieldKey[] = ['name', 'phone', 'gender', 'email', 'dob', 'address', 'plan', 'paymentStatus', 'paymentMethod', 'startDate', 'endDate'];

const FALLBACK_PLANS = ['1month', '2month', '3month', '6month', 'yearly'];

/** YYYY-MM-DD in IST for a date input, '' when missing or invalid. */
const toInputDate = (value: string | Date | undefined | null): string => {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : toISTDateString(d);
};

const INPUT = 'input-field h-10 w-full min-w-0 px-3 text-base sm:text-[14px] aria-[invalid=true]:border-rose-500';
const LABEL = 'desk-label';
const TOOL =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-[10px] text-slate-600 transition-colors hover:bg-slate-200 hover:text-slate-900';

/** The payload the PATCH sends, also used to tell whether anything was changed. */
const payloadOf = (u: User) => ({
  name: u.name,
  email: u.email,
  phone: cleanIndianPhone(u.phone || ''), // a typed +91 / 0 prefix is sent as the 10 digits
  gender: u.gender || '',
  address: u.address || '',
  dob: toInputDate(u.dob),
  plan: u.plan,
  paymentStatus: u.paymentStatus,
  paymentMethod: u.paymentMethod,
  startDate: toInputDate(u.startDate),
  endDate: toInputDate(u.endDate),
});
const differs = (a: User, b: User) => {
  const pa = payloadOf(a);
  const pb = payloadOf(b);
  return (Object.keys(pa) as Array<keyof typeof pa>).some((k) => pa[k] !== pb[k]);
};

const EditUserModal: React.FC<EditUserModalProps> = ({ user, onClose, onSave, startOnRenew = false }) => {
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;
  const dialogRef = useRef<HTMLDivElement>(null);
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const renewPlanRef = useRef<HTMLSelectElement>(null);
  const backdropDownRef = useRef(false);

  const [editedUser, setEditedUser] = useState<User | null>(user);
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  // The server refuses what this staff member can't change (403): lock those fields up front
  const canEdit = useCanDo('editMember');
  const canRenew = useCanDo('renewMember');
  // Plan, dates and payment need money rights (middleware/auth.js guardMembershipEdits)
  const canEditMoney = useHasAction('viewRevenue');

  const daysLeftNow = user ? getDaysLeft(user.endDate) : 0;
  const [showRenewSection, setShowRenewSection] = useState((startOnRenew || daysLeftNow <= 7) && !(user && hasPendingRenewal(user)));
  const [renewPlan, setRenewPlan] = useState(user?.plan || '1month');
  const [renewPaymentMethod, setRenewPaymentMethod] = useState(user?.paymentMethod === 'online' ? 'online' : 'cash');
  const [renewManualStartDate, setRenewManualStartDate] = useState<string>('');
  const [useManualStartDate, setUseManualStartDate] = useState(false);
  const [isRenewing, setIsRenewing] = useState(false);
  const [renewStartError, setRenewStartError] = useState('');
  const [planKeys, setPlanKeys] = useState<string[]>(FALLBACK_PLANS);
  const [pricingLoaded, setPricingLoaded] = useState(false);

  const { fetchPlanPricing } = useGymInfoStore();

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const pricing = await fetchPlanPricing();
        if (alive && pricing && Object.keys(pricing).length > 0) {
          setPlanKeys(Object.keys(pricing).sort(comparePlanKeys));
          setPricingLoaded(true);
        }
      } catch (e) {
        console.error('Failed to load plan pricing for EditUserModal:', e);
      }
    })();
    return () => { alive = false; };
  }, [fetchPlanPricing]);

  // Renewing needs a plan that's on sale: when the stored one isn't, start from the sold plan of the same length
  useEffect(() => {
    if (!pricingLoaded) return;
    setRenewPlan((plan) => {
      if (planKeys.includes(plan)) return plan;
      return planKeys.find((k) => getPlanLabel(k) === getPlanLabel(plan)) ?? plan;
    });
  }, [pricingLoaded, planKeys]);

  // A member's stored plan may not be on today's price list: keep it selectable, never swap it silently
  const planOptions = useMemo(() => {
    const keys = [...planKeys];
    if (user?.plan && !keys.includes(user.plan)) keys.unshift(user.plan);
    return keys;
  }, [planKeys, user?.plan]);
  const currentPlanRetired = Boolean(user?.plan && !planKeys.includes(user.plan));

  // Open: focus the name, or the renewal plan when opened to renew. Close: focus back to whatever opened us.
  useEffect(() => {
    if (!user) return;
    const opener = document.activeElement as HTMLElement | null;
    const renewField = startOnRenew ? renewPlanRef.current : null;
    if (renewField) {
      renewField.focus({ preventScroll: true });
      renewField.closest('section')?.scrollIntoView({ block: 'start' });
    } else {
      firstFieldRef.current?.focus();
    }
    return () => { opener?.focus?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per opened member
  }, [user]);

  const busy = isSaving || isRenewing;
  const renewalWaiting = user ? hasPendingRenewal(user) : false;
  const isDirty = Boolean(user && editedUser && differs(user, editedUser));
  const busyRef = useRef(busy);
  const dirtyRef = useRef(isDirty);
  const discardRef = useRef(confirmDiscard);
  useEffect(() => { busyRef.current = busy; dirtyRef.current = isDirty; discardRef.current = confirmDiscard; });

  /** Close, or first ask when something was changed. */
  const requestClose = () => {
    if (busyRef.current) return;
    if (dirtyRef.current) {
      if (!discardRef.current) {
        returnFocusRef.current = document.activeElement as HTMLElement | null;
        setConfirmDiscard(true);
      }
      return;
    }
    onClose();
  };
  const requestCloseRef = useRef(requestClose);
  useEffect(() => { requestCloseRef.current = requestClose; });

  useEffect(() => { if (confirmDiscard) keepEditingRef.current?.focus(); }, [confirmDiscard]);

  /** Back to the form, focus where it was before the question. */
  const keepEditing = () => {
    setConfirmDiscard(false);
    const back = returnFocusRef.current;
    requestAnimationFrame(() => {
      if (back && back.isConnected && dialogRef.current?.contains(back)) back.focus();
      else firstFieldRef.current?.focus();
    });
  };
  const keepEditingRefFn = useRef(keepEditing);
  useEffect(() => { keepEditingRefFn.current = keepEditing; });

  // Escape closes (asks first when something was changed; not mid-request); Tab stays in the dialog
  useEffect(() => {
    if (!user) return;
    const onKey = (e: KeyboardEvent) => {
      const box = dialogRef.current;
      if (!box) return;
      const active = document.activeElement;
      if (active && active !== document.body && !box.contains(active)) return; // another layer owns the keys
      if (e.key === 'Escape') {
        if (discardRef.current) { keepEditingRefFn.current(); return; }
        requestCloseRef.current();
        return;
      }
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
  }, [user]);

  if (!editedUser || !user) return null;

  const calculateEndDate = (startDate: string, plan: string): string => planEndDateString(startDate, plan);

  const set = <K extends keyof User>(key: K, value: User[K]) => {
    setEditedUser((prev) => (prev ? ({ ...prev, [key]: value } as User) : prev));
    setErrors((prev) => (prev[key as FieldKey] ? { ...prev, [key]: undefined } : prev));
    setConfirmDiscard(false);
  };

  // Start date or plan changes move the end date with them. Back to the stored plan and start,
  // the stored end date returns too (it may include freeze days or a hand-set date).
  const endFor = (start: string, plan: string, fallback: User['endDate']) => {
    if (plan === user.plan && start === toInputDate(user.startDate)) return user.endDate;
    return (start && calculateEndDate(start, plan)) || fallback;
  };
  const clearDateErrors = () => setErrors((prev) => ({ ...prev, plan: undefined, startDate: undefined, endDate: undefined }));
  const handleStartDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newStartDate = e.target.value;
    setEditedUser({ ...editedUser, startDate: newStartDate, endDate: endFor(newStartDate, editedUser.plan, editedUser.endDate) } as User);
    clearDateErrors();
  };
  const handlePlanChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newPlan = e.target.value;
    setEditedUser({ ...editedUser, plan: newPlan, endDate: endFor(toInputDate(editedUser.startDate), newPlan, editedUser.endDate) } as User);
    clearDateErrors();
  };

  const original = payloadOf(user);
  const current = payloadOf(editedUser);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const updatePayload = { ...current, name: current.name.trim(), email: current.email.trim(), address: current.address.trim() };

    const parsed = memberEditSchema.safeParse(updatePayload);
    const tooLong: Partial<Record<FieldKey, string>> = {};
    if (updatePayload.name.length > LIMITS.memberName) tooLong.name = `Keep the name under ${LIMITS.memberName} characters.`;
    if (updatePayload.email.length > LIMITS.email) tooLong.email = `Keep the email under ${LIMITS.email} characters.`;
    if (updatePayload.address.length > LIMITS.address) tooLong.address = `Keep the address under ${LIMITS.address} characters.`;
    if (!parsed.success || Object.keys(tooLong).length) {
      const next: Partial<Record<FieldKey, string>> = { ...tooLong };
      for (const issue of parsed.success ? [] : parsed.error.issues) {
        const key = issue.path[0] as FieldKey | undefined;
        if (key && !next[key]) next[key] = issue.message;
      }
      setErrors(next);
      const firstBad = VISUAL_ORDER.find((k) => next[k]);
      if (firstBad) document.getElementById(id(firstBad))?.focus();
      return;
    }
    if (!parsed.success) return;
    const datesChanged = current.startDate !== original.startDate || current.endDate !== original.endDate;
    const dateErrors: Partial<Record<FieldKey, string>> = {};
    if (!current.startDate && current.startDate !== original.startDate) dateErrors.startDate = 'Choose the start date.';
    if (!current.endDate && current.endDate !== original.endDate) dateErrors.endDate = 'Choose the end date.';
    if (!dateErrors.startDate && !dateErrors.endDate && datesChanged
      && current.startDate && current.endDate && current.endDate < current.startDate) {
      dateErrors.endDate = 'The end date is before the start date.';
    }
    const firstDateError = VISUAL_ORDER.find((k) => dateErrors[k]);
    if (firstDateError) {
      setErrors(dateErrors);
      document.getElementById(id(firstDateError))?.focus();
      return;
    }

    setIsSaving(true);
    try {
      const response = await apiClient(`/api/users/${editedUser._id}`, {
        method: 'PATCH',
        // Dates nobody touched go back exactly as stored, so a re-format can never shift them
        body: JSON.stringify({
          ...updatePayload,
          ...parsed.data,
          dob: current.dob === original.dob ? (user.dob ?? '') : current.dob,
          startDate: current.startDate === original.startDate ? user.startDate : current.startDate,
          endDate: current.endDate === original.endDate ? user.endDate : current.endDate,
          // Only when changed: the server refuses "confirmed" while a renewal request is waiting
          paymentStatus: current.paymentStatus === original.paymentStatus ? undefined : current.paymentStatus,
          gender: current.gender === original.gender ? undefined : current.gender || undefined,
        })
      });
      const data = await response.json().catch(() => ({}));
      // Surface the server's reason (duplicate phone/email, invalid plan, ...) next to its field
      if (!response.ok) {
        const field = String(data.field || '') as FieldKey;
        if (VISUAL_ORDER.includes(field)) {
          setErrors({ [field]: String(data.message || 'Please check this.') });
          document.getElementById(id(field))?.focus();
          return;
        }
        throw new Error(data.message || 'Could not save the changes');
      }
      onSave(data.status === 'success' && data.data?.user ? data.data.user : editedUser);
      toast.success(`Saved ${editedUser.name}`);
      onClose();
    } catch (error) {
      toast.error((error as Error).message || 'Could not save the changes');
    } finally {
      setIsSaving(false);
    }
  };

  const renewPlanSold = !pricingLoaded || planKeys.includes(renewPlan);
  // Front desk without money rights (server adminRenewMembership): from 30 days back up to a
  // week after the current plan ends. A paused member gets their paused days back first, so
  // the server's end is later than ours: leave the upper bound to the server then.
  const todayYmd = toISTDateString(new Date());
  const planEndYmd = toInputDate(user.endDate);
  const renewWindow = canEditMoney ? null : {
    min: addDaysYmd(todayYmd, -30),
    max: user.isFrozen ? undefined : addDaysYmd(planEndYmd && planEndYmd > todayYmd ? planEndYmd : todayYmd, 7),
  };
  const handleAdminRenew = async () => {
    if (busy || renewalWaiting || !renewPlanSold) return;
    if (useManualStartDate) {
      const bad = !renewManualStartDate
        ? 'Choose the start date, or untick “Start on a date I choose”.'
        : dateError(renewManualStartDate, {
          min: renewWindow?.min,
          max: renewWindow?.max,
          outside: 'Only the owner can start a renewal more than a week after the current plan ends, or over 30 days back.',
        });
      if (bad) {
        setRenewStartError(bad);
        document.getElementById(id('renewStart'))?.focus();
        return;
      }
    }
    setIsRenewing(true);
    try {
      const response = await apiClient(`/api/users/admin-renew/${editedUser._id}`, {
        method: 'POST',
        body: JSON.stringify({
          plan: renewPlan,
          paymentMethod: renewPaymentMethod,
          ...(useManualStartDate && renewManualStartDate ? { manualStartDate: renewManualStartDate } : {})
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok && data.field === 'manualStartDate' && useManualStartDate) {
        setRenewStartError(String(data.message || 'Check the start date.'));
        document.getElementById(id('renewStart'))?.focus();
        return;
      }
      if (!response.ok) throw new Error(data.message || 'Could not renew the membership');
      // Any 2xx is a renewal: refresh from the server even when the reply leaves the member out
      onSave(data.data?.user || user);
      toast.success(`${editedUser.name} renewed: ${getPlanLabel(renewPlan)}`);
      if (data.warning) toast(data.warning, { icon: '⚠️', duration: 6000 });
      onClose();
    } catch (error) {
      toast.error((error as Error).message || 'Could not renew the membership');
    } finally {
      setIsRenewing(false);
    }
  };

  // Renewal preview, worked out the way the server does it
  const autoStartFromEnd = daysLeftNow >= 0;
  const renewStart = useManualStartDate && renewManualStartDate
    ? renewManualStartDate
    : autoStartFromEnd ? toInputDate(user.endDate) : toISTDateString(new Date());
  const renewEnd = renewStart ? calculateEndDate(renewStart, renewPlan) : '';
  const renewState = daysLeftNow < 0 ? { text: daysLeftNow === -1 ? 'Lapsed yesterday' : `Lapsed ${-daysLeftNow} days ago`, cls: 'text-rose-600' }
    : daysLeftNow <= 7 ? { text: daysLeftNow === 0 ? 'Ends today' : `Ends in ${daysLeftNow} ${daysLeftNow === 1 ? 'day' : 'days'}`, cls: 'text-amber-500' }
      : { text: `${daysLeftNow} days left`, cls: 'text-slate-500' };

  const fieldProps = (k: FieldKey) => ({
    id: id(k),
    'aria-invalid': errors[k] ? true : undefined,
    'aria-describedby': errors[k] ? id(`${k}-err`) : undefined,
  });
  const fieldError = (k: FieldKey) =>
    errors[k] ? <p id={id(`${k}-err`)} className="mt-1 text-[12.5px] text-rose-600">{errors[k]}</p> : null;

  return (
    <div
      className="desk-backdrop fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
      onPointerDown={(e) => { backdropDownRef.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && backdropDownRef.current) requestClose(); }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id('title')}
        className="flex max-h-[94dvh] w-full flex-col overflow-hidden desk-modal sm:max-h-[90dvh] sm:max-w-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 pb-3 pt-4 sm:px-6">
          <div className="min-w-0">
            <h2 id={id('title')} className="break-words text-[20px] font-semibold text-slate-900">Edit {user.name}</h2>
            <p className="mt-0.5 text-[13px] text-slate-500">
              {user.renewalCount ? <><span className="font-mono">{user.renewalCount}</span> {user.renewalCount === 1 ? 'renewal' : 'renewals'} so far</> : 'No renewals yet'}
            </p>
          </div>
          <button type="button" onClick={requestClose} disabled={busy} className={`${TOOL} -mr-2 disabled:opacity-40`} aria-label="Close">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <form id={id('form')} onSubmit={handleSubmit} noValidate className="flex-1 space-y-7 overflow-y-auto px-5 py-5 sm:px-6">
          {renewalWaiting && (
            <p className="desk-note is-warn text-[13.5px] text-slate-700">
              {user.name.split(' ')[0]} has a renewal request waiting. Approve or reject it on the Renewals screen first;
              until then the payment can’t be marked paid here and Renew is paused.
            </p>
          )}
          {!canEdit && (
            <p className="desk-note is-warn text-[13.5px] text-slate-700">
              You can renew here. Other changes need the owner or reception.
            </p>
          )}
          <fieldset disabled={!canEdit} className="space-y-4">
            <legend className="mb-3 w-full border-b border-slate-300 pb-1.5 text-[15px] font-semibold text-slate-900">Contact</legend>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor={id('name')} className={LABEL}>Name</label>
                <input ref={firstFieldRef} type="text" autoComplete="off" maxLength={LIMITS.memberName} value={editedUser.name}
                  onChange={(e) => set('name', e.target.value)} className={INPUT} {...fieldProps('name')} />
                {fieldError('name')}
              </div>
              <div className="min-w-0">
                <label htmlFor={id('phone')} className={LABEL}>Mobile <span className="text-slate-500">(optional, 10 digits)</span></label>
                <input type="tel" inputMode="numeric" autoComplete="off" value={editedUser.phone || ''}
                  onChange={(e) => set('phone', typePhone(e.target.value))} className={`${INPUT} font-mono`} {...fieldProps('phone')} />
                {fieldError('phone')}
              </div>
              <div className="min-w-0">
                <label htmlFor={id('gender')} className={LABEL}>Gender</label>
                <select value={editedUser.gender || ''} onChange={(e) => set('gender', e.target.value as User['gender'])} className={INPUT} {...fieldProps('gender')}>
                  {!editedUser.gender && <option value="">Not given</option>}
                  {editedUser.gender && !['Male', 'Female', 'Other'].includes(editedUser.gender) && (
                    <option value={editedUser.gender}>{editedUser.gender}</option>
                  )}
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor={id('email')} className={LABEL}>Email</label>
                <input type="email" inputMode="email" autoComplete="off" maxLength={LIMITS.email} value={editedUser.email}
                  onChange={(e) => set('email', e.target.value)} className={INPUT} {...fieldProps('email')} />
                {fieldError('email')}
              </div>
              <div className="min-w-0">
                <label htmlFor={id('dob')} className={LABEL}>Date of birth <span className="text-slate-500">(optional)</span></label>
                <input type="date" min="1920-01-01" max={toISTDateString(new Date())} value={toInputDate(editedUser.dob)}
                  onChange={(e) => set('dob', e.target.value)} className={INPUT} {...fieldProps('dob')} />
                {fieldError('dob')}
              </div>
              <div className="min-w-0 sm:col-span-2">
                <label htmlFor={id('address')} className={LABEL}>Address</label>
                <textarea rows={2} maxLength={LIMITS.address} value={editedUser.address || ''}
                  onChange={(e) => set('address', e.target.value)}
                  className="input-field w-full min-w-0 px-3 py-2 text-base sm:text-[14px] aria-[invalid=true]:border-rose-500" {...fieldProps('address')} />
                {fieldError('address')}
              </div>
            </div>
          </fieldset>

          <fieldset disabled={!canEdit || !canEditMoney} aria-describedby={id('moneyHint')} className="space-y-4">
            <legend className="mb-3 w-full border-b border-slate-300 pb-1.5 text-[15px] font-semibold text-slate-900">Membership</legend>
            <p id={id('moneyHint')} className="-mt-1 text-[12.5px] text-slate-500">
              {canEditMoney
                ? 'For corrections. To extend a membership, use Renew below so it’s counted and receipted.'
                : 'Only the owner can change plan, dates or payment. Use Renew below.'}
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="min-w-0">
                <label htmlFor={id('plan')} className={LABEL}>Plan</label>
                <select value={editedUser.plan} onChange={handlePlanChange} className={INPUT} {...fieldProps('plan')}>
                  {planOptions.map((k) => (
                    <option key={k} value={k}>{getPlanLabel(k)}{currentPlanRetired && k === user.plan ? ' · current' : ''}</option>
                  ))}
                </select>
                {fieldError('plan')}
              </div>
              <div className="min-w-0">
                <label htmlFor={id('paymentStatus')} className={LABEL}>Payment</label>
                <select value={editedUser.paymentStatus} onChange={(e) => set('paymentStatus', e.target.value)} className={INPUT} {...fieldProps('paymentStatus')}>
                  <option value="confirmed">Paid</option>
                  <option value="pending">Not paid yet</option>
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor={id('paymentMethod')} className={LABEL}>Paid by</label>
                <select value={editedUser.paymentMethod} onChange={(e) => set('paymentMethod', e.target.value)} className={INPUT} {...fieldProps('paymentMethod')}>
                  <option value="cash">Cash</option>
                  <option value="online">Online</option>
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor={id('startDate')} className={LABEL}>Starts</label>
                <input type="date" value={toInputDate(editedUser.startDate)} onChange={handleStartDateChange} className={`${INPUT} font-mono`} {...fieldProps('startDate')} />
                {fieldError('startDate')}
              </div>
              <div className="min-w-0">
                <label htmlFor={id('endDate')} className={LABEL}>Ends</label>
                <input type="date" min={toInputDate(editedUser.startDate) || undefined} value={toInputDate(editedUser.endDate)} onChange={(e) => set('endDate', e.target.value)} className={`${INPUT} font-mono`} {...fieldProps('endDate')} />
                {fieldError('endDate')}
              </div>
              <p className="self-end pb-2.5 text-[12.5px] text-slate-500">The end date follows the plan and start date. Change it last if you need to.</p>
            </div>
          </fieldset>

          {/* Renew */}
          {canRenew && (
          <section aria-labelledby={id('renewH')}>
            <h3 id={id('renewH')} className="border-b border-slate-300">
              <button
                type="button"
                aria-expanded={showRenewSection}
                aria-controls={id('renew')}
                onClick={() => setShowRenewSection((v) => !v)}
                className="flex min-h-11 w-full items-center justify-between gap-3 pb-1.5 text-left"
              >
                <span className="text-[15px] font-semibold text-slate-900">
                  Renew membership <span className={`ml-2 text-[13px] font-normal ${renewState.cls}`}>{renewState.text}</span>
                </span>
                <ChevronDown size={16} className={`shrink-0 text-slate-500 transition-transform ${showRenewSection ? 'rotate-180' : ''}`} aria-hidden="true" />
              </button>
            </h3>

            {showRenewSection && (
              <div id={id('renew')} className="space-y-4 pt-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="min-w-0">
                    <label htmlFor={id('renewPlan')} className={LABEL}>New plan</label>
                    <select ref={renewPlanRef} id={id('renewPlan')} value={renewPlan} onChange={(e) => setRenewPlan(e.target.value)} className={INPUT}>
                      {planKeys.map((k) => <option key={k} value={k}>{getPlanLabel(k)}</option>)}
                      {!planKeys.includes(renewPlan) && <option value={renewPlan}>{getPlanLabel(renewPlan)} · current</option>}
                    </select>
                    {!renewPlanSold && (
                      <p className="mt-1 text-[12.5px] text-amber-500">This plan isn’t sold any more. Choose one from the list.</p>
                    )}
                  </div>
                  <div className="min-w-0">
                    <label htmlFor={id('renewMethod')} className={LABEL}>Paid by</label>
                    <select id={id('renewMethod')} value={renewPaymentMethod} onChange={(e) => setRenewPaymentMethod(e.target.value)} className={INPUT}>
                      <option value="cash">Cash</option>
                      <option value="online">Online</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="inline-flex min-h-10 cursor-pointer items-center gap-2.5 text-[14px] text-slate-800">
                    <input
                      type="checkbox"
                      checked={useManualStartDate}
                      onChange={(e) => { setUseManualStartDate(e.target.checked); setRenewStartError(''); if (!e.target.checked) setRenewManualStartDate(''); }}
                      className="h-4 w-4 accent-[rgb(var(--brand-600))]"
                    />
                    Start on a date I choose
                  </label>
                  {useManualStartDate ? (
                    <div className="mt-1 max-w-xs">
                      <label htmlFor={id('renewStart')} className={LABEL}>Starts</label>
                      <input id={id('renewStart')} type="date" value={renewManualStartDate} min={renewWindow?.min} max={renewWindow?.max}
                        aria-invalid={renewStartError ? true : undefined} aria-describedby={renewStartError ? id('renewStart-err') : undefined}
                        onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} onChange={(e) => { setRenewManualStartDate(e.target.value); setRenewStartError(''); }} className={`${INPUT} font-mono`} />
                      {renewStartError && <p id={id('renewStart-err')} className="mt-1 text-[12.5px] text-rose-600">{renewStartError}</p>}
                      <p className="mt-1 text-[12.5px] text-slate-500">A date inside the current plan shortens what’s left of it.</p>
                    </div>
                  ) : (
                    <p className="text-[12.5px] text-slate-500">
                      Otherwise it starts {autoStartFromEnd ? 'when the current plan ends' : 'today, as the plan has lapsed'}.
                    </p>
                  )}
                </div>

                <dl className="divide-y divide-slate-200 border-y border-slate-300 text-[14px]">
                  <div className="flex justify-between gap-3 py-2">
                    <dt className="text-slate-500">Plan</dt>
                    <dd className="text-slate-900">
                      {renewPlan !== user.plan && <><span className="text-slate-500">{getPlanLabel(user.plan)}</span> → </>}
                      {getPlanLabel(renewPlan)}{renewPlan === user.plan ? ' again' : ''}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3 py-2">
                    <dt className="text-slate-500">Dates</dt>
                    <dd className="font-mono text-slate-900">{renewStart ? formatDateDMY(renewStart) : '—'} – {renewEnd ? formatDateDMY(renewEnd) : '—'}</dd>
                  </div>
                  <div className="flex justify-between gap-3 py-2">
                    <dt className="text-slate-500">Renewals after this</dt>
                    <dd className="font-mono text-slate-900">{(user.renewalCount || 0) + 1}</dd>
                  </div>
                </dl>

                {isDirty && (
                  <p className="desk-note is-warn text-[13px] text-slate-700">
                    Renewing doesn’t save the changes above. Save them first, or they’ll be lost.
                  </p>
                )}

                <button type="button" onClick={handleAdminRenew} disabled={busy || renewalWaiting || !renewPlanSold} className="btn-primary !min-h-11 w-full justify-center disabled:opacity-50 sm:w-auto">
                  {isRenewing ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Renewing…</> : `Renew for ${getPlanLabel(renewPlan)}`}
                </button>
              </div>
            )}
          </section>
          )}
        </form>

        {confirmDiscard ? (
          <div className="flex flex-col gap-2 border-t border-slate-200 px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row sm:items-center sm:justify-end sm:px-6" role="alertdialog" aria-labelledby={id('discard')}>
            <p id={id('discard')} className="text-[13.5px] text-slate-700 sm:mr-auto">Discard your changes to {user.name}?</p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <button ref={keepEditingRef} type="button" onClick={keepEditing} className="btn-outline !min-h-11 justify-center px-4">Keep editing</button>
              <button type="button" onClick={onClose} className="btn-danger !min-h-11 justify-center px-4">Discard</button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col-reverse gap-2 border-t border-slate-200 px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row sm:items-center sm:justify-end sm:px-6">
            {isDirty && <p className="text-[12.5px] text-slate-500 sm:mr-auto" aria-live="polite">Unsaved changes</p>}
            <button type="button" onClick={requestClose} disabled={busy} className="btn-outline !min-h-11 justify-center px-4">Cancel</button>
            {canEdit && (
              <button type="submit" form={id('form')} disabled={busy || !isDirty} className="btn-primary !min-h-11 justify-center px-5 disabled:opacity-50">
                {isSaving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {isSaving ? 'Saving…' : 'Save changes'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default EditUserModal;
