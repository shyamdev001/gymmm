import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Check, Copy, Tablet } from 'lucide-react';
import SheetDialog from './SheetDialog';
import { apiClient } from '../../utils/apiClient';
import { uiConfirm } from '../../store/useDialogStore';

type Status = { pairedCount: number; lastPairedAt: string | null };

const fmt = (d: string | null) =>
  d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '';

/**
 * Makes the gym's tablet the one screen that can check members in. Staff get a 6-digit
 * code (10 minutes, one use) and type it on the tablet's /check-in page.
 */
const KioskSetup: React.FC<{ buttonClassName?: string }> = ({ buttonClassName = 'btn-outline' }) => {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    apiClient('/api/attendance/kiosk/status')
      .then((r) => r.json())
      .then((b) => { if (!cancelled && b?.data) setStatus(b.data); })
      .catch(() => {});
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => { cancelled = true; window.clearInterval(id); };
  }, [open]);

  const secondsLeft = code ? Math.max(0, Math.round((new Date(code.expiresAt).getTime() - now) / 1000)) : 0;
  useEffect(() => { if (code && secondsLeft === 0) setCode(null); }, [code, secondsLeft]);

  const makeCode = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiClient('/api/attendance/kiosk/pair-code', { method: 'POST' });
      const b = await res.json().catch(() => ({}));
      if (res.ok && b?.data?.code) setCode(b.data);
      else toast.error(b?.message || 'Couldn’t make a code. Try again.');
    } catch {
      toast.error('No connection. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const signOutAll = async () => {
    if (busy) return;
    const ok = await uiConfirm({
      title: 'Sign out every kiosk?',
      message: 'Each tablet will need a new code before it can check members in again.',
      confirmLabel: 'Sign them out',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await apiClient('/api/attendance/kiosk/unpair-all', { method: 'POST' });
      const b = await res.json().catch(() => ({}));
      if (res.ok) {
        setStatus((s) => ({ pairedCount: 0, lastPairedAt: s?.lastPairedAt || null }));
        setCode(null);
        toast.success(b?.message || 'Every kiosk is signed out.');
      } else toast.error(b?.message || 'That didn’t work. Try again.');
    } catch {
      toast.error('No connection. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const kioskUrl = `${window.location.origin}/check-in`;
  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(kioskUrl);
      toast.success('Link copied. Open it on the gym’s tablet.');
    } catch {
      toast.error('Couldn’t copy. Type the link on the tablet instead.');
    }
  };
  const step = (n: number, done: boolean) => (
    <span aria-hidden="true" className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[13px] font-semibold ${done ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-700'}`}>
      {done ? <Check size={15} strokeWidth={2.6} /> : n}
    </span>
  );

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`${buttonClassName} press inline-flex min-h-10 items-center gap-2 px-4 text-[14px]`}>
        <Tablet size={16} aria-hidden="true" /> Set up a kiosk
      </button>
      {open && (
        <SheetDialog
          title="Set up a check-in kiosk"
          subtitle="Only a tablet you set up here can check members in. Typing digits on the website anywhere else does nothing."
          onRequestClose={() => setOpen(false)}
          footer={
            <div className="flex justify-end">
              <button type="button" onClick={() => setOpen(false)} className="btn-outline min-h-11 w-full px-5 sm:w-auto">Done</button>
            </div>
          }
        >
          <div className="space-y-5">
            <ol className="overflow-hidden rounded-[12px] border border-slate-200">
              <li className="flex gap-3 p-4">
                {step(1, false)}
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-semibold text-slate-900">Open the check-in page on the gym’s tablet</p>
                  <div className="mt-2 flex items-center gap-2">
                    <code className="min-w-0 flex-1 truncate rounded-[8px] bg-slate-50 px-3 py-2 text-[13px] text-slate-800">{kioskUrl}</code>
                    <button type="button" onClick={copyUrl} aria-label="Copy the check-in page link" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900">
                      <Copy size={15} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </li>
              <li className="flex gap-3 border-t border-slate-200 p-4">
                {step(2, false)}
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-semibold text-slate-900">Make a code and type it on the tablet</p>
                  <p className="mt-0.5 text-[13px] text-slate-500">The code works once, for 10 minutes.</p>
                  {code ? (
                    <div className="mt-3 rounded-[12px] bg-slate-50 p-4 text-center" role="status">
                      <p className="text-[13px] text-slate-500">Pairing code</p>
                      <p className="mt-1 font-numeral text-[38px] font-bold tracking-[.18em] tabular-nums text-slate-900">{code.code}</p>
                      <p className="mt-1 text-[13px] tabular-nums text-slate-500">
                        Works once, for {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')} more
                      </p>
                    </div>
                  ) : (
                    <button type="button" onClick={makeCode} aria-disabled={busy} className="btn-primary press mt-3 inline-flex min-h-11 items-center justify-center gap-2 px-5 aria-disabled:opacity-70">
                      {busy && <span className="btn-spinner" aria-hidden="true" />}
                      {busy ? 'Making a code…' : 'Make a pairing code'}
                    </button>
                  )}
                </div>
              </li>
            </ol>

            <div className="flex flex-col gap-3 rounded-[12px] border border-slate-200 p-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-[14px] font-semibold text-slate-900">
                  {status
                    ? status.pairedCount > 0
                      ? <><span className="chip chip-ok">Set up</span> {`${status.pairedCount} ${status.pairedCount === 1 ? 'kiosk is' : 'kiosks are'} set up${status.lastPairedAt ? `, last on ${fmt(status.lastPairedAt)}` : ''}.`}</>
                      : <><span className="chip chip-mute">None</span> No kiosk is set up yet.</>
                    : <span className="skeleton inline-block h-4 w-48" aria-label="Checking…" />}
                </p>
                <p className="mt-1 text-[13px] text-slate-500">Lost a tablet, or someone set one up who shouldn’t have? Sign them all out, then set up the gym’s tablet again.</p>
              </div>
              <button type="button" onClick={signOutAll} aria-disabled={busy} className="btn-outline min-h-10 shrink-0 px-3 text-[13.5px] text-rose-600 hover:!border-rose-300 hover:!bg-rose-50 aria-disabled:opacity-60">
                Sign out every kiosk
              </button>
            </div>
          </div>
        </SheetDialog>
      )}
    </>
  );
};

export default KioskSetup;
