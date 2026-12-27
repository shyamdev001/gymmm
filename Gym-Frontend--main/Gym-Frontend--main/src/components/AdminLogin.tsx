import { useSEO } from '../hooks/useSEO';
import React, { useState, useEffect } from 'react';
import { isStandaloneApp, getInstallSteps, isIOS, openIOSInstallGuide } from '../utils/pwaInstall';
import { Reflective, WovenTab } from './kit/Kit';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { notifyInstallAccepted } from './InstallProgressOverlay';
import { API_BASE_URL } from '../config/urls';
import { useAuthStore } from '../store/useAuthStore';
import { apiFetch } from '../utils/apiFetch';
import { useBrand, splitBrandWords, Brand } from '../hooks/useBrand';

interface AdminLoginProps {
  onLogin: () => void;
}

const INPUT_CLASS =
  'w-full h-12 rounded-[3px] border border-slate-300 bg-transparent px-4 text-[15px] text-slate-900 placeholder:text-slate-400 hover:border-slate-400 focus:border-foil focus:outline-none transition-colors duration-150';

const PRIMARY_BUTTON_CLASS =
  'w-full h-12 bg-brand-500 hover:bg-brand-hover text-brand-contrast font-bold text-[15px] rounded-[6px] shadow-[inset_0_-2px_0_rgb(0_0_0/.2)] active:translate-y-px active:shadow-none transition-colors duration-150 disabled:opacity-50 disabled:cursor-not-allowed';

const LINK_CLASS = 'text-[13px] font-semibold text-foil underline decoration-1 underline-offset-4 hover:text-slate-900 transition-colors';

function BrandLockup({ brand, brandA, brandB }: { brand: Brand; brandA: string; brandB: string }) {
  return (
    <Link to="/" className="inline-flex items-center gap-3 rounded-[2px] focus:outline-none invisible">
      {brand.logoUrl ? (
        <img src={brand.logoUrl} alt="" className="h-9 w-9 shrink-0 rounded-[3px] border border-[rgb(var(--ink)/.2)] bg-[rgb(var(--paper-hi))] object-contain p-1" />
      ) : (
        <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[3px] bg-brand-500 text-[16px] font-semibold text-brand-contrast">
          {(brand.name || 'G').charAt(0).toUpperCase()}
        </span>
      )}
      <span className="text-[17px] font-semibold text-slate-900">{brand.name || `${brandA} ${brandB}`.trim()}</span>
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
            <p className="text-slate-600">{steps}</p>
          </div>
        ),
        { duration: 9000 }
      );
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setIsLoading(true);

    try {
      const response = await apiFetch(`${API_BASE_URL}/api/auth/login`, {
        method: 'POST',
        // Without this the browser drops the login cookie when the API is on another origin,
        // and every reload signs staff out (the token itself is only kept in memory)
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(credentials),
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

      toast.success('Welcome back, Admin!');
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
    setIsLoading(true);
    try {
      const res = await apiFetch(`${API_BASE_URL}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: forgotEmail }),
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
    setIsLoading(true);
    try {
      const res = await apiFetch(`${API_BASE_URL}/api/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: forgotEmail, otp }),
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
    <div className="grid w-full flex-1 bg-[rgb(var(--paper))] text-slate-900 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      {/* The cover: the gym's dye panel, its name heat-printed big, seamed to the form by a reflective strip */}
      <div className="dye relative hidden flex-col justify-between overflow-hidden p-12 lg:flex">
        <span aria-hidden="true" className="seam-v stitch-on-dye absolute bottom-8 right-4 top-8" style={{ ['--thread' as string]: 'rgb(var(--brand-contrast) / .5)' }} />
        <div className="flex items-center gap-3">
          {brand.logoUrl ? (
            <img src={brand.logoUrl} alt="" className="h-14 w-14 rounded-[4px] bg-white object-contain p-2" />
          ) : null}
          <WovenTab tone="white">Staff entrance</WovenTab>
        </div>
        <div className="relative">
          <p className="font-display max-w-[10ch] text-[clamp(64px,7vw,120px)] !font-[580] leading-[.88] [font-stretch:72%] [overflow-wrap:anywhere]">{brand.name}</p>
          {(brand.address || brand.city) && (
            <p className="mt-6 max-w-[40ch] text-[15px] text-brand-contrast/80">{brand.address || brand.city}</p>
          )}
        </div>
        <Reflective wide arrive className="absolute inset-x-0 bottom-0" />
      </div>

      <div className="knit flex flex-col justify-between p-6 sm:p-10 xl:p-12">
        {/* phones: a short dye band carries the gym's name, signed by the strip */}
        <div className="dye -mx-6 -mt-6 mb-6 px-6 pb-6 pt-5 sm:-mx-10 sm:-mt-10 sm:px-10 lg:hidden">
          <span className="woven-tab">Staff entrance</span>
          <p className="font-display mt-4 text-[clamp(44px,13vw,72px)] !font-[580] leading-[.9] [font-stretch:72%] [overflow-wrap:anywhere]">{brand.name}</p>
        </div>
        <span aria-hidden="true" className="reflective wide reflect-in -mx-6 -mt-6 mb-6 sm:-mx-10 sm:-mt-6 lg:hidden" />
        <div className="flex min-h-[36px] items-center justify-between gap-4">
          <BrandLockup brand={brand} brandA={brandA} brandB={brandB} />
          <Link to="/" className="text-[13px] text-slate-500 underline decoration-slate-300 underline-offset-4 transition-colors hover:text-slate-900 hover:decoration-slate-500">
            Back to website
          </Link>
        </div>

        <div className="stitch mx-auto my-auto w-full max-w-[420px] rounded-[6px] border border-slate-200 bg-white px-7 py-9 sm:px-9">
          <h1 className="headline text-slate-900">{heading}</h1>
          <p className="mt-2 text-[14px] leading-relaxed text-slate-500">{subline}</p>
          <span className="seam mb-8 mt-6 block w-full" aria-hidden="true" />

          {view === 'login' && (
            <form onSubmit={handleLogin} className="space-y-5">
              {error && (
                <p role="alert" className="border-l-2 border-oxblood py-1 pl-3 text-[13.5px] text-oxblood">
                  {error}
                </p>
              )}

              <div>
                <label htmlFor="admin-email" className="mb-1.5 block text-[13px] font-semibold text-slate-700">Email</label>
                <input
                  id="admin-email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@yourgym.com"
                  className={INPUT_CLASS}
                  value={credentials.email}
                  onChange={(e) => {
                    if (error) setError('');
                    setCredentials({ ...credentials, email: e.target.value });
                  }}
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-baseline justify-between">
                  <label htmlFor="admin-password" className="block text-[13px] font-semibold text-slate-700">Password</label>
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
                    className={`${INPUT_CLASS} pr-16`}
                    value={credentials.password}
                    onChange={(e) => {
                      if (error) setError('');
                      setCredentials({ ...credentials, password: e.target.value });
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-[3px] px-2 py-1 text-[13px] text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>

              <button type="submit" disabled={isLoading} className={PRIMARY_BUTTON_CLASS}>
                {isLoading ? 'Signing in…' : 'Sign in'}
              </button>
            </form>
          )}

          {view === 'forgot' && (
            <form onSubmit={handleForgotPassword} className="space-y-5">
              <div>
                <label htmlFor="admin-forgot-email" className="mb-1.5 block text-[13px] font-semibold text-slate-700">Email on your staff account</label>
                <input
                  id="admin-forgot-email"
                  type="email"
                  required
                  autoComplete="email"
                  className={INPUT_CLASS}
                  value={forgotEmail}
                  onChange={(e) => setForgotEmail(e.target.value)}
                />
              </div>
              <button type="submit" disabled={isLoading} className={PRIMARY_BUTTON_CLASS}>
                {isLoading ? 'Sending…' : 'Email me a code'}
              </button>
              <button type="button" onClick={() => switchView('login')} className="w-full py-1 text-center text-[13px] text-slate-500 transition-colors hover:text-slate-900">
                Back to sign in
              </button>
            </form>
          )}

          {view === 'verify' && (
            <form onSubmit={handleVerifyOTP} className="space-y-5">
              <div>
                <label htmlFor="admin-otp" className="mb-1.5 block text-[13px] font-semibold text-slate-700">Six-digit code</label>
                <input
                  id="admin-otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  maxLength={6}
                  className={`${INPUT_CLASS} h-14 text-center font-mono text-2xl tracking-[0.35em]`}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                />
              </div>
              <button type="submit" disabled={isLoading || otp.length < 6} className={PRIMARY_BUTTON_CLASS}>
                {isLoading ? 'Checking…' : 'Continue'}
              </button>
              <div className="flex items-center justify-between pt-1">
                <button type="button" onClick={() => switchView('login')} className="text-[13px] text-slate-500 transition-colors hover:text-slate-900">
                  Cancel
                </button>
                <button type="button" onClick={handleForgotPassword} disabled={isLoading} className={LINK_CLASS}>
                  Send a new code
                </button>
              </div>
            </form>
          )}

          {!isStandalone && (
            <button type="button" onClick={handleInstallAdminApp} className={`${LINK_CLASS} mt-10 block`}>
              Install the staff app on this device
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-5 text-xs text-slate-500">
          <span>© {new Date().getFullYear()} {brand.name}</span>
          {(brand.phone || brand.email) && <span className="truncate font-mono">{brand.phone ? `+91 ${brand.phone}` : brand.email}</span>}
        </div>
      </div>
    </div>
  );
};

export default AdminLogin;
