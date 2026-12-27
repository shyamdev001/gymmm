import { useSEO } from '../hooks/useSEO';
import React, { useState, useEffect, useId } from 'react';
import { isStandaloneApp, getInstallSteps, isIOS, openIOSInstallGuide } from '../utils/pwaInstall';
import { addMonths } from 'date-fns';
import { Loader2, Camera, Check, Smartphone, Download } from 'lucide-react';
import toast from 'react-hot-toast';
import { notifyInstallAccepted } from './InstallProgressOverlay';
import { useNavigate } from 'react-router-dom';
import { API_BASE_URL } from '../config/urls';
import PageLoader from './PageLoader';
import { useGymInfoStore } from '../store/useGymInfoStore';
import { getPlanMonths, getPlanLabel, comparePlanKeys, planEndDateString, DEFAULT_AVATAR_URL } from '../utils/helpers';
import { apiFetch } from '../utils/apiFetch';
import { compressImage } from '../utils/imageCompressor';
import { findLiveOfferForPlan, applyOfferDiscount } from '../utils/offers';
import { useBrand } from '../hooks/useBrand';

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
    startDate: formatDate(new Date()),
    endDate: formatDate(addMonths(new Date(), 1)),
    paymentMethod: 'online',
  });

  const [errors, setErrors] = useState<FormErrors>({});
  const [photoPreview, setPhotoPreview] = useState<string>(DEFAULT_AVATAR);
  const [selectedPlan, setSelectedPlan] = useState<any>('1month');
  const [isLoading, setIsLoading] = useState(false);




  const { fetchPlanPricing, fetchOffers } = useGymInfoStore();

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

        if (dynamicPlans.length > 0 && !dynamicPlans.find(p => p.id === '1month')) {
          const first = dynamicPlans[0];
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
  }, [fetchPlanPricing, fetchOffers]);

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const allowedTypes = ['image/jpeg', 'image/png', 'image/jpg'];
      if (!allowedTypes.includes(file.type)) {
        toast.error('Please upload a valid image file (JPG, JPEG, or PNG)');
        setErrors(prev => ({ ...prev, photo: 'Please upload a valid image file (JPG, JPEG, or PNG)' }));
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
        toast.error('Could not process this photo. Please try another image.');
        setErrors(prev => ({ ...prev, photo: 'Could not process this photo' }));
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
    try {
      const selectedPlanOption = plans.find(plan => plan.id === selectedPlan);
      if (selectedPlanOption) {
        const startDate = parseDate(newStartDate);
        if (!isNaN(startDate.getTime())) {
          const endDate = planEndDateString(formatDate(startDate), selectedPlanOption.id);
          setFormData(prev => ({
            ...prev,
            startDate: newStartDate,
            endDate: endDate || prev.endDate
          }));
        } else {
          toast.error('Please select a valid start date');
        }
      }
    } catch (error) {
      console.error('Error handling start date change:', error);
      toast.error('Please select a valid start date');
    }
  };

  const validateForm = (): FormErrors => {
    const newErrors: FormErrors = {};

    if (!formData.name.trim()) newErrors.name = 'Name is required';
    else if (formData.name.trim().length < 3) newErrors.name = 'Min 3 chars required';

    if (!formData.email.trim()) newErrors.email = 'Email is required';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) newErrors.email = 'Invalid email';

    if (!formData.phone.trim()) newErrors.phone = 'Phone required';
    else if (!/^[0-9]{10}$/.test(formData.phone)) newErrors.phone = '10 digits required';

    if (!formData.gender) newErrors.gender = 'Gender required';

    if (!formData.address.trim()) newErrors.address = 'Address required';
    else if (formData.address.trim().length < 5) newErrors.address = 'Min 5 chars required';

    if (formData.photo instanceof File) {
      const allowedTypes = ['image/jpeg', 'image/png', 'image/jpg'];
      if (!allowedTypes.includes(formData.photo.type)) {
        newErrors.photo = 'Invalid image type';
      }
    }

    setErrors(newErrors);
    return newErrors;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErrors = validateForm();
    if (Object.keys(validationErrors).length > 0) {
      const firstError = Object.values(validationErrors)[0];
      toast.error(firstError || 'Please fix the errors in the form');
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
          if (data.field === 'email') {
            setErrors(prev => ({ ...prev, email: 'Email already registered' }));
            toast.error('Email already registered');
            return;
          } else if (data.field === 'phone') {
            setErrors(prev => ({ ...prev, phone: 'Phone already registered' }));
            toast.error('Phone already registered');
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
    errors[key] ? <p id={`${ids.base}-${String(key)}-error`} className="text-[13px] text-rose-500">{errors[key]}</p> : null;
  const labelClass = 'block text-[13.5px] font-semibold text-slate-800';
  // A square choice made from a real radio button, so arrows, Space and screen readers all work
  const choiceClass = (on: boolean) =>
    `flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-[2px] border px-3 text-[14px] font-medium transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-500 ${
      on ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400'
    }`;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 text-slate-900 sm:px-6 sm:py-12">
      <header className="pb-8">
        <h1 className="headline text-[clamp(40px,6vw,72px)] font-medium leading-[0.95] tracking-[-0.035em]">
          Join {brand.name}.
        </h1>
        <p className="mt-4 max-w-xl text-[16px] text-slate-600">
          Pick a plan, tell us who you are, and choose how to pay. The front desk confirms your membership.
        </p>
        <span aria-hidden="true" className="band band-reveal mt-8 block h-1.5" />
      </header>

      {!isInstalled && (
        <div className="mb-10 flex flex-col items-start justify-between gap-4 border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:p-5">
          <div className="flex items-center gap-3.5">
            <span aria-hidden="true" className="dye grid h-10 w-10 shrink-0 place-items-center rounded-[4px]"><Smartphone size={20} /></span>
            <div>
              <p className="text-[15px] font-semibold">The {brand.name} member app is free</p>
              <p className="text-[13.5px] text-slate-600">Check in with a code or QR, and keep your plan, visits and workouts in one place.</p>
            </div>
          </div>
          <button type="button" onClick={handleInstallApp} className="btn-outline min-h-11 shrink-0">
            <Download size={16} aria-hidden="true" /> Install the app
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-12">
        {/* Plans */}
        <section aria-labelledby={`${ids.base}-plans`}>
          <h2 id={`${ids.base}-plans`} className="headline text-[26px] font-medium tracking-[-0.02em]">Choose a plan</h2>
          {isLoadingPricing ? (
            <PageLoader message="Loading plans…" />
          ) : (
            <div role="radiogroup" aria-labelledby={`${ids.base}-plans`} className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {plans.map((plan) => {
                const on = selectedPlan === plan.id;
                return (
                  <label
                    key={plan.id}
                    className={`stitch relative flex cursor-pointer flex-col overflow-hidden rounded-[6px] border bg-white transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-500 ${
                      on ? 'stitch-tight border-brand-500 ring-1 ring-brand-500' : 'border-slate-200 hover:border-slate-400'
                    }`}
                  >
                    <input type="radio" name="plan" value={plan.id} checked={on} onChange={() => handlePlanSelect(plan)} className="sr-only" />
                    <span aria-hidden="true" className={`flex h-20 items-end justify-between px-4 pb-2 ${on ? 'dye' : 'knit text-slate-900'}`}>
                      <span className="font-numeral text-[44px] leading-none">{plan.months || ''}</span>
                      {on && <Check size={20} strokeWidth={2.5} className="mb-1.5" />}
                    </span>
                    <span className="flex flex-1 flex-col gap-1 p-4">
                      <span className="text-[15px] font-bold [font-stretch:78%]">{plan.name}</span>
                      {plan.originalPrice && plan.price < plan.originalPrice && (
                        <span className="text-[12.5px] tabular-nums text-slate-500 line-through">{formatPrice(plan.originalPrice)}</span>
                      )}
                      <span className="font-numeral text-[22px] leading-tight">{formatPrice(plan.price)}</span>
                      {plan.offer && (
                        <span className="text-[12.5px] font-semibold text-[rgb(165_74_0)]">
                          {plan.offer.discountType === 'percentage' ? `${plan.offer.discountValue}% off` : `₹${plan.offer.discountValue} off`}
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </section>

        {/* About you */}
        <section aria-labelledby={`${ids.base}-you`} className="grid gap-x-10 gap-y-6 md:grid-cols-2">
          <h2 id={`${ids.base}-you`} className="headline text-[26px] font-medium tracking-[-0.02em] md:col-span-2">About you</h2>
          <div className="space-y-5">
            <div className="space-y-1.5">
              <label htmlFor={`${ids.base}-name`} className={labelClass}>Full name</label>
              <input id={`${ids.base}-name`} type="text" autoComplete="name" className="input-field min-h-12"
                aria-invalid={Boolean(errors.name)} aria-describedby={fieldError('name')} value={formData.name}
                onChange={(e) => { setFormData({ ...formData, name: e.target.value }); if (errors.name) setErrors({ ...errors, name: undefined }); }} />
              {errorText('name')}
            </div>
            <div className="space-y-1.5">
              <label htmlFor={`${ids.base}-email`} className={labelClass}>Email</label>
              <input id={`${ids.base}-email`} type="email" autoComplete="email" inputMode="email" className="input-field min-h-12" placeholder="you@example.com"
                aria-invalid={Boolean(errors.email)} aria-describedby={fieldError('email')} value={formData.email}
                onChange={(e) => { setFormData({ ...formData, email: e.target.value }); if (errors.email) setErrors({ ...errors, email: undefined }); }} />
              {errorText('email')}
            </div>
            <div className="space-y-1.5">
              <label htmlFor={`${ids.base}-phone`} className={labelClass}>Mobile number</label>
              <input id={`${ids.base}-phone`} type="tel" autoComplete="tel-national" inputMode="numeric" maxLength={10} className="input-field min-h-12 tabular-nums" placeholder="10 digits"
                aria-invalid={Boolean(errors.phone)} aria-describedby={fieldError('phone')} value={formData.phone}
                onChange={(e) => { setFormData({ ...formData, phone: e.target.value.replace(/\D/g, '') }); if (errors.phone) setErrors({ ...errors, phone: undefined }); }} />
              {errorText('phone')}
            </div>
            <div className="space-y-1.5">
              <p id={`${ids.base}-gender`} className={labelClass}>Gender</p>
              <div role="radiogroup" aria-labelledby={`${ids.base}-gender`} aria-describedby={fieldError('gender')} className="grid grid-cols-3 gap-2">
                {(['Male', 'Female', 'Other'] as const).map((g) => (
                  <label key={g} className={choiceClass(formData.gender === g)}>
                    <input type="radio" name="gender" value={g} checked={formData.gender === g} className="sr-only"
                      onChange={() => { setFormData({ ...formData, gender: g }); if (errors.gender) setErrors({ ...errors, gender: undefined }); }} />
                    {g}
                  </label>
                ))}
              </div>
              {errorText('gender')}
            </div>
          </div>

          <div className="space-y-5">
            <div className="space-y-1.5">
              <label htmlFor={`${ids.base}-address`} className={labelClass}>Address</label>
              <textarea id={`${ids.base}-address`} autoComplete="street-address" className="input-field h-[124px] resize-none"
                aria-invalid={Boolean(errors.address)} aria-describedby={fieldError('address')} value={formData.address}
                onChange={(e) => { setFormData({ ...formData, address: e.target.value }); if (errors.address) setErrors({ ...errors, address: undefined }); }} />
              {errorText('address')}
            </div>
            <div className="space-y-1.5">
              <p className={labelClass}>Photo <span className="font-normal text-slate-500">(optional)</span></p>
              <div className="flex items-start gap-4">
                <img src={photoPreview} onError={(e) => { e.currentTarget.src = DEFAULT_AVATAR; }} alt="" className="h-24 w-24 shrink-0 rounded-[2px] border border-slate-200 bg-white object-cover" />
                <div className="flex-1">
                  <label className="btn-outline min-h-11 w-full cursor-pointer has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand-500">
                    <Camera size={16} aria-hidden="true" /> Choose a photo
                    <input type="file" accept="image/jpeg,image/png" className="sr-only" aria-describedby={`${ids.base}-photo-hint ${fieldError('photo') || ''}`.trim()} onChange={handlePhotoChange} />
                  </label>
                  <p id={`${ids.base}-photo-hint`} className="mt-1.5 text-[13px] text-slate-500">A clear face photo, JPG or PNG. It becomes your member ID picture.</p>
                  {errorText('photo')}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Payment and dates */}
        <section aria-labelledby={`${ids.base}-pay`} className="grid gap-x-10 gap-y-6 md:grid-cols-2">
          <div className="space-y-3">
            <h2 id={`${ids.base}-pay`} className="headline text-[26px] font-medium tracking-[-0.02em]">How you'll pay</h2>
            <div role="radiogroup" aria-labelledby={`${ids.base}-pay`} className="grid grid-cols-2 gap-2">
              {([['online', 'Online (UPI)'], ['cash', 'Cash at the desk']] as const).map(([value, label]) => (
                <label key={value} className={choiceClass(formData.paymentMethod === value)}>
                  <input type="radio" name="paymentMethod" value={value} checked={formData.paymentMethod === value} className="sr-only"
                    onChange={() => setFormData({ ...formData, paymentMethod: value })} />
                  {value === 'online' ? <Smartphone size={16} aria-hidden="true" /> : <span aria-hidden="true">₹</span>}
                  {label}
                </label>
              ))}
            </div>
          </div>
          <div className="space-y-3">
            <h2 className="headline text-[26px] font-medium tracking-[-0.02em]">When it runs</h2>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor={`${ids.base}-start`} className={labelClass}>Start date</label>
                <input id={`${ids.base}-start`} type="date" value={formData.startDate} onChange={handleStartDateChange} className="input-field min-h-12 [color-scheme:light]" />
              </div>
              <div className="space-y-1.5">
                <label htmlFor={`${ids.base}-end`} className={labelClass}>End date</label>
                <input id={`${ids.base}-end`} type="date" value={formData.endDate} readOnly aria-readonly="true" tabIndex={-1}
                  title="Worked out from the start date and plan" className="input-field min-h-12 cursor-default bg-[rgb(var(--paper-lo))] [color-scheme:light]" />
              </div>
            </div>
          </div>
        </section>

        <div className="space-y-3">
          <span aria-hidden="true" className="band block h-1" />
          <button type="submit" disabled={isLoading} className="btn-primary min-h-14 w-full text-[16px]">
            {isLoading ? <><Loader2 className="animate-spin" size={18} aria-hidden="true" /> Sending…</> : 'Send my registration'}
          </button>
        </div>
      </form>

      {isLoading && (
        <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[rgb(var(--paper)/.92)]">
          <PageLoader message="Saving your registration…" />
        </div>
      )}
    </div>
  );
};

export default RegistrationForm;
