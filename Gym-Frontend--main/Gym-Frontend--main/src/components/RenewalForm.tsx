import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Loader2, QrCode, Smartphone, CheckCircle2, Clock, XCircle, Tag } from 'lucide-react';
import toast from 'react-hot-toast';
import { API_BASE_URL } from '../config/urls';
import { addMonths } from 'date-fns';
import { getPlanPricing, getActiveOffers } from '../utils/apiClient';
import { findLiveOfferForPlan, applyOfferDiscount } from '../utils/offers';
import PageLoader from './PageLoader';
import { toISTDateString, getPlanDays, getPlanMonths, getPlanLabel, comparePlanKeys, planEndDateString } from '../utils/helpers';
import { apiFetch } from '../utils/apiFetch';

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
  useEffect(() => {
    const fetchPricing = async () => {
      try {
        setIsLoadingPricing(true);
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
        }
      } catch (error: any) {
        console.error('Error fetching plan pricing:', error);
        toast.error('Failed to load live plan pricing.');
      } finally {
        setIsLoadingPricing(false);
      }
    };

    fetchPricing();
  }, []);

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
          const errorData = await response.json();
          throw new Error(errorData.message || 'Invalid or expired renewal token');
        }

        const data = await response.json();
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
            setTimeout(() => {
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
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
      <div className="min-h-screen flex items-center justify-center">
        <PageLoader message="Loading your profile..." />
      </div>
    );
  }

  return (
    <div className="min-h-screen py-10 px-4 sm:px-6 text-slate-900">
      <div className="max-w-lg mx-auto rounded-xl bg-white border border-slate-200 overflow-hidden">
        <div className="px-6 py-8 sm:p-8">
          <div className="text-center pb-6 border-b border-slate-200">
            <p className="text-[11px] font-semibold text-brand-400 mb-2">
              Membership Renewal
            </p>
            <h2 className="font-display text-3xl sm:text-4xl font-medium tracking-[-0.03em] text-slate-900 ">
              Renew Your Plan
            </h2>
            <p className="text-slate-600 text-sm mt-1">Welcome back, {userData.name}</p>
          </div>

          <form onSubmit={handleSubmit} className="mt-7 space-y-6">
            <div className="space-y-5">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-2.5">Select Renewal Plan</label>
                {isLoadingPricing ? (
                  <PageLoader message="Loading plans..." />
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {plans.map((plan) => (
                      <div
                        key={plan.id}
                        onClick={() => handlePlanChange(plan.id)}
                        className={`relative rounded-xl border p-4 cursor-pointer transition-colors ${formData.plan === plan.id
                          ? 'border-brand-500 bg-slate-50'
                          : 'border-slate-200 hover:border-slate-400 bg-white'
                          }`}
                      >
                        <div className="flex justify-between items-center gap-2">
                          <div>
                            <h3 className="text-sm font-bold text-slate-900">{plan.name}</h3>
                            <p className="font-display text-2xl font-medium text-brand-400 mt-0.5 tabular-nums ">
                              ₹{plan.price.toLocaleString('en-IN')}
                              {plan.originalPrice !== undefined && (
                                <span className="ml-2 text-xs font-sans font-semibold text-slate-500 line-through">₹{plan.originalPrice.toLocaleString('en-IN')}</span>
                              )}
                            </p>
                            {plan.offerName && (
                              <p className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-400 mt-0.5">
                                <Tag className="w-3 h-3" />
                                <span>{plan.offerName}</span>
                              </p>
                            )}
                          </div>
                          {formData.plan === plan.id && (
                            <div className="h-6 w-6 rounded-full bg-brand-500 text-brand-contrast flex items-center justify-center shrink-0">
                              <CheckCircle2 className="h-4 w-4" />
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-2.5">Select Payment Method</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => handlePaymentMethodChange('online')}
                    className={`p-3.5 rounded-xl border flex flex-col items-center gap-1.5 transition-colors text-xs font-bold ${formData.paymentMethod === 'online'
                      ? 'bg-brand-500/10 border-brand-500 text-brand-400'
                      : 'bg-white border-slate-200 text-slate-600 hover:border-slate-400 hover:text-slate-900'
                      }`}
                  >
                    <Smartphone size={18} />
                    <span>Online UPI / QR</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePaymentMethodChange('cash')}
                    className={`p-3.5 rounded-xl border flex flex-col items-center gap-1.5 transition-colors text-xs font-bold ${formData.paymentMethod === 'cash'
                      ? 'bg-brand-500/10 border-brand-500 text-brand-400'
                      : 'bg-white border-slate-200 text-slate-600 hover:border-slate-400 hover:text-slate-900'
                      }`}
                  >
                    <span className="text-lg font-serif font-bold leading-none">₹</span>
                    <span>Cash at Gym Desk</span>
                  </button>
                </div>
              </div>
            </div>

            <div>
              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-3.5 px-4 rounded-lg bg-brand-500 hover:bg-brand-hover text-brand-contrast font-bold text-sm flex justify-center items-center transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isLoading ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  'Submit Renewal Request'
                )}
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Payment QR Code Modal */}
      {showPaymentQR && paymentData && formData.paymentMethod === 'online' && (
        <div
          className="fixed inset-0 bg-ink/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto animate-fadeIn"
          onClick={(e) => {
            if (e.target === e.currentTarget && (paymentStatus !== 'created' || qrExpired)) {
              setShowPaymentQR(false);
            }
          }}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto custom-scrollbar text-slate-900 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-6 md:p-8">
              <div className="flex justify-between items-center mb-6">
                <h3 className="font-display text-2xl sm:text-3xl font-medium tracking-[-0.03em] text-slate-900 ">
                  Complete Your <span className="text-brand-500">Payment</span>
                </h3>
                {(paymentStatus !== 'created' || qrExpired) && (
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
                    className="text-slate-600 hover:text-slate-900 text-2xl font-bold leading-none w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 transition-colors"
                    aria-label="Close"
                  >
                    ×
                  </button>
                )}
              </div>

              {/* Payment Status */}
              <div className="mb-6">
                {paymentStatus === 'paid' && (
                  <div className="bg-emerald-500/10 border border-emerald-500/25 rounded-lg p-4 flex items-center gap-3">
                    <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0" />
                    <div>
                      <p className="font-semibold text-emerald-300">Payment Confirmed!</p>
                      <p className="text-xs text-slate-700">Redirecting to confirmation page...</p>
                    </div>
                  </div>
                )}
                {paymentStatus === 'failed' && (
                  <div className="bg-rose-500/10 border border-rose-500/25 rounded-lg p-4 flex items-center gap-3">
                    <XCircle className="w-6 h-6 text-rose-400 shrink-0" />
                    <div>
                      <p className="font-semibold text-rose-300">Payment Failed</p>
                      <p className="text-xs text-slate-700">Please try again or contact support</p>
                    </div>
                  </div>
                )}
                {(paymentStatus === 'expired' || paymentStatus === 'cancelled' || (paymentStatus === 'created' && qrExpired)) && (
                  <div className="bg-amber-500/10 border border-amber-500/25 rounded-lg p-4 flex items-center gap-3">
                    <Clock className="w-6 h-6 text-amber-400 shrink-0" />
                    <div>
                      <p className="font-semibold text-amber-300">Payment Expired</p>
                      <p className="text-xs text-slate-700">
                        {paymentStatus === 'created'
                          ? 'This QR has expired. If you already paid, keep this page open — we are still checking.'
                          : 'Your renewal request is saved. Please pay at the gym desk or request a new renewal link.'}
                      </p>
                    </div>
                  </div>
                )}
                {paymentStatus === 'created' && !qrExpired && (
                  <div className="bg-sky-500/10 border border-sky-500/25 rounded-lg p-4 flex items-center gap-3">
                    <Clock className="w-5 h-5 text-sky-400 shrink-0" />
                    <div className="flex-1">
                      <p className="font-semibold text-sky-300 text-sm">Waiting for Payment</p>
                      <p className="text-xs text-slate-700">
                        Time remaining: <span className="font-bold tabular-nums">{formatTime(timeRemaining)}</span>
                      </p>
                    </div>
                    {isPolling && <Loader2 className="w-4 h-4 animate-spin text-sky-400" />}
                  </div>
                )}
              </div>

              {/* Payment Amount */}
              <div className="bg-brand-500 rounded-xl p-6 mb-6 text-center text-brand-contrast">
                <p className="text-brand-contrast/80 text-xs font-bold mb-1">Amount to Pay</p>
                <p className="font-display text-5xl font-medium text-brand-contrast tabular-nums ">{formatPrice(paymentData.amount)}</p>
                <p className="text-brand-contrast/80 text-xs font-mono mt-2">Order ID: {paymentData.orderId}</p>
              </div>

              {/* QR Code */}
              {paymentStatus === 'created' && !qrExpired && paymentData.qrImage && formData.paymentMethod === 'online' && (
                <div className="mb-6">
                  <div className="bg-white rounded-xl p-6 sm:p-8 flex flex-col items-center border border-slate-200">
                    <div className="flex items-center gap-2 mb-4">
                      <QrCode className="w-5 h-5 text-brand-400" />
                      <p className="text-sm font-bold text-slate-900">Scan QR Code to Pay</p>
                    </div>
                    <div className="bg-white p-5 rounded-xl border-4 border-brand-500">
                      <img
                        src={paymentData.qrImage}
                        alt="Payment QR Code"
                        className="w-64 h-64 sm:w-72 sm:h-72 mx-auto"
                      />
                    </div>
                    <p className="text-xs text-slate-600 mt-4 text-center">
                      Scan with any UPI app (GPay, PhonePe, Paytm) to pay automatically
                    </p>
                    {(() => {
                      const pa = paymentData?.upiIntent ? new URLSearchParams(paymentData.upiIntent.split('?')[1] || '').get('pa') : null;
                      return pa ? (
                        <p className="text-xs text-brand-400 mt-2 text-center font-mono font-semibold">UPI ID: {pa}</p>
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
                    className={`w-full flex items-center justify-center gap-2.5 px-6 py-4 rounded-lg font-bold text-sm transition-colors ${paymentStatus === 'created'
                      ? 'bg-brand-500 text-brand-contrast hover:bg-brand-hover'
                      : 'bg-slate-100 text-slate-500 cursor-not-allowed'
                      }`}
                  >
                    <Smartphone className="w-5 h-5" />
                    Open in UPI App (GPay / PhonePe / Paytm)
                  </button>
                </div>
              )}

              {/* Instructions */}
              {formData.paymentMethod === 'online' && (
                <div className="bg-white rounded-xl border border-slate-200 p-5 mb-2">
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