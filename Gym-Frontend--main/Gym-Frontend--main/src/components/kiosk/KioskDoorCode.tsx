import React, { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../../utils/apiFetch';
import { API_BASE_URL } from '../../config/urls';
import { kioskHeaders, isKioskUnpaired } from '../../utils/kiosk';

interface Props {
  /** Called when the server says this screen is no longer paired */
  onUnpaired: () => void;
}

/**
 * The live entrance code. It changes every 30 seconds, so only someone standing at the
 * screen can scan it: a photo sent to a friend at home has stopped working a minute later.
 */
const KioskDoorCode: React.FC<Props> = ({ onUnpaired }) => {
  const [qr, setQr] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const timer = useRef<number | null>(null);
  const unpairedRef = useRef(onUnpaired);
  unpairedRef.current = onUnpaired;

  useEffect(() => {
    let cancelled = false;
    const schedule = (sec: number) => {
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(load, sec * 1000);
    };
    async function load() {
      if (document.hidden) return schedule(5); // screen off: try again when it wakes
      try {
        const res = await apiFetch(`${API_BASE_URL}/api/attendance/kiosk/door-code`, { headers: kioskHeaders() });
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (isKioskUnpaired(res.status, body)) { unpairedRef.current(); return; }
        if (res.ok && body?.data?.qrDataUrl) {
          setQr(body.data.qrDataUrl);
          setFailed(false);
          schedule(Number(body.data.refreshIn) || 30);
          return;
        }
        // QR check-in switched off for this gym: hide the panel quietly
        if (res.status === 404 || res.status === 403) { setQr(null); setFailed(false); schedule(60); return; }
        setFailed(true);
        schedule(10);
      } catch {
        if (cancelled) return;
        setFailed(true);
        schedule(10);
      }
    }
    load();
    return () => {
      cancelled = true;
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, []);

  if (!qr && !failed) return null;

  return (
    <section aria-labelledby="door-code-h" className="kiosk-door">
      <div className="kiosk-door-qr">
        {qr
          ? <img src={qr} alt="Live check-in code for the member app" />
          : <div className="skeleton h-full w-full" aria-hidden="true" />}
      </div>
      <div className="min-w-0">
        <h2 id="door-code-h" className="kiosk-door-title">Have the app? Scan this</h2>
        <p className="kiosk-door-text">Open the member app and tap <span className="font-semibold text-slate-900">Check in</span>, then point your camera here.</p>
        <p className="kiosk-door-meta">
          {failed
            ? <><span className="inline-block h-2 w-2 rounded-full bg-amber-400" aria-hidden="true" /> Reconnecting…</>
            : <><span className="live-dot" aria-hidden="true" /> The code changes every 30 seconds.</>}
        </p>
      </div>
    </section>
  );
};

export default KioskDoorCode;
