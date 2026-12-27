import React, { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { notifyInstallAccepted } from './InstallProgressOverlay';
import { IOS_INSTALL_PARAM, isIOS, isStandaloneApp, openIOSInstallGuide } from '../utils/pwaInstall';
import { useBrand } from '../hooks/useBrand';

type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
declare global { interface Window { __memberInstallPrompt?: BIPEvent | null } }

const DISMISS_KEY = 'member-install-dismissed';

interface MemberInstallBannerProps {
  hasBottomNav?: boolean;
}

const MemberInstallBanner: React.FC<MemberInstallBannerProps> = ({ hasBottomNav = false }) => {
  const brand = useBrand();
  const [prompt, setPrompt] = useState<BIPEvent | null>(window.__memberInstallPrompt ?? null);
  const [hidden, setHidden] = useState(() => {
    try { return sessionStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; }
  });
  const [installed, setInstalled] = useState(isStandaloneApp());

  useEffect(() => {
    const onPrompt = (e: Event) => { e.preventDefault(); window.__memberInstallPrompt = e as BIPEvent; setPrompt(e as BIPEvent); };
    const onInstalled = () => { setInstalled(true); window.__memberInstallPrompt = null; };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  // Arrived from "Install" on another page (/member?install=ios): reopen the iPhone steps here.
  // Strip the flag FIRST so the address iPhone saves to the Home Screen is a clean /member.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(IOS_INSTALL_PARAM)) return;
    url.searchParams.delete(IOS_INSTALL_PARAM);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    if (!isIOS() || isStandaloneApp()) return;
    // Let the root-level guide mount its listener first
    const t = window.setTimeout(() => openIOSInstallGuide(`${brand.name} Member`, '/member'), 300);
    return () => window.clearTimeout(t);
  }, []);

  // iPhone/iPad (Safari, Chrome, Edge…) never fire beforeinstallprompt — show the banner anyway
  const ios = isIOS();
  if (installed || hidden || (!prompt && !ios)) return null;

  const dismiss = () => {
    setHidden(true);
    try { sessionStorage.setItem(DISMISS_KEY, '1'); } catch { /* ignore */ }
  };

  const install = async () => {
    if (ios) { openIOSInstallGuide(`${brand.name} Member`, '/member'); return; }
    if (!prompt) return;
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    window.__memberInstallPrompt = null;
    setPrompt(null);
    if (outcome === 'accepted') { notifyInstallAccepted('/member', `${brand.name} Member`); setInstalled(true); }
  };

  return (
    <div
      className={`fixed inset-x-0 z-40 px-3 ${
        hasBottomNav
          ? 'bottom-[calc(8.5rem+env(safe-area-inset-bottom))] pb-2'
          : 'bottom-0 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]'
      }`}
    >
      <div className="mx-auto max-w-sm bg-pwa-card border border-pwa-accent/40 rounded-2xl p-3 shadow-lg">
        <div className="flex items-center gap-3">
          <img src={brand.logoUrl || '/icons/icon-192.png'} alt="" onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/icons/icon-192.png'; }} className="w-10 h-10 rounded-xl object-contain" />
          <div className="flex-1 min-w-0 text-left">
            <p className="text-sm font-bold text-pwa-text">Install {brand.name} Member</p>
            <p className="text-[11px] text-pwa-muted">Quick check-in from your home screen</p>
          </div>
          <button onClick={install} className="flex items-center gap-1.5 px-3 py-2 bg-pwa-accent hover:opacity-90 text-pwa-accent-contrast text-xs font-bold rounded-xl">
            <Download size={14} /> Install
          </button>
          <button onClick={dismiss} aria-label="Dismiss" className="p-1 text-pwa-muted hover:text-pwa-text">
            <X size={16} />
          </button>
        </div>
      </div>
    </div>
  );
};

export default MemberInstallBanner;
