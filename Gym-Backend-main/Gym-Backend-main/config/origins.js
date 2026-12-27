/**
 * The website origins this gym's server trusts (CORS, cookie CSRF check, passkeys, links).
 *
 * Built ONLY from this deployment's own env, so a copy sold to one gym never trusts
 * another gym's (or an old test) address. Localhost is trusted only outside production.
 *
 *   FRONTEND_URL     the gym's website, e.g. https://powerhouse.example.com
 *   ALLOWED_ORIGINS  optional extra sites, comma separated (e.g. a www. alias)
 */

const DEV_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:4173',
  'http://localhost:3000',
  'http://127.0.0.1:5173',
];

const isProduction = () => process.env.NODE_ENV === 'production';

/** "example.com/" or "https://example.com/path" -> "https://example.com"; junk -> null */
const toOrigin = (raw) => {
  const value = String(raw || '').trim();
  if (!value) return null;
  const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  try {
    return new URL(withScheme).origin;
  } catch {
    return null;
  }
};

const splitList = (raw) => String(raw || '').split(',').map((s) => s.trim()).filter(Boolean);

/** Origins of the gym's own website(s): what browsers may call this API from. */
const siteOrigins = () => {
  const list = [
    process.env.FRONTEND_URL,
    process.env.NETLIFY_URL,
    ...splitList(process.env.ALLOWED_ORIGINS),
    ...splitList(process.env.WEBAUTHN_ORIGINS),
  ];
  if (!isProduction()) list.push(...DEV_ORIGINS);
  return [...new Set(list.map(toOrigin).filter(Boolean))];
};

/** Origins allowed to call the API from a browser (with cookies): the gym's website(s) only. */
const allowedOrigins = () => siteOrigins();

const isAllowedOrigin = (origin) => Boolean(origin) && allowedOrigins().includes(toOrigin(origin));

module.exports = { isProduction, toOrigin, siteOrigins, allowedOrigins, isAllowedOrigin, DEV_ORIGINS };
