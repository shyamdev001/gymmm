import { useSEO } from '../hooks/useSEO';
import React, { useState, useEffect } from 'react';
import { isStandaloneApp, getInstallSteps, isIOS, openIOSInstallGuide } from '../utils/pwaInstall';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { notifyInstallAccepted } from './InstallProgressOverlay';
import { API_BASE_URL } from '../config/urls';
import { useAuthStore } from '../store/useAuthStore';
import { apiFetch } from '../utils/apiFetch';
import { emailError, isEmail } from '../utils/validate';
import { useBrand, splitBrandWords, Brand } from '../hooks/useBrand';

interface AdminLoginProps {
  onLogin: () => void;
}

const INPUT_CLASS = 'input-field h-11 w-full text-[15px]';

const PRIMARY_BUTTON_CLASS =
  'btn-primary press h-11 w-full justify-center text-[15px] disabled:cursor-not-allowed disabled:opacity-50';

const LINK_CLASS = 'st-link text-[13px]';

function BrandLockup({ brand, brandA, brandB }: { brand: Brand; brandA: string; brandB: string }) {
  return (
    <Link to="/" className="inline-flex min-h-11 items-center gap-2.5 rounded-lg">
      {brand.logoUrl ? (
        <img src={brand.logoUrl} alt="" className="h-9 w-9 shrink-0 rounded-lg border border-[rgb(var(--surface-200))] bg-[rgb(var(--paper-hi))] object-contain p-1" />
      ) : (
        <span aria-hidden="true" className="st-gym-mark !h-9 !w-9">
          {(brand.name || 'G').charAt(0).toUpperCase()}
        </span>
      )}
      <span className="text-[16px] font-semibold text-[rgb(var(--ink))]">{brand.name || `${brandA} ${brandB}`.trim()}</span>
    </Link>
  );
}

const AdminLogin: React.FC<AdminLoginProps> = ({ onLogin }) => {
  const brand = useBrand();
  const [brandA, brandB] = splitBrandWords(brand.shortName);
  useSEO({ canonicalPath: '/admin/login' });
  const navigate = useNavigate();
  const location = useLocation();

  const fromState = (location.state as { from?: { pathname?: string; search?: string; hash?: string } } | null)?.from;
  const redirectTo =
    fromState?.pathname &&
    fromState.pathname.startsWith('/admin') &&
    !fromState.pathname.startsWith('/admin/login') &&
    !fromState.pathname.startsWith('/admin/reset-password')
      ? `${fromState.pathname}${fromState.search || ''}${fromState.hash || ''}`
      : '/admin';

  const [credentials, setCredentials] = useState({ email: '', password: '' });
  const [error, setError] = useState<string>('');
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const [view, setView] = useState<'login' | 'forgot' | 'verify'>('login');
  const [forgotEmail, setForgotEmail] = useState('');
  const [otp, setOtp] = useState('');
  // Inline messages next to the field they are about
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'email' | 'password' | 'forgotEmail' | 'otp', string>>>({});
  const clearField = (k: keyof typeof fieldErrors) => setFieldErrors((f) => (f[k] ? { ...f, [k]: undefined } : f));
  const fieldA11y = (k: keyof typeof fieldErrors, inputId: string) => ({
    'aria-invalid': fieldErrors[k] ? (true as const) : undefined,
    'aria-describedby': fieldErrors[k] ? `${inputId}-err` : undefined,
  });
  const fieldMsg = (k: keyof typeof fieldErrors, inputId: string) =>
    fieldErrors[k] ? <p id={`${inputId}-err`} className="mt-1 text-[13px] text-[rgb(var(--c-red-600))]">{fieldErrors[k]}</p> : null;

  const { login: storeLogin } = useAuthStore();

  const [deferredPrompt, setDeferredPrompt] = useState<any>((window as any).__adminInstallPrompt ?? null);
  const [isStandalone, setIsStandalone] = useState(false);

  // Opening the login page (or the installed admin app, which starts here) must not sign
  // anyone out: if the login cookie still works, go straight to the panel.
  useEffect(() => {
    const auth = useAuthStore.getState();
    if (!auth.isAuthenticated) return;
    let cancelled = false;
    auth.verifyToken().then((ok) => {
      if (ok && !cancelled) navigate(redirectTo, { replace: true });
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (isStandaloneApp()) {
      setIsStandalone(true);
    }
    const handler = (e: Event) => {
      e.preventDefault();
      (window as any).__adminInstallPrompt = e;
      setDeferredPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const switchView = (nextView: 'login' | 'forgot' | 'verify') => {
    setError('');
    setFieldErrors({});
    setView(nextView);
  };

  const handleInstallAdminApp = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        notifyInstallAccepted('/admin/login', `${brand.name} Admin`);
      }
      setDeferredPrompt(null);
      (window as any).__adminInstallPrompt = null;
    } else if (isIOS()) {
      openIOSInstallGuide(`${brand.name} Admin`, '/admin/login');
    } else {
      const { title, steps } = getInstallSteps();
      toast(
        () => (
          <div className="text-sm">
            <p className="font-bold text-brand-700 mb-1">Admin App: {title}</p>
            <p className="text-[rgb(var(--surface-600))]">{steps}</p>
          </div>
        ),
        { duration: 9000 }
      );
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    setError('');
    const email = credentials.email.trim();
    const bad = {
      email: !email ? 'Enter your email.' : !isEmail(email) ? 'Enter a valid email, like you@yourgym.com.' : undefined,
      password: credentials.password ? undefined : 'Enter your password.',
    };
    setFieldErrors(bad);
    if (bad.email || bad.password) {
      document.getElementById(bad.email ? 'admin-email' : 'admin-password')?.focus();
      return;
    }
    setIsLoading(true);

    try {
      const response = await apiFetch(`${API_BASE_URL}/api/auth/login`, {
        method: 'POST',
        // Without this the browser drops the login cookie when the API is on another origin,
        // and every reload signs staff out (the token itself is only kept in memory)
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: credentials.password }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Invalid credentials');

      if (data.token) {
        storeLogin(
          data.token,
          data.staff
            ? {
                id: String(data.staff.id),
                name: data.staff.name || '',
                email: data.staff.email,
                role: ['receptionist', 'trainer'].includes(data.staff.role) ? data.staff.role : 'owner',
                ...(data.staff.permissions ? { permissions: data.staff.permissions } : {}),
              }
            : null
        );
      }

      const firstName = String(data.staff?.name || '').trim().split(/\s+/)[0];
      toast.success(firstName ? `Welcome back, ${firstName}!` : 'Welcome back!');
      onLogin();
      navigate(redirectTo, { replace: true });
    } catch (err: any) {
      setError(err.message || 'Access Denied');
      toast.error(err.message || 'Login Failed');
    } finally {
      setIsLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    const email = forgotEmail.trim();
    const bad = emailError(email);
    setFieldErrors(bad ? { forgotEmail: bad } : {});
    if (bad) {
      // "Send a new code" on the code screen: the address came from the step before
      if (view === 'forgot') document.getElementById('admin-forgot-email')?.focus();
      else toast.error(bad);
      return;
    }
    setIsLoading(true);
    try {
      const res = await apiFetch(`${API_BASE_URL}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'Failed to send OTP');

      toast.success('OTP Sent Successfully');
      setView('verify');
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    if (!/^\d{6}$/.test(otp)) {
      setFieldErrors({ otp: 'Enter the six-digit code from the email.' });
      document.getElementById('admin-otp')?.focus();
      return;
    }
    setFieldErrors({});
    setIsLoading(true);
    try {
      const res = await apiFetch(`${API_BASE_URL}/api/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: forgotEmail.trim(), otp }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Invalid OTP');

      if (data.resetToken) {
        toast.success('Verified! Redirecting...');
        setTimeout(() => navigate(`/admin/reset-password/${data.resetToken}`), 1000);
      }
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setIsLoading(false);
    }
  };

  const heading = view === 'login' ? 'Staff sign in' : view === 'forgot' ? 'Reset your password' : 'Enter the code';
  const subline =
    view === 'login'
      ? `For owners and staff of ${brand.name}.`
      : view === 'forgot'
      ? 'We will email a six-digit code to the address on your staff account.'
      : `We sent a six-digit code to ${forgotEmail}.`;

  return (
    <div className="flex w-full flex-1 flex-col bg-[rgb(var(--surface-50))] text-[rgb(var(--ink))]">
      <div className="mx-auto flex w-full max-w-[1100px] items-center justify-between gap-4 px-5 pt-5 sm:px-8 sm:pt-6">
        <BrandLockup brand={brand} brandA={brandA} brandB={brandB} />
        <Link to="/" className="st-link min-h-11 items-center text-[13.5px] !font-medium !text-[rgb(var(--surface-600))] hover:!text-[rgb(var(--ink))]">
          Back to website
        </Link>
      </div>

      <div className="flex flex-1 items-center justify-center px-4 py-8 sm:py-12">
        <div className="st-login-card w-full max-w-[400px] px-6 py-7 sm:px-8 sm:py-9">
          <h1 className="text-[24px] font-bold leading-tight tracking-tight">{heading}</h1>
          <p className="mb-6 mt-1.5 text-[14px] leading-relaxed text-[rgb(var(--surface-500))]">{subline}</p>

          {view === 'login' && (
            <form onSubmit={handleLogin} noValidate className="space-y-5">
              {error && (
                <p role="alert" className="st-note is-bad">
                  {error}
                </p>
              )}

              <div>
                <label htmlFor="admin-email" className="mb-1.5 block text-[13px] font-semibold text-[rgb(var(--surface-700))]">Email</label>
                <input
                  id="admin-email"
                  type="email"
                  required
                  autoComplete="email"
                  inputMode="email"
                  maxLength={120}
                  spellCheck={false}
                  placeholder="you@yourgym.com"
                  className={INPUT_CLASS}
                  value={credentials.email}
                  {...fieldA11y('email', 'admin-email')}
                  onChange={(e) => {
                    if (error) setError('');
                    clearField('email');
                    setCredentials({ ...credentials, email: e.target.value });
                  }}
                />
                {fieldMsg('email', 'admin-email')}
              </div>

              <div>
                <div className="mb-1.5 flex items-baseline justify-between">
                  <label htmlFor="admin-password" className="block text-[13px] font-semibold text-[rgb(var(--surface-700))]">Password</label>
                  <button type="button" onClick={() => switchView('forgot')} className={LINK_CLASS}>
                    Forgot it?
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="admin-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    maxLength={128}
                    className={`${INPUT_CLASS} pr-16`}
                    value={credentials.password}
                    {...fieldA11y('password', 'admin-password')}
                    onChange={(e) => {
                      if (error) setError('');
                      clearField('password');
                      setCredentials({ ...credentials, password: e.target.value });
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-[13px] text-[rgb(var(--surface-500))] transition-colors hover:bg-[rgb(var(--surface-100))] hover:text-[rgb(var(--ink))]"
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
                {fieldMsg('password', 'admin-password')}
              </div>

              <button type="submit" disabled={isLoading} className={PRIMARY_BUTTON_CLASS}>
                {isLoading ? 'Signing in…' : 'Sign in'}
              </button>
            </form>
          )}

          {view === 'forgot' && (
            <form onSubmit={handleForgotPassword} noValidate className="space-y-5">
              <div>
                <label htmlFor="admin-forgot-email" className="mb-1.5 block text-[13px] font-semibold text-[rgb(var(--surface-700))]">Email on your staff account</label>
                <input
                  id="admin-forgot-email"
                  type="email"
                  required
                  autoComplete="email"
                  inputMode="email"
                  maxLength={120}
                  spellCheck={false}
                  className={INPUT_CLASS}
                  value={forgotEmail}
                  {...fieldA11y('forgotEmail', 'admin-forgot-email')}
                  onChange={(e) => { setForgotEmail(e.target.value); clearField('forgotEmail'); }}
                />
                {fieldMsg('forgotEmail', 'admin-forgot-email')}
              </div>
              <button type="submit" disabled={isLoading} className={PRIMARY_BUTTON_CLASS}>
                {isLoading ? 'Sending…' : 'Email me a code'}
              </button>
              <button type="button" onClick={() => switchView('login')} className="w-full py-1 text-center text-[13px] text-[rgb(var(--surface-500))] transition-colors hover:text-[rgb(var(--ink))]">
                Back to sign in
              </button>
            </form>
          )}

          {view === 'verify' && (
            <form onSubmit={handleVerifyOTP} noValidate className="space-y-5">
              <div>
                <label htmlFor="admin-otp" className="mb-1.5 block text-[13px] font-semibold text-[rgb(var(--surface-700))]">Six-digit code</label>
                <input
                  id="admin-otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  maxLength={6}
                  className={`${INPUT_CLASS} h-14 text-center st-num text-2xl tracking-[0.35em]`}
                  value={otp}
                  {...fieldA11y('otp', 'admin-otp')}
                  onChange={(e) => { setOtp(e.target.value.replace(/[^0-9]/g, '').slice(0, 6)); clearField('otp'); }}
                />
                {fieldMsg('otp', 'admin-otp')}
              </div>
              <button type="submit" disabled={isLoading || otp.length < 6} className={PRIMARY_BUTTON_CLASS}>
                {isLoading ? 'Checking…' : 'Continue'}
              </button>
              <div className="flex items-center justify-between pt-1">
                <button type="button" onClick={() => switchView('login')} className="text-[13px] text-[rgb(var(--surface-500))] transition-colors hover:text-[rgb(var(--ink))]">
                  Cancel
                </button>
                <button type="button" onClick={handleForgotPassword} disabled={isLoading} className={LINK_CLASS}>
                  Send a new code
                </button>
              </div>
            </form>
          )}

          {!isStandalone && (
            <div className="mt-6 border-t border-[rgb(var(--surface-200))] pt-4">
              <button type="button" onClick={handleInstallAdminApp} className={LINK_CLASS}>
                Install the staff app on this device
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-[1100px] flex-wrap items-center justify-between gap-2 px-5 pb-5 text-[12.5px] text-[rgb(var(--surface-500))] sm:px-8">
        <span>© {new Date().getFullYear()} {brand.name}</span>
        {(brand.phone || brand.email) && <span className="st-num truncate">{brand.phone ? `+91 ${brand.phone}` : brand.email}</span>}
      </div>
    </div>
  );
};

export default AdminLogin;
