import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useBrand } from '../hooks/useBrand';

/**
 * Global PWA install overlay.
 * - Install buttons call `notifyInstallAccepted(startUrl, appName)` after the user accepts the prompt.
 * - Shows an "installing" animation until the browser fires `appinstalled` (min ~2.5s), then
 *   "installed" and a system notification. If the browser never confirms (~20s), it says where to
 *   find the app instead of claiming success. Close appears after a few seconds.
 */

const EVT = 'pwa-install-accepted';
const MIN_ANIM_MS = 2500;
const MAX_WAIT_MS = 20000;
const CLOSE_AFTER_MS = 5000;

type Detail = { startUrl: string; appName: string };

// The overlay is lazy-loaded, so an accept can fire before it mounts — keep it for pickup
let pendingAccept: Detail | null = null;

export const notifyInstallAccepted = (startUrl: string, appName: string) => {
  pendingAccept = { startUrl, appName };
  window.dispatchEvent(new CustomEvent<Detail>(EVT, { detail: { startUrl, appName } }));
};

const showInstalledNotification = async ({ startUrl, appName }: Detail) => {
  if (!('Notification' in window)) return;
  try {
    let perm = Notification.permission;
    if (perm === 'default') perm = await Notification.requestPermission();
    if (perm !== 'granted') return;
    const opts: NotificationOptions & { data?: unknown } = {
      body: 'Installed successfully. Tap to open.',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: 'pwa-installed',
      data: { url: startUrl },
    };
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    if (reg) {
      await reg.showNotification(`${appName} installed`, opts);
    } else {
      const n = new Notification(`${appName} installed`, opts);
      n.onclick = () => { window.open(startUrl, '_blank'); n.close(); };
    }
  } catch { /* notifications are best-effort */ }
};

const InstallProgressOverlay: React.FC = () => {
  const { logoUrl } = useBrand();
  const appIconSrc = logoUrl || '/icons/icon-192.png';
  const [stage, setStage] = useState<'idle' | 'installing' | 'done' | 'openHint'>('idle');
  const [detail, setDetail] = useState<Detail>({ startUrl: '/', appName: (import.meta.env.VITE_GYM_NAME as string | undefined) || 'Gym' });
  const startedAt = useRef(0);
  const detailRef = useRef(detail);
  const timers = useRef<number[]>([]);
  const [canClose, setCanClose] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const clear = () => { timers.current.forEach(clearTimeout); timers.current = []; };

    const finish = (confirmed: boolean) => {
      if (!startedAt.current) return;
      const wait = Math.max(0, MIN_ANIM_MS - (Date.now() - startedAt.current));
      clear();
      timers.current.push(window.setTimeout(() => {
        startedAt.current = 0;
        if (confirmed) {
          setStage('done');
          showInstalledNotification(detailRef.current);
        } else {
          setStage('openHint');
        }
      }, wait));
    };

    const startInstalling = (d: Detail) => {
      pendingAccept = null;
      detailRef.current = d;
      setDetail(d);
      startedAt.current = Date.now();
      if (!openerRef.current) openerRef.current = document.activeElement as HTMLElement | null;
      setStage('installing');
      setCanClose(false);
      clear();
      timers.current.push(window.setTimeout(() => setCanClose(true), CLOSE_AFTER_MS));
      // Some browsers never fire `appinstalled`; don't spin forever, and don't claim success.
      timers.current.push(window.setTimeout(() => finish(false), MAX_WAIT_MS));
    };
    const onInstalled = () => finish(true);

    const onAccepted = (e: Event) => startInstalling((e as CustomEvent<Detail>).detail);

    window.addEventListener(EVT, onAccepted);
    window.addEventListener('appinstalled', onInstalled);
    if (pendingAccept) startInstalling(pendingAccept); // accepted before this chunk mounted
    return () => {
      clear();
      window.removeEventListener(EVT, onAccepted);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const closable = stage !== 'installing' || canClose;
  const close = () => {
    timers.current.forEach(clearTimeout); timers.current = [];
    startedAt.current = 0;
    setStage('idle');
    const back = openerRef.current;
    openerRef.current = null;
    if (back && document.contains(back)) back.focus();
  };

  // Focus moves into the sheet, to its main button once there is one
  useEffect(() => {
    if (stage === 'idle') return;
    (primaryRef.current || boxRef.current)?.focus();
  }, [stage]);

  // Escape closes (once closing is allowed); Tab stays inside the sheet
  useEffect(() => {
    if (stage === 'idle') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && closable) { e.preventDefault(); close(); return; }
      if (e.key !== 'Tab' || !boxRef.current) return;
      const stops = [...boxRef.current.querySelectorAll<HTMLElement>('button')];
      if (!stops.length) { e.preventDefault(); boxRef.current.focus(); return; }
      const first = stops[0], last = stops[stops.length - 1];
      const active = document.activeElement;
      if (!boxRef.current.contains(active) || (e.shiftKey && (active === first || active === boxRef.current))) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stage, closable]);

  if (stage === 'idle') return null;

  const title = stage === 'installing' ? `Installing ${detail.appName}…` : stage === 'openHint' ? 'Open it from your home screen' : `${detail.appName} is installed`;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-ink/70 p-4">
      <div ref={boxRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="install-overlay-title" aria-busy={stage === 'installing'}
        className="relative w-full max-w-xs rounded-[2px] border border-slate-200 bg-white p-6 text-center outline-none" style={{ background: 'rgb(var(--paper-hi))' }}>
        {closable && (
          <button type="button" onClick={close} aria-label="Close" className="absolute right-1 top-1 flex h-11 w-11 items-center justify-center text-slate-500 hover:text-slate-900">
            <X size={18} aria-hidden="true" />
          </button>
        )}

        <img src={appIconSrc} alt="" onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/icons/icon-192.png'; }}
          className="mx-auto mb-5 h-16 w-16 rounded-[12px] object-contain" />

        <p id="install-overlay-title" className="text-[18px] font-semibold text-slate-900">{title}</p>

        {stage === 'installing' ? (
          <>
            <p className="mt-1 text-[14px] text-slate-500" aria-live="polite">{canClose ? 'Still working. You can close this; the app keeps installing.' : 'Adding the app to your home screen.'}</p>
            <div className="mt-5 h-1 w-full overflow-hidden bg-slate-200" aria-hidden="true">
              <div className="h-full w-1/3 bg-foil animate-[installbar_1.4s_ease-in-out_infinite] motion-reduce:animate-none" />
            </div>
            <style>{`@keyframes installbar{0%{transform:translateX(-100%)}100%{transform:translateX(300%)}}`}</style>
          </>
        ) : stage === 'openHint' ? (
          <>
            <p className="mt-2 text-[14px] leading-relaxed text-slate-600">
              Your phone is still setting it up. Go to your home screen or app drawer and tap the <b className="text-slate-900">{detail.appName}</b> icon.
            </p>
            <button ref={primaryRef} type="button" onClick={close} className="mt-5 min-h-11 w-full rounded-[3px] border border-foil font-semibold text-slate-900 hover:bg-slate-100">OK</button>
          </>
        ) : (
          <>
            <p className="mt-2 text-[14px] leading-relaxed text-slate-600">
              Close this browser and tap the <b className="text-slate-900">{detail.appName}</b> icon on your home screen.
            </p>
            <p className="mt-2 text-[13px] text-slate-500">No icon yet? Give your phone a few seconds.</p>
            <button ref={primaryRef} type="button" onClick={close} className="mt-5 min-h-11 w-full rounded-[3px] border border-foil font-semibold text-slate-900 hover:bg-slate-100">Got it</button>
            <button type="button" onClick={close} className="mt-1 min-h-11 w-full text-[14px] text-slate-500 hover:text-slate-900">Keep using the browser</button>
          </>
        )}
      </div>
    </div>
  );
};

export default InstallProgressOverlay;
