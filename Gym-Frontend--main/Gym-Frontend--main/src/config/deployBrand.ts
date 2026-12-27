/**
 * The gym this deployment belongs to, as set in its env at build time (one deployment per gym).
 * Used where the gym's saved settings cannot reach: the page head, search results, link previews,
 * the installable app's name and robots.txt. Screens use useBrand(), which prefers the saved settings.
 * Anything not set is left out rather than invented.
 */
export interface DeployBrand {
  name: string;
  city: string;
  region: string;
  street: string;
  postalCode: string;
  phone: string;
  email: string;
  /** https://… without a trailing slash, or '' when not set */
  siteUrl: string;
  googleVerification: string;
}

type Env = Record<string, string | boolean | undefined>;

const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** https://… without a trailing slash; anything else (no scheme, spaces, quotes) is not used */
const siteUrlOf = (v: unknown) => {
  const url = s(v).replace(/\/+$/, '');
  return /^https?:\/\/[^\s"'<>]+$/i.test(url) ? url : '';
};

export const readDeployBrand = (env: Env): DeployBrand => ({
  name: s(env.VITE_GYM_NAME) || 'Gym',
  city: s(env.VITE_GYM_CITY),
  region: s(env.VITE_GYM_REGION),
  street: s(env.VITE_GYM_STREET),
  postalCode: s(env.VITE_GYM_POSTAL_CODE),
  phone: s(env.VITE_GYM_PHONE),
  email: s(env.VITE_GYM_EMAIL),
  siteUrl: siteUrlOf(env.VITE_SITE_URL),
  googleVerification: s(env.VITE_GOOGLE_SITE_VERIFICATION),
});

/** "Ironside Fitness Pune", unless the name already says the city */
export const fullName = (b: Pick<DeployBrand, 'name' | 'city'>) =>
  b.city && !b.name.toLowerCase().includes(b.city.toLowerCase()) ? `${b.name} ${b.city}` : b.name;

export const postalAddress = (b: DeployBrand) => {
  const has = (part: string) => b.street.toLowerCase().includes(part.toLowerCase());
  return [b.street, ...[b.city, b.region, b.postalCode].filter((p) => p && !has(p))].filter(Boolean).join(', ');
};

// In the browser Vite provides import.meta.env; when vite.config.ts imports this file under Node it does not.
const appEnv = ((import.meta as { env?: Env }).env ?? {}) as Env;

/** This deployment's gym, for the running app */
export const DEPLOY_BRAND: DeployBrand = readDeployBrand(appEnv);
