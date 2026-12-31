/**
 * Netlify _redirects for one gym's site, written into dist/ at build time.
 *
 * API_PROXY_TARGET (build-time env, e.g. https://api.mygym.in) makes the site forward /api/*
 * and the app manifests to that gym's backend. The browser then talks to its own origin, so
 * the httpOnly login cookie is first-party everywhere (Safari included) and no CORS is needed.
 * Leave VITE_API_URL empty when using this.
 *
 * Signed forward (opt-in): when NETLIFY_PROXY_SIGNATURE is set in the Netlify env, Netlify signs
 * every forwarded /api request (header x-nf-sign, HS256 with that secret) and the backend, which
 * has the same value, can then trust Netlify's x-nf-client-connection-ip as the visitor's address
 * for its rate limits. Netlify only signs rules in netlify.toml (not _redirects), so the rules are
 * then appended to netlify.toml during the Netlify build instead (Netlify reads its redirects from
 * netlify.toml after the build).
 */
export interface HostingEnv {
  API_PROXY_TARGET?: string;
  VITE_API_URL?: string;
  /** Set by Vercel during its builds. */
  VERCEL?: string;
  /** Shared secret for signed forwards (only whether it is set matters here) */
  NETLIFY_PROXY_SIGNATURE?: string;
}

/** Name of the Netlify env var holding the forward's signing secret (netlify.toml `signed`) */
export const PROXY_SIGNATURE_ENV = 'NETLIFY_PROXY_SIGNATURE';

const isSigned = (env: HostingEnv) => Boolean((env.NETLIFY_PROXY_SIGNATURE || '').trim());

/** The forward rules: [from, to] (all forced 200 rewrites) */
const proxyRules = (env: HostingEnv): Array<[string, string]> => {
  const raw = (env.API_PROXY_TARGET || '').trim();
  if (!raw) return [];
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
  return [
    ['/api/*', `${base}/api/:splat`],
    ['/manifest.json', `${base}/api/settings/manifest/public`],
    ['/manifest-admin.json', `${base}/api/settings/manifest/admin`],
    ['/manifest-member.json', `${base}/api/settings/manifest/member`],
  ];
};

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
  const rules = proxyRules(env);
  // Signed: every rule goes to netlify.toml (buildTomlRedirects), in order, so the single-page
  // fallback here can never catch /api first
  if (rules.length && isSigned(env)) return '# Redirects are in netlify.toml (signed /api forward)\n';
  const lines = rules.map(([from, to]) => `${from}  ${to}  200!`);
  lines.push('/*  /index.html  200');
  return `${lines.join('\n')}\n`;
};

/**
 * netlify.toml rules for a signed forward (appended during the Netlify build), or '' when the
 * forward is not signed (then _redirects carries the rules).
 */
export const buildTomlRedirects = (env: HostingEnv): string => {
  const rules = proxyRules(env);
  if (!rules.length || !isSigned(env)) return '';
  const block = (from: string, to: string, extra: string[]) =>
    ['', '[[redirects]]', `  from = ${JSON.stringify(from)}`, `  to = ${JSON.stringify(to)}`, '  status = 200', ...extra].join('\n');
  return [
    '',
    '# Added by the build (scripts/hostingRedirects.ts): signed forward to the gym backend',
    ...rules.map(([from, to]) => block(from, to, ['  force = true', ...(from === '/api/*' ? [`  signed = ${JSON.stringify(PROXY_SIGNATURE_ENV)}`] : [])])),
    block('/*', '/index.html', []),
    '',
  ].join('\n');
};
