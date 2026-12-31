import { useEffect, useId, useRef, useState } from 'react';
import { KeyRound, MessageCircle, X } from 'lucide-react';
import { apiClient } from '../../utils/apiClient';

interface Props {
  memberId: string;
  memberName: string;
  phone?: string;
}

/**
 * Reception creates a one-time app PIN for a member. It is shown once; the member must pick
 * their own PIN when they first sign in. Creating one signs the member out of every phone.
 */
const MemberAppPinButton = ({ memberId, memberName, phone }: Props) => {
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pin, setPin] = useState<string | null>(null);
  const tenDigits = (phone || '').replace(/\D/g, '').slice(-10);
  const openerRef = useRef<HTMLButtonElement>(null);
  const firstActionRef = useRef<HTMLButtonElement>(null);
  const busyRef = useRef(false);
  busyRef.current = busy;

  // While creating, the box stays open: closing would replace the PIN without anyone seeing it
  const close = () => {
    if (busyRef.current) return;
    setOpen(false);
    setPin(null);
    setError('');
  };

  useEffect(() => {
    if (!open) return;
    const opener = openerRef.current;
    firstActionRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      opener?.focus();
    };
    // close only reads refs and setters
  }, [open]);

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await apiClient(`/api/users/${memberId}/member-pin`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.data?.pin) throw new Error(data?.message || 'Could not create a PIN. Please try again.');
      setPin(String(data.data.pin));
    } catch (err: any) {
      setError(err?.message || 'Could not create a PIN. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const firstName = memberName.split(' ')[0] || 'there';
  const message = pin
    ? `Hi ${firstName}, your member app is ready.\nOpen ${window.location.origin}/member\nMobile: ${tenDigits}\nOne-time PIN: ${pin}\nYou will be asked to choose your own PIN after signing in. Please do not share it.`
    : '';

  return (
    <>
      <button
        ref={openerRef}
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-10 items-center gap-1.5 rounded-[8px] px-2 font-semibold text-brand-700 hover:bg-brand-500/10"
      >
        <KeyRound size={14} aria-hidden="true" /> Member app PIN
      </button>

      {open && (
        <div className="desk-backdrop fixed inset-0 z-[90] flex items-end justify-center sm:items-center sm:p-4">
          <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="desk-modal w-full max-w-sm p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pb-6">
            <div className="flex items-start justify-between gap-3">
              <h2 id={titleId} className="text-[17px] font-semibold text-slate-900">Member app PIN</h2>
              <button type="button" onClick={close} disabled={busy} aria-label="Close" className="-mr-2 -mt-1 inline-flex min-h-11 min-w-11 items-center justify-center rounded-[10px] text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40"><X size={18} aria-hidden="true" /></button>
            </div>

            {!tenDigits ? (
              <p className="mt-3 text-sm text-slate-600">Add a mobile number to {memberName} first: it is their app login.</p>
            ) : pin ? (
              <>
                <p className="mt-3 text-sm text-slate-600">Give this PIN to {firstName}. It is shown only once.</p>
                <p className="my-4 rounded-[12px] bg-slate-50 py-4 text-center font-numeral text-4xl font-bold tracking-[0.3em] text-slate-900">{pin}</p>
                <a
                  href={`https://wa.me/91${tenDigits}?text=${encodeURIComponent(message)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-primary inline-flex min-h-11 w-full items-center justify-center gap-2 text-sm"
                >
                  <MessageCircle size={16} /> Send on WhatsApp
                </a>
                <button type="button" onClick={close} className="btn-outline mt-2 min-h-11 w-full text-sm">Done</button>
              </>
            ) : (
              <>
                <p className="mt-3 text-sm text-slate-600">
                  Create a one-time PIN for {memberName}? Their current PIN and any signed-in phones stop working.
                  They choose their own PIN after signing in.
                </p>
                {error && <p role="alert" className="desk-note is-bad mt-3 text-sm">{error}</p>}
                <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row">
                  <button type="button" onClick={close} disabled={busy} className="btn-outline min-h-11 flex-1 justify-center text-sm disabled:opacity-50">Cancel</button>
                  <button ref={firstActionRef} type="button" onClick={create} disabled={busy} className="btn-primary inline-flex min-h-11 flex-1 items-center justify-center gap-2 text-sm disabled:opacity-70">
                    {busy && <span className="btn-spinner" aria-hidden="true" />}{busy ? 'Creating…' : 'Create PIN'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
};

export default MemberAppPinButton;
