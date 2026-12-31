import React, { useEffect, useId, useState } from 'react';
import toast from 'react-hot-toast';
import { Fingerprint, Loader2 } from 'lucide-react';
import { browserSupportsWebAuthn, startRegistration, startAuthentication } from '@simplewebauthn/browser';
import { apiFetch } from '../utils/apiFetch';
import { API_BASE_URL } from '../config/urls';

interface MemberFingerprintCardProps {
  token: string;
  checkedInToday?: boolean;
  onUnauthorized: () => void;
  onCheckedIn: (checkInTime: string, alreadyCheckedIn?: boolean) => void;
}

type Position = { latitude: number; longitude: number; accuracy?: number };
type Step = 'idle' | 'locating' | 'touch' | 'saving';

/** A name the member and the front desk recognise ("Android phone"), not a browser string */
export const deviceName = (ua: string = navigator.userAgent): string => {
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android phone';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows computer';
  return 'Phone';
};

const getCurrentPosition = (): Promise<Position> =>
  new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('This phone can’t share its location, and the gym needs it to check you in.'));
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      (err) => reject(new Error(err.code === err.PERMISSION_DENIED
        ? 'Allow location for this app so the gym can see you’re there, then try again.'
        : 'Couldn’t find where you are. Step near a window and try again.')),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );
  });

const STEP_TEXT: Record<Exclude<Step, 'idle'>, string> = {
  locating: 'Checking you’re at the gym…',
  touch: 'Touch the sensor or look at your phone…',
  saving: 'Checking you in…',
};

/** Phone fingerprint / face unlock check-in (a passkey bound to this one phone) */
const MemberFingerprintCard: React.FC<MemberFingerprintCardProps> = ({ token, checkedInToday, onUnauthorized, onCheckedIn }) => {
  const uid = useId();
  const [supported] = useState(() => { try { return browserSupportsWebAuthn(); } catch { return false; } });
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [step, setStep] = useState<Step>('idle');
  const [registered, setRegistered] = useState(false);
  const [geofenceEnabled, setGeofenceEnabled] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [statusFailed, setStatusFailed] = useState(false);
  const [statusTry, setStatusTry] = useState(0);

  useEffect(() => {
    if (!supported || !token) { setLoadingStatus(false); return; }
    let cancelled = false;
    setStatusFailed(false);
    apiFetch(`${API_BASE_URL}/api/member/passkey/status`, { headers: { Authorization: `Bearer ${token}` } })
      .then(async (res) => {
        if (res.status === 401) { onUnauthorized(); return; }
        const json = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok && json.status === 'success' && json.data) {
          setRegistered(Boolean(json.data.registered));
          setGeofenceEnabled(Boolean(json.data.geofenceEnabled));
        } else {
          setStatusFailed(true);
        }
      })
      // Not knowing must not look like "not set up": that would send them to get a working phone reset
      .catch(() => { if (!cancelled) setStatusFailed(true); })
      .finally(() => { if (!cancelled) setLoadingStatus(false); });
    return () => { cancelled = true; };
  }, [token, supported, onUnauthorized, statusTry]);

  if (!supported || checkedInToday || loadingStatus) return null;

  const busy = step !== 'idle';
  const post = (path: string, payload?: unknown) => apiFetch(`${API_BASE_URL}/api/member/passkey/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, ...(payload ? { 'Content-Type': 'application/json' } : {}) },
    ...(payload ? { body: JSON.stringify(payload) } : {}),
  });

  /** Runs one attempt; a closed prompt is a choice, anything else is said on the card */
  const attempt = async (work: () => Promise<void>, cancelledText: string) => {
    if (busy) return;
    setError('');
    setNote('');
    try {
      await work();
    } catch (err) {
      const e = err as { name?: string; message?: string };
      if (e?.name === 'NotAllowedError' || e?.name === 'AbortError') setNote(cancelledText);
      else setError(e?.message || 'That didn’t work. Please try again.');
    } finally {
      setStep('idle');
    }
  };

  const handleRegister = () => attempt(async () => {
    setStep('touch');
    const optRes = await post('register/options');
    if (optRes.status === 401) return onUnauthorized();
    const optJson = await optRes.json().catch(() => ({}));
    if (optRes.status === 409) throw new Error('Fingerprint check-in is set up on another phone. Ask the front desk to reset it, then set it up here.');
    if (!optRes.ok || !optJson.options) throw new Error(optJson.message || 'Couldn’t start the setup. Please try again.');

    const attestation = await startRegistration({ optionsJSON: optJson.options });
    setStep('saving');
    const verRes = await post('register/verify', { response: attestation, deviceLabel: deviceName() });
    if (verRes.status === 401) return onUnauthorized();
    const verJson = await verRes.json().catch(() => ({}));
    if (verRes.status === 409) throw new Error('Fingerprint check-in is set up on another phone. Ask the front desk to reset it, then set it up here.');
    if (!verRes.ok || verJson.status !== 'success') throw new Error(verJson.message || 'Setup didn’t work. Please try again.');
    setRegistered(true);
    setNote('Done. Next time, one touch checks you in.');
  }, 'Setup stopped. Nothing was changed.');

  const handleCheckIn = () => attempt(async () => {
    let coords: Partial<Position> = {};
    if (geofenceEnabled) {
      setStep('locating');
      coords = await getCurrentPosition();
    }
    setStep('touch');
    const optRes = await post('checkin/options');
    if (optRes.status === 401) return onUnauthorized();
    const optJson = await optRes.json().catch(() => ({}));
    if (!optRes.ok || !optJson.options) {
      if (optJson.alreadyCheckedIn && optJson.data?.checkInTime) { onCheckedIn(optJson.data.checkInTime, true); return; }
      if (optJson.code === 'NOT_SET_UP') setRegistered(false); // reset by the desk while the app was open
      throw new Error(optJson.message || 'Couldn’t start the check-in. Please try again.');
    }

    const assertion = await startAuthentication({ optionsJSON: optJson.options });
    setStep('saving');
    const verRes = await post('checkin/verify', { response: assertion, ...coords });
    if (verRes.status === 401) return onUnauthorized();
    const verJson = await verRes.json().catch(() => ({}));
    if (!verRes.ok || verJson.status !== 'success') {
      if (verJson.code === 'LOCATION_NEEDED') setGeofenceEnabled(true); // turned on while the app was open
      if (verJson.code === 'GYM_LOCATION_NOT_SET') setGeofenceEnabled(false); // turned off meanwhile
      throw new Error(verJson.message || 'Check-in didn’t work. Please try again.');
    }
    toast.success(verJson.message || 'Checked in');
    onCheckedIn(verJson.data?.checkInTime || new Date().toISOString(), Boolean(verJson.alreadyCheckedIn));
  }, 'You closed the prompt. No check-in made. On a new phone? Ask the front desk to reset fingerprint check-in.');

  if (statusFailed) {
    return (
      <section aria-labelledby={`${uid}-h`} className="m-card space-y-3">
        <h2 id={`${uid}-h`} className="m-title flex items-center gap-2"><Fingerprint size={18} className="text-brand-600" aria-hidden="true" />Fingerprint check-in</h2>
        <p className="text-[14px] text-slate-700">Couldn’t check whether it’s set up on this phone.</p>
        <button type="button" onClick={() => { setLoadingStatus(true); setStatusTry((n) => n + 1); }} className="btn-outline press min-h-11 px-4">Try again</button>
      </section>
    );
  }

  // A fingerprint proves who you are, not where you are: phone check-in waits for the gym's location
  if (registered && !geofenceEnabled) {
    return (
      <section aria-labelledby={`${uid}-h`} className="m-card space-y-2">
        <h2 id={`${uid}-h`} className="m-title flex items-center gap-2"><Fingerprint size={18} className="text-brand-600" aria-hidden="true" />Fingerprint check-in</h2>
        <p className="text-[14px] text-slate-700">Set up on this phone. It starts working once the gym adds its location, so it only checks you in when you’re really there.</p>
        <p className="text-[13.5px] text-slate-500">Until then, scan the code on the gym’s check-in screen.</p>
      </section>
    );
  }

  const label = registered ? 'Check in with your fingerprint' : 'Set up on this phone';
  return (
    <section aria-labelledby={`${uid}-h`} className="m-card space-y-3">
      <h2 id={`${uid}-h`} className="m-title flex items-center gap-2"><Fingerprint size={18} className="text-brand-600" aria-hidden="true" />Fingerprint check-in</h2>
      <p className="text-[14px] text-slate-700">
        {registered
          ? 'Your fingerprint or face unlock checks you in from this phone. It only works at the gym. New phone? Ask the front desk to reset it.'
          : 'Set it up once on this phone. After that, one touch of your fingerprint or a look at the screen checks you in.'}
      </p>
      <button
        type="button"
        onClick={registered ? handleCheckIn : handleRegister}
        aria-disabled={busy}
        className={`${registered ? 'btn-primary' : 'btn-outline'} press flex min-h-12 w-full items-center justify-center gap-2.5 rounded-[12px] text-[15px] aria-disabled:opacity-70`}
      >
        {busy ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : <Fingerprint size={18} strokeWidth={1.6} aria-hidden="true" />}
        {label}
      </button>
      <p role="status" className="text-[13px] text-slate-500 empty:!mt-0">{busy ? STEP_TEXT[step as Exclude<Step, 'idle'>] : note}</p>
      {error && <p role="alert" className="rounded-[10px] bg-[rgb(var(--c-rose-50))] px-3 py-2.5 text-[14px] text-[rgb(var(--c-rose-700))]">{error}</p>}
    </section>
  );
};

export default MemberFingerprintCard;
