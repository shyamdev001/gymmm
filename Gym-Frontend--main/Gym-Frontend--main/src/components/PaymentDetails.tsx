import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Loader2, CheckCircle2, XCircle, Clock, QrCode, Smartphone } from 'lucide-react';
import toast from 'react-hot-toast';
import { API_BASE_URL } from '../config/urls';
import PageLoader from './PageLoader';
import { apiFetch } from '../utils/apiFetch';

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
  const [paymentData, setPaymentData] = useState<PaymentData | null>(null);
  const [paymentStatus, setPaymentStatus] = useState<string>('created');
  const [isLoading, setIsLoading] = useState(true);
  const [isPolling, setIsPolling] = useState(false);
  const [timeRemaining, setTimeRemaining] = useState<number>(0);
  const [expiresAtMs, setExpiresAtMs] = useState<number>(0);
  const [kind, setKind] = useState<PaymentKind>('membership');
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
    navigate(SUCCESS_ROUTE[k] || '/thank-you');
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
            setTimeout(() => goToSuccess(kind), 2000);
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
      <div className="max-w-2xl mx-auto">
        <div className="rounded-xl bg-white border border-slate-200 p-8 text-center pt-16">
          <PageLoader message="Loading payment details..." />
        </div>
      </div>
    );
  }

  if (!paymentData) {
    return (
      <div className="max-w-2xl mx-auto">
        <div className="rounded-xl bg-white border border-slate-200 p-8 text-center text-slate-900">
          <XCircle className="w-12 h-12 mx-auto mb-4 text-rose-500" />
          <p className="text-slate-700">Payment details not found</p>
          <button
            onClick={() => navigate(home)}
            className="mt-4 px-6 py-2.5 rounded-lg bg-brand-500 hover:bg-brand-hover text-brand-contrast font-bold text-sm transition-colors"
          >
            Go Back
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto text-slate-900">
      <div className="rounded-xl bg-white border border-slate-200 p-6 sm:p-8">
        <h2 className="font-display text-3xl sm:text-4xl font-medium tracking-[-0.03em] text-center mb-6 text-slate-900 ">
          Complete Your <span className="text-brand-500">Payment</span>
        </h2>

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
                <p className="text-xs text-slate-700">Please try again or contact desk support</p>
              </div>
            </div>
          )}
          {(paymentStatus === 'expired' || paymentStatus === 'cancelled' || qrExpired) && (
            <div className="bg-amber-500/10 border border-amber-500/25 rounded-lg p-4 flex items-center gap-3">
              <Clock className="w-6 h-6 text-amber-400 shrink-0" />
              <div>
                <p className="font-semibold text-amber-300">Payment Expired</p>
                <p className="text-xs text-slate-700">
                  {qrExpired
                    ? 'This QR has expired. If you already paid, keep this page open — we are still checking.'
                    : isStore
                      ? 'Please place the order again or pay at the gym desk.'
                      : 'Please contact the gym desk to complete your payment.'}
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
        {paymentStatus === 'created' && !qrExpired && paymentData.qrImage && (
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
              {payeeVpa && (
                <p className="text-xs text-brand-400 mt-3 text-center font-mono font-semibold">UPI ID: {payeeVpa}</p>
              )}
              <p className="text-xs text-slate-600 mt-2 text-center">
                Scan with any UPI app (GPay, PhonePe, Paytm) to pay automatically
              </p>
            </div>
          </div>
        )}

        {/* UPI Intent Button */}
        <div className="mb-6">
          <button
            onClick={handleOpenUPI}
            disabled={paymentStatus !== 'created' || qrExpired}
            className={`w-full flex items-center justify-center gap-2.5 px-6 py-4 rounded-lg font-bold text-sm transition-colors ${paymentStatus === 'created' && !qrExpired
              ? 'bg-brand-500 text-brand-contrast hover:bg-brand-hover'
              : 'bg-slate-100 text-slate-500 cursor-not-allowed'
              }`}
          >
            <Smartphone className="w-5 h-5" />
            Open in UPI App (GPay / PhonePe / Paytm)
          </button>
        </div>

        {/* Instructions */}
        <div className="bg-white rounded-xl border border-slate-200 p-5 mb-6">
          <h3 className="font-bold text-slate-900 text-sm mb-3">Payment Instructions</h3>
          <ol className="list-decimal list-inside space-y-1.5 text-xs sm:text-sm text-slate-600 leading-relaxed">
            <li><strong className="text-slate-800">Scan QR Code:</strong> Scan with any UPI app to autofill amount and order details.</li>
            <li><strong className="text-slate-800">Or Open App:</strong> Tap Open in UPI App above directly from mobile.</li>
            <li>Verify amount and payee name before confirming UPI PIN.</li>
            {isStore ? (
              <>
                <li>Your store order confirms automatically once payment is received.</li>
                <li>Confirmation receipt will be sent via email.</li>
              </>
            ) : (
              <>
                <li>Your membership {kind === 'renewal' ? 'renewal' : ''} activates upon confirmation.</li>
                <li>Official receipt is emailed once approved by the gym team.</li>
              </>
            )}
          </ol>
        </div>

        <div className="text-center">
          <button
            onClick={() => navigate(isStore ? '/store' : home)}
            className="px-6 py-2 text-xs font-bold text-slate-600 hover:text-brand-400 transition-colors"
          >
            {isStore ? 'Back to Store' : fromMember ? 'Back to Member App' : 'Back to Home'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default PaymentDetails;

