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
        className="inline-flex min-h-10 items-center gap-1.5 font-semibold text-foil underline decoration-1 underline-offset-4 hover:text-slate-900"
      >
        <KeyRound size={14} aria-hidden="true" /> Member app PIN
      </button>

      {open && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-ink/70 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="w-full max-w-sm rounded-[3px] border border-slate-300 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <h2 id={titleId} className="text-base font-bold text-slate-900">Member app PIN</h2>
              <button type="button" onClick={close} disabled={busy} aria-label="Close" className="p-1 text-slate-500 hover:text-slate-700 disabled:opacity-40"><X size={18} /></button>
            </div>

            {!tenDigits ? (
              <p className="mt-3 text-sm text-slate-600">Add a mobile number to {memberName} first: it is their app login.</p>
            ) : pin ? (
              <>
                <p className="mt-3 text-sm text-slate-600">Give this PIN to {firstName}. It is shown only once.</p>
                <p className="my-4 text-center font-mono text-4xl font-bold tracking-[0.3em] text-slate-900">{pin}</p>
                <a
                  href={`https://wa.me/91${tenDigits}?text=${encodeURIComponent(message)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-primary w-full justify-center py-3 text-sm"
                >
                  <MessageCircle size={16} /> Send on WhatsApp
                </a>
                <button type="button" onClick={close} className="mt-2 w-full py-2 text-sm font-semibold text-slate-600">Done</button>
              </>
            ) : (
              <>
                <p className="mt-3 text-sm text-slate-600">
                  Create a one-time PIN for {memberName}? Their current PIN and any signed-in phones stop working.
                  They choose their own PIN after signing in.
                </p>
                {error && <p role="alert" className="mt-3 text-sm text-oxblood">{error}</p>}
                <div className="mt-5 flex gap-2">
                  <button type="button" onClick={close} disabled={busy} className="btn-outline flex-1 justify-center py-2.5 text-sm disabled:opacity-50">Cancel</button>
                  <button ref={firstActionRef} type="button" onClick={create} disabled={busy} className="btn-primary flex-1 justify-center py-2.5 text-sm disabled:opacity-60">
                    {busy ? 'Creating…' : 'Create PIN'}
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
