import { useSEO } from '../hooks/useSEO';
import React, { useState, useRef, useEffect } from 'react';
import toast from 'react-hot-toast';
import { Camera, Check, Clock3, Delete, PowerOff, QrCode, Smartphone, X } from 'lucide-react';
import SheetDialog from './Admin/SheetDialog';
import type { Html5Qrcode } from 'html5-qrcode';
import { compressImage } from '../utils/imageCompressor';
import { API_BASE_URL } from '../config/urls';
import { getPlanLabel } from '../utils/helpers';
import { apiFetch } from '../utils/apiFetch';
import { useBrand } from '../hooks/useBrand';
import { useFeatures } from '../hooks/useFeatures';
import { useGymInfoStore } from '../store/useGymInfoStore';
import { isFeatureOff } from '../config/features';
import KioskDoorCode from './kiosk/KioskDoorCode';
import { getKioskToken, setKioskToken, clearKioskToken, kioskHeaders, isKioskUnpaired, doorParam } from '../utils/kiosk';

const endedOn = (d: unknown) => {
  const t = typeof d === 'string' || d instanceof Date ? new Date(d) : null;
  return t && !Number.isNaN(t.getTime())
    ? t.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
    : '';
};

// Resolves once an element with this id is in the DOM (checked each animation frame)
const waitForElement = (id: string, timeoutMs = 3000) =>
  new Promise<HTMLElement>((resolve, reject) => {
    const started = performance.now();
    const check = () => {
      const el = document.getElementById(id);
      if (el) return resolve(el);
      if (performance.now() - started > timeoutMs) return reject(new Error(`#${id} did not mount`));
      requestAnimationFrame(check);
    };
    check();
  });

type Tone = 'ok' | 'warn' | 'bad';

/** The full-screen answer: tinted page, a face or an icon, one big line, the reason, Done */
const ResultScreen = ({ tone, label, role = 'status', ms, stamp, children }: {
  tone: Tone; label?: string; role?: 'status' | 'alert'; ms: number; stamp: number; children: React.ReactNode;
}) => (
  <section role={role} aria-label={label} className={`kiosk-result ${tone}`}>
    {children}
    <p className="kiosk-result-foot">This screen clears by itself in a few seconds.</p>
    <span key={stamp} aria-hidden="true" className="kiosk-countdown" style={{ animationDuration: `${ms}ms` }} />
  </section>
);

const Face = ({ user }: { user?: any }) => (user?.photo
  ? <img src={user.photo} alt="" className="kiosk-result-photo" />
  : <span aria-hidden="true" className="kiosk-result-photo kiosk-result-initials">{(user?.name || 'W').charAt(0).toUpperCase()}</span>);

const Badge = ({ tone }: { tone: Tone }) => (
  <span aria-hidden="true" className={`kiosk-result-icon ${tone}`}>
    {tone === 'ok' ? <Check size={56} strokeWidth={2.6} /> : tone === 'warn' ? <Clock3 size={52} strokeWidth={2.2} /> : <X size={56} strokeWidth={2.6} />}
  </span>
);

const CheckInPage: React.FC = () => {
  const brand = useBrand();
  const features = useFeatures();
  // The server said it's off (switched off after this page loaded its settings)
  const [serverOff, setServerOff] = useState(false);
  const kioskOff = !features.checkinKiosk || serverOff;
  // While off, look again every minute so the tablet comes back by itself once it's turned on
  useEffect(() => {
    if (!kioskOff) return;
    const id = window.setInterval(async () => {
      const store = useGymInfoStore.getState();
      store.invalidate();
      await store.fetchGymInfo();
      setServerOff(false); // the next check-in asks the server again anyway
    }, 60_000);
    return () => window.clearInterval(id);
  }, [kioskOff]);
  useSEO({ canonicalPath: '/check-in' });

  // A phone that scanned the live entrance code with its own camera lands here: send it on
  // to the member app, which checks the member in with that code.
  const [forwarding] = useState(() => {
    const door = doorParam();
    if (!door) return false;
    window.location.replace(`/member?door=${encodeURIComponent(door)}`);
    return true;
  });

  // Is this screen the gym's paired kiosk? Only a paired screen can check anyone in.
  // A screen holding a key opens straight on the keypad (no wait at 6 am); the key is checked
  // in the background and every punch is checked again by the server anyway.
  const [paired, setPaired] = useState<'yes' | 'no'>(() => (getKioskToken() ? 'yes' : 'no'));
  const markUnpaired = () => { clearKioskToken(); setPaired('no'); };
  useEffect(() => {
    if (!getKioskToken()) return;
    let cancelled = false;
    apiFetch(`${API_BASE_URL}/api/attendance/kiosk/session`, { headers: kioskHeaders() })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!cancelled && isKioskUnpaired(res.status, body)) markUnpaired();
      })
      .catch(() => { /* offline: stay on the keypad */ });
    return () => { cancelled = true; };
  }, []);
  const [pairCode, setPairCode] = useState('');
  const [pairing, setPairing] = useState(false);
  const [pairError, setPairError] = useState('');
  const submitPairCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pairing) return; // a double tap must not use the one-time code twice
    if (!/^\d{6}$/.test(pairCode)) {
      setPairError(pairCode ? `That code has ${pairCode.length} digits. It needs 6.` : 'Enter the 6-digit code from the staff app.');
      document.getElementById('kiosk-pair-code')?.focus();
      return;
    }
    setPairing(true);
    setPairError('');
    try {
      const res = await apiFetch(`${API_BASE_URL}/api/attendance/kiosk/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: pairCode, label: 'Check-in kiosk' }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.kioskToken) {
        setKioskToken(body.kioskToken);
        setPairCode('');
        setPaired('yes');
        toast.success('This screen is now the gym’s check-in kiosk.');
      } else {
        setPairError(body.message || 'That didn’t work. Ask staff for a new code.');
      }
    } catch {
      setPairError('No connection. Check the Wi-Fi and try again.');
    } finally {
      setPairing(false);
    }
  };

  const [identifier, setIdentifier] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const loadingRef = useRef(false); // blocks a second tap or Enter before the first answer
  const [targetLength, setTargetLength] = useState<number>(4);
  const [collisionHint, setCollisionHint] = useState<string | null>(null);
  const [statusResult, setStatusResult] = useState<{
    type: 'success' | 'already' | 'error' | 'collision' | 'denied';
    message: string;
    user?: any;
  } | null>(null);

  // Missing Photo Capture Modal State (holds the short-lived photo token from the server)
  const [photoModalUserId, setPhotoModalUserId] = useState<string | null>(null);
  const [photoModalUserName, setPhotoModalUserName] = useState<string>('');
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoBlob, setPhotoBlob] = useState<File | null>(null);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // QR Scanner State for Backup Punch In
  const [isScanningQR, setIsScanningQR] = useState(false);
  const resultButtonRef = useRef<HTMLButtonElement>(null);
  const takePhotoRef = useRef<HTMLButtonElement>(null);
  const [announce, setAnnounce] = useState('');
  const resultAtRef = useRef(0); // when a result appeared (a held or repeated Enter must not wipe it at once)
  const keyboardFocusRef = useRef(false); // true when focus was moved with Tab, false after a tap
  const [, setTick] = useState(0); // keeps the corner clock current
  useEffect(() => {
    const id = window.setInterval(() => setTick((n) => n + 1), 15000);
    return () => window.clearInterval(id);
  }, []);
  const scannerRef = useRef<Html5Qrcode | null>(null);
  // Camera session guards: startingRef blocks a 2nd session while the 1st is still loading
  // (scannerRef is only set after the async import); sessionRef changes on every stop, so a
  // start that resolves AFTER Cancel knows it is stale and shuts its camera down.
  const startingRef = useRef(false);
  const sessionRef = useRef(0);
  const lastScanTimestampRef = useRef<number>(0);
  const lastScannedCodeRef = useRef<string>('');

  // Auto-reset the shared kiosk so the next member never sees the previous person's result.
  // Success clears after 4s; "already checked in" / errors after 8s (time to read the message).
  useEffect(() => {
    if (!statusResult) return;
    const lapsed = typeof statusResult.user?.daysLeft === 'number' && statusResult.user.daysLeft < 0;
    const delay = statusResult.type === 'success' && !lapsed ? 4000 : 8000;
    const timer = setTimeout(() => {
      handleReset();
    }, delay);
    return () => clearTimeout(timer);
  }, [statusResult]);

  const handleReset = () => {
    setAnnounce(''); // nothing of the last member stays on the shared screen
    setIdentifier('');
    setTargetLength(4);
    setCollisionHint(null);
    setStatusResult(null);
    setPhotoModalUserId(null);
    setPhotoModalUserName('');
    setPhotoPreview(null);
    setPhotoBlob(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    stopQRScanner();
  };

  // Start Camera QR Scanner on Kiosk
  const startQRScanner = async () => {
    if (scannerRef.current || startingRef.current) return; // already starting/running (double tap)
    startingRef.current = true;
    const mySession = ++sessionRef.current;
    const isStale = () => mySession !== sessionRef.current;
    // The #kiosk-qr-reader element only exists while isScanningQR is true, so open the modal
    // FIRST and wait for React to mount it — Html5Qrcode throws if the element is missing.
    setIsScanningQR(true);
    try {
      const [{ Html5Qrcode }] = await Promise.all([
        import('html5-qrcode'),
        waitForElement('kiosk-qr-reader'),
      ]);
      if (isStale()) return; // cancelled while loading: never open the camera
      const scanner = new Html5Qrcode('kiosk-qr-reader');
      scannerRef.current = scanner;

      await scanner.start(
        { facingMode: 'user' },
        {
          fps: 10,
          qrbox: { width: 250, height: 250 },
          aspectRatio: 1.0,
        },
        (decodedText) => {
          const now = Date.now();
          if (
            decodedText === lastScannedCodeRef.current &&
            now - lastScanTimestampRef.current < 4000
          ) {
            return;
          }
          lastScannedCodeRef.current = decodedText;
          lastScanTimestampRef.current = now;

          // Process the scanned QR code
          const cleaned = decodedText.trim();
          stopQRScanner();
          submitCheckIn(cleaned);
        },
        () => {
          // No QR detected in frame - ignore
        }
      );
      if (isStale()) {
        // Cancelled while the camera was starting: release the MediaStream now
        try { if (scanner.isScanning) await scanner.stop(); scanner.clear(); } catch { /* ignore */ }
        if (scannerRef.current === scanner) scannerRef.current = null;
      }
    } catch (err: any) {
      if (isStale()) return;
      console.error('Kiosk camera start error:', err);
      toast.error('The camera didn’t start. Allow camera access, or type your digits.');
      try { scannerRef.current?.clear(); } catch { /* not started */ }
      scannerRef.current = null;
      setIsScanningQR(false);
    } finally {
      startingRef.current = false;
    }
  };

  const stopQRScanner = async () => {
    sessionRef.current += 1; // invalidates any start still in flight
    try {
      if (scannerRef.current) {
        if (scannerRef.current.isScanning) {
          await scannerRef.current.stop();
        }
        scannerRef.current.clear();
        scannerRef.current = null;
      }
    } catch (err) {
      console.warn('Error stopping kiosk camera:', err);
    } finally {
      setIsScanningQR(false);
    }
  };

  // Clean up scanner on unmount
  useEffect(() => {
    return () => {
      sessionRef.current += 1; // a start still in flight will shut itself down
      const sc = scannerRef.current;
      scannerRef.current = null;
      if (sc?.isScanning) sc.stop().then(() => sc.clear()).catch(() => {});
    };
  }, []);

  const handleKeyPress = (num: string) => {
    if (identifier.length < 10) {
      setIdentifier((prev) => prev + num);
    }
  };

  const handleDelete = () => {
    setIdentifier((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    setIdentifier('');
    // Back to the normal 4-digit entry (a previous collision asked for 5-6 digits)
    setTargetLength(4);
    setCollisionHint(null);
  };

  // Close the selfie step and forget its photo, so it can never be uploaded for the next member
  const closePhotoModal = () => {
    setPhotoModalUserId(null);
    setPhotoModalUserName('');
    setPhotoPreview(null);
    setPhotoBlob(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    setIdentifier('');
    setTargetLength(4);
    setCollisionHint(null);
  };

  const submitCheckIn = async (idToSubmit?: string) => {
    const targetId = (idToSubmit || identifier).trim();
    if (!targetId || loadingRef.current || kioskOff) return;

    loadingRef.current = true;
    setIsLoading(true);

    try {
      const response = await apiFetch(`${API_BASE_URL}/api/attendance/public-check-in`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...kioskHeaders() },
        body: JSON.stringify({ identifier: targetId }),
      });

      const data = await response.json();

      if (isFeatureOff(response.status, data)) {
        setServerOff(true);
        setIdentifier('');
        return;
      }

      if (isKioskUnpaired(response.status, data)) {
        setIdentifier('');
        markUnpaired();
        return;
      }

      // Ended plan, unconfirmed join or paused: nothing recorded, the front desk was told
      if (data.status === 'denied') {
        setStatusResult({ type: 'denied', message: data.message, user: data.user });
        return;
      }

      if (data.status === 'photo_required') {
        // Fresh selfie state for THIS member
        setPhotoPreview(null);
        setPhotoBlob(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
        setPhotoModalUserId(data.photoToken);
        setPhotoModalUserName(data.name || 'Member');
        return;
      }

      if (data.status === 'collision') {
        const nextRequiredLen = data.requiredLength || (targetId.length + 1);
        setTargetLength(nextRequiredLen);
        // Clear the box: the extra digit goes at the FRONT of the suffix (3210 -> 43210),
        // so appending to what was typed would send the wrong number.
        setIdentifier('');
        setCollisionHint('Two members share those digits.');
        setAnnounce(`Two members share those digits. Type the last ${nextRequiredLen} digits of your phone number.`);
        setStatusResult(null);
        return;
      }

      if (!response.ok) {
        setStatusResult({
          type: 'error',
          message: data.message || 'That didn’t work. Please check in at the front desk.',
        });
        return;
      }

      if (data.alreadyCheckedIn) {
        setStatusResult({
          type: 'already',
          message: data.message,
          user: data.user,
        });
      } else {
        setStatusResult({
          type: 'success',
          message: data.message,
          user: data.user,
        });
      }
    } catch (err) {
      console.error('Check-in network error:', err);
      setStatusResult({
        type: 'error',
        message: 'No connection right now. Try again, or check in at the front desk.',
      });
    } finally {
      loadingRef.current = false;
      setIsLoading(false);
    }
  };

  // Hardware keyboard (many kiosks have one): digits, Backspace, Escape, Enter
  const keyStateRef = useRef({ identifier, targetLength, statusResult, blocked: false });
  keyStateRef.current = { identifier, targetLength, statusResult, blocked: isScanningQR || !!photoModalUserId || paired !== 'yes' || forwarding };
  const actionsRef = useRef({ handleReset, handleClear, submitCheckIn });
  actionsRef.current = { handleReset, handleClear, submitCheckIn };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = keyStateRef.current;
      const act = actionsRef.current;
      if (e.key === 'Tab') keyboardFocusRef.current = true;
      if (st.blocked || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      // a button reached with Tab keeps its own Enter (open the QR camera, press a key, ...)
      const target = e.target as HTMLElement | null;
      if (e.key === 'Enter' && keyboardFocusRef.current && target instanceof HTMLButtonElement) return;
      if (st.statusResult) {
        if (e.key === 'Escape' || (e.key === 'Enter' && Date.now() - resultAtRef.current > 600)) { e.preventDefault(); act.handleReset(); }
        else if (e.key === 'Enter') e.preventDefault();
        return;
      }
      if (/^[0-9]$/.test(e.key)) { e.preventDefault(); setIdentifier((prev) => (prev.length < 10 ? prev + e.key : prev)); }
      else if (e.key === 'Backspace') { e.preventDefault(); setIdentifier((prev) => prev.slice(0, -1)); }
      else if (e.key === 'Escape') { e.preventDefault(); act.handleClear(); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        if (st.identifier.length >= st.targetLength) act.submitCheckIn(st.identifier);
      }
    };
    const onPointer = () => { keyboardFocusRef.current = false; };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('pointerdown', onPointer); };
  }, []);

  // A shared screen forgets: half-typed digits and the "two members" step clear after 30 s idle
  useEffect(() => {
    if ((!identifier && !collisionHint) || statusResult || photoModalUserId || isScanningQR) return;
    const t = window.setTimeout(() => { handleClear(); setAnnounce(''); }, 30000);
    return () => window.clearTimeout(t);
  }, [identifier, collisionHint, statusResult, photoModalUserId, isScanningQR]);

  // An abandoned photo step closes after a minute (never while a photo is uploading)
  useEffect(() => {
    if (!photoModalUserId || isUploadingPhoto) return;
    const t = window.setTimeout(() => closePhotoModal(), 60000);
    return () => window.clearTimeout(t);
  }, [photoModalUserId, photoPreview, isUploadingPhoto]);

  // The camera never stays on for the next person: it switches off after a minute
  useEffect(() => {
    if (!isScanningQR) return;
    const t = window.setTimeout(() => { void stopQRScanner(); }, 60000);
    return () => window.clearTimeout(t);
  }, [isScanningQR]);

  // Say the outcome out loud (the result screen itself appears already filled)
  useEffect(() => {
    if (!statusResult) return;
    resultAtRef.current = Date.now();
    const who = statusResult.user?.name;
    const dl = typeof statusResult.user?.daysLeft === 'number' ? statusResult.user.daysLeft : null;
    setAnnounce((statusResult.type === 'success' || statusResult.type === 'already') && dl !== null && dl < 0
      ? `${who ? `${who}, y` : 'Y'}our membership has ended. Please see the front desk to renew.`
      : statusResult.type === 'success'
      ? `Checked in${who ? `, ${who}` : ''}.${dl !== null ? (dl === 0 ? ' Your membership ends today.' : ` ${dl} day${dl === 1 ? '' : 's'} left.`) : ''}`
      : statusResult.type === 'already' ? 'You’re already checked in today.'
      : `Couldn’t check you in. ${statusResult.message}`);
  }, [statusResult]);

  // The result takes over the screen: put focus on its button so Enter or a tap clears it
  useEffect(() => {
    if (statusResult) resultButtonRef.current?.focus();
  }, [statusResult]);

  // Handle Photo Capture from Smartphone Camera / File Input
  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setIsUploadingPhoto(true);
      // Compress iPhone/Android high-res photo to ~40KB in browser
      const compressed = await compressImage(file, { maxWidth: 400, maxHeight: 400, quality: 0.82 });
      setPhotoPreview(compressed.dataUrl);
      setPhotoBlob(compressed.file);
    } catch (err) {
      console.error('Image compression failed:', err);
      toast.error('That photo didn’t work. Take it again.');
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  // Upload compressed photo and complete check-in
  const handleUploadPhotoAndCheckIn = async () => {
    if (!photoBlob || !photoModalUserId || isUploadingPhoto) return;

    setIsUploadingPhoto(true);
    try {
      const formData = new FormData();
      formData.append('photoToken', photoModalUserId);
      formData.append('photo', photoBlob);

      const response = await apiFetch(`${API_BASE_URL}/api/attendance/upload-photo`, {
        method: 'POST',
        headers: kioskHeaders(),
        body: formData,
      });

      const data = await response.json();
      if (isKioskUnpaired(response.status, data)) {
        closePhotoModal();
        markUnpaired();
        return;
      }
      if (!response.ok) {
        if ([401, 403, 409, 410].includes(response.status)) {
          // the photo link has expired or was used: start again from the digits
          closePhotoModal();
          setStatusResult({ type: 'error', message: data.message || 'That took too long. Type your digits again.' });
          return;
        }
        toast.error(data.message || 'The photo didn’t upload. Try again.');
        return;
      }

      if (data.photoPendingApproval) toast.success('Photo sent. The front desk will approve it.');
      closePhotoModal();

      setStatusResult({
        type: 'success',
        message: data.message,
        user: data.user,
      });
    } catch (err) {
      console.error('Error uploading photo:', err);
      toast.error('No connection. Try again, or ask the front desk.');
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const slots = Math.max(targetLength, identifier.length);
  const ready = identifier.length >= targetLength && !isLoading;
  const prompt = targetLength >= 10 ? 'Type your 10-digit mobile number' : `Type the last ${targetLength} digits of your phone number`;
  const result = statusResult;
  const u = result?.user;
  const daysLeft = typeof u?.daysLeft === 'number' ? u.daysLeft : null;
  // Ended plans get their own screen on a first check-in and on a repeat one alike
  const lapsed = (result?.type === 'success' || result?.type === 'already') && daysLeft !== null && daysLeft < 0;
  // How long the result stays up (the bar along the bottom runs down over the same time)
  const resultMs = result?.type === 'success' && !lapsed ? 4000 : 8000;
  const initial = (brand.name || '?').trim().charAt(0).toUpperCase();
  const now = new Date();
  const timeNow = now.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
  const dateNow = now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });
  const firstName = (u?.name || '').trim().split(/\s+/)[0] || '';
  const planName = u?.plan ? getPlanLabel(u.plan) : '';

  const doneButton = (label = 'Done') => (
    <button ref={resultButtonRef} type="button" onClick={handleReset} className="kiosk-done press">{label}</button>
  );

  return (
    <main className="kiosk select-none">
      <p className="sr-only" aria-live="polite">{announce}</p>
      <header className="kiosk-top">
        {brand.logoUrl
          ? <img src={brand.logoUrl} alt="" className="kiosk-logo" />
          : <span aria-hidden="true" className="kiosk-logo-fallback">{initial}</span>}
        <div className="min-w-0">
          <h1 className="kiosk-gym truncate">{brand.name}</h1>
          <p className="kiosk-gym-sub">Member check-in</p>
        </div>
        <div className="ml-auto text-right" aria-hidden="true">
          <p className="kiosk-clock">{timeNow}</p>
          <p className="kiosk-date">{dateNow}</p>
        </div>
      </header>

      <div className="kiosk-main">
        {forwarding ? (
          <p role="status" className="kiosk-sub text-center">Opening the member app…</p>
        ) : kioskOff ? (
          <section aria-labelledby="kiosk-off-h" className="kiosk-card kiosk-narrow enter text-center">
            <span aria-hidden="true" className="kiosk-icon-tile mx-auto"><PowerOff size={28} /></span>
            <h2 id="kiosk-off-h" className="kiosk-title mt-5">Check-in here is turned off</h2>
            <p className="kiosk-sub mt-3">Please check in at the front desk.</p>
          </section>
        ) : paired === 'no' ? (
          <section aria-labelledby="pair-h" className="kiosk-card kiosk-narrow enter">
            <div>
              <h2 id="pair-h" className="kiosk-title">Checking in?</h2>
              <p className="kiosk-sub mt-3">Use the member app on your phone, or the check-in screen at the gym’s front desk.</p>
              <a href="/member" className="btn-primary press mt-6 inline-flex min-h-14 w-full items-center justify-center gap-2 text-[17px]">
                <Smartphone size={20} aria-hidden="true" /> Open the member app
              </a>
            </div>
            <form onSubmit={submitPairCode} className="mt-8 space-y-3 border-t border-slate-200 pt-7" noValidate>
              <h3 className="text-[17px] font-semibold text-slate-900">Staff: make this screen the kiosk</h3>
              <p className="text-[15px] leading-relaxed text-slate-600">The owner opens Attendance in the staff app and taps <span className="font-semibold text-slate-900">Set up a kiosk</span>. Type the 6-digit code here.</p>
              <label htmlFor="kiosk-pair-code" className="sr-only">Pairing code</label>
              <input id="kiosk-pair-code" type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="one-time-code" enterKeyHint="go" required maxLength={6} value={pairCode}
                onChange={(e) => { setPairCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setPairError(''); }}
                aria-invalid={Boolean(pairError)} aria-describedby={pairError ? 'kiosk-pair-err' : undefined}
                className="input-field kiosk-pair-input" placeholder="000000" />
              {pairError && <p id="kiosk-pair-err" role="alert" className="desk-error text-[15px]">{pairError}</p>}
              <button type="submit" aria-disabled={pairing} className="btn-outline press inline-flex min-h-14 w-full items-center justify-center gap-2 text-[16px] aria-disabled:opacity-70">
                {pairing && <span className="btn-spinner" aria-hidden="true" />}
                {pairing ? 'Setting up…' : 'Set up this screen'}
              </button>
            </form>
          </section>
        ) : result ? (
          lapsed ? (
            <ResultScreen ms={resultMs} stamp={resultAtRef.current} tone="warn" label="Membership has ended">
              <Badge tone="warn" />
              <h2>{u?.name ? `${u.name}, your membership has ended` : 'Your membership has ended'}</h2>
              <p className="kiosk-result-line">
                {u?.plan ? `Your ${getPlanLabel(u.plan).replace(/\s*plan$/i, '')} plan ` : 'It '}ended{endedOn(u?.endDate) ? <> on <b className="font-semibold">{endedOn(u?.endDate)}</b></> : null}.
              </p>
              <p className="kiosk-result-help">Please see the front desk to renew before you train.</p>
              {doneButton()}
            </ResultScreen>
          ) : result.type === 'success' ? (
            <ResultScreen ms={resultMs} stamp={resultAtRef.current} tone="ok" label="Checked in">
              <span className="kiosk-face-wrap">
                <Face user={u} />
                <span aria-hidden="true" className="kiosk-face-tick"><Check size={26} strokeWidth={3} /></span>
              </span>
              <p className="kiosk-result-line">{firstName ? `Welcome, ${firstName}` : 'Welcome'} · checked in at {timeNow}</p>
              <h2>{u?.name || 'Welcome'}</h2>
              {(planName || daysLeft !== null) && (
                <div className="kiosk-result-facts">
                  {planName && <span className="kiosk-fact">{planName}</span>}
                  {daysLeft !== null && (daysLeft === 0 ? (
                    <span className="kiosk-fact is-warn"><b>Your membership ends today</b></span>
                  ) : (
                    <span className={`kiosk-fact ${daysLeft <= 7 ? 'is-warn' : ''}`}><b>{daysLeft}</b> day{daysLeft === 1 ? '' : 's'} left</span>
                  ))}
                </div>
              )}
              {daysLeft !== null && daysLeft >= 0 && daysLeft <= 7 && (
                <p className="kiosk-result-help">Renew at the front desk or in the member app to keep training.</p>
              )}
              {doneButton()}
            </ResultScreen>
          ) : result.type === 'denied' ? (
            <ResultScreen ms={resultMs} stamp={resultAtRef.current} tone="bad" role="alert" label="Can’t check in yet">
              <Badge tone="bad" />
              <h2>{u?.name ? `${u.name}, please see the front desk` : 'Please see the front desk'}</h2>
              <p className="kiosk-result-line">{result.message}</p>
              <p className="kiosk-result-help">Nothing was recorded. The front desk can help you.</p>
              {doneButton()}
            </ResultScreen>
          ) : result.type === 'already' ? (
            <ResultScreen ms={resultMs} stamp={resultAtRef.current} tone="ok" label="Already checked in today">
              {u ? <Face user={u} /> : <Badge tone="ok" />}
              <h2>You’re already checked in today</h2>
              {result.message && <p className="kiosk-result-line">{result.message}</p>}
              <p className="kiosk-result-help">Have a good workout. There’s no need to check in again.</p>
              {doneButton()}
            </ResultScreen>
          ) : (
            <ResultScreen ms={resultMs} stamp={resultAtRef.current} tone="bad" role="alert">
              <Badge tone="bad" />
              <h2>Couldn’t check you in</h2>
              <p className="kiosk-result-line">{result.message}</p>
              <p className="kiosk-result-help">Check the digits and try again. The front desk can help.</p>
              {doneButton('Try again')}
            </ResultScreen>
          )
        ) : (
          <div className="kiosk-stage enter">
            <section aria-labelledby="kiosk-prompt" className="kiosk-card kiosk-pad-card">
              <div className="text-center">
                <h2 id="kiosk-prompt" className="kiosk-title kiosk-prompt">{prompt}</h2>
                {collisionHint && <p className="kiosk-hint mt-2">{collisionHint}</p>}
              </div>

              <div aria-hidden="true" className={`kiosk-slots ${slots > 6 ? 'is-long' : ''}`}>
                {Array.from({ length: slots }, (_, k) => (
                  <span key={k} className={k < identifier.length ? 'is-filled' : k === identifier.length ? 'is-next' : ''}>
                    {identifier[k] || ''}
                  </span>
                ))}
              </div>
              <p className="kiosk-count" aria-live="polite">{identifier.length} of {targetLength} digits</p>

              <div className="kiosk-pad" role="group" aria-label="Number keys">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                  <button key={digit} type="button" onClick={() => handleKeyPress(digit)} className="kiosk-key">{digit}</button>
                ))}
                <button type="button" onClick={handleClear} className="kiosk-key is-quiet">Clear</button>
                <button type="button" onClick={() => handleKeyPress('0')} className="kiosk-key">0</button>
                <button type="button" onClick={handleDelete} aria-label="Delete the last digit" className="kiosk-key is-quiet">
                  <Delete size={28} aria-hidden="true" />
                </button>
              </div>

              <button type="button" onClick={() => { if (ready) submitCheckIn(); }} aria-disabled={!ready} aria-busy={isLoading || undefined}
                className={`kiosk-go ${ready || isLoading ? 'is-ready' : ''}`}>
                {isLoading && <span className="btn-spinner" aria-hidden="true" />}
                {isLoading ? 'Checking in…' : 'Check in'}
              </button>
            </section>

            <aside className="kiosk-aside" aria-label="Other ways to check in">
              {features.checkinQr && <KioskDoorCode onUnpaired={markUnpaired} />}
              <button type="button" onClick={() => { if (!isLoading) startQRScanner(); }} className="kiosk-alt press">
                <span aria-hidden="true" className="kiosk-icon-tile is-small"><QrCode size={22} /></span>
                <span className="min-w-0 text-left">
                  <b className="block">Show my QR code instead</b>
                  <span className="block text-[14px] font-normal text-slate-500">Hold the member app’s code up to this camera.</span>
                </span>
              </button>
              <p className="kiosk-help-line">Stuck? The front desk can check you in.</p>
            </aside>
          </div>
        )}
      </div>

      {isScanningQR && (
        <SheetDialog title="Show your QR code" subtitle="Open My QR code in the member app and hold it up to this camera." onRequestClose={() => void stopQRScanner()}
          footer={<button type="button" onClick={() => void stopQRScanner()} className="btn-outline min-h-12 w-full">Type my digits instead</button>}>
          <div className="relative mx-auto flex min-h-[280px] max-w-[340px] items-center justify-center overflow-hidden rounded-2xl border border-slate-200 bg-ink">
            <div id="kiosk-qr-reader" className="w-full" />
          </div>
        </SheetDialog>
      )}

      {photoModalUserId && (
        <SheetDialog
          title="Add a photo of your face"
          subtitle={`Hi ${photoModalUserName}. The front desk uses it to know it’s you. You only do this once.`}
          onRequestClose={() => { if (!isUploadingPhoto) closePhotoModal(); }}
          closeOnBackdrop={false}
          initialFocusRef={takePhotoRef}
          footer={
            <div className="space-y-2">
              {photoPreview ? (
                <>
                  <button ref={takePhotoRef} type="button" onClick={handleUploadPhotoAndCheckIn} aria-disabled={isUploadingPhoto} className="btn-primary inline-flex min-h-14 w-full items-center justify-center gap-2 text-[16px] aria-disabled:opacity-70">
                    {isUploadingPhoto && <span className="btn-spinner" aria-hidden="true" />}
                    {isUploadingPhoto ? 'Checking in…' : 'Use this photo and check in'}
                  </button>
                  <button type="button" onClick={() => { if (!isUploadingPhoto) fileInputRef.current?.click(); }} className="btn-outline min-h-12 w-full">Take it again</button>
                </>
              ) : (
                <button ref={takePhotoRef} type="button" onClick={() => { if (!isUploadingPhoto) fileInputRef.current?.click(); }} aria-disabled={isUploadingPhoto} className="btn-primary inline-flex min-h-14 w-full items-center justify-center gap-2 text-[16px] aria-disabled:opacity-70">
                  {isUploadingPhoto ? <span className="btn-spinner" aria-hidden="true" /> : <Camera size={18} aria-hidden="true" />} {isUploadingPhoto ? 'Preparing photo…' : 'Take a photo'}
                </button>
              )}
              <button type="button" onClick={() => { if (!isUploadingPhoto) closePhotoModal(); }} className="min-h-11 w-full rounded-[10px] text-[14px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900">Cancel</button>
            </div>
          }
        >
          {photoPreview ? (
            <img src={photoPreview} alt="Your photo" className="mx-auto h-44 w-44 rounded-full border-4 border-white object-cover shadow-lg" />
          ) : (
            <div className="flex items-center gap-4 rounded-xl bg-slate-50 p-4">
              <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-white text-slate-600 shadow-sm"><Camera size={22} /></span>
              <p className="text-[15px] text-slate-600">Look straight at the camera, in good light.</p>
            </div>
          )}
          <input type="file" accept="image/*" capture="user" ref={fileInputRef} onChange={handlePhotoSelect} className="hidden" tabIndex={-1} aria-hidden="true" />
        </SheetDialog>
      )}
    </main>
  );
};

export default CheckInPage;
