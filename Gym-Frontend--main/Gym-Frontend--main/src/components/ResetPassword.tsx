import React, { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { API_BASE_URL } from '../config/urls';
import { Eye, EyeOff } from 'lucide-react';
import { initialsOf } from './website/siteData';
import { apiFetch } from '../utils/apiFetch';
import { useBrand } from '../hooks/useBrand';
import { passwordError } from '../utils/validate';

const PASSWORD_HINT = 'At least 8 characters, with letters and numbers.';

const INPUT_CLASS =
  'site-input !pr-14 disabled:opacity-60';

const PRIMARY_BUTTON_CLASS =
  'site-btn site-btn-primary w-full';

// 44px tall so it is easy to tap on a phone
const EYE_BUTTON_CLASS =
  'absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-11 w-11 items-center justify-center rounded-[8px] text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50';

const ResetPassword: React.FC = () => {
  const brand = useBrand();
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string>('');
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [success, setSuccess] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ password?: string; confirm?: string }>({});

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    setError('');

    // Same rule as the server (utils/passwordRule.js)
    const pwBad = passwordError(password);
    const next = {
      password: pwBad ? (password ? PASSWORD_HINT : 'Enter a new password.') : undefined,
      confirm: !confirmPassword ? 'Type the new password again.' : !pwBad && password !== confirmPassword ? 'The two passwords don’t match.' : undefined,
    };
    setFieldErrors(next);
    if (next.password || next.confirm) {
      document.getElementById(next.password ? 'reset-password' : 'reset-confirm')?.focus();
      return;
    }

    if (!token) {
      setError('Invalid reset token');
      return;
    }

    setIsLoading(true);

    try {
      const response = await apiFetch(`${API_BASE_URL}/api/auth/reset-password/${token}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify({ password })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || 'Failed to reset password');
      }

      setSuccess(true);
      toast.success('Password has been reset successfully!');

      // Redirect to login after 2 seconds
      setTimeout(() => {
        navigate('/admin/login');
      }, 2000);
    } catch (err) {
      console.error('Reset password error:', err);
      if (err instanceof Error) {
        setError(err.message || 'Failed to reset password. Please try again.');
        toast.error(err.message || 'Failed to reset password. Please try again.');
      } else {
        setError('An unexpected error occurred. Please try again.');
        toast.error('An unexpected error occurred.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[rgb(var(--paper))] text-slate-900">
      <header className="flex items-center gap-2.5 border-b border-slate-200 bg-white px-5 py-4 sm:px-8">
        {brand.logoUrl
          ? <img src={brand.logoUrl} alt="" width={36} height={36} className="h-9 w-9 rounded-[9px] object-contain" />
          : <span aria-hidden="true" className="site-logo-mark">{initialsOf(brand.name)}</span>}
        <p className="text-[17px] font-bold">{brand.name}</p>
        <span className="chip chip-mute ml-auto">Staff</span>
      </header>
      <main className="flex flex-grow items-center justify-center px-4 py-12 sm:py-16">
        <div className="site-card enter mx-auto w-full max-w-[420px] p-6 sm:p-8">
          <h1 className="text-[24px] font-bold tracking-[-0.02em]">Reset password</h1>
          <p className="mt-1.5 mb-6 text-[14.5px] leading-relaxed text-slate-600">Choose a new password for your staff account.</p>
          {error && (
            <p role="alert" className="site-note site-note-bad mb-5">
              {error}
            </p>
          )}
          {success ? (
            <div className="space-y-5">
              <div role="status" className="site-note site-note-ok">
                <p className="font-semibold">Password reset.</p>
                <p className="mt-1 text-sm">Taking you to the sign-in page…</p>
              </div>
              <button type="button" onClick={() => navigate('/admin/login')} className={PRIMARY_BUTTON_CLASS}>
                Go to sign in
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-5">
              <div>
                <label htmlFor="reset-password" className="site-label">New password</label>
                <div className="relative">
                  <input
                    id="reset-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    className={INPUT_CLASS}
                    value={password}
                    aria-invalid={fieldErrors.password ? true : undefined}
                    aria-describedby="reset-password-hint"
                    onChange={(e) => {
                      setError('');
                      setFieldErrors((f) => ({ ...f, password: undefined }));
                      setPassword(e.target.value);
                    }}
                    disabled={isLoading}
                    placeholder="Enter new password"
                    minLength={8}
                    maxLength={128}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword(!showPassword)}
                    className={EYE_BUTTON_CLASS}
                    disabled={isLoading}
                  >
                    {showPassword ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}
                  </button>
                </div>
                <p id="reset-password-hint" className={`mt-1 text-[13px] ${fieldErrors.password ? 'text-oxblood' : 'text-slate-600'}`}>
                  {fieldErrors.password || PASSWORD_HINT}
                </p>
              </div>
              <div>
                <label htmlFor="reset-confirm" className="site-label">Confirm password</label>
                <div className="relative">
                  <input
                    id="reset-confirm"
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    className={INPUT_CLASS}
                    value={confirmPassword}
                    aria-invalid={fieldErrors.confirm ? true : undefined}
                    aria-describedby={fieldErrors.confirm ? 'reset-confirm-err' : undefined}
                    onChange={(e) => {
                      setError('');
                      setFieldErrors((f) => ({ ...f, confirm: undefined }));
                      setConfirmPassword(e.target.value);
                    }}
                    disabled={isLoading}
                    placeholder="Type it again"
                    minLength={8}
                    maxLength={128}
                  />
                  <button
                    type="button"
                    aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showConfirmPassword}
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className={EYE_BUTTON_CLASS}
                    disabled={isLoading}
                  >
                    {showConfirmPassword ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}
                  </button>
                </div>
                {fieldErrors.confirm && <p id="reset-confirm-err" className="mt-1 text-[13px] text-oxblood">{fieldErrors.confirm}</p>}
              </div>
              <button type="submit" disabled={isLoading} className={PRIMARY_BUTTON_CLASS}>
                {isLoading ? (
                  <><span className="btn-spinner" aria-hidden="true" />Resetting…</>
                ) : 'Reset password'}
              </button>
              <button
                type="button"
                onClick={() => navigate('/admin/login')}
                className="block min-h-[44px] w-full text-center text-[13px] font-semibold text-slate-700 underline decoration-1 underline-offset-4 transition-colors hover:text-slate-900"
                disabled={isLoading}
              >
                Back to sign in
              </button>
            </form>
          )}
        </div>
      </main>
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-6 py-5 text-xs text-slate-600 sm:px-10">
        <span>© {new Date().getFullYear()} {brand.name}</span>
        {(brand.phone || brand.email) && <span className="truncate tabular-nums">{brand.phone ? `+91 ${brand.phone}` : brand.email}</span>}
      </footer>
    </div>
  );
};

export default ResetPassword;

