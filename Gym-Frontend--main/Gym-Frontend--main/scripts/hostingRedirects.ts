/**
 * Netlify _redirects for one gym's site, written into dist/ at build time.
 *
 * API_PROXY_TARGET (build-time env, e.g. https://api.mygym.in) makes the site forward /api/*
 * and the app manifests to that gym's backend. The browser then talks to its own origin, so
 * the httpOnly login cookie is first-party everywhere (Safari included) and no CORS is needed.
 * Leave VITE_API_URL empty when using this.
 */
export interface HostingEnv {
  API_PROXY_TARGET?: string;
  VITE_API_URL?: string;
  /** Set by Vercel during its builds. */
  VERCEL?: string;
}

/**
 * A production build must know how to reach the gym's backend. Without either setting the
 * site would answer /api with its own index.html and look signed in while nothing works.
 */
export const assertApiConfigured = (env: HostingEnv): void => {
  const direct = (env.VITE_API_URL || '').trim();
  const proxy = (env.API_PROXY_TARGET || '').trim();
  if (env.VERCEL && !direct) {
    throw new Error('On Vercel set VITE_API_URL to the gym backend (API_PROXY_TARGET only works on Netlify).');
  }
  if (!direct && !proxy) {
    throw new Error('Set API_PROXY_TARGET (Netlify forward, recommended) or VITE_API_URL to the gym backend before building.');
  }
};

export const buildRedirects = (env: HostingEnv): string => {
  const lines: string[] = [];
  const raw = (env.API_PROXY_TARGET || '').trim();
  if (raw) {
    let target: URL;
    try {
      target = new URL(raw);
    } catch {
      throw new Error('API_PROXY_TARGET must be an https:// address of the gym backend');
    }
    if (target.protocol !== 'https:') {
      throw new Error('API_PROXY_TARGET must be an https:// address of the gym backend');
    }
    const base = raw.replace(/\/+$/, '');
    lines.push(
      `/api/*  ${base}/api/:splat  200!`,
      `/manifest.json  ${base}/api/settings/manifest/public  200!`,
      `/manifest-admin.json  ${base}/api/settings/manifest/admin  200!`,
      `/manifest-member.json  ${base}/api/settings/manifest/member  200!`,
    );
  }
  lines.push('/*  /index.html  200');
  return `${lines.join('\n')}\n`;
};
