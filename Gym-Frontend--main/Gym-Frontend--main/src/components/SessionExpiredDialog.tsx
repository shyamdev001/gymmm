import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuthStore, type StaffInfo } from '../store/useAuthStore';
import { apiClient } from '../utils/apiClient';

interface Props {
  /** Leave for the login page (full sign-out). */
  onSignOut: () => void;
  /** The same person signed back in: refresh data, keep the screen. */
  onResumed?: () => void;
  /** Someone else signed in: the previous person's screen and cached data must go. */
  onDifferentUser?: () => void;
}

const toStaff = (s: any): StaffInfo | null =>
  s
    ? {
        id: String(s.id),
        name: s.name || '',
        email: s.email,
        role: ['receptionist', 'trainer'].includes(s.role) ? s.role : 'owner',
        ...(s.permissions ? { permissions: s.permissions } : {}),
      }
    : null;

const FOCUSABLE = 'input, button, [href], select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * Shown over the current screen when the server says the session ended. Signing in here
 * keeps the page as it was (forms, filters, half-typed notes), unlike a reload to /admin/login.
 * It is fully modal: the page behind is inert and its keyboard shortcuts (Escape closing a
 * form, Ctrl+K) cannot fire while it is open.
 */
const SessionExpiredDialog = ({ onSignOut, onResumed, onDifferentUser }: Props) => {
  const expired = useAuthStore((s) => s.sessionExpired);
  const knownEmail = useAuthStore((s) => s.staff?.email || '');
  const [email, setEmail] = useState(knownEmail);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!expired) return;
    setEmail(knownEmail);
    setPassword('');
    setError('');

    const previousFocus = document.activeElement as HTMLElement | null;
    const root = document.getElementById('root');
    root?.setAttribute('inert', '');
    const focusTimer = window.setTimeout(() => (knownEmail ? passwordRef : emailRef).current?.focus(), 0);

    // Capture phase on window runs before every other key listener on the page
    const onKey = (e: KeyboardEvent) => {
      const shortcut = e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k');
      if (shortcut) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.hasAttribute('disabled'));
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        const inside = dialogRef.current.contains(document.activeElement);
        if (e.shiftKey && (document.activeElement === first || !inside)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKey, true);
      root?.removeAttribute('inert');
      if (previousFocus && document.contains(previousFocus)) previousFocus.focus();
    };
    // knownEmail only seeds the form when the box opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expired]);

  if (!expired) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const before = useAuthStore.getState();
    const previousId = before.staff?.id;
    const epoch = before.sessionEpoch;
    setBusy(true);
    setError('');
    try {
      const res = await apiClient('/api/auth/login', {
        method: 'POST',
        requireAuth: false,
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token) throw new Error(data.message || 'Could not sign in. Please try again.');
      // "Sign out" was pressed while this was loading: stay signed out
      if (useAuthStore.getState().sessionEpoch !== epoch) return;
      const staff = toStaff(data.staff);
      useAuthStore.getState().login(data.token, staff);
      if (previousId && staff && staff.id !== previousId) onDifferentUser?.();
      else onResumed?.();
    } catch (err: any) {
      if (useAuthStore.getState().sessionEpoch === epoch) setError(err?.message || 'Could not sign in. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const signOut = () => {
    useAuthStore.getState().logout();
    onSignOut();
  };

  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-ink/80 p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-sm rounded-[6px] border border-slate-300 bg-white p-6 text-slate-900 shadow-2xl"
      >
        <h2 id={titleId} className="border-b border-foil/50 pb-3 text-[18px] font-semibold">Your session has ended</h2>
        <p className="mt-3 text-[14px] text-slate-600">Sign in again to carry on. Nothing on this screen is lost.</p>

        <form onSubmit={submit} className="mt-4 space-y-3">
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Email</span>
            <input
              ref={emailRef}
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="input-field min-h-11 w-full px-3 text-base"
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Password</span>
            <input
              ref={passwordRef}
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="input-field min-h-11 w-full px-3 text-base"
            />
          </label>

          {error && (
            <p role="alert" className="text-[14px] text-oxblood">{error}</p>
          )}

          <div className="flex items-center justify-between gap-3 pt-1">
            <button type="button" onClick={signOut} className="min-h-11 px-1 text-[14px] text-slate-600 underline underline-offset-4 hover:text-slate-900">
              Sign out
            </button>
            <button
              type="submit"
              disabled={busy}
              className="btn-primary min-h-11 px-5 disabled:opacity-60"
            >
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};

export default SessionExpiredDialog;
