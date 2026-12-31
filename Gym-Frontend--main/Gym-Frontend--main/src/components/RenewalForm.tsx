import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { QrCode, Smartphone, CheckCircle2, Clock, XCircle, Tag } from 'lucide-react';
import toast from 'react-hot-toast';
import { API_BASE_URL } from '../config/urls';
import { addMonths } from 'date-fns';
import { getPlanPricing, getActiveOffers } from '../utils/apiClient';
import { findLiveOfferForPlan, applyOfferDiscount } from '../utils/offers';
import { toISTDateString, getPlanDays, getPlanMonths, getPlanLabel, comparePlanKeys, planEndDateString } from '../utils/helpers';
import { apiFetch } from '../utils/apiFetch';
import { useSEO } from '../hooks/useSEO';
import { useBrand } from '../hooks/useBrand';

interface RenewalFormData {
  plan: string;
  startDate: string;
  endDate: string;
  paymentMethod: 'cash' | 'online';
}

interface PlanOption {
  id: string;
  name: string;
  price: number;
  originalPrice?: number; // set when an offer discounts this plan
  offerName?: string;
  months: number;
}

// Intelligent helper to get months from plan ID


const RenewalForm: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const [userData, setUserData] = useState<any>(null);
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingPricing, setIsLoadingPricing] = useState(false);
  const [pricingError, setPricingError] = useState(false);
  const successTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const brand = useBrand();
  useSEO({ canonicalPath: '/renew-membership', title: `Renew membership | ${brand.name}`, description: 'Renew your gym membership.', noindex: true });

  // Don't navigate after the page has gone
  useEffect(() => () => {
    if (successTimerRef.current) clearTimeout(successTimerRef.current);
  }, []);
  const [formData, setFormData] = useState<RenewalFormData>({
    plan: '1month',
    startDate: toISTDateString(new Date()),
    endDate: toISTDateString(addMonths(new Date(), 1)),
    paymentMethod: 'online',
  });
  const [paymentData, setPaymentData] = useState<any>(null);
  const [showPaymentQR, setShowPaymentQR] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState<string>('created');
  const [timeRemaining, setTimeRemaining] = useState<number>(0);
  const [isPolling, setIsPolling] = useState(false);
  // The QR's countdown ran out locally. Kept separate from paymentStatus (the SERVER state)
  // so polling continues and a late bank confirmation is still picked up.
  const [qrExpired, setQrExpired] = useState(false);
  // How long after expiresAt we keep checking for a late confirmation (matches restore window)
  const LATE_CONFIRM_GRACE_MS = 30 * 60 * 1000;

  // Submitting consumes the renewal link's single-use nonce, so after that the token can no
  // longer be verified. Keep the pending payment in localStorage (per link) so a refresh or
  // returning from the UPI app restores the payment screen instead of 401 → redirect to '/'.
  const pendingKey = `renewal_pending_${token}`;
  // Read once (useState initializer), not on every render
  const [restoredPending] = useState(() => {
    try {
      const raw = token ? localStorage.getItem(pendingKey) : null;
      if (!raw) return null;
      const saved = JSON.parse(raw);
      // Drop it once the order has expired (plus a little grace for a late confirmation)
      const expiresAt = saved?.paymentData?.expiresAt ? new Date(saved.paymentData.expiresAt).getTime() : 0;
      if (!saved?.paymentData?.orderId || !saved.userData || Date.now() > expiresAt + 30 * 60 * 1000) {
        localStorage.removeItem(pendingKey);
        return null;
      }
      return saved as { userData: any; formData: RenewalFormData; paymentData: any };
    } catch { return null; }
  });
  const savePending = (pd: any) => {
    try {
      localStorage.setItem(pendingKey, JSON.stringify({ userData, formData, paymentData: pd }));
    } catch { /* storage unavailable: flow still works without refresh-survival */ }
  };
  const clearPending = () => { try { localStorage.removeItem(pendingKey); } catch { /* ignore */ } };

  // Restore once on mount
  useEffect(() => {
    if (!restoredPending) return;
    setUserData(restoredPending.userData);
    setFormData(restoredPending.formData);
    setPaymentData(restoredPending.paymentData);
    setPaymentStatus('created'); // real state comes from the immediate first poll below
    setShowPaymentQR(true);
    const expiresAt = new Date(restoredPending.paymentData.expiresAt).getTime();
    setTimeRemaining(Math.max(0, Math.floor((expiresAt - Date.now()) / 1000)));
    setQrExpired(Date.now() >= expiresAt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fetch live plan pricing directly from Settings
  const fetchPricing = useCallback(async () => {
      try {
        setIsLoadingPricing(true);
        setPricingError(false);
        // Offers are optional: a failure there must not hide the plans
        const [pricing, offers] = await Promise.all([
          getPlanPricing(),
          getActiveOffers().catch(() => [])
        ]);

        if (pricing && Object.keys(pricing).length > 0) {
          const dynamicPlans: PlanOption[] = Object.keys(pricing).map((key) => {
            const base = Number(pricing[key]);
            // Same rules the server uses to price the renewal (calculateDiscountedPrice)
            const offer = findLiveOfferForPlan(offers, key);
            const price = offer ? applyOfferDiscount(base, offer) : base;
            return {
              id: key,
              name: getPlanLabel(key),
              price,
              originalPrice: offer && price !== base ? base : undefined,
              offerName: offer?.name,
              months: getPlanMonths(key) ?? 0
            };
          });

          // Sort standard plans nicely
          dynamicPlans.sort((a, b) => comparePlanKeys(a.id, b.id));
          
          setPlans(dynamicPlans);
          // Don't overwrite the plan restored with a pending payment
          if (dynamicPlans.length > 0 && !restoredPending) {
            // Start on one month (a day pass must never be the silent default for a renewal)
            const firstPlan = dynamicPlans.find((p) => p.id === '1month')
              ?? dynamicPlans.find((p) => getPlanDays(p.id) === null)
              ?? dynamicPlans[0];
            setFormData(prev => ({
              ...prev,
              plan: firstPlan.id,
              endDate: planEndDateString(prev.startDate, firstPlan.id) || prev.endDate
            }));
          }
        } else {
          setPricingError(true);
        }
      } catch (error: any) {
        console.error('Error fetching plan pricing:', error);
        setPricingError(true);
      } finally {
        setIsLoadingPricing(false);
      }
    // restoredPending is read once on mount and never changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    fetchPricing();
  }, [fetchPricing]);

  useEffect(() => {
    // A restored pending payment means the nonce is already used: verifying would 401
    if (restoredPending) return;
    const verifyToken = async () => {
      try {
        if (!token) {
          throw new Error('No renewal token provided');
        }

        const response = await apiFetch(`${API_BASE_URL}/api/users/verify-renewal-token/${token}`, {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json'
          },
          credentials: 'include'
        });

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(errorData.message || 'This renewal link is invalid or has expired.');
        }

        const data = await response.json().catch(() => ({}));
        if (!data.user) {
          throw new Error('User data not found');
        }

        setUserData(data.user);
      } catch (error: any) {
        console.error('Token verification error:', error);
        toast.error(error.message || 'Failed to verify renewal token');
        navigate('/');
      }
    };

    verifyToken();
  }, [token, navigate]);

  const handlePlanChange = (planId: string) => {
    const selectedPlan = plans.find(p => p.id === planId);
    if (selectedPlan) {
      const start = toISTDateString(new Date());
      setFormData({
        ...formData,
        plan: planId,
        startDate: start,
        endDate: planEndDateString(start, planId) || formData.endDate,
      });
      // Clear payment data when plan changes
      setPaymentData(null);
    }
  };

  const handlePaymentMethodChange = (method: 'cash' | 'online') => {
    setFormData({ ...formData, paymentMethod: method });
  };

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const formatPrice = (amount: number) => {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0
    }).format(amount);
  };

  const handleOpenUPI = () => {
    if (paymentData?.upiIntent) {
      const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

      if (isMobile) {
        try {
          window.location.href = paymentData.upiIntent;
          setTimeout(() => {
            toast('If UPI app didn\'t open, please scan the QR code instead', {
              duration: 3000
            });
          }, 1000);
        } catch (error) {
          toast.error('Failed to open UPI app. Please scan the QR code instead.');
        }
      } else {
        toast('Please use a mobile device or scan the QR code with your UPI app', {
          duration: 4000
        });
        try {
          window.location.href = paymentData.upiIntent;
        } catch (error) {
          console.error('Error opening UPI link:', error);
        }
      }
    } else {
      toast.error('Payment link not available');
    }
  };

  // Poll payment status for online payments
  useEffect(() => {
    if (!paymentData?.orderId || paymentStatus !== 'created' || !showPaymentQR) {
      return;
    }

    const expiresAtMs = paymentData.expiresAt ? new Date(paymentData.expiresAt).getTime() : 0;
    let stopped = false;

    const checkStatus = async () => {
      if (stopped) return;
      // Past the late-confirmation window: stop asking (the order is really dead now)
      if (expiresAtMs && Date.now() > expiresAtMs + LATE_CONFIRM_GRACE_MS) {
        stopped = true;
        clearInterval(pollInterval);
        clearPending();
        setPaymentStatus('expired');
        return;
      }
      try {
        setIsPolling(true);
        const response = await apiFetch(`${API_BASE_URL}/api/payments/status/${paymentData.orderId}`);
        const data = await response.json();

        if (data.status === 'success' && data.data) {
          const newStatus = data.data.state;
          setPaymentStatus(newStatus);

          if (newStatus === 'paid') {
            clearInterval(pollInterval);
            clearPending();
            toast.success('Payment confirmed!');
            if (successTimerRef.current) clearTimeout(successTimerRef.current);
            successTimerRef.current = setTimeout(() => {
              navigate('/renewal-thank-you');
            }, 2000);
          } else if (newStatus === 'failed' || newStatus === 'expired' || newStatus === 'cancelled') {
            clearInterval(pollInterval);
            clearPending();
            toast.error(newStatus === 'cancelled' ? 'This payment order was cancelled' : 'Payment failed or expired');
          }
        }
      } catch (error) {
        console.error('Error polling payment status:', error);
      } finally {
        setIsPolling(false);
      }
    };

    const pollInterval = setInterval(checkStatus, 5000);
    checkStatus(); // check right away (a restored order may already be paid)

    return () => { stopped = true; clearInterval(pollInterval); };
  }, [paymentData?.orderId, paymentStatus, showPaymentQR, navigate]);

  // Countdown timer
  useEffect(() => {
    // (The old `timeRemaining <= 0` guard read the initial 0 after a fresh submit, so the
    // countdown never started.) Count from expiresAt each tick so it can't drift.
    if (!paymentData?.expiresAt || paymentStatus !== 'created' || !showPaymentQR) return;
    setQrExpired(false);

    const expiresAt = new Date(paymentData.expiresAt).getTime();
    const tick = () => {
      const remaining = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
      setTimeRemaining(remaining);
      // Only the QR is expired locally; keep polling for a late confirmation
      setQrExpired(remaining <= 0);
      return remaining;
    };
    if (tick() <= 0) return;

    const timer = setInterval(() => { if (tick() <= 0) clearInterval(timer); }, 1000);

    return () => clearInterval(timer);
  }, [paymentData?.expiresAt, paymentStatus, showPaymentQR]);

  // A payment was started and its window was closed: send them back to it, never a second order
  const paymentInProgress = !showPaymentQR && !!paymentData?.orderId && paymentStatus === 'created';
  const noPlans = plans.length === 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (paymentInProgress) {
      setShowPaymentQR(true);
      return;
    }
    if (isLoading || isLoadingPricing) return; // a double tap must not send two renewals
    if (noPlans) {
      toast.error('Plans are not loaded yet. Tap Retry.');
      return;
    }
    if (!plans.some((p) => p.id === formData.plan)) {
      toast.error('Please choose a plan.');
      document.querySelector<HTMLButtonElement>('[aria-labelledby="renewal-plan-label"] button')?.focus();
      return;
    }
    setIsLoading(true);

    try {
      const requestBody: any = { ...formData };

      const response = await apiFetch(`${API_BASE_URL}/api/users/renew-membership/${token}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        // e.g. 502 "Could not set up online payment" — the link stays valid for a retry
        throw new Error(data.message || 'Failed to process renewal request');
      }

      // If online payment, fetch payment details and show QR code
      if (formData.paymentMethod === 'online' && data.paymentData) {
        setPaymentData(data.paymentData);
        savePending(data.paymentData);
        setShowPaymentQR(true);
        setPaymentStatus('created');
        const expiresAt = new Date(data.paymentData.expiresAt).getTime();
        const now = Date.now();
        setTimeRemaining(Math.max(0, Math.floor((expiresAt - now) / 1000)));
        toast.success('Renewal request submitted! Please complete the payment.');
      } else if (formData.paymentMethod === 'cash') {
        toast.success('Renewal request submitted successfully!');
        navigate('/renewal-thank-you');
      } else {
        // If online but no payment data, try to fetch it
        if (data.orderId) {
          const paymentResponse = await apiFetch(`${API_BASE_URL}/api/payments/details/${data.orderId}`);
          const paymentData = await paymentResponse.json();
          if (paymentData.status === 'success') {
            setPaymentData(paymentData.data);
            savePending(paymentData.data);
            setShowPaymentQR(true);
            setPaymentStatus('created');
            const expiresAt = new Date(paymentData.data.expiresAt).getTime();
            const now = Date.now();
            setTimeRemaining(Math.max(0, Math.floor((expiresAt - now) / 1000)));
            toast.success('Renewal request submitted! Please complete the payment.');
          }
        }
      }
    } catch (error: any) {
      toast.error(error.message);
    } finally {
      setIsLoading(false);
    }
  };

  if (!userData) {
    return (
      <div className="site-card mx-auto max-w-lg space-y-3 p-6 sm:p-8" role="status" aria-label="Loading your profile">
        <div className="skeleton h-7 w-48" />
        <div className="skeleton h-4 w-36" />
        <div className="grid grid-cols-2 gap-3 pt-4"><div className="skeleton h-20" /><div className="skeleton h-20" /></div>
        <div className="skeleton mt-4 h-12 w-full" />
      </div>
    );
  }

  const picked = plans.find((p) => p.id === formData.plan);
  const monthly = plans.find((p) => p.months === 1 && getPlanDays(p.id) === null);

  return (
    <div className="text-slate-900">
      <div className="site-card enter mx-auto max-w-lg p-6 sm:p-8">
        <div className="border-b border-slate-200 pb-5">
          <h1 className="text-[26px] font-bold tracking-[-0.02em]">Renew your plan</h1>
          <p className="mt-1 text-[15px] text-slate-600">Welcome back, {userData.name}</p>
        </div>

        <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-6">
          <div>
            <p id="renewal-plan-label" className="site-label">Select renewal plan</p>
            {isLoadingPricing ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" role="status" aria-label="Loading plans">
                {[0, 1].map((n) => <div key={n} className="rounded-[12px] border border-slate-200 p-4"><div className="skeleton h-4 w-20" /><div className="skeleton mt-3 h-7 w-24" /></div>)}
              </div>
            ) : noPlans ? (
              <div role="alert" className="site-note site-note-bad items-center justify-between">
                <p>{pricingError ? "Couldn't load the plans." : 'No plans are available right now.'}</p>
                <button type="button" onClick={fetchPricing} className="site-btn site-btn-line site-btn-sm shrink-0">
                  Retry
                </button>
              </div>
            ) : (
              <div role="group" aria-labelledby="renewal-plan-label" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {plans.map((plan) => {
                  const perMonth = plan.months > 1 && getPlanDays(plan.id) === null ? Math.round(plan.price / plan.months) : null;
                  const save = monthly && perMonth ? monthly.price * plan.months - plan.price : 0;
                  return (
                    <button
                      type="button"
                      key={plan.id}
                      aria-pressed={formData.plan === plan.id}
                      disabled={paymentInProgress}
                      onClick={() => handlePlanChange(plan.id)}
                      className="site-pick"
                    >
                      <span aria-hidden="true" className="site-pick-dot">{formData.plan === plan.id && <CheckCircle2 className="h-3.5 w-3.5" />}</span>
                      <span className="pr-7 text-[15px] font-semibold">{plan.name}</span>
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-numeral text-[24px] leading-tight">₹{plan.price.toLocaleString('en-IN')}</span>
                        {plan.originalPrice !== undefined && (
                          <span className="text-[13px] tabular-nums text-slate-400 line-through">₹{plan.originalPrice.toLocaleString('en-IN')}</span>
                        )}
                      </span>
                      {perMonth && <span className="text-[13px] tabular-nums text-slate-500">₹{perMonth.toLocaleString('en-IN')} a month</span>}
                      {(save > 0 || plan.offerName) && (
                        <span className="mt-1 flex flex-wrap gap-1.5">
                          {save > 0 && <span className="site-save">Save ₹{Math.round(save).toLocaleString('en-IN')}</span>}
                          {plan.offerName && <span className="chip chip-brand"><Tag className="h-3 w-3" aria-hidden="true" />{plan.offerName}</span>}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <p className="site-label">Select payment method</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" aria-pressed={formData.paymentMethod === 'online'} disabled={paymentInProgress}
                onClick={() => handlePaymentMethodChange('online')} className="site-choice">
                <Smartphone size={17} aria-hidden="true" />
                <span>Pay by UPI</span>
              </button>
              <button type="button" aria-pressed={formData.paymentMethod === 'cash'} disabled={paymentInProgress}
                onClick={() => handlePaymentMethodChange('cash')} className="site-choice">
                <span aria-hidden="true">₹</span>
                <span>Cash at desk</span>
              </button>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-5">
            {picked && !paymentInProgress && (
              <p className="mb-3 flex justify-between text-[14.5px]"><span className="text-slate-500">To pay</span><span className="font-semibold tabular-nums">₹{picked.price.toLocaleString('en-IN')}</span></p>
            )}
            {paymentInProgress && (
              <p className="site-note site-note-info mb-3">Your payment is still open. Finish it to complete the renewal.</p>
            )}
            <button
              type="submit"
              disabled={isLoading || isLoadingPricing || (noPlans && !paymentInProgress)}
              aria-label={isLoading ? 'Submit renewal request' : undefined}
              className="site-btn site-btn-primary w-full"
            >
              {isLoading ? (
                <><span className="btn-spinner" aria-hidden="true" />Sending…</>
              ) : paymentInProgress ? (
                'Return to payment'
              ) : (
                'Submit Renewal Request'
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Payment QR Code Modal */}
      {showPaymentQR && paymentData && formData.paymentMethod === 'online' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="renewal-payment-title"
          className="modal-backdrop fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && (paymentStatus !== 'created' || qrExpired)) {
              setShowPaymentQR(false);
            }
          }}
        >
          <div
            className="modal-card enter max-h-[92vh] w-full max-w-lg overflow-y-auto text-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 sm:p-7">
              <div className="flex justify-between items-center mb-6">
                <h3 id="renewal-payment-title" className="text-[22px] font-bold tracking-[-0.02em]">
                  Complete your payment
                </h3>
                {paymentStatus === 'created' && !qrExpired ? (
                  <button
                    type="button"
                    onClick={() => {
                      // Keep the pending order saved: they can come back to it (or reload this link)
                      setShowPaymentQR(false);
                      toast('Payment not finished. Tap Return to payment to finish it.', { duration: 5000 });
                    }}
                    className="grid h-11 w-11 place-items-center rounded-[10px] text-2xl leading-none text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    aria-label="Close"
                  >
                    ×
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      clearPending();
                      setShowPaymentQR(false);
                      if (paymentStatus === 'paid') {
                        navigate('/renewal-thank-you');
                      } else {
                        toast.error('Payment not completed. Your renewal request is saved — please pay at the gym desk.', { duration: 6000 });
                        navigate('/');
                      }
                    }}
                    className="grid h-11 w-11 place-items-center rounded-[10px] text-2xl leading-none text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    aria-label="Close"
                  >
                    ×
                  </button>
                )}
              </div>

              {/* Payment Status */}
              <div className="mb-6">
                {paymentStatus === 'paid' && (
                  <div className="site-note site-note-ok">
                    <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                    <div>
                      <p className="font-semibold">Payment Confirmed!</p>
                      <p className="text-xs text-slate-700">Redirecting to confirmation page...</p>
                    </div>
                  </div>
                )}
                {paymentStatus === 'failed' && (
                  <div className="site-note site-note-bad">
                    <XCircle className="h-5 w-5" aria-hidden="true" />
                    <div>
                      <p className="font-semibold">Payment Failed</p>
                      <p className="text-xs text-slate-700">Please try again or contact support</p>
                    </div>
                  </div>
                )}
                {(paymentStatus === 'expired' || paymentStatus === 'cancelled' || (paymentStatus === 'created' && qrExpired)) && (
                  <div className="site-note site-note-warn">
                    <Clock className="h-5 w-5" aria-hidden="true" />
                    <div>
                      <p className="font-semibold">Payment Expired</p>
                      <p className="text-xs text-slate-700">
                        {paymentStatus === 'created'
                          ? 'This QR has expired. If you already paid, keep this page open — we are still checking.'
                          : 'Your renewal request is saved. Please pay at the gym desk or request a new renewal link.'}
                      </p>
                    </div>
                  </div>
                )}
                {paymentStatus === 'created' && !qrExpired && (
                  <div className="site-note site-note-info">
                    <Clock className="h-5 w-5" aria-hidden="true" />
                    <div className="flex-1">
                      <p className="font-semibold">Waiting for Payment</p>
                      <p className="text-xs text-slate-700">
                        Time remaining: <span className="font-bold tabular-nums">{formatTime(timeRemaining)}</span>
                      </p>
                    </div>
                    {isPolling && <span className="btn-spinner mt-1 !h-3.5 !w-3.5" aria-label="Checking" />}
                  </div>
                )}
              </div>

              {/* Payment Amount */}
              <div className="mb-5 rounded-[14px] border border-slate-200 bg-slate-50 p-5 text-center">
                <p className="text-[13px] font-semibold text-slate-500">Amount to Pay</p>
                <p className="font-numeral mt-1 text-[40px] leading-none">{formatPrice(paymentData.amount)}</p>
                <p className="mt-2 break-all text-[12.5px] tabular-nums text-slate-500">Order ID: {paymentData.orderId}</p>
              </div>

              {/* QR Code */}
              {paymentStatus === 'created' && !qrExpired && paymentData.qrImage && formData.paymentMethod === 'online' && (
                <div className="mb-6">
                  <div className="flex flex-col items-center rounded-[14px] border border-slate-200 bg-white p-5">
                    <div className="flex items-center gap-2 mb-4">
                      <QrCode className="h-5 w-5 text-slate-500" aria-hidden="true" />
                      <p className="text-sm font-bold text-slate-900">Scan QR Code to Pay</p>
                    </div>
                    <div className="rounded-[12px] border border-slate-200 bg-white p-3">
                      <img
                        src={paymentData.qrImage}
                        alt="Payment QR Code"
                        width={256} height={256} className="mx-auto h-60 w-60 sm:h-64 sm:w-64"
                      />
                    </div>
                    <p className="text-xs text-slate-600 mt-4 text-center">
                      Scan with any UPI app (GPay, PhonePe, Paytm) to pay automatically
                    </p>
                    {(() => {
                      const pa = paymentData?.upiIntent ? new URLSearchParams(paymentData.upiIntent.split('?')[1] || '').get('pa') : null;
                      return pa ? (
                        <p className="mt-2 text-center text-[13.5px] font-semibold tabular-nums text-slate-700">UPI ID: {pa}</p>
                      ) : null;
                    })()}
                  </div>
                </div>
              )}

              {/* UPI Intent Button */}
              {formData.paymentMethod === 'online' && (
                <div className="mb-6">
                  <button
                    onClick={handleOpenUPI}
                    disabled={paymentStatus !== 'created'}
                    className="site-btn site-btn-primary w-full"
                  >
                    <Smartphone className="w-5 h-5" />
                    Open in UPI App (GPay / PhonePe / Paytm)
                  </button>
                </div>
              )}

              {/* Instructions */}
              {formData.paymentMethod === 'online' && (
                <div className="mb-1 rounded-[14px] border border-slate-200 p-5">
                  <h4 className="font-bold text-slate-900 text-sm mb-3">Payment Instructions</h4>
                  <ol className="list-decimal list-inside space-y-1.5 text-xs sm:text-sm text-slate-600 leading-relaxed">
                    <li><strong className="text-slate-800">Scan QR Code:</strong> Scan with any UPI app to autofill amount and order details.</li>
                    <li><strong className="text-slate-800">Or Open App:</strong> Tap Open in UPI App above directly from mobile.</li>
                    <li>Verify amount and payee name before confirming UPI PIN.</li>
                    <li>Once completed, admin verifies payment and extends your validity.</li>
                    <li>Confirmation receipt will be emailed once approved.</li>
                  </ol>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default RenewalForm; 