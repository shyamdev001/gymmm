import { API_BASE_URL, PRODUCTION_BACKEND_URLS, switchToFallbackUrl } from '../config/urls';

/**
 * fetch() with a timeout and multi-backend failover.
 *
 * - Every request is aborted after a timeout (reads 15s, writes 45s, uploads 90s) so the UI
 *   never hangs forever on a stuck host. Pass `timeoutMs` to override.
 * - Fails over across PRODUCTION_BACKEND_URLS (VITE_API_URL, then VITE_API_FALLBACK_URLS) when
 *   a host is paused (402 text/plain DEPLOYMENT_DISABLED), crashed at the edge (500 non-JSON /
 *   502 / 503 / 504), unreachable, or times out.
 * - Writes (POST/PUT/PATCH/DELETE) are only retried if the old host never processed them
 *   (edge rejection before Express ran, or probing confirms the old host itself is down while
 *   the backup host responds healthy).
 */
export interface ApiFetchInit extends RequestInit {
  timeoutMs?: number;
}

const defaultTimeout = (method: string, body: RequestInit['body']) => {
  if (body instanceof FormData) return 90_000;
  return method === 'GET' || method === 'HEAD' ? 15_000 : 45_000;
};

const isJsonResponse = (res: Response): boolean =>
  (res.headers.get('content-type') || '').toLowerCase().includes('application/json');

/** Platform-level failure (Vercel pause 402 DEPLOYMENT_DISABLED, edge crash 500 non-JSON, 502/503/504). */
const isHostUnavailableResponse = (res: Response): boolean => {
  if (res.status === 502 || res.status === 503 || res.status === 504) return true;
  if ((res.status === 402 || res.status === 500) && !isJsonResponse(res)) return true;
  return false;
};

export class RequestTimeoutError extends Error {
  constructor() {
    super('The server took too long to respond. Please check your connection and try again.');
    this.name = 'RequestTimeoutError';
  }
}

const fetchWithTimeout = async (url: string, init: ApiFetchInit): Promise<Response> => {
  const { timeoutMs, signal: callerSignal, ...rest } = init;
  const method = (rest.method || 'GET').toUpperCase();
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs ?? defaultTimeout(method, rest.body));

  // Keep honouring a signal the caller passed (e.g. React Query cancellation)
  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort();
    else callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  try {
    return await fetch(url, { ...rest, signal: controller.signal });
  } catch (err) {
    if (timedOut) throw new RequestTimeoutError();
    throw err;
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }
};

const isHostDownOnHealthCheck = async (base: string): Promise<boolean> => {
  try {
    const res = await fetchWithTimeout(`${base}/api/health`, { method: 'GET', timeoutMs: 3500 });
    return isHostUnavailableResponse(res);
  } catch {
    return true;
  }
};

export const apiFetch = async (url: string, init: ApiFetchInit = {}): Promise<Response> => {
  const matchedBase = PRODUCTION_BACKEND_URLS.find((base) => base && url.startsWith(base));
  if (!matchedBase) {
    return fetchWithTimeout(url, init);
  }

  const pathSuffix = url.slice(matchedBase.length);
  const method = (init.method || 'GET').toUpperCase();
  const isSafe = method === 'GET' || method === 'HEAD';
  const triedBases = new Set<string>();
  const matchedIndex = (PRODUCTION_BACKEND_URLS as readonly string[]).indexOf(matchedBase);
  const activeIndex = (PRODUCTION_BACKEND_URLS as readonly string[]).indexOf(API_BASE_URL);
  let currentBase = activeIndex > matchedIndex ? API_BASE_URL : matchedBase;

  for (let i = 0; i < PRODUCTION_BACKEND_URLS.length; i++) {
    triedBases.add(currentBase);
    // A backup host may be asleep (free tiers): give it time to wake up
    const timeoutMs = init.timeoutMs ?? (i > 0 ? 60_000 : undefined);

    try {
      const res = await fetchWithTimeout(`${currentBase}${pathSuffix}`, { ...init, timeoutMs });
      if (!isHostUnavailableResponse(res)) return res;

      // Platform-level pause/crash (edge never reached Express): safe to fail over on reads, and on
      // non-JSON 402/502/503/504 writes too since the app handler never executed.
      const canRetryWrite = !isJsonResponse(res) && (res.status === 402 || res.status === 502 || res.status === 503 || res.status === 504);
      if ((isSafe || canRetryWrite) && switchToFallbackUrl(currentBase) && !triedBases.has(API_BASE_URL)) {
        currentBase = API_BASE_URL;
        continue;
      }
      return res;
    } catch (err: any) {
      // Caller cancelled intentionally: never fail over
      if (err?.name === 'AbortError' && init.signal?.aborted) throw err;

      if (isSafe) {
        if (switchToFallbackUrl(currentBase) && !triedBases.has(API_BASE_URL)) {
          currentBase = API_BASE_URL;
          continue;
        }
        throw err;
      }

      // Write failed with a non-timeout error (e.g. Chrome blocked a CORS-less Vercel 402 preflight).
      // Only switch + retry if the old host fails /api/health AND the backup host answers /api/health.
      if (!(err instanceof RequestTimeoutError) && navigator.onLine !== false) {
        const oldDown = await isHostDownOnHealthCheck(currentBase);
        if (oldDown && switchToFallbackUrl(currentBase) && !triedBases.has(API_BASE_URL)) {
          const nextDown = await isHostDownOnHealthCheck(API_BASE_URL);
          if (!nextDown) {
            currentBase = API_BASE_URL;
            continue;
          }
        }
      }
      throw err;
    }
  }

  return fetchWithTimeout(`${API_BASE_URL}${pathSuffix}`, init);
};
