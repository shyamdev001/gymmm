import { useSEO } from '../hooks/useSEO';
import React, { useState, useRef, useEffect } from 'react';
import toast from 'react-hot-toast';
import { Camera, Delete, QrCode } from 'lucide-react';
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
import { Reflective } from './kit/Kit';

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
  const [identifier, setIdentifier] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const loadingRef = useRef(false); // blocks a second tap or Enter before the first answer
  const [targetLength, setTargetLength] = useState<number>(4);
  const [collisionHint, setCollisionHint] = useState<string | null>(null);
  const [statusResult, setStatusResult] = useState<{
    type: 'success' | 'already' | 'error' | 'collision';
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
    const id = window.setInterval(() => setTick((n) => n + 1), 30000);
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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: targetId }),
      });

      const data = await response.json();

      if (isFeatureOff(response.status, data)) {
        setServerOff(true);
        setIdentifier('');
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
  keyStateRef.current = { identifier, targetLength, statusResult, blocked: isScanningQR || !!photoModalUserId };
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
        body: formData,
      });

      const data = await response.json();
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
  const initial = (brand.name || '?').trim().charAt(0).toUpperCase();
  const timeNow = new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
  // Shape only: digits add tabular figures, Clear stays at reading size
  // pressed-rubber patches: a firm bottom edge that the press sinks into
  const KEY = 'flex h-[72px] items-center justify-center rounded-[8px] border border-slate-300 bg-white font-numeral text-slate-900 shadow-[inset_0_-3px_0_rgb(var(--surface-300))] transition-[transform,box-shadow,background-color] duration-75 hover:bg-slate-50 active:translate-y-[2px] active:shadow-[inset_0_-1px_0_rgb(var(--surface-300))] motion-reduce:transition-none';
  const DIGIT = `${KEY} text-[28px] font-medium tabular-nums`;

  return (
    <main className="flex min-h-[100dvh] select-none flex-col items-center px-4 py-4 sm:px-5 sm:py-8">
      <p className="sr-only" aria-live="polite">{announce}</p>
      <header className="w-full max-w-md">
        <div className="flex items-center gap-3 pb-3">
          {brand.logoUrl ? <img src={brand.logoUrl} alt="" className="h-10 w-10 object-contain" /> : (
            <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-[2px] bg-brand-500 text-[19px] font-semibold leading-none text-brand-contrast">{initial.toUpperCase()}</span>
          )}
          <h1 className="text-[20px] font-[820] tracking-[-0.02em] [font-stretch:78%] text-slate-900">{brand.name}</h1>
          <p className="ml-auto text-[15px] font-medium tabular-nums text-slate-600" aria-hidden="true">{timeNow}</p>
        </div>
        <Reflective wide arrive />
      </header>

      <div className="relative mt-4 flex w-full max-w-md flex-1 flex-col justify-center px-4 py-5 sm:mt-6 sm:px-8 sm:py-10">
        {kioskOff ? (
          <section aria-labelledby="kiosk-off-h" className="space-y-3 text-center">
            <h2 id="kiosk-off-h" className="text-[24px] font-semibold leading-tight text-slate-900">Check-in here is turned off</h2>
            <p className="text-[16px] text-slate-700">Please check in at the front desk.</p>
          </section>
        ) : result ? (
          lapsed ? (
            <section role="status" aria-label="Membership has ended" className="space-y-6 border-l-2 border-oxblood pl-5">
              <h2 className="text-[28px] font-semibold leading-tight text-slate-900">
                {u?.name ? `${u.name}, your membership has ended` : 'Your membership has ended'}
              </h2>
              <p className="text-[16px] text-slate-700">
                {u?.plan ? `Your ${getPlanLabel(u.plan).replace(/\s*plan$/i, '')} plan ` : 'It '}ended{endedOn(u?.endDate) ? <> on <span className="font-mono text-slate-900">{endedOn(u?.endDate)}</span></> : null}.
              </p>
              <p className="text-[16px] text-slate-900">Please see the front desk to renew before you train.</p>
              <button ref={resultButtonRef} type="button" onClick={handleReset} className="btn-outline min-h-14 w-full text-[16px]">Done</button>
              <p className="text-[13px] text-slate-500">This screen clears by itself in a few seconds.</p>
            </section>
          ) : result.type === 'success' ? (
            <section role="status" aria-label="Checked in" className="space-y-6 text-center">
              {u?.photo
                ? <img src={u.photo} alt="" className="mx-auto h-28 w-28 rounded-[2px] object-cover" />
                : <span aria-hidden="true" className="dye mx-auto grid h-28 w-28 place-items-center rounded-[6px] text-[48px] font-[850] [font-stretch:78%]">{(u?.name || 'W').charAt(0).toUpperCase()}</span>}
              <div>
                <p className="text-[15px] text-slate-500">Checked in at <span className="font-mono text-slate-700">{timeNow}</span></p>
                <h2 className="mt-1 text-[34px] font-[820] leading-tight tracking-[-0.02em] [font-stretch:78%] text-slate-900">{u?.name || 'Welcome'}</h2>
                {u?.plan && <p className="mt-1 text-[15px] text-slate-600">{getPlanLabel(u.plan)}</p>}
              </div>
              {daysLeft !== null && (daysLeft === 0 ? (
                <p className="text-[20px] font-semibold text-amber-500">Your membership ends today</p>
              ) : (
                <p className={`stitch mx-auto flex w-48 flex-col items-center justify-center rounded-[6px] py-5 ${daysLeft <= 7 ? 'border-2 border-amber-500 bg-white text-amber-600' : 'dye stitch-on-dye'}`}>
                  <span className="block font-numeral text-[68px] leading-none">{daysLeft}</span>
                  <span className="mt-1 block text-[15px] font-bold [font-stretch:78%]">day{daysLeft === 1 ? '' : 's'} left</span>
                </p>
              ))}
              <button ref={resultButtonRef} type="button" onClick={handleReset} className="btn-outline min-h-14 w-full text-[16px]">Done</button>
              <p className="text-[13px] text-slate-500">This screen clears by itself in a few seconds.</p>
            </section>
          ) : result.type === 'already' ? (
            <section role="status" aria-label="Already checked in today" className="space-y-6 border-l-2 border-amber-500 pl-5">
              <h2 className="text-[26px] font-semibold text-slate-900">You’re already checked in today</h2>
              {result.message && <p className="text-[15px] text-slate-600">{result.message}</p>}
              <button ref={resultButtonRef} type="button" onClick={handleReset} className="btn-outline min-h-14 w-full text-[16px]">Done</button>
            </section>
          ) : (
            <section role="alert" className="space-y-6 border-l-2 border-oxblood pl-5">
              <h2 className="text-[26px] font-semibold text-slate-900">Couldn’t check you in</h2>
              <p className="text-[15px] text-slate-700">{result.message}</p>
              <button ref={resultButtonRef} type="button" onClick={handleReset} className="btn-outline min-h-14 w-full text-[16px]">Try again</button>
            </section>
          )
        ) : (
          <div className="space-y-6">
            <div className="space-y-3 text-center">
              <h2 className="mx-auto max-w-[18ch] text-[28px] font-[780] leading-[1.08] tracking-[-0.02em] [font-stretch:78%] text-slate-900">{prompt}</h2>
              {collisionHint && <p className="text-[15px] text-amber-500">{collisionHint}</p>}
            </div>

            <div aria-hidden="true" className={`flex justify-center ${slots > 6 ? 'gap-1.5 sm:gap-3' : 'gap-3'}`}>
              {Array.from({ length: slots }, (_, k) => (
                <span key={k} className={`flex h-16 items-end justify-center border-b-2 pb-2 font-mono leading-none text-slate-900 ${slots > 6 ? 'w-[22px] text-[24px] sm:w-9 sm:text-[30px]' : 'w-12 text-[34px]'} ${
                  k < identifier.length ? 'border-foil' : k === identifier.length ? 'border-slate-500' : 'border-slate-300'}`}>
                  {identifier[k] || ''}
                </span>
              ))}
            </div>
            <p className="text-center text-[13px] text-slate-500" aria-live="polite">{identifier.length} of {targetLength} digits</p>

            <div className="grid grid-cols-3 gap-3" role="group" aria-label="Number keys">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                <button key={digit} type="button" onClick={() => handleKeyPress(digit)} className={DIGIT}>{digit}</button>
              ))}
              <button type="button" onClick={handleClear} className={`${KEY} text-[17px] font-medium text-slate-600`}>Clear</button>
              <button type="button" onClick={() => handleKeyPress('0')} className={DIGIT}>0</button>
              <button type="button" onClick={handleDelete} aria-label="Delete the last digit" className={`${KEY} text-slate-600`}>
                <Delete size={26} aria-hidden="true" />
              </button>
            </div>

            <button type="button" onClick={() => { if (ready) submitCheckIn(); }} aria-disabled={!ready}
              className={`${ready || isLoading ? 'btn-primary' : 'inline-flex cursor-not-allowed items-center justify-center rounded-[6px] bg-[rgb(var(--heather))] font-bold text-slate-500'} min-h-16 w-full text-[18px]`}>
              {isLoading ? 'Checking in…' : 'Check in'}
            </button>

            <button type="button" onClick={() => { if (!isLoading) startQRScanner(); }} className="btn-outline min-h-12 w-full">
              <QrCode size={18} aria-hidden="true" /> Show my QR code instead
            </button>
          </div>
        )}
      </div>

      {isScanningQR && (
        <SheetDialog title="Show your QR code" subtitle="Open My QR code in the member app and hold it up to this camera." onRequestClose={() => void stopQRScanner()}
          footer={<button type="button" onClick={() => void stopQRScanner()} className="btn-outline min-h-12 w-full">Type my digits instead</button>}>
          <div className="relative mx-auto flex min-h-[280px] max-w-[320px] items-center justify-center overflow-hidden rounded-[4px] border border-slate-200 bg-ink">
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
                  <button ref={takePhotoRef} type="button" onClick={handleUploadPhotoAndCheckIn} aria-disabled={isUploadingPhoto} className="btn-primary min-h-14 w-full aria-disabled:opacity-60">
                    {isUploadingPhoto ? 'Checking in…' : 'Use this photo and check in'}
                  </button>
                  <button type="button" onClick={() => { if (!isUploadingPhoto) fileInputRef.current?.click(); }} className="btn-outline min-h-12 w-full">Take it again</button>
                </>
              ) : (
                <button ref={takePhotoRef} type="button" onClick={() => { if (!isUploadingPhoto) fileInputRef.current?.click(); }} aria-disabled={isUploadingPhoto} className="btn-primary min-h-14 w-full aria-disabled:opacity-60">
                  <Camera size={18} aria-hidden="true" /> {isUploadingPhoto ? 'Preparing photo…' : 'Take a photo'}
                </button>
              )}
              <button type="button" onClick={() => { if (!isUploadingPhoto) closePhotoModal(); }} className="min-h-11 w-full text-[14px] text-slate-500 hover:text-slate-900">Cancel</button>
            </div>
          }
        >
          {photoPreview ? (
            <img src={photoPreview} alt="Your photo" className="mx-auto h-40 w-40 rounded-full border border-foil/60 object-cover" />
          ) : (
            <p className="text-[14px] text-slate-600">Look straight at the camera, in good light.</p>
          )}
          <input type="file" accept="image/*" capture="user" ref={fileInputRef} onChange={handlePhotoSelect} className="hidden" tabIndex={-1} aria-hidden="true" />
        </SheetDialog>
      )}
    </main>
  );
};

export default CheckInPage;
