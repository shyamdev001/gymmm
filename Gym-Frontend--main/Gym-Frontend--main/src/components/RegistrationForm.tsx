import { useSEO } from '../hooks/useSEO';
import React, { useState, useEffect, useId } from 'react';
import { isStandaloneApp, getInstallSteps, isIOS, openIOSInstallGuide } from '../utils/pwaInstall';
import { addMonths } from 'date-fns';
import { Camera, Check, Smartphone, Download } from 'lucide-react';
import toast from 'react-hot-toast';
import { notifyInstallAccepted } from './InstallProgressOverlay';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { API_BASE_URL } from '../config/urls';
import { useGymInfoStore } from '../store/useGymInfoStore';
import { getPlanDays, getPlanMonths, getPlanLabel, comparePlanKeys, planEndDateString, DEFAULT_AVATAR_URL, todayIST } from '../utils/helpers';
import { apiFetch } from '../utils/apiFetch';
import { compressImage } from '../utils/imageCompressor';
import { findLiveOfferForPlan, applyOfferDiscount } from '../utils/offers';
import { useBrand } from '../hooks/useBrand';
import { describePlans } from './website/siteData';
import {
  LIMITS, PHOTO_ACCEPT, addressError, emailError, focusFirstError, nameError, normalizeEmail, normalizePhone,
  phoneError, photoError, serverFieldError, startDateBounds, startDateError,
} from '../utils/memberValidate';
import { typePhone } from '../utils/helpers';

const FIELD_ORDER = ['plan', 'name', 'email', 'phone', 'gender', 'address', 'photo', 'startDate'] as const;
type FieldKey = typeof FIELD_ORDER[number];

interface FormData {
  name: string;
  email: string;
  phone: string;
  gender: 'Male' | 'Female' | 'Other' | '';
  address: string;
  photo: File | null;
  plan: string;
  startDate: string;
  endDate: string;
  paymentMethod: 'cash' | 'online';
  [key: string]: string | File | null;
}

interface FormErrors {
  name?: string;
  email?: string;
  phone?: string;
  gender?: string;
  address?: string;
  photo?: string;
  plan?: string;
  startDate?: string;
  [key: string]: string | undefined;
}

interface PlanOption {
  id: string;
  name: string;
  price: number;
  months: number;
  originalPrice?: number;
  offer?: {
    name: string;
    description: string;
    discountType: 'percentage' | 'fixed';
    discountValue: number;
  };
}

const RegistrationForm: React.FC = () => {
  const ids = { base: useId().replace(/:/g, '') };
  const brand = useBrand();
  useSEO({ canonicalPath: '/join' });
  const navigate = useNavigate();
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [isLoadingPricing, setIsLoadingPricing] = useState(true);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isInstalled, setIsInstalled] = useState(false);

  useEffect(() => {
    // Check if already installed in standalone mode
    if (isStandaloneApp()) {
      setIsInstalled(true);
    }

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const handleInstallApp = async () => {
    if (isIOS()) {
      // iPhone/iPad: opens step-by-step guide pointing to /member
      openIOSInstallGuide(`${brand.name} Member`, '/member');
    } else if (deferredPrompt) {
      // Android / Chromium: switch manifest to member before triggering prompt
      document.querySelector('link[rel="manifest"]')?.setAttribute('href', '/manifest-member.json');
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        notifyInstallAccepted('/member', `${brand.name} Member`);
      }
      setDeferredPrompt(null);
    } else {
      // Browsers without a direct install prompt
      const { title, steps } = getInstallSteps();
      toast(() => (
        <div className="text-sm">
          <p className="font-bold text-brand-400 mb-1 flex items-center gap-1.5">
            <Smartphone className="w-4 h-4 shrink-0" />
            <span>{brand.name} Member App: {title}</span>
          </p>
          <p>{steps}</p>
        </div>
      ), { duration: 9000 });
    }
  };

  // Helper function to format date as YYYY-MM-DD
  const formatDate = (date: Date): string => {
    const validDate = (!(date instanceof Date) || isNaN(date.getTime())) ? new Date() : date;
    const year = validDate.getFullYear();
    const month = String(validDate.getMonth() + 1).padStart(2, '0');
    const day = String(validDate.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  // Helper function to parse date string to Date object
  const parseDate = (dateString: string): Date => {
    try {
      const [year, month, day] = dateString.split('-').map(Number);
      const date = new Date(year, month - 1, day);
      if (isNaN(date.getTime())) {
        throw new Error('Invalid date');
      }
      return date;
    } catch (error) {
      console.error('Error parsing date:', error);
      return new Date(); // Return today's date if parsing fails
    }
  };

  const DEFAULT_AVATAR = DEFAULT_AVATAR_URL;
  const [formData, setFormData] = useState<FormData>({
    name: '',
    email: '',
    phone: '',
    gender: '',
    address: '',
    photo: null,
    plan: '1month',
    startDate: todayIST(),
    endDate: planEndDateString(todayIST(), '1month') || formatDate(addMonths(new Date(), 1)),
    paymentMethod: 'online',
  });

  const [errors, setErrors] = useState<FormErrors>({});
  const [photoPreview, setPhotoPreview] = useState<string>(DEFAULT_AVATAR);
  const [selectedPlan, setSelectedPlan] = useState<any>('1month');
  const [isLoading, setIsLoading] = useState(false);




  const { fetchPlanPricing, fetchOffers } = useGymInfoStore();
  // A plan picked on the home page arrives as /join?plan=<id>; read it once
  const [searchParams] = useSearchParams();
  const [requestedPlan] = useState(() => searchParams.get('plan'));

  // Fetch plan pricing and offers from settings on component mount
  useEffect(() => {
    const fetchData = async () => {
      try {
        setIsLoadingPricing(true);
        const [pricing, offers] = await Promise.all([
          fetchPlanPricing(),
          fetchOffers()
        ]);

        if (!pricing) throw new Error("No pricing data");

        // Dynamically build plans from all pricing keys
        const dynamicPlans: PlanOption[] = Object.keys(pricing).map((key: any) => {
          const originalPrice = pricing[key];
          const months = getPlanMonths(key) ?? 1;
          let finalPrice = originalPrice;
          let appliedOffer = undefined;

          // Same rules as the server's calculateDiscountedPrice: live (active + not expired),
          // empty applicablePlans = all plans, percentage discount rounded to whole rupees
          {
            const applicableOffer = findLiveOfferForPlan(offers, key);

            if (applicableOffer) {
              finalPrice = applyOfferDiscount(originalPrice, applicableOffer);

              appliedOffer = {
                name: applicableOffer.name,
                description: applicableOffer.description,
                discountType: applicableOffer.discountType,
                discountValue: applicableOffer.discountValue
              };
            }
          }

          return {
            id: key,
            name: getPlanLabel(key),
            price: finalPrice,
            months: months,
            originalPrice: appliedOffer ? originalPrice : undefined,
            offer: appliedOffer
          };
        });

        // Sort standard plans
        dynamicPlans.sort((a, b) => comparePlanKeys(a.id, b.id));
        
        setPlans(dynamicPlans);

        const requested = requestedPlan ? dynamicPlans.find(p => p.id === requestedPlan) : undefined;
        const first = requested
          ?? (dynamicPlans.length > 0 && !dynamicPlans.find(p => p.id === '1month') ? dynamicPlans[0] : undefined);
        if (first) {
          setSelectedPlan(first.id);
          // Recalculate endDate for the substituted plan (it was still start + 1 month)
          setFormData(prev => {
            const start = parseDate(prev.startDate);
            return {
              ...prev,
              plan: first.id,
              // Same maths as the server, so day plans end after their days, not a month
              endDate: isNaN(start.getTime()) ? prev.endDate : (planEndDateString(formatDate(start), first.id) || prev.endDate)
            };
          });
        }

      } catch (error: any) {
        console.error('Error fetching data:', error);
        toast.error('Failed to load plan pricing.');
        setPlans([]);
      } finally {
        setIsLoadingPricing(false);
      }
    };

    fetchData();
  }, [fetchPlanPricing, fetchOffers, requestedPlan]);

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // picking the same file again after an error still fires a change
    if (file) {
      const problem = photoError(file);
      if (problem) {
        setErrors(prev => ({ ...prev, photo: problem }));
        return;
      }

      // Compress camera photos (often 5-20 MB) so the upload stays well under Vercel's
      // 4.5 MB request limit, which otherwise returns a non-JSON error page.
      try {
        const compressed = await compressImage(file, { maxWidth: 480, maxHeight: 480, quality: 0.82 });
        setFormData(prev => ({ ...prev, photo: compressed.file }));
        setPhotoPreview(compressed.dataUrl);
        setErrors(prev => ({ ...prev, photo: undefined }));
      } catch (err) {
        console.error('Photo compression failed:', err);
        setErrors(prev => ({ ...prev, photo: 'We couldn’t use this photo. Please try another one.' }));
      }
    }
  };

  const handlePlanSelect = (plan: PlanOption) => {
    try {
      const startDate = parseDate(formData.startDate);
      if (!isNaN(startDate.getTime())) {
        const endDate = planEndDateString(formatDate(startDate), plan.id);
        setSelectedPlan(plan.id);
        setFormData(prev => ({
          ...prev,
          plan: plan.id,
          endDate: endDate || prev.endDate
        }));
        if (errors.plan) setErrors(prev => ({ ...prev, plan: undefined }));
      } else {
        toast.error('Please select a valid start date');
      }
    } catch (error) {
      console.error('Error handling plan selection:', error);
      toast.error('Please select a valid start date');
    }
  };

  const handleStartDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newStartDate = e.target.value;
    const endDate = newStartDate ? planEndDateString(newStartDate, selectedPlan) : '';
    setFormData(prev => ({ ...prev, startDate: newStartDate, endDate: endDate || '' }));
    setErrors(prev => ({ ...prev, startDate: startDateError(newStartDate) || undefined }));
  };

  /** The element to focus for a field (radio groups: their first option). */
  const fieldId = (key: FieldKey) =>
    key === 'plan' ? `${ids.base}-plan-first` : key === 'gender' ? `${ids.base}-gender-first` : key === 'startDate' ? `${ids.base}-start` : `${ids.base}-${key}`;

  const checkField = (key: FieldKey, data: FormData = formData): string => {
    switch (key) {
      case 'plan': return plans.length > 0 && !plans.some(p => p.id === data.plan) ? 'Please choose a plan.' : '';
      case 'name': return nameError(data.name, { min: 3 });
      case 'email': return emailError(data.email);
      case 'phone': return phoneError(data.phone);
      case 'gender': return data.gender ? '' : 'Please choose one.';
      case 'address': return addressError(data.address);
      case 'photo': return data.photo instanceof File ? photoError(data.photo) : '';
      case 'startDate': return startDateError(data.startDate);
      default: return '';
    }
  };

  const validateForm = (): FormErrors => {
    const newErrors: FormErrors = {};
    FIELD_ORDER.forEach((key) => {
      const message = checkField(key);
      if (message) newErrors[key] = message;
    });
    setErrors(newErrors);
    return newErrors;
  };

  /** Shows a field's problem when the person leaves it (never while they are still typing). */
  const handleBlur = (key: FieldKey) => () => {
    const raw = formData[key];
    if (typeof raw === 'string' && !raw.trim() && !errors[key]) return; // a field just tabbed past stays quiet
    const message = checkField(key);
    setErrors(prev => ({ ...prev, [key]: message || undefined }));
  };

  const setField = (key: 'name' | 'email' | 'phone' | 'address', value: string) => {
    const next = { ...formData, [key]: value };
    setFormData(next);
    // an error already shown clears as soon as the value is right
    if (errors[key]) setErrors(prev => ({ ...prev, [key]: checkField(key, next) || undefined }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return; // Enter pressed twice must not send two registrations
    const validationErrors = validateForm();
    if (Object.keys(validationErrors).length > 0) {
      const first = focusFirstError(FIELD_ORDER, validationErrors, fieldId);
      toast.error(first ? 'Please check the highlighted details.' : 'Please check the form.');
      return;
    }

    setIsLoading(true);
    try {
      const formDataToSend = new FormData();
      Object.keys(formData).forEach(key => {
        if (key === 'photo') {
          if (formData[key] instanceof File) {
            formDataToSend.append('photo', formData[key] as File);
          }
        } else if (key !== 'endDate' && formData[key] !== null && formData[key] !== undefined) { // endDate is server-computed
          formDataToSend.append(key, String(formData[key]));
        }
      });
      // What the server checks and stores: trimmed text, a 10-digit phone, a lower-case email
      formDataToSend.set('name', formData.name.trim());
      formDataToSend.set('email', normalizeEmail(formData.email));
      formDataToSend.set('phone', normalizePhone(formData.phone));
      formDataToSend.set('address', formData.address.trim());

      const response = await apiFetch(`${API_BASE_URL}/api/users/register`, {
        method: 'POST',
        body: formDataToSend,
      });

      // Proxies (e.g. Vercel 413) can return HTML; don't crash with a JSON SyntaxError
      const data = await response.json().catch(() => ({
        message: response.status === 413
          ? 'Photo is too large. Please choose a smaller image.'
          : `Registration failed (HTTP ${response.status})`
      }));

      if (!response.ok) {
        if (response.status === 400) {
          const fieldProblem = serverFieldError(data, FIELD_ORDER);
          if (fieldProblem) {
            const fieldErrors = { [fieldProblem.field]: fieldProblem.message } as FormErrors;
            setErrors(prev => ({ ...prev, ...fieldErrors }));
            focusFirstError(FIELD_ORDER, fieldErrors, fieldId);
            toast.error(fieldProblem.message);
            return;
          }
        }
        throw new Error(data.message || 'Registration failed');
      }

      // For online payments the server creates the UPI order in the same request (and rolls
      // the registration back if that fails), so there is no orphaned pending member.
      if (formData.paymentMethod === 'online') {
        const payment = data.data?.payment;
        if (!payment?.orderId) throw new Error('Payment setup failed. Please try again.');
        localStorage.setItem(`payment_${payment.orderId}`, JSON.stringify(payment));
        toast.success('Registration successful! Proceeding to payment.');
        navigate(`/payment/${payment.orderId}`);
        return;
      }

      toast.success('Registration successful!');
      navigate('/thank-you');
    } catch (error: any) {
      toast.error(error.message || 'An unexpected error occurred.');
    } finally {
      setIsLoading(false);
    }
  };

  const formatPrice = (price: number) => {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0
    }).format(price);
  };

  const fieldError = (key: keyof FormErrors) => (errors[key] ? `${ids.base}-${String(key)}-error` : undefined);
  const errorText = (key: keyof FormErrors) =>
    errors[key] ? <p id={`${ids.base}-${String(key)}-error`} className="site-error">{errors[key]}</p> : null;
  const labelClass = 'site-label';
  const required = <span aria-hidden="true" className="text-rose-600"> *</span>;
  const dateBounds = startDateBounds();
  const planViews = describePlans(plans.map((p) => ({ id: p.id, name: p.name, months: p.months, days: getPlanDays(p.id), price: p.price, originalPrice: p.originalPrice, offerName: p.offer?.name })));
  const picked = planViews.find((p) => p.id === selectedPlan);
  const niceDate = (ymd: string) => {
    if (!ymd) return '—';
    const d = parseDate(ymd);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const sectionTitle = 'text-[18px] font-semibold tracking-[-0.01em]';

  return (
    <div className="mx-auto max-w-[1132px] text-slate-900">
      <header className="enter">
        <h1 className="site-h1">Join {brand.name}</h1>
        <p className="site-sub">
          Pick a plan, tell us who you are, and choose how to pay. The front desk confirms your membership.
        </p>
      </header>

      <div className="mt-8 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <form onSubmit={handleSubmit} noValidate className="space-y-5" id={`${ids.base}-form`}>
          {/* Plans */}
          <section aria-labelledby={`${ids.base}-plans`} className="site-card p-4 sm:p-7">
            <h2 id={`${ids.base}-plans`} className={sectionTitle}>Choose a plan</h2>
            {isLoadingPricing ? (
              <div className="mt-4 grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-3" role="status" aria-label="Loading plans">
                {[0, 1, 2].map((n) => (
                  <div key={n} className="rounded-[12px] border border-slate-200 p-4"><div className="skeleton h-4 w-20" /><div className="skeleton mt-3 h-7 w-24" /><div className="skeleton mt-2 h-3.5 w-28" /></div>
                ))}
              </div>
            ) : (
              <div role="radiogroup" aria-labelledby={`${ids.base}-plans`} className="mt-4 grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-3">
                {planViews.map((plan, planIndex) => {
                  const on = selectedPlan === plan.id;
                  return (
                    <label key={plan.id} className="site-pick">
                      <input id={planIndex === 0 ? `${ids.base}-plan-first` : undefined} type="radio" name="plan" value={plan.id} checked={on} required
                        aria-describedby={fieldError('plan')} onChange={() => handlePlanSelect(plans[planIndex])} className="sr-only" />
                      <span aria-hidden="true" className="site-pick-dot">{on && <Check size={13} strokeWidth={3} />}</span>
                      <span className="pr-7 text-[15px] font-semibold">{plan.name}</span>
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-numeral text-[24px] leading-tight">{formatPrice(plan.price)}</span>
                        {plan.originalPrice && plan.price < plan.originalPrice && (
                          <span className="text-[13px] tabular-nums text-slate-400 line-through">{formatPrice(plan.originalPrice)}</span>
                        )}
                      </span>
                      <span className="text-[13px] tabular-nums text-slate-500">
                        {plan.days !== null ? `${plan.days} day${plan.days === 1 ? '' : 's'}` : plan.perMonth ? `${formatPrice(plan.perMonth)} a month` : 'Pay monthly'}
                      </span>
                      {(plan.save || plans[planIndex].offer || plan.bestValue) && (
                        <span className="mt-1.5 flex flex-wrap gap-1.5">
                          {plan.bestValue && <span className="chip chip-brand">Best value</span>}
                          {plan.save && <span className="site-save">Save {formatPrice(plan.save)}</span>}
                          {plans[planIndex].offer && (
                            <span className="chip chip-warn">
                              {plans[planIndex].offer!.discountType === 'percentage' ? `${plans[planIndex].offer!.discountValue}% off` : `₹${plans[planIndex].offer!.discountValue} off`}
                            </span>
                          )}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
            )}
            {!isLoadingPricing && plans.length === 0 && (
              <p role="alert" className="site-note site-note-bad mt-4">Plans couldn’t load. Please refresh the page, or ask the front desk.</p>
            )}
            {errorText('plan')}
          </section>

          {/* About you */}
          <section aria-labelledby={`${ids.base}-you`} className="site-card p-4 sm:p-7">
            <h2 id={`${ids.base}-you`} className={sectionTitle}>About you</h2>
            <div className="mt-4 grid gap-x-5 gap-y-4 md:grid-cols-2">
              <div className="md:col-span-2">
                <label htmlFor={`${ids.base}-name`} className={labelClass}>Full name{required}</label>
                <input id={`${ids.base}-name`} type="text" autoComplete="name" autoCapitalize="words" maxLength={LIMITS.name} required className="site-input"
                  aria-invalid={Boolean(errors.name)} aria-describedby={fieldError('name')} value={formData.name}
                  onBlur={handleBlur('name')} onChange={(e) => setField('name', e.target.value)} />
                {errorText('name')}
              </div>
              <div>
                <label htmlFor={`${ids.base}-email`} className={labelClass}>Email{required}</label>
                <input id={`${ids.base}-email`} type="email" autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} maxLength={LIMITS.email} required className="site-input" placeholder="you@example.com"
                  aria-invalid={Boolean(errors.email)} aria-describedby={fieldError('email')} value={formData.email}
                  onBlur={handleBlur('email')} onChange={(e) => setField('email', e.target.value)} />
                {errorText('email')}
              </div>
              <div>
                <label htmlFor={`${ids.base}-phone`} className={labelClass}>Mobile number{required}</label>
                {/* Room for a pasted "+91 98765 43210": it is cleaned to 10 digits when you leave the field */}
                <input id={`${ids.base}-phone`} type="tel" autoComplete="tel" inputMode="numeric" maxLength={LIMITS.phoneInput} required className="site-input tabular-nums" placeholder="10 digits"
                  aria-invalid={Boolean(errors.phone)} aria-describedby={fieldError('phone')} value={formData.phone}
                  onBlur={(e) => {
                    const clean = normalizePhone(e.target.value);
                    const next = { ...formData, phone: /^\d{10}$/.test(clean) ? clean : formData.phone };
                    setFormData(next);
                    if (next.phone.trim() || errors.phone) setErrors(prev => ({ ...prev, phone: checkField('phone', next) || undefined }));
                  }}
                  onChange={(e) => setField('phone', typePhone(e.target.value))} />
                {errorText('phone')}
              </div>
              <div className="md:col-span-2">
                <p id={`${ids.base}-gender`} className={labelClass}>Gender{required}</p>
                <div role="radiogroup" aria-labelledby={`${ids.base}-gender`} aria-describedby={fieldError('gender')} aria-required="true" aria-invalid={Boolean(errors.gender)} className="grid max-w-md grid-cols-3 gap-2">
                  {(['Male', 'Female', 'Other'] as const).map((g, gi) => (
                    <label key={g} className="site-choice">
                      <input id={gi === 0 ? `${ids.base}-gender-first` : undefined} type="radio" name="gender" value={g} checked={formData.gender === g} required className="sr-only"
                        onChange={() => { setFormData({ ...formData, gender: g }); if (errors.gender) setErrors({ ...errors, gender: undefined }); }} />
                      {g}
                    </label>
                  ))}
                </div>
                {errorText('gender')}
              </div>
              <div className="md:col-span-2">
                <label htmlFor={`${ids.base}-address`} className={labelClass}>Address{required}</label>
                <textarea id={`${ids.base}-address`} autoComplete="street-address" maxLength={LIMITS.address} required rows={3} className="site-input resize-none"
                  aria-invalid={Boolean(errors.address)} aria-describedby={fieldError('address')} value={formData.address}
                  onBlur={handleBlur('address')} onChange={(e) => setField('address', e.target.value)} />
                {errorText('address')}
              </div>
              <div className="md:col-span-2">
                <p className={labelClass}>Photo <span className="font-normal text-slate-500">(optional)</span></p>
                <div className="flex items-center gap-4">
                  <img src={photoPreview} onError={(e) => { e.currentTarget.src = DEFAULT_AVATAR; }} alt="" width={80} height={80} className="h-20 w-20 shrink-0 rounded-full border border-slate-200 bg-slate-50 object-cover" />
                  <div className="min-w-0 flex-1">
                    <label className="site-btn site-btn-line site-btn-sm cursor-pointer has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand-600">
                      <Camera size={16} aria-hidden="true" /> {formData.photo ? 'Change photo' : 'Choose a photo'}
                      <input id={`${ids.base}-photo`} type="file" accept={PHOTO_ACCEPT} className="sr-only" aria-invalid={Boolean(errors.photo)} aria-describedby={`${ids.base}-photo-hint ${fieldError('photo') || ''}`.trim()} onChange={handlePhotoChange} />
                    </label>
                    <p id={`${ids.base}-photo-hint`} className="site-hint">A clear face photo, JPG, PNG or WebP. It becomes your member ID picture.</p>
                    {errorText('photo')}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Payment and dates */}
          <section aria-labelledby={`${ids.base}-pay`} className="site-card grid gap-6 p-4 sm:p-7 md:grid-cols-2">
            <div>
              <h2 id={`${ids.base}-pay`} className={sectionTitle}>How you'll pay</h2>
              <div role="radiogroup" aria-labelledby={`${ids.base}-pay`} className="mt-4 grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
                {([['online', 'Online (UPI)'], ['cash', 'Cash at the desk']] as const).map(([value, label]) => (
                  <label key={value} className="site-choice">
                    <input type="radio" name="paymentMethod" value={value} checked={formData.paymentMethod === value} className="sr-only"
                      onChange={() => setFormData({ ...formData, paymentMethod: value })} />
                    {value === 'online' ? <Smartphone size={16} aria-hidden="true" /> : <span aria-hidden="true">₹</span>}
                    {label}
                  </label>
                ))}
              </div>
              <p className="site-hint">{formData.paymentMethod === 'online' ? 'You pay by UPI on the next screen.' : 'Pay at the front desk on your first visit.'}</p>
            </div>
            <div>
              <h2 className={sectionTitle}>When it runs</h2>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor={`${ids.base}-start`} className={labelClass}>Start date{required}</label>
                  <input id={`${ids.base}-start`} type="date" value={formData.startDate} onChange={handleStartDateChange} required
                    min={dateBounds.min} max={dateBounds.max}
                    aria-invalid={Boolean(errors.startDate)} aria-describedby={`${ids.base}-start-hint ${fieldError('startDate') || ''}`.trim()}
                    className="site-input [color-scheme:light]" />
                  <p id={`${ids.base}-start-hint`} className="site-hint">Today or within the next 30 days.</p>
                  {errorText('startDate')}
                </div>
                <div>
                  <label htmlFor={`${ids.base}-end`} className={labelClass}>End date</label>
                  <input id={`${ids.base}-end`} type="date" value={formData.endDate} readOnly aria-readonly="true" tabIndex={-1}
                    title="Worked out from the start date and plan" className="site-input cursor-default [color-scheme:light]" />
                </div>
              </div>
            </div>
          </section>

        </form>

        {/* Summary: what they are signing up for, always in view on a computer */}
        <aside aria-label="Your membership" className="site-card p-6 lg:sticky lg:top-[88px]">
          <h2 className="text-[16px] font-semibold">Your membership</h2>
          {isLoadingPricing ? (
            <div className="mt-4 space-y-2"><div className="skeleton h-5 w-28" /><div className="skeleton h-9 w-32" /></div>
          ) : picked ? (
            <>
              <p className="mt-3 text-[15px] text-slate-600">{picked.name}</p>
              <p className="font-numeral text-[34px] leading-tight">{formatPrice(picked.price)}</p>
              {picked.save && <span className="site-save mt-1">Save {formatPrice(picked.save)}</span>}
            </>
          ) : (
            <p className="mt-3 text-[14px] text-slate-500">Choose a plan to see the price.</p>
          )}
          <dl className="mt-5 space-y-2 border-t border-slate-200 pt-4 text-[14px]">
            <div className="flex justify-between gap-3"><dt className="text-slate-500">Starts</dt><dd className="tabular-nums">{niceDate(formData.startDate)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-slate-500">Ends</dt><dd className="tabular-nums">{niceDate(formData.endDate)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-slate-500">Payment</dt><dd>{formData.paymentMethod === 'online' ? 'Online (UPI)' : 'Cash at the desk'}</dd></div>
          </dl>
          <button type="submit" form={`${ids.base}-form`} disabled={isLoading || isLoadingPricing} className="site-btn site-btn-primary mt-6 min-h-[52px] w-full text-[16px]">
            {isLoading ? <><span className="btn-spinner" aria-hidden="true" />Sending…</> : 'Send my registration'}
          </button>
          <p className="mt-2.5 text-center text-[12.5px] text-slate-500"><span aria-hidden="true" className="text-rose-600">*</span> Needed to register</p>
        </aside>
      </div>

      {!isInstalled && (
        <div className="site-card mt-6 flex flex-col items-start justify-between gap-4 p-5 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3.5">
            <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-[10px] bg-slate-100 text-slate-700"><Smartphone size={20} /></span>
            <div>
              <p className="text-[15px] font-semibold">The {brand.name} member app is free</p>
              <p className="text-[13.5px] text-slate-600">Check in with a code or QR, and keep your plan, visits and workouts in one place.</p>
            </div>
          </div>
          <button type="button" onClick={handleInstallApp} className="site-btn site-btn-line site-btn-sm shrink-0">
            <Download size={16} aria-hidden="true" /> Install the app
          </button>
        </div>
      )}
    </div>
  );
};

export default RegistrationForm;
