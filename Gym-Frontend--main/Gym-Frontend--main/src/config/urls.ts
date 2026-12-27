/**
 * Backend address. Each gym runs its own deployment, so nothing here is hard-coded:
 *
 * - VITE_API_URL            the gym's backend (e.g. https://api.mygym.in). Leave it empty when the
 *                           site proxies /api to the backend (same origin). That is the recommended
 *                           setup: the login cookie is then first-party on every browser, Safari too.
 * - VITE_API_FALLBACK_URLS  optional comma-separated backup backends, tried in order when the
 *                           main one is down (reads always, writes only when they never arrived).
 * - Development defaults to http://localhost:3000.
 */
export interface ApiEnv {
  PROD?: boolean;
  VITE_API_URL?: string;
  VITE_API_FALLBACK_URLS?: string;
}

const clean = (url: string | undefined): string => (url || '').trim().replace(/\/+$/, '');

const isHttpsUrl = (url: string): boolean => {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
};

export const resolveApiConfig = (env: ApiEnv): { base: string; fallbacks: string[] } => {
  const base = clean(env.VITE_API_URL) || (env.PROD ? '' : 'http://localhost:3000');
  const fallbacks: string[] = [];
  for (const raw of (env.VITE_API_FALLBACK_URLS || '').split(',')) {
    const url = clean(raw);
    if (url && url !== base && isHttpsUrl(url) && !fallbacks.includes(url)) fallbacks.push(url);
  }
  return { base, fallbacks };
};

const config = resolveApiConfig(import.meta.env as ApiEnv);

/** This site's own address (links in messages, share links). */
export const FRONTEND_URL = typeof window !== 'undefined' ? window.location.origin : '';

/** Ordered failover chain: main backend, then the backups. Empty main = same origin (no failover). */
export const PRODUCTION_BACKEND_URLS: readonly string[] = config.base ? [config.base, ...config.fallbacks] : [];

const FALLBACK_KEY = 'api-fallback-until';
const FALLBACK_URL_KEY = 'api-fallback-url';
const FALLBACK_TTL_MS = 10 * 60 * 1000; // stay on the working backup for 10 min, then retry the main one

const getActiveFallbackUrl = (): string | null => {
  try {
    const until = Number(sessionStorage.getItem(FALLBACK_KEY) || 0);
    if (until <= Date.now()) return null;
    const saved = sessionStorage.getItem(FALLBACK_URL_KEY);
    return saved && PRODUCTION_BACKEND_URLS.includes(saved) ? saved : null;
  } catch {
    return null;
  }
};

// A refresh keeps using the active backup while it is valid, instead of hitting a failing host again
export let API_BASE_URL = getActiveFallbackUrl() || config.base;

/**
 * Moves API_BASE_URL to the next backend in PRODUCTION_BACKEND_URLS and remembers it for
 * FALLBACK_TTL_MS. Safe against concurrent failures: won't double-skip if another request
 * already switched past failedBaseUrl.
 * @returns true if a backup is available to try, false otherwise.
 */
export const switchToFallbackUrl = (failedBaseUrl?: string): boolean => {
  const list = PRODUCTION_BACKEND_URLS;
  const failedIndex = list.indexOf(failedBaseUrl ?? API_BASE_URL);
  const currentIndex = list.indexOf(API_BASE_URL);
  if (failedIndex < 0) return false;

  const nextUrl = list[failedIndex + 1];
  if (!nextUrl) return false;

  if (currentIndex <= failedIndex) {
    console.warn(`Backend ${list[failedIndex]} seems unavailable, switching to ${nextUrl}...`);
    API_BASE_URL = nextUrl;
    try {
      sessionStorage.setItem(FALLBACK_KEY, String(Date.now() + FALLBACK_TTL_MS));
      sessionStorage.setItem(FALLBACK_URL_KEY, nextUrl);
    } catch { /* private mode */ }
  }
  return true;
};

/** Base URL for files served by the backend (uploads, receipts). */
export const getAssetBaseUrl = () => API_BASE_URL;
