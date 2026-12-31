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
          ? 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))] pb-2'
          : 'bottom-0 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]'
      }`}
    >
      <div className="enter mx-auto max-w-[408px] rounded-[16px] border border-[rgb(var(--surface-200))] bg-white p-3 shadow-[var(--sh-lg)]">
        <div className="flex items-center gap-3">
          <img src={brand.logoUrl || '/icons/icon-192.png'} alt="" onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/icons/icon-192.png'; }} className="h-10 w-10 rounded-[12px] border border-[rgb(var(--surface-200))] object-contain" />
          <div className="flex-1 min-w-0 text-left">
            <p className="truncate text-[14px] font-semibold text-slate-900">Install {brand.name} Member</p>
            <p className="text-[12.5px] text-slate-500">Check in faster from your home screen</p>
          </div>
          <button type="button" onClick={install} className="btn-primary press min-h-11 shrink-0 px-3.5 text-[14px]">
            <Download size={15} aria-hidden="true" /> Install
          </button>
          <button type="button" onClick={dismiss} aria-label="Dismiss" className="m-icon-btn press -mr-1">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
};

export default MemberInstallBanner;
