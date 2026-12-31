import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../../utils/apiClient';
import { useIsOwner } from '../../store/useAuthStore';
import { uiConfirm } from '../../store/useDialogStore';
import { formatDateDMY } from '../../utils/helpers';

interface Props { memberId: string; memberName: string }
type State =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'ready'; registered: boolean; registeredAt: string | null; deviceLabel: string };

/** Member page: is phone fingerprint check-in set up, and (owner) reset it for a new phone */
const MemberFingerprintStatus: React.FC<Props> = ({ memberId, memberName }) => {
  const isOwner = useIsOwner();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [justReset, setJustReset] = useState(false);
  const resultRef = useRef<HTMLSpanElement>(null);
  useEffect(() => { if (justReset) resultRef.current?.focus(); }, [justReset]);

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const res = await apiClient(`/api/users/${memberId}/passkey`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.data) throw new Error();
      setState({ kind: 'ready', registered: Boolean(body.data.registered), registeredAt: body.data.registeredAt || null, deviceLabel: body.data.deviceLabel || '' });
    } catch {
      setState({ kind: 'error' });
    }
  }, [memberId]);
  useEffect(() => { void load(); }, [load]);

  const reset = async () => {
    if (busy) return;
    const ok = await uiConfirm({
      title: 'Reset fingerprint check-in',
      subtitle: memberName,
      message: 'Their current phone stops checking them in. They can then set it up again on any phone from the member app.',
      confirmLabel: 'Reset',
      tone: 'brand',
      icon: 'question',
    });
    if (!ok) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiClient(`/api/users/${memberId}/passkey`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      setState({ kind: 'ready', registered: false, registeredAt: null, deviceLabel: '' });
      setJustReset(true);
    } catch {
      setError('Couldn’t reset it. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  if (state.kind === 'loading') return <span className="text-slate-500">Checking…</span>;
  if (state.kind === 'error') {
    return (
      <span className="flex flex-wrap items-center gap-x-3">
        <span className="text-slate-600">Couldn’t load this.</span>
        <button type="button" onClick={() => void load()} className="min-h-11 text-[13.5px] text-slate-900 underline decoration-slate-400 underline-offset-4 hover:decoration-slate-400">Try again</button>
      </span>
    );
  }
  if (!state.registered) {
    // After a reset the button is gone: land focus on the result so it is announced
    return <><span ref={resultRef} tabIndex={-1} className="outline-none" role={justReset ? 'status' : undefined}>{justReset ? 'Reset. Not set up' : 'Not set up'}</span><span className="mt-0.5 block text-[12.5px] text-slate-500">They can set it up in the member app, on their own phone.</span></>;
  }
  return (
    <span className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
      <span>
        Set up on {state.deviceLabel ? <>their {state.deviceLabel}</> : 'their phone'}
        {state.registeredAt && <> on <span className="font-mono">{formatDateDMY(state.registeredAt)}</span></>}
        <span className="mt-0.5 block text-[12.5px] text-slate-500">
          {isOwner ? 'New phone? Reset it, then they set it up again.' : 'New phone? The owner can reset it.'}
        </span>
        {error && <span role="alert" className="mt-1 block text-[12.5px] text-rose-600">{error}</span>}
      </span>
      {isOwner && (
        <button type="button" onClick={reset} aria-disabled={busy} className="btn-outline min-h-11 shrink-0 px-4 aria-disabled:opacity-60">
          {busy ? 'Resetting…' : 'Reset'}
        </button>
      )}
    </span>
  );
};

export default MemberFingerprintStatus;
