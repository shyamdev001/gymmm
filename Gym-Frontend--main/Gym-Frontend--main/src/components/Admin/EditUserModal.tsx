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

const INPUT = 'input-field h-10 w-full min-w-0 px-3 text-base sm:text-[14px] aria-[invalid=true]:border-oxblood';
const LABEL = 'mb-1 block text-[13px] text-slate-600';
const TOOL =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-[3px] text-slate-600 transition-colors hover:bg-slate-200 hover:text-slate-900';

/** The payload the PATCH sends, also used to tell whether anything was changed. */
const payloadOf = (u: User) => ({
  name: u.name,
  email: u.email,
  phone: u.phone || '',
  gender: u.gender || '',
  address: u.address || '',
  dob: toInputDate(u.dob),
  plan: u.plan,
  paymentStatus: u.paymentStatus,
  paymentMethod: u.paymentMethod,
  startDate: toInputDate(u.startDate),
  endDate: toInputDate(u.endDate),
});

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

  const daysLeftNow = user ? getDaysLeft(user.endDate) : 0;
  const [showRenewSection, setShowRenewSection] = useState((startOnRenew || daysLeftNow <= 7) && !(user && hasPendingRenewal(user)));
  const [renewPlan, setRenewPlan] = useState(user?.plan || '1month');
  const [renewPaymentMethod, setRenewPaymentMethod] = useState(user?.paymentMethod === 'online' ? 'online' : 'cash');
  const [renewManualStartDate, setRenewManualStartDate] = useState<string>('');
  const [useManualStartDate, setUseManualStartDate] = useState(false);
  const [isRenewing, setIsRenewing] = useState(false);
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
  const busyRef = useRef(busy);
  useEffect(() => { busyRef.current = busy; }, [busy]);

  // Escape closes (not mid-request); Tab stays in the dialog
  useEffect(() => {
    if (!user) return;
    const onKey = (e: KeyboardEvent) => {
      const box = dialogRef.current;
      if (!box) return;
      const active = document.activeElement;
      if (active && active !== document.body && !box.contains(active)) return; // another layer owns the keys
      if (e.key === 'Escape') {
        if (!busyRef.current) onClose();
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
  }, [user, onClose]);

  if (!editedUser || !user) return null;

  const calculateEndDate = (startDate: string, plan: string): string => planEndDateString(startDate, plan);

  const set = <K extends keyof User>(key: K, value: User[K]) => {
    setEditedUser((prev) => (prev ? ({ ...prev, [key]: value } as User) : prev));
    setErrors((prev) => (prev[key as FieldKey] ? { ...prev, [key]: undefined } : prev));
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
  const isDirty = (Object.keys(original) as Array<keyof typeof original>).some((k) => original[k] !== current[k]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const updatePayload = current;

    const parsed = memberEditSchema.safeParse(updatePayload);
    if (!parsed.success) {
      const next: Partial<Record<FieldKey, string>> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as FieldKey | undefined;
        if (key && !next[key]) next[key] = issue.message;
      }
      setErrors(next);
      const firstBad = VISUAL_ORDER.find((k) => next[k]);
      if (firstBad) document.getElementById(id(firstBad))?.focus();
      return;
    }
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
      // Surface the server's reason (duplicate phone/email, invalid plan, ...)
      if (!response.ok) throw new Error(data.message || 'Could not save the changes');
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
  const handleAdminRenew = async () => {
    if (busy || renewalWaiting || !renewPlanSold) return;
    if (useManualStartDate && !renewManualStartDate) {
      toast.error('Choose the start date, or untick “Start on a date I choose”.');
      return;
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
      if (!response.ok) throw new Error(data.message || 'Could not renew the membership');
      if (data.status === 'success' && data.data?.user) {
        onSave(data.data.user);
        toast.success(`${editedUser.name} renewed: ${getPlanLabel(renewPlan)}`);
        if (data.warning) toast(data.warning, { icon: '⚠️', duration: 6000 });
        onClose();
      }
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
  const renewState = daysLeftNow < 0 ? { text: daysLeftNow === -1 ? 'Lapsed yesterday' : `Lapsed ${-daysLeftNow} days ago`, cls: 'text-oxblood' }
    : daysLeftNow <= 7 ? { text: daysLeftNow === 0 ? 'Ends today' : `Ends in ${daysLeftNow} ${daysLeftNow === 1 ? 'day' : 'days'}`, cls: 'text-amber-500' }
      : { text: `${daysLeftNow} days left`, cls: 'text-slate-500' };

  const fieldProps = (k: FieldKey) => ({
    id: id(k),
    'aria-invalid': errors[k] ? true : undefined,
    'aria-describedby': errors[k] ? id(`${k}-err`) : undefined,
  });
  const fieldError = (k: FieldKey) =>
    errors[k] ? <p id={id(`${k}-err`)} className="mt-1 text-[12.5px] text-oxblood">{errors[k]}</p> : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/70 animate-fadeIn sm:items-center sm:p-4"
      onPointerDown={(e) => { backdropDownRef.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && backdropDownRef.current && !busy) onClose(); }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id('title')}
        className="flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-[6px] border border-slate-300 bg-white shadow-2xl animate-slideUp sm:max-h-[90dvh] sm:max-w-2xl sm:rounded-[3px]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-foil/50 px-5 pb-3 pt-4 sm:px-6">
          <div className="min-w-0">
            <h2 id={id('title')} className="break-words text-[20px] font-semibold text-slate-900">Edit {user.name}</h2>
            <p className="mt-0.5 text-[13px] text-slate-500">
              {user.renewalCount ? <><span className="font-mono">{user.renewalCount}</span> {user.renewalCount === 1 ? 'renewal' : 'renewals'} so far</> : 'No renewals yet'}
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} className={`${TOOL} -mr-2 disabled:opacity-40`} aria-label="Close without saving">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <form id={id('form')} onSubmit={handleSubmit} noValidate className="flex-1 space-y-7 overflow-y-auto px-5 py-5 sm:px-6">
          {renewalWaiting && (
            <p className="border-l-2 border-amber-500 pl-3 text-[13.5px] text-slate-700">
              {user.name.split(' ')[0]} has a renewal request waiting. Approve or reject it on the Renewals screen first;
              until then the payment can’t be marked paid here and Renew is paused.
            </p>
          )}
          <fieldset className="space-y-4">
            <legend className="mb-3 w-full border-b border-slate-300 pb-1.5 text-[15px] font-semibold text-slate-900">Contact</legend>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor={id('name')} className={LABEL}>Name</label>
                <input ref={firstFieldRef} type="text" autoComplete="off" value={editedUser.name}
                  onChange={(e) => set('name', e.target.value)} className={INPUT} {...fieldProps('name')} />
                {fieldError('name')}
              </div>
              <div className="min-w-0">
                <label htmlFor={id('phone')} className={LABEL}>Mobile <span className="text-slate-500">(optional, 10 digits)</span></label>
                <input type="tel" inputMode="numeric" autoComplete="off" value={editedUser.phone || ''}
                  onChange={(e) => set('phone', cleanIndianPhone(e.target.value))} className={`${INPUT} font-mono`} {...fieldProps('phone')} />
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
                <input type="email" autoComplete="off" value={editedUser.email}
                  onChange={(e) => set('email', e.target.value)} className={INPUT} {...fieldProps('email')} />
                {fieldError('email')}
              </div>
              <div className="min-w-0">
                <label htmlFor={id('dob')} className={LABEL}>Date of birth <span className="text-slate-500">(optional)</span></label>
                <input type="date" max={toISTDateString(new Date())} value={toInputDate(editedUser.dob)}
                  onChange={(e) => set('dob', e.target.value)} className={INPUT} {...fieldProps('dob')} />
                {fieldError('dob')}
              </div>
              <div className="min-w-0 sm:col-span-2">
                <label htmlFor={id('address')} className={LABEL}>Address</label>
                <textarea rows={2} value={editedUser.address || ''}
                  onChange={(e) => set('address', e.target.value)}
                  className="input-field w-full min-w-0 px-3 py-2 text-base sm:text-[14px] aria-[invalid=true]:border-oxblood" {...fieldProps('address')} />
                {fieldError('address')}
              </div>
            </div>
          </fieldset>

          <fieldset className="space-y-4">
            <legend className="mb-3 w-full border-b border-slate-300 pb-1.5 text-[15px] font-semibold text-slate-900">Membership</legend>
            <p className="-mt-1 text-[12.5px] text-slate-500">
              For corrections. To extend a membership, use Renew below so it’s counted and receipted.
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
                <input type="date" value={toInputDate(editedUser.endDate)} onChange={(e) => set('endDate', e.target.value)} className={`${INPUT} font-mono`} {...fieldProps('endDate')} />
                {fieldError('endDate')}
              </div>
              <p className="self-end pb-2.5 text-[12.5px] text-slate-500">The end date follows the plan and start date. Change it last if you need to.</p>
            </div>
          </fieldset>

          {/* Renew */}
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
                      onChange={(e) => { setUseManualStartDate(e.target.checked); if (!e.target.checked) setRenewManualStartDate(''); }}
                      className="h-4 w-4 accent-[rgb(var(--foil))]"
                    />
                    Start on a date I choose
                  </label>
                  {useManualStartDate ? (
                    <div className="mt-1 max-w-xs">
                      <label htmlFor={id('renewStart')} className={LABEL}>Starts</label>
                      <input id={id('renewStart')} type="date" value={renewManualStartDate}
                        onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} onChange={(e) => setRenewManualStartDate(e.target.value)} className={`${INPUT} font-mono`} />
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
                  <p className="border-l-2 border-amber-500 pl-3 text-[13px] text-slate-700">
                    Renewing doesn’t save the changes above. Save them first, or they’ll be lost.
                  </p>
                )}

                <button type="button" onClick={handleAdminRenew} disabled={busy || renewalWaiting || !renewPlanSold} className="btn-primary !min-h-11 w-full justify-center disabled:opacity-50 sm:w-auto">
                  {isRenewing ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Renewing…</> : `Renew for ${getPlanLabel(renewPlan)}`}
                </button>
              </div>
            )}
          </section>
        </form>

        <div className="flex flex-col-reverse gap-2 border-t border-slate-200 px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row sm:items-center sm:justify-end sm:px-6">
          {isDirty && <p className="text-[12.5px] text-slate-500 sm:mr-auto" aria-live="polite">Unsaved changes</p>}
          <button type="button" onClick={onClose} disabled={busy} className="btn-outline !min-h-11 justify-center px-4">Cancel</button>
          <button type="submit" form={id('form')} disabled={busy || !isDirty} className="btn-primary !min-h-11 justify-center px-5 disabled:opacity-50">
            {isSaving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {isSaving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default EditUserModal;
