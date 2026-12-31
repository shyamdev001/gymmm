import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { CheckCircle2, XCircle, Clock, QrCode, Smartphone } from 'lucide-react';
import toast from 'react-hot-toast';
import { API_BASE_URL } from '../config/urls';
import { apiFetch } from '../utils/apiFetch';
import { useSEO } from '../hooks/useSEO';
import { useBrand } from '../hooks/useBrand';

interface PaymentData {
  orderId: string;
  paymentId: string;
  upiIntent: string;
  qrImage: string;
  amount: number;
  currency: string;
  expiresAt: string;
  status: string;
  kind?: PaymentKind;
}

type PaymentKind = 'membership' | 'renewal' | 'store';

// Payee UPI ID straight from the server-built intent (never hardcoded in the client)
const payeeFromIntent = (intent?: string): string | null => {
  if (!intent) return null;
  try {
    const q = intent.split('?')[1] || '';
    return new URLSearchParams(q).get('pa');
  } catch {
    return null;
  }
};

const readStoredPayment = (orderId: string): PaymentData | null => {
  try {
    const raw = localStorage.getItem(`payment_${orderId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && parsed.orderId === orderId ? parsed : null;
  } catch {
    // Corrupt entry: drop it and fall back to the server
    try { localStorage.removeItem(`payment_${orderId}`); } catch { /* ignore */ }
    return null;
  }
};

const SUCCESS_ROUTE: Record<PaymentKind, string> = {
  membership: '/thank-you',
  renewal: '/renewal-thank-you',
  store: '/store'
};

const PaymentDetails: React.FC = () => {
  const { orderId } = useParams<{ orderId: string }>();
  const navigate = useNavigate();
  // The store checkout says whether the customer gave an email for the receipt
  const emailReceipt = Boolean((useLocation().state as { emailReceipt?: boolean } | null)?.emailReceipt);
  const [paymentData, setPaymentData] = useState<PaymentData | null>(null);
  const [paymentStatus, setPaymentStatus] = useState<string>('created');
  const [isLoading, setIsLoading] = useState(true);
  const [isPolling, setIsPolling] = useState(false);
  const [timeRemaining, setTimeRemaining] = useState<number>(0);
  const [expiresAtMs, setExpiresAtMs] = useState<number>(0);
  const [kind, setKind] = useState<PaymentKind>('membership');
  const successTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const brand = useBrand();
  useSEO({ canonicalPath: '/payment', title: `Payment | ${brand.name}`, description: 'Complete your payment.', noindex: true });

  // Don't navigate after the page has gone
  useEffect(() => () => {
    if (successTimerRef.current) clearTimeout(successTimerRef.current);
  }, []);
  // Opened from the member app's in-app renewal: always return there
  const fromMember = new URLSearchParams(window.location.search).get('from') === 'member';
  const home = fromMember ? '/member' : '/';

  const goToSuccess = (k: PaymentKind) => {
    if (k === 'store') toast.success('Payment received! Your order is confirmed.');
    if (fromMember) {
      toast.success('Payment received! Your membership has been renewed.');
      navigate('/member', { replace: true });
      return;
    }
    navigate(SUCCESS_ROUTE[k] || '/thank-you', { state: { submitted: true } });
  };

  // Fetch payment details
  useEffect(() => {
    const fetchPaymentDetails = async () => {
      if (!orderId) {
        toast.error('Invalid payment order ID');
        navigate(home);
        return;
      }

      try {
        // First, get payment status to check if it exists
        const statusResponse = await apiFetch(`${API_BASE_URL}/api/payments/status/${orderId}`);
        const statusData = await statusResponse.json();

        if (!statusResponse.ok || statusData.status === 'error') {
          toast.error('Payment not found');
          navigate(home);
          return;
        }

        const k: PaymentKind = statusData.data.kind || 'membership';
        setKind(k);

        // If payment is already paid, go to the right confirmation for this kind of order
        if (statusData.data.state === 'paid') {
          if (k !== 'store') toast.success('Payment already confirmed!');
          goToSuccess(k);
          return;
        }

        // Expiry is tracked as an absolute time, so background-tab throttling can't drift it
        const exp = statusData.data.expiresAt ? new Date(statusData.data.expiresAt).getTime() : Date.now() + 900 * 1000;
        setExpiresAtMs(exp);
        setTimeRemaining(Math.max(0, Math.floor((exp - Date.now()) / 1000)));
        setPaymentStatus(statusData.data.state);

        // Try to get payment details from localStorage first, then fetch from backend
        const storedPayment = readStoredPayment(orderId);
        if (storedPayment) {
          setPaymentData(storedPayment);
          setIsLoading(false);
        } else {
          // If not in localStorage, fetch from backend
          const detailsResponse = await apiFetch(`${API_BASE_URL}/api/payments/details/${orderId}`);
          const detailsData = await detailsResponse.json();

          if (!detailsResponse.ok || detailsData.status === 'error') {
            toast.error('Payment details not found.');
            navigate(home);
            return;
          }

          // Store in localStorage for future use
          localStorage.setItem(`payment_${orderId}`, JSON.stringify(detailsData.data));
          setPaymentData(detailsData.data);
          setIsLoading(false);
        }

        setIsLoading(false);
      } catch (error) {
        console.error('Error fetching payment details:', error);
        toast.error('Failed to load payment details');
        navigate(home);
      }
    };

    fetchPaymentDetails();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, navigate]);

  // Poll payment status
  useEffect(() => {
    // Keep polling while the server says 'created', even after the local countdown ends:
    // a late bank confirmation (or a manual admin approval) can still flip it to 'paid'.
    if (!orderId || paymentStatus !== 'created') {
      return;
    }

    const pollInterval = setInterval(async () => {
      try {
        setIsPolling(true);
        const response = await apiFetch(`${API_BASE_URL}/api/payments/status/${orderId}`);
        const data = await response.json();

        if (data.status === 'success' && data.data) {
          const newStatus = data.data.state;
          setPaymentStatus(newStatus);

          if (newStatus === 'paid') {
            clearInterval(pollInterval);
            if (kind !== 'store') toast.success('Payment confirmed!');
            if (successTimerRef.current) clearTimeout(successTimerRef.current);
            successTimerRef.current = setTimeout(() => goToSuccess(kind), 2000);
          } else if (newStatus === 'failed' || newStatus === 'expired' || newStatus === 'cancelled') {
            clearInterval(pollInterval);
            toast.error('Payment failed or expired');
          }
        }
      } catch (error) {
        console.error('Error polling payment status:', error);
      } finally {
        setIsPolling(false);
      }
    }, 5000); // Poll every 5 seconds

    return () => clearInterval(pollInterval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, paymentStatus, navigate, kind]);

  // Countdown, recomputed from the absolute expiry each tick (no drift in background tabs).
  // Reaching 0 only marks the QR as expired locally; paymentStatus stays the SERVER state.
  useEffect(() => {
    if (!expiresAtMs || paymentStatus !== 'created') return;
    const tick = () => {
      const remaining = Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000));
      setTimeRemaining(remaining);
      return remaining;
    };
    if (tick() <= 0) return;
    const timer = setInterval(() => { if (tick() <= 0) clearInterval(timer); }, 1000);
    const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [expiresAtMs, paymentStatus]);

  const qrExpired = paymentStatus === 'created' && expiresAtMs > 0 && timeRemaining <= 0;
  const isStore = kind === 'store';
  const payeeVpa = payeeFromIntent(paymentData?.upiIntent);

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
      // Check if we're on mobile device
      const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

      if (isMobile) {
        // On mobile, directly set location to trigger UPI app
        // This will show app selection dialog (GPay, PhonePe, Paytm, etc.)
        try {
          window.location.href = paymentData.upiIntent;

          // Show a message after a short delay in case app doesn't open
          setTimeout(() => {
            toast('If UPI app didn\'t open, please scan the QR code instead', {
              duration: 3000
            });
          }, 1000);
        } catch (error) {
          toast.error('Failed to open UPI app. Please scan the QR code instead.');
        }
      } else {
        // On desktop, show message to use mobile or scan QR code
        toast('Please use a mobile device or scan the QR code with your UPI app', {
          duration: 4000
        });

        // Still try to open, in case user has UPI app installed on desktop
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

  if (isLoading) {
    return (
      <div className="mx-auto grid max-w-3xl gap-5 md:grid-cols-2" role="status" aria-label="Loading payment details">
        <div className="site-card space-y-3 p-6"><div className="skeleton h-6 w-40" /><div className="skeleton h-12 w-32" /><div className="skeleton h-4 w-48" /><div className="skeleton mt-6 h-12 w-full" /></div>
        <div className="site-card grid place-items-center p-6"><div className="skeleton h-60 w-60" /></div>
      </div>
    );
  }

  if (!paymentData) {
    return (
      <div className="site-card mx-auto max-w-xl p-8 text-center text-slate-900">
        <span className="site-mark is-mute mx-auto"><XCircle size={24} aria-hidden="true" /></span>
        <h1 className="mt-4 text-[22px] font-semibold">Payment details not found</h1>
        <p className="mt-1.5 text-[15px] text-slate-600">This payment link may be old, or it was opened on another device.</p>
        <button type="button" onClick={() => navigate(home)} className="site-btn site-btn-primary mt-6">
          Go back
        </button>
      </div>
    );
  }

  const live = paymentStatus === 'created' && !qrExpired;

  return (
    <div className="mx-auto max-w-3xl text-slate-900">
      <h1 className="text-[26px] font-bold tracking-[-0.02em] sm:text-[30px]">Complete your payment</h1>
      <p className="mt-1 text-[15px] text-slate-500">Pay by UPI. This page updates by itself once the payment arrives.</p>

      <div className="mt-6 grid items-start gap-5 md:grid-cols-2">
        <div className="space-y-5">
          <div className="site-card p-6">
            <p className="text-[13px] font-semibold text-slate-500">Amount to pay</p>
            <p className="font-numeral mt-1 text-[44px] leading-none">{formatPrice(paymentData.amount)}</p>
            <p className="mt-3 break-all text-[13px] tabular-nums text-slate-500">Order ID: {paymentData.orderId}</p>

            {/* Payment Status */}
            <div className="mt-5" aria-live="polite">
              {paymentStatus === 'paid' && (
                <div className="site-note site-note-ok">
                  <CheckCircle2 size={20} aria-hidden="true" />
                  <div><b>Payment confirmed</b><span>Taking you to the confirmation page…</span></div>
                </div>
              )}
              {paymentStatus === 'failed' && (
                <div className="site-note site-note-bad">
                  <XCircle size={20} aria-hidden="true" />
                  <div><b>Payment failed</b><span>Please try again or ask the front desk.</span></div>
                </div>
              )}
              {(paymentStatus === 'expired' || paymentStatus === 'cancelled' || qrExpired) && (
                <div className="site-note site-note-warn">
                  <Clock size={20} aria-hidden="true" />
                  <div>
                    <b>Payment expired</b>
                    <span>
                      {qrExpired
                        ? 'This QR has expired. If you already paid, keep this page open — we are still checking.'
                        : isStore
                          ? 'Please place the order again or pay at the gym desk.'
                          : 'Please contact the gym desk to complete your payment.'}
                    </span>
                  </div>
                </div>
              )}
              {live && (
                <div className="site-note site-note-info">
                  <Clock size={20} aria-hidden="true" />
                  <div className="flex-1">
                    <b>Waiting for payment</b>
                    <span>Time remaining: <span className="font-semibold tabular-nums">{formatTime(timeRemaining)}</span></span>
                  </div>
                  {isPolling && <span className="btn-spinner mt-1 !h-3.5 !w-3.5" aria-label="Checking" />}
                </div>
              )}
            </div>

            {/* UPI Intent Button */}
            <button
              type="button"
              onClick={handleOpenUPI}
              disabled={!live}
              className="site-btn site-btn-primary mt-5 w-full"
            >
              <Smartphone size={18} aria-hidden="true" />
              Open in UPI App (GPay / PhonePe / Paytm)
            </button>
          </div>

          {/* Instructions */}
          <div className="site-card p-6">
            <h2 className="text-[16px] font-semibold">How to pay</h2>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-[14.5px] leading-relaxed text-slate-600 marker:text-slate-400">
              <li><strong className="font-semibold text-slate-800">Scan the QR code</strong> with any UPI app to fill in the amount and order details.</li>
              <li><strong className="font-semibold text-slate-800">Or open your UPI app</strong> with the button above, on this phone.</li>
              <li>Check the amount and payee name before entering your UPI PIN.</li>
              {isStore ? (
                <>
                  <li>Your order is confirmed once the gym receives the payment. This page updates when it does.</li>
                  {emailReceipt && <li>We will email a receipt to the address you gave.</li>}
                </>
              ) : (
                <>
                  <li>Your membership {kind === 'renewal' ? 'renewal ' : ''}activates upon confirmation.</li>
                  <li>Official receipt is emailed once approved by the gym team.</li>
                </>
              )}
            </ol>
          </div>
        </div>

        {/* QR Code */}
        <div className="site-card flex flex-col items-center p-6 text-center">
          {live && paymentData.qrImage ? (
            <>
              <h2 className="flex items-center gap-2 text-[16px] font-semibold"><QrCode size={18} aria-hidden="true" className="text-slate-500" />Scan QR Code to Pay</h2>
              <div className="mt-4 rounded-[14px] border border-slate-200 bg-white p-3">
                <img src={paymentData.qrImage} alt="Payment QR Code" width={288} height={288} className="mx-auto h-64 w-64 sm:h-72 sm:w-72" />
              </div>
              {payeeVpa && <p className="mt-3 text-[13.5px] font-semibold tabular-nums text-slate-700">UPI ID: {payeeVpa}</p>}
              <p className="mt-1.5 text-[13px] text-slate-500">Scan with any UPI app (GPay, PhonePe, Paytm) to pay automatically</p>
            </>
          ) : (
            <div className="empty !py-10">
              <span className="empty-icon"><QrCode size={20} aria-hidden="true" /></span>
              <b>{paymentStatus === 'paid' ? 'Paid' : 'QR code not available'}</b>
              <p className="text-[14px]">{paymentStatus === 'paid' ? 'Nothing more to do here.' : 'The code is shown only while the payment is open.'}</p>
            </div>
          )}
        </div>
      </div>

      <div className="mt-6 text-center">
        <button
          type="button"
          onClick={() => navigate(isStore ? '/store' : home)}
          className="site-btn site-btn-line site-btn-sm"
        >
          {isStore ? 'Back to Store' : fromMember ? 'Back to Member App' : 'Back to Home'}
        </button>
      </div>
    </div>
  );
};

export default PaymentDetails;

