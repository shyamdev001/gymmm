import React, { useEffect, useState } from 'react';
import { ArrowRight, Check, Copy, MoreHorizontal, PlusSquare, Share, X } from 'lucide-react';
import {
  IOS_GUIDE_EVENT, IOS_INSTALL_PARAM, getIOSInstallContext, isOnAppPage, takePendingIOSGuide, type IOSInstallContext
} from '../utils/pwaInstall';
import { useBrand } from '../hooks/useBrand';

type Detail = { appName: string; startPath: string };
type Step = { icon: React.ReactNode; text: React.ReactNode };

const ShareIcon = () => <Share size={14} className="inline -mt-1 mx-0.5 text-brand-400" />;

/**
 * Step-by-step "Add to Home Screen" sheet for iPhone/iPad.
 * Apple does not allow websites to show an install prompt, so the user has to add the app by hand.
 * Opened from anywhere with `openIOSInstallGuide(appName, startPath)`.
 */
const IOSInstallGuide: React.FC = () => {
  const { logoUrl } = useBrand();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [context, setContext] = useState<IOSInstallContext>('safari');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const show = (d: Detail) => {
      takePendingIOSGuide();
      setDetail(d);
      setContext(getIOSInstallContext());
      setCopied(false);
    };
    const onOpen = (e: Event) => show((e as CustomEvent<Detail>).detail);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDetail(null); };
    window.addEventListener(IOS_GUIDE_EVENT, onOpen);
    // Opened before this lazy chunk mounted
    const pending = takePendingIOSGuide();
    if (pending) show(pending);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener(IOS_GUIDE_EVENT, onOpen);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  if (!detail) return null;

  const close = () => setDetail(null);
  const link = new URL(detail.startPath, window.location.origin).href;
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      /* clipboard blocked: the link below is selectable, so it can still be copied by hand */
    }
  };

  // iPhone saves the CURRENT page. If we're not on the app's page (e.g. the website),
  // the icon would open the website — so go to the app page first, then show the steps there.
  const wrongPage = !isOnAppPage(detail.startPath);
  const goToAppPage = () => {
    const url = new URL(detail.startPath, window.location.origin);
    url.searchParams.set(IOS_INSTALL_PARAM, 'ios');
    window.location.assign(url.href);
  };

  const steps: Step[] =
    context === 'in-app'
      ? [
          { icon: <MoreHorizontal size={16} />, text: <>This in-app browser can&apos;t install apps. Tap <b>⋯</b> (or the compass icon) and choose <b>Open in Safari</b> — or copy the link below and paste it into Safari.</> },
          { icon: <Share size={16} />, text: <>In Safari, tap <b>Share</b> <ShareIcon /> → <b>Add to Home Screen</b> → <b>Add</b>.</> },
        ]
      : context === 'chrome'
        ? [
            { icon: <Share size={16} />, text: <>Tap the <b>Share</b> icon <ShareIcon /> at the <b>right end of Chrome&apos;s address bar</b> (top of the screen). <span className="text-slate-400">No icon? Tap <b>⋯</b> (bottom right) → <b>Share</b>.</span></> },
            { icon: <PlusSquare size={16} />, text: <>Scroll down and tap <b>Add to Home Screen</b>.</> },
            { icon: <Check size={16} />, text: <>If you see <b>Open as Web App</b>, keep it on. Then tap <b>Add</b>.</> },
          ]
      : context === 'other-browser'
        ? [
            { icon: <Share size={16} />, text: <>Tap <b>Share</b> <ShareIcon /> — it&apos;s in the address bar or the <b>⋯</b> menu.</> },
            { icon: <PlusSquare size={16} />, text: <>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</> },
            { icon: <MoreHorizontal size={16} />, text: <>Don&apos;t see it? This needs iOS 16.4 or newer — or open the link below in <b>Safari</b>.</> },
          ]
        : [
            { icon: <Share size={16} />, text: <>Tap the <b>Share</b> button <ShareIcon /> in Safari&apos;s toolbar. <span className="text-slate-400">On iOS 26, tap <b>⋯</b> first, then <b>Share</b>.</span></> },
            { icon: <PlusSquare size={16} />, text: <>Scroll down the list and tap <b>Add to Home Screen</b>.</> },
            { icon: <Check size={16} />, text: <>If you see <b>Open as Web App</b>, keep it on. Then tap <b>Add</b>.</> },
          ];

  return (
    <div
      className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center bg-slate-950/80 backdrop-blur-sm"
      onClick={close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ios-install-title"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-sm bg-slate-900 border border-brand-500/40 rounded-t-3xl sm:rounded-2xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-left text-white shadow-2xl"
      >
        <button onClick={close} aria-label="Close" className="absolute top-3 right-3 p-1.5 text-slate-500 hover:text-white">
          <X size={18} />
        </button>

        <div className="flex items-center gap-3 pr-8">
          <img src={logoUrl || '/icons/apple-touch-icon.png'} alt="" onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/icons/apple-touch-icon.png'; }} className="w-12 h-12 rounded-2xl object-contain" />
          <div>
            <p id="ios-install-title" className="text-base font-bold">Install {detail.appName}</p>
            <p className="text-xs text-slate-400">Add it to your Home Screen — it opens like a normal app</p>
          </div>
        </div>

        {wrongPage ? (
          <div className="mt-5">
            <p className="text-sm text-slate-200 leading-relaxed">
              First open the <b>{detail.appName}</b> page. iPhone saves the page you are on, so installing from
              here would add the website instead of the app.
            </p>
            <button
              onClick={goToAppPage}
              className="mt-4 w-full flex items-center justify-center gap-2 py-3 bg-brand-500 hover:bg-brand-hover text-brand-contrast font-bold rounded-xl"
            >
              Open {detail.appName} <ArrowRight size={16} />
            </button>
            <p className="mt-3 text-xs text-slate-400">The install steps will appear again on that page.</p>
          </div>
        ) : (
        <>
        <ol className="mt-5 space-y-3">
          {steps.map((step, i) => (
            <li key={i} className="flex gap-3">
              <span className="shrink-0 w-7 h-7 rounded-full bg-brand-500 text-brand-contrast text-sm font-black flex items-center justify-center">
                {i + 1}
              </span>
              <p className="text-sm text-slate-200 leading-relaxed pt-0.5">{step.text}</p>
            </li>
          ))}
        </ol>

        {(context === 'in-app' || context === 'other-browser') && (
          <div className="mt-4 flex items-center gap-2">
            <span className="flex-1 min-w-0 truncate select-all rounded-lg bg-slate-800 px-3 py-2 text-xs text-slate-300">{link}</span>
            <button
              onClick={copyLink}
              className="shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-xs font-bold text-brand-400"
            >
              {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy link'}
            </button>
          </div>
        )}

        <p className="mt-4 text-xs text-slate-400 leading-relaxed">
          Then open <b className="text-slate-200">{detail.appName}</b> from your Home Screen. iPhone keeps app data separate
          from the browser, so you may need to sign in once inside the app.
        </p>

        <button onClick={close} className="mt-4 w-full py-3 bg-brand-500 hover:bg-brand-hover text-brand-contrast font-bold rounded-xl">
          Got it
        </button>
        </>
        )}
      </div>
    </div>
  );
};

export default IOSInstallGuide;
