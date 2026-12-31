import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { User } from '../../types/user';
import { memberRegistrationSchema } from '../../schemas/memberSchemas';
import {
  cleanIndianPhone,
  comparePlanKeys,
  formatDateDMY,
  getPlanLabel,
  planEndDateString,
  planLengthDays,
  toISTDateString,
} from '../../utils/helpers';
import { applyOfferDiscount, findLiveOfferForPlan, type Offer } from '../../utils/offers';
import { compressImage } from '../../utils/imageCompressor';
import { apiClient, getActiveOffers, getPlanPricing } from '../../utils/apiClient';
import { useHasAction } from '../../store/useAuthStore';
import { LIMITS, dateError, deskStartWindow, emailError, fileError } from '../../utils/validate';
import { typePhone } from '../../utils/helpers';

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/jpg', 'image/webp'] as const;
// The server takes up to 20 MB; the photo is shrunk before upload, but a huge file can't be read
const PHOTO_MAX_BYTES = 20 * 1024 * 1024;

interface AddUserModalProps {
  onClose: () => void;
  onSuccess: (newUser: User) => void;
  initialValues?: { name?: string; email?: string; phone?: string };
}

type FieldKey = 'name' | 'phone' | 'email' | 'gender' | 'dob' | 'address' | 'plan' | 'startDate' | 'paymentMethod' | 'paymentStatus';
const VISUAL_ORDER: FieldKey[] = ['name', 'phone', 'email', 'gender', 'dob', 'address', 'plan', 'startDate', 'paymentMethod', 'paymentStatus'];
const GENDERS = ['Male', 'Female', 'Other'] as const;

const INPUT = 'input-field h-10 w-full min-w-0 px-3 text-base sm:text-[14px] aria-[invalid=true]:border-rose-500';
const LABEL = 'desk-label';
const LEGEND = 'mb-3 w-full border-b border-slate-300 pb-1.5 text-[15px] font-semibold text-slate-900';
const TOOL =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-[10px] text-slate-600 transition-colors hover:bg-slate-200 hover:text-slate-900';
const LINK = 'font-semibold text-brand-700 underline decoration-brand-500/30 decoration-1 underline-offset-4 hover:decoration-brand-500';

/** Plan length in days, to find the shortest plan on sale (0 when unreadable). */
const lengthOf = (k: string) => planLengthDays(k) ?? 0;

const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;

const AddUserModal: React.FC<AddUserModalProps> = ({ onClose, onSuccess, initialValues }) => {
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;
  const dialogRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const backdropDownRef = useRef(false);

  // Frozen at open: the caller passes a new initialValues object on every render
  const [blank] = useState(() => ({
    name: initialValues?.name || '',
    phone: cleanIndianPhone(initialValues?.phone),
    noPhone: false,
    email: initialValues?.email || '',
    gender: '' as string,
    dob: '',
    address: '',
    plan: '',
    startDate: toISTDateString(new Date()),
    paymentMethod: 'cash' as 'cash' | 'online',
    paymentStatus: 'confirmed' as 'confirmed' | 'pending',
  }));

  const [form, setForm] = useState(blank);
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // Front desk without money rights: the server keeps the start within 30 days of today
  const canSetAnyStart = useHasAction('viewRevenue');
  const startWindow = canSetAnyStart ? null : deskStartWindow();

  // Prices come fresh from the server (not the up-to-a-week-old cached copy): the summary
  // tells the desk how much to collect, so it has to be today's price.
  const [pricing, setPricing] = useState<Record<string, number> | null>(null);
  const [pricingState, setPricingState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [loadTick, setLoadTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setPricingState('loading');
    getPlanPricing()
      .then((p) => {
        if (!alive) return;
        if (p && Object.keys(p).length > 0) { setPricing(p as Record<string, number>); setPricingState('ready'); }
        else setPricingState('error');
      })
      .catch(() => { if (alive) setPricingState('error'); });
    getActiveOffers()
      .then((o) => { if (alive) setOffers(Array.isArray(o) ? o : []); })
      .catch(() => { if (alive) setOffers(null); });
    return () => { alive = false; };
  }, [loadTick]);

  // Only plans the server will accept: a price above zero and a length it can read
  const planKeys = useMemo(
    () => (pricing
      ? Object.keys(pricing).filter((k) => Number(pricing[k]) > 0 && lengthOf(k) > 0).sort(comparePlanKeys)
      : []),
    [pricing]
  );
  // No plan picked yet: one month when it's sold, else the shortest plan
  const shortest = useMemo(
    () => [...planKeys].sort((a, b) => lengthOf(a) - lengthOf(b))[0] || '',
    [planKeys]
  );
  const plan = form.plan && planKeys.includes(form.plan) ? form.plan : (planKeys.includes('1month') ? '1month' : shortest);

  const busy = isSubmitting || photoBusy;
  const isDirty =
    form.name !== blank.name || form.phone !== blank.phone || form.noPhone || form.email !== blank.email ||
    form.gender !== '' || form.dob !== '' || form.address !== '' || Boolean(photo) ||
    form.plan !== '' || form.startDate !== blank.startDate ||
    form.paymentMethod !== blank.paymentMethod || form.paymentStatus !== blank.paymentStatus;

  const busyRef = useRef(busy);
  const dirtyRef = useRef(isDirty);
  const discardRef = useRef(confirmDiscard);
  useEffect(() => { busyRef.current = busy; dirtyRef.current = isDirty; discardRef.current = confirmDiscard; });

  /** Close, or first ask when something was typed. */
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

  // Open: focus the name. Close: focus back to whatever opened us.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    nameRef.current?.focus();
    return () => { opener?.focus?.(); };
  }, []);

  useEffect(() => { if (confirmDiscard) keepEditingRef.current?.focus(); }, [confirmDiscard]);

  /** Back to the form, focus where it was before the question. */
  const keepEditing = () => {
    setConfirmDiscard(false);
    const back = returnFocusRef.current;
    requestAnimationFrame(() => {
      if (back && back.isConnected && dialogRef.current?.contains(back)) back.focus();
      else nameRef.current?.focus();
    });
  };
  const keepEditingRefFn = useRef(keepEditing);
  useEffect(() => { keepEditingRefFn.current = keepEditing; });

  // Escape closes (asks first when something was typed); Tab stays in the dialog
  useEffect(() => {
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
      const stops = [...box.querySelectorAll<HTMLElement>('input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])')]
        .filter((el) => el.offsetParent !== null || el.getClientRects().length > 0);
      if (!stops.length) return;
      const first = stops[0];
      const last = stops[stops.length - 1];
      if (!box.contains(active)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => (prev[key as FieldKey] ? { ...prev, [key]: undefined } : prev));
    setConfirmDiscard(false);
  };

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // picking the same file again still fires
    if (!file) return;
    const badPhoto = fileError(file, { types: PHOTO_TYPES, maxBytes: PHOTO_MAX_BYTES, typeMessage: 'Use a JPG, PNG or WebP photo.' });
    if (badPhoto) {
      toast.error(badPhoto);
      return;
    }
    // Camera photos run to many MB: shrink them so the upload can't hit the host's size limit
    setPhotoBusy(true);
    try {
      const compressed = await compressImage(file, { maxWidth: 480, maxHeight: 480, quality: 0.82 });
      setPhoto(compressed.file);
      setPhotoPreview(compressed.dataUrl);
      setConfirmDiscard(false);
    } catch (err) {
      console.error('Photo compression failed:', err);
      toast.error('Couldn’t read this photo. Try another one.');
    } finally {
      setPhotoBusy(false);
    }
  };

  // After the next paint, so the error text and aria-describedby exist when focus lands
  const focusField = (k: FieldKey) => requestAnimationFrame(() => {
    const el = k === 'gender'
      ? dialogRef.current?.querySelector<HTMLInputElement>(`input[name="${id('gender')}"]`)
      : document.getElementById(id(k));
    el?.focus();
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || pricingState !== 'ready' || !plan) return;
    const data = { ...form, name: form.name.trim(), email: form.email.trim(), address: form.address.trim(), plan, phone: form.noPhone ? '' : cleanIndianPhone(form.phone) };
    const parsed = memberRegistrationSchema.safeParse(data);
    // Checks the shared schema doesn't make: lengths, the start date window
    const extra: Partial<Record<FieldKey, string>> = {};
    const emailBad = data.email.length > LIMITS.email ? emailError(data.email) : undefined;
    if (emailBad) extra.email = emailBad;
    if (data.address.length > LIMITS.address) extra.address = `Keep the address under ${LIMITS.address} characters.`;
    const startBad = dateError(data.startDate, {
      label: 'the start date',
      min: startWindow?.min,
      max: startWindow?.max,
      outside: 'Pick a start date within 30 days of today. Only the owner can go further.',
    });
    if (startBad) extra.startDate = startBad;
    if (!parsed.success || Object.keys(extra).length) {
      const next: Partial<Record<FieldKey, string>> = { ...extra };
      for (const issue of parsed.success ? [] : parsed.error.issues) {
        const key = issue.path[0] as FieldKey | undefined;
        if (key && !next[key]) next[key] = issue.message;
      }
      // The schema checks "phone or no-phone" only once every field passes; say it now too
      if (!form.noPhone && !form.phone && !next.phone) next.phone = 'Enter the mobile number, or tick “They don’t have a phone”.';
      setErrors(next);
      const firstBad = VISUAL_ORDER.find((k) => next[k]);
      if (firstBad) focusField(firstBad);
      return;
    }
    if (!parsed.success) return;

    const v = parsed.data;
    const body = new FormData();
    body.append('name', v.name);
    body.append('email', v.email);
    if (!v.noPhone && v.phone) body.append('phone', v.phone);
    body.append('gender', v.gender);
    if (v.dob) body.append('dob', v.dob);
    if (v.address) body.append('address', v.address);
    body.append('plan', v.plan);
    body.append('startDate', v.startDate);
    body.append('paymentMethod', v.paymentMethod);
    body.append('paymentStatus', v.paymentStatus);
    if (photo) body.append('photo', photo);

    setIsSubmitting(true);
    try {
      const res = await apiClient('/api/users/admin-create', { method: 'POST', body });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.status !== 'success') {
        // A duplicate email or phone (or a refused start date) belongs next to its field
        const field = String(json.field || '') as FieldKey;
        if (VISUAL_ORDER.includes(field)) {
          const message = field === 'email' && !json.message ? 'A member already uses this email.'
            : field === 'phone' && !json.message ? 'A member already uses this mobile number.'
              : String(json.message || 'Please check this.');
          setErrors({ [field]: message });
          focusField(field);
          return;
        }
        throw new Error(json.message || 'Could not add the member');
      }
      // The server's own figure, so the desk collects what was recorded
      const charged = json.data?.user?.membershipHistory?.[0]?.amount;
      toast.success(typeof charged === 'number' && v.paymentStatus === 'confirmed'
        ? `Added ${v.name}. Collect ${rupees(charged)}.`
        : `Added ${v.name}`);
      if (json.data?.user) onSuccess(json.data.user);
      onClose();
    } catch (err) {
      toast.error((err as Error).message || 'Could not add the member');
    } finally {
      setIsSubmitting(false);
    }
  };

  // What will be charged and when it ends, worked out the way the server does it
  const basePrice = pricing && plan ? pricing[plan] : undefined;
  const offer = plan && offers ? findLiveOfferForPlan(offers, plan) : undefined;
  const finalPrice = basePrice !== undefined ? (offer ? applyOfferDiscount(basePrice, offer) : basePrice) : undefined;
  const endDate = form.startDate && plan ? planEndDateString(form.startDate, plan) : '';
  const today = toISTDateString(new Date());
  const alreadyEnded = Boolean(endDate && endDate < today);
  const firstName = form.name.trim().split(/\s+/)[0] || 'The member';
  const phoneForMessages = !form.noPhone && cleanIndianPhone(form.phone).length === 10;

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
            <h2 id={id('title')} className="text-[20px] font-semibold text-slate-900">New member</h2>
            {initialValues && <p className="mt-0.5 text-[13px] text-slate-500">From an enquiry. Check the details before adding.</p>}
          </div>
          <button type="button" onClick={requestClose} disabled={isSubmitting} className={`${TOOL} -mr-2 disabled:opacity-40`} aria-label="Close">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <form id={id('form')} onSubmit={handleSubmit} noValidate className="flex-1 space-y-7 overflow-y-auto px-5 py-5 sm:px-6">
          <fieldset className="space-y-4">
            <legend className={LEGEND}>Who’s joining</legend>

            <div className="flex items-center gap-4">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full border border-slate-300 bg-slate-100">
                {photoPreview
                  ? <img src={photoPreview} alt="" className="h-full w-full object-cover" />
                  : <span className="font-numeral text-[22px] text-slate-500" aria-hidden="true">{form.name.trim() ? form.name.trim()[0].toUpperCase() : '·'}</span>}
              </div>
              <div className="min-w-0 text-[13.5px]">
                <label className={`${LINK} relative inline-flex min-h-10 cursor-pointer items-center has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-600`}>
                  {photoBusy ? 'Preparing photo…' : photo ? 'Change photo' : 'Add a photo'}
                  <input ref={photoInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhotoChange} disabled={busy} className="sr-only" />
                </label>
                {photo
                  ? <button type="button" onClick={() => { setPhoto(null); setPhotoPreview(''); photoInputRef.current?.focus(); }} className="ml-4 min-h-10 rounded-[8px] px-2 font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900">Remove</button>
                  : <p className="text-[12.5px] text-slate-500">Optional. Helps the desk recognise them at check-in.</p>}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor={id('name')} className={LABEL}>Full name</label>
                <input ref={nameRef} type="text" autoComplete="off" maxLength={LIMITS.memberName} value={form.name}
                  onChange={(e) => set('name', e.target.value)} className={INPUT} {...fieldProps('name')} />
                {fieldError('name')}
              </div>
              <div className="min-w-0">
                <label htmlFor={id('phone')} className={LABEL}>Mobile <span className="text-slate-500">(10 digits)</span></label>
                <input type="tel" inputMode="numeric" autoComplete="off" value={form.noPhone ? '' : form.phone}
                  disabled={form.noPhone} placeholder={form.noPhone ? 'No phone' : undefined}
                  onChange={(e) => set('phone', typePhone(e.target.value))}
                  className={`${INPUT} font-mono disabled:opacity-50`} {...fieldProps('phone')} />
                <label className="mt-1.5 inline-flex min-h-8 cursor-pointer items-center gap-2 text-[13px] text-slate-600">
                  <input type="checkbox" checked={form.noPhone} className="h-4 w-4 accent-[rgb(var(--brand-600))]"
                    onChange={(e) => { set('noPhone', e.target.checked); if (e.target.checked) setErrors((p) => ({ ...p, phone: undefined })); }} />
                  They don’t have a phone
                </label>
                {fieldError('phone')}
              </div>
              <div className="min-w-0">
                <label htmlFor={id('email')} className={LABEL}>Email</label>
                <input type="email" inputMode="email" autoComplete="off" maxLength={LIMITS.email} value={form.email}
                  onChange={(e) => set('email', e.target.value)} className={INPUT} {...fieldProps('email')} />
                {fieldError('email')}
              </div>
              <fieldset className="min-w-0" aria-describedby={errors.gender ? id('gender-err') : undefined}>
                <legend className={LABEL}>Gender</legend>
                <div className="grid grid-cols-3 gap-2">
                  {GENDERS.map((g) => (
                    <label key={g}
                      className={`relative flex h-10 cursor-pointer items-center justify-center rounded-[10px] border text-[14px] transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-600 ${
                        form.gender === g
                          ? 'border-brand-500 bg-slate-200 font-semibold text-slate-900'
                          : errors.gender ? 'border-rose-300 text-slate-600 hover:bg-slate-200' : 'border-slate-300 text-slate-600 hover:bg-slate-200'
                      }`}>
                      <input type="radio" name={id('gender')} value={g} checked={form.gender === g}
                        onChange={() => set('gender', g)} className="sr-only" aria-invalid={errors.gender ? true : undefined} />
                      {g}
                    </label>
                  ))}
                </div>
                {fieldError('gender')}
              </fieldset>
              <div className="min-w-0">
                <label htmlFor={id('dob')} className={LABEL}>Date of birth <span className="text-slate-500">(optional)</span></label>
                <input type="date" min="1920-01-01" max={today} value={form.dob}
                  onChange={(e) => set('dob', e.target.value)} className={INPUT} {...fieldProps('dob')} />
                {fieldError('dob')}
              </div>
              <div className="min-w-0">
                <label htmlFor={id('address')} className={LABEL}>Area or address <span className="text-slate-500">(optional)</span></label>
                <input type="text" autoComplete="off" maxLength={LIMITS.address} value={form.address}
                  onChange={(e) => set('address', e.target.value)} className={INPUT} {...fieldProps('address')} />
                {fieldError('address')}
              </div>
            </div>
          </fieldset>

          <fieldset className="space-y-4">
            <legend className={LEGEND}>Membership</legend>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor={id('plan')} className={LABEL}>Plan</label>
                <select value={plan} onChange={(e) => set('plan', e.target.value)} disabled={pricingState !== 'ready'} className={`${INPUT} disabled:opacity-60`} {...fieldProps('plan')}>
                  {pricingState === 'loading' && <option value="">Loading plans…</option>}
                  {pricingState === 'error' && <option value="">Plans didn’t load</option>}
                  {pricingState === 'ready' && planKeys.length === 0 && <option value="">No plans on sale</option>}
                  {planKeys.map((k) => (
                    <option key={k} value={k}>
                      {getPlanLabel(k)}{pricing?.[k] !== undefined ? ` · ${rupees(pricing[k])}` : ''}
                    </option>
                  ))}
                </select>
                {fieldError('plan')}
                {pricingState === 'error' && (
                  <p className="mt-1 text-[12.5px] text-rose-600">
                    Couldn’t load your plans.{' '}
                    <button type="button" onClick={() => setLoadTick((t) => t + 1)} className={`${LINK} min-h-8`}>Try again</button>
                  </p>
                )}
                {pricingState === 'ready' && planKeys.length === 0 && (
                  <p className="mt-1 text-[12.5px] text-amber-500">Set plan prices under Settings first.</p>
                )}
              </div>
              <div className="min-w-0">
                <label htmlFor={id('startDate')} className={LABEL}>Starts</label>
                <input type="date" value={form.startDate} min={startWindow?.min} max={startWindow?.max}
                  onChange={(e) => set('startDate', e.target.value)} className={INPUT} {...fieldProps('startDate')} />
                {fieldError('startDate')}
              </div>
              <div className="min-w-0">
                <label htmlFor={id('paymentStatus')} className={LABEL}>Payment</label>
                <select value={form.paymentStatus} onChange={(e) => set('paymentStatus', e.target.value as 'confirmed' | 'pending')} className={INPUT} {...fieldProps('paymentStatus')}>
                  <option value="confirmed">Paid now</option>
                  <option value="pending">Not paid yet</option>
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor={id('paymentMethod')} className={LABEL}>{form.paymentStatus === 'confirmed' ? 'Paid by' : 'Will pay by'}</label>
                <select value={form.paymentMethod} onChange={(e) => set('paymentMethod', e.target.value as 'cash' | 'online')} className={INPUT} {...fieldProps('paymentMethod')}>
                  <option value="cash">Cash</option>
                  <option value="online">Online / UPI</option>
                </select>
              </div>
            </div>

            <dl className="divide-y divide-slate-200 border-y border-slate-200 text-[14px]">
              <div className="flex justify-between gap-3 py-2">
                <dt className="text-slate-500">Membership</dt>
                <dd className="text-right font-mono text-slate-900">
                  {form.startDate ? formatDateDMY(form.startDate) : '—'} – {endDate ? formatDateDMY(endDate) : '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-3 py-2">
                <dt className="text-slate-500">{form.paymentStatus === 'confirmed' ? 'Collect now' : 'To collect'}</dt>
                <dd className="text-right text-slate-900">
                  {finalPrice === undefined ? <span className="text-slate-500">{pricingState === 'loading' ? 'Loading…' : '—'}</span> : (
                    <>
                      {offer && basePrice !== undefined && finalPrice !== basePrice && (
                        <span className="mr-2 font-mono text-slate-500 line-through">{rupees(basePrice)}</span>
                      )}
                      <span className="font-mono">{rupees(finalPrice)}</span>
                      {offer && finalPrice !== basePrice && <span className="block text-[12.5px] text-slate-500">{offer.name || 'Offer'} applied</span>}
                      {offers === null && <span className="block text-[12.5px] text-amber-500">Offers didn’t load; an offer may lower this</span>}
                    </>
                  )}
                </dd>
              </div>
              <div className="flex justify-between gap-3 py-2">
                <dt className="text-slate-500">Welcome sent by</dt>
                <dd className="text-right text-slate-900">{phoneForMessages ? 'Email, and WhatsApp if it’s set up' : 'Email'}</dd>
              </div>
            </dl>
            {alreadyEnded && (
              <p className="desk-note is-warn text-[13px] text-slate-700">
                With this start date the plan has already ended. {firstName} will be added as lapsed.
              </p>
            )}
          </fieldset>
        </form>

        <div className="border-t border-slate-200 px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
          {confirmDiscard ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end" role="alertdialog" aria-labelledby={id('discard')}>
              <p id={id('discard')} className="text-[13.5px] text-slate-700 sm:mr-auto">Discard this new member? What you typed will be lost.</p>
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <button ref={keepEditingRef} type="button" onClick={keepEditing} className="btn-outline !min-h-11 justify-center px-4">Keep editing</button>
                <button type="button" onClick={onClose} className="btn-danger !min-h-11 justify-center px-4">Discard</button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
              <button type="button" onClick={requestClose} disabled={isSubmitting} className="btn-outline !min-h-11 justify-center px-4">Cancel</button>
              <button type="submit" form={id('form')} disabled={busy || pricingState !== 'ready' || !plan} className="btn-primary !min-h-11 justify-center px-5 disabled:opacity-50">
                {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {isSubmitting ? 'Adding…' : 'Add member'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default AddUserModal;
