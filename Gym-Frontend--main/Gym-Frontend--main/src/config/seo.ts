// Single source of truth for per-page SEO, built from this deployment's gym (src/config/deployBrand.ts).
// Used at runtime by useSEO() and at build time by the prerender plugin in vite.config.ts,
// so crawlers and link previews (WhatsApp, Facebook, Bing) get correct tags without running JS.
// Only facts the gym gave are used: no "best gym" claims, no invented hours or trainers.
import { DEPLOY_BRAND, fullName, postalAddress, type DeployBrand } from './deployBrand';

export type PageSEO = {
  title: string;
  description: string;
  /** true = keep out of search results (private / transactional pages) */
  noindex?: boolean;
};

export interface SiteSEO {
  SITE_URL: string;
  SITE_NAME: string;
  DEFAULT_OG_IMAGE: string;
  PAGE_SEO: Record<string, PageSEO>;
}

export const buildSeo = (b: DeployBrand): SiteSEO => {
  const full = fullName(b);
  const where = b.city ? ` in ${b.city}` : '';
  const address = postalAddress(b);
  const reach = [b.phone && `Call ${b.phone}`, address && `visit us at ${address}`].filter(Boolean).join(' or ');
  const priv = (title: string, description: string): PageSEO => ({ title: `${title} | ${b.name}`, description, noindex: true });

  return {
    SITE_URL: b.siteUrl,
    SITE_NAME: b.name,
    DEFAULT_OG_IMAGE: `${b.siteUrl}/icons/icon-512.png`,
    PAGE_SEO: {
      '/': {
        title: b.city ? `${b.name} | Gym in ${b.city}` : b.name,
        description: `${b.name}${where}. See the membership plans, join online and find the front desk's phone and address.`,
      },
      '/about': { title: `About ${full}`, description: `The story and the team behind ${full}.` },
      '/gallery': { title: `Gallery | ${full}`, description: `Photos and videos from inside ${full}.` },
      '/contact': {
        title: `Contact ${full} | Phone, address and timings`,
        description: reach ? `${reach}.` : `How to reach ${full}: phone, address and opening hours.`,
      },
      '/join': {
        title: `Join ${full} | Membership plans and online registration`,
        description: `Choose a membership plan and register online for ${full}.`,
      },
      '/store': {
        title: `${b.name} store | Supplements and fitness products`,
        description: `Buy supplements and fitness products from the ${full} store. Pay online or at the gym counter.`,
      },
      '/member': priv('Member app', `${b.name} member app.`),
      '/check-in': priv('Check in', `${b.name} check-in.`),
      '/thank-you': priv('Thank you', 'Registration received.'),
      '/renewal-thank-you': priv('Thank you', 'Renewal received.'),
      '/admin/login': priv('Staff sign in', `${b.name} staff app.`),
    },
  };
};

export const { SITE_URL, SITE_NAME, DEFAULT_OG_IMAGE, PAGE_SEO } = buildSeo(DEPLOY_BRAND);
