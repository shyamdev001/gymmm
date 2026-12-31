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
            { icon: <Share size={16} />, text: <>Tap the <b>Share</b> icon <ShareIcon /> at the <b>right end of Chrome&apos;s address bar</b> (top of the screen). <span className="text-slate-500">No icon? Tap <b>⋯</b> (bottom right) → <b>Share</b>.</span></> },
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
            { icon: <Share size={16} />, text: <>Tap the <b>Share</b> button <ShareIcon /> in Safari&apos;s toolbar. <span className="text-slate-500">On iOS 26, tap <b>⋯</b> first, then <b>Share</b>.</span></> },
            { icon: <PlusSquare size={16} />, text: <>Scroll down the list and tap <b>Add to Home Screen</b>.</> },
            { icon: <Check size={16} />, text: <>If you see <b>Open as Web App</b>, keep it on. Then tap <b>Add</b>.</> },
          ];

  return (
    <div
      className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-[3px]"
      onClick={close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ios-install-title"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-sm bg-white border border-[rgb(var(--surface-200))] rounded-t-[20px] sm:rounded-[18px] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-left text-slate-900 shadow-[var(--sh-2xl)]"
      >
        <button onClick={close} aria-label="Close" className="absolute top-2 right-2 grid h-11 w-11 place-items-center rounded-[10px] text-slate-500 hover:bg-slate-100 hover:text-slate-900">
          <X size={18} />
        </button>

        <div className="flex items-center gap-3 pr-8">
          <img src={logoUrl || '/icons/apple-touch-icon.png'} alt="" onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/icons/apple-touch-icon.png'; }} className="w-12 h-12 rounded-[14px] border border-[rgb(var(--surface-200))] object-contain" />
          <div>
            <p id="ios-install-title" className="text-[17px] font-semibold">Install {detail.appName}</p>
            <p className="text-[13px] text-slate-500">Add it to your Home Screen — it opens like a normal app</p>
          </div>
        </div>

        {wrongPage ? (
          <div className="mt-5">
            <p className="text-[14px] text-slate-700 leading-relaxed">
              First open the <b>{detail.appName}</b> page. iPhone saves the page you are on, so installing from
              here would add the website instead of the app.
            </p>
            <button
              onClick={goToAppPage}
              className="btn-primary press mt-4 min-h-12 w-full"
            >
              Open {detail.appName} <ArrowRight size={16} />
            </button>
            <p className="mt-3 text-[13px] text-slate-500">The install steps will appear again on that page.</p>
          </div>
        ) : (
        <>
        <ol className="mt-5 space-y-3">
          {steps.map((step, i) => (
            <li key={i} className="flex gap-3">
              <span className="shrink-0 w-7 h-7 rounded-full bg-brand-500/10 text-brand-700 text-[13px] font-semibold flex items-center justify-center">
                {i + 1}
              </span>
              <p className="text-[14px] text-slate-700 leading-relaxed pt-0.5">{step.text}</p>
            </li>
          ))}
        </ol>

        {(context === 'in-app' || context === 'other-browser') && (
          <div className="mt-4 flex items-center gap-2">
            <span className="flex-1 min-w-0 truncate select-all rounded-[10px] bg-[rgb(var(--surface-100))] px-3 py-2.5 text-[13px] text-slate-600">{link}</span>
            <button
              onClick={copyLink}
              className="btn-outline press shrink-0 min-h-11 px-3 text-[13px]"
            >
              {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy link'}
            </button>
          </div>
        )}

        <p className="mt-4 text-[13px] text-slate-500 leading-relaxed">
          Then open <b className="text-slate-900">{detail.appName}</b> from your Home Screen. iPhone keeps app data separate
          from the browser, so you may need to sign in once inside the app.
        </p>

        <button onClick={close} className="btn-primary press mt-4 min-h-12 w-full">
          Got it
        </button>
        </>
        )}
      </div>
    </div>
  );
};

export default IOSInstallGuide;
