// Detects how (and whether) this browser can install the PWA.
export const isStandaloneApp = (): boolean =>
  window.matchMedia('(display-mode: standalone)').matches ||
  window.matchMedia('(display-mode: fullscreen)').matches || // older installs of the member app ran fullscreen
  (navigator as any).standalone === true; // iOS home-screen app

const ua = () => navigator.userAgent;
// iPadOS 13+ reports itself as "Macintosh" with touch support
export const isIOS = (): boolean =>
  /iPhone|iPad|iPod/i.test(ua()) || (/Macintosh/.test(ua()) && navigator.maxTouchPoints > 1);
export const isAndroid = (): boolean => /Android/i.test(ua());
// In-app browsers (Instagram, Facebook, Google app…) cannot install apps.
// On iOS every real browser's user agent ends in "Safari/…"; embedded web views don't.
export const isInAppBrowser = (): boolean =>
  /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|Line\/|Snapchat|GSA\/|; wv\)/i.test(ua()) ||
  (isIOS() && !isStandaloneApp() && !/Safari\//.test(ua()));
// On iOS only Safari could add to Home Screen before iOS 16.4; Chrome/Edge/Firefox can on 16.4+
export const isIOSSafari = (): boolean => isIOS() && !/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(ua());

// Chrome on iPhone/iPad (can Add to Home Screen itself on iOS 16.4+)
export const isIOSChrome = (): boolean => isIOS() && /CriOS/i.test(ua());

export type IOSInstallContext = 'safari' | 'chrome' | 'other-browser' | 'in-app';
export const getIOSInstallContext = (): IOSInstallContext =>
  isInAppBrowser() ? 'in-app' : isIOSChrome() ? 'chrome' : isIOSSafari() ? 'safari' : 'other-browser';

/**
 * iPhone saves the page you are CURRENTLY on when you "Add to Home Screen".
 * True when the current page belongs to the app being installed (e.g. /member…),
 * so the home-screen icon opens that app and not the public website.
 */
export const isOnAppPage = (startPath: string): boolean => {
  if (startPath === '/') return true;
  const p = window.location.pathname;
  return p === startPath || p.startsWith(startPath.endsWith('/') ? startPath : `${startPath}/`);
};

/** Query flag that re-opens the iPhone install guide after moving to the app's page. */
export const IOS_INSTALL_PARAM = 'install';

/**
 * iPhone/iPad have no install prompt (no `beforeinstallprompt`), so installing is always manual.
 * This opens the step-by-step "Add to Home Screen" sheet (see IOSInstallGuide).
 */
export const IOS_GUIDE_EVENT = 'ios-install-guide';
// The guide is lazy-loaded; if it's tapped before the chunk has mounted, nobody hears the
// event. Keep the last request so the guide can pick it up when it mounts.
export let pendingIOSGuide: { appName: string; startPath: string } | null = null;
export const takePendingIOSGuide = () => { const p = pendingIOSGuide; pendingIOSGuide = null; return p; };
export const openIOSInstallGuide = (appName: string, startPath: string) => {
  pendingIOSGuide = { appName, startPath };
  window.dispatchEvent(new CustomEvent(IOS_GUIDE_EVENT, { detail: { appName, startPath } }));
};

/** Plain-text steps for browsers that have no one-tap install prompt. */
export const getInstallSteps = (): { title: string; steps: string } => {
  if (isInAppBrowser()) {
    return {
      title: 'Open in your browser first',
      steps: isIOS()
        ? 'Tap ⋯ (or the compass icon) and choose "Open in Safari", then tap Share → "Add to Home Screen".'
        : 'Tap ⋮ and choose "Open in Chrome", then tap Install.',
    };
  }
  if (isIOS()) {
    if (isIOSChrome()) {
      return { title: 'Install on iPhone/iPad', steps: 'Tap the Share icon (□↑) at the right of Chrome\'s address bar, choose "Add to Home Screen", then tap Add.' };
    }
    return isIOSSafari()
      ? { title: 'Install on iPhone/iPad', steps: 'Tap the Share button (□↑) — on iOS 26 tap ⋯ first — then "Add to Home Screen", then tap Add.' }
      : { title: 'Install on iPhone/iPad', steps: 'Tap Share (□↑) in the address bar or menu and choose "Add to Home Screen".' };
  }
  if (isAndroid()) {
    return { title: 'Install on Android', steps: 'Tap ⋮ (top right) and choose "Install app" or "Add to Home screen".' };
  }
  return { title: 'Install the app', steps: 'Use the install icon in the address bar, or your browser menu → "Install".' };
};
