/**
 * Build-time white-label: fills index.html's head, the installable apps' manifests and robots.txt
 * from this deployment's gym (src/config/deployBrand.ts). Facts the gym did not give are left out.
 */
import { fullName, postalAddress, type DeployBrand } from '../src/config/deployBrand';
import { buildSeo } from '../src/config/seo';

/** The dark paper the staff app, member app and kiosk are printed on (INK_PAPER_HEX in src/utils/theme.ts) */
export const INK_PAPER_HEX = '#0b1114';

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** A JS string literal that is also safe inside an inline <script> */
const jsString = (v: string) => JSON.stringify(v).replace(/</g, '\\u003c');
const jsonLd = (data: Record<string, unknown>) =>
  `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;

/** Drop the tags that only work with a full https:// address (canonical, og:url, og:image*, twitter:image) */
export const withoutAddressTags = (html: string) =>
  html.replace(/^[ \t]*<(?:link rel="canonical"|meta property="og:url"|meta property="og:image[^"]*"|meta name="twitter:image")[^>]*>[ \t]*\r?\n/gm, '');

export const brandIndexHtml = (template: string, b: DeployBrand): string => {
  const seo = buildSeo(b);
  const home = seo.PAGE_SEO['/'];
  const homeUrl = b.siteUrl ? `${b.siteUrl}/` : '';
  const address = postalAddress(b);

  const head: string[] = [];
  if (b.googleVerification) head.push(`<meta name="google-site-verification" content="${esc(b.googleVerification)}" />`);
  head.push(jsonLd({ '@context': 'https://schema.org', '@type': 'WebSite', name: b.name, ...(homeUrl && { url: homeUrl }) }));
  const club: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': ['Gym', 'HealthClub'],
    name: b.name,
    ...(homeUrl && { url: homeUrl, image: seo.DEFAULT_OG_IMAGE, logo: seo.DEFAULT_OG_IMAGE }),
    currenciesAccepted: 'INR',
  };
  if (fullName(b) !== b.name) club.alternateName = fullName(b);
  if (b.phone) club.telephone = b.phone;
  if (b.email) club.email = b.email;
  if (address) {
    club.address = {
      '@type': 'PostalAddress',
      ...(b.street && { streetAddress: b.street }),
      ...(b.city && { addressLocality: b.city }),
      ...(b.region && { addressRegion: b.region }),
      ...(b.postalCode && { postalCode: b.postalCode }),
      addressCountry: 'IN',
    };
  }
  head.push(jsonLd(club));

  // Function replacements: a gym's own text is taken literally ("$&" or "$'" in a name stays as typed)
  const lit = (v: string) => () => v;
  let html = template;
  // Search engines and link previews need full addresses; without the site address, leave those tags out
  if (!b.siteUrl) html = withoutAddressTags(html);
  return html
    .replace(/<!--\s*BRAND_HEAD\s*-->/, lit(head.join('\n  ')))
    .replace(/__GYM_TITLE__/g, lit(esc(home.title)))
    .replace(/__GYM_DESCRIPTION__/g, lit(esc(home.description)))
    .replace(/__SITE_HOME__/g, lit(esc(homeUrl)))
    .replace(/__OG_IMAGE__/g, lit(esc(seo.DEFAULT_OG_IMAGE)))
    .replace(/__GYM_ADMIN_TITLE_JS__/g, lit(jsString(`${b.name} Admin`)))
    .replace(/__GYM_MEMBER_TITLE_JS__/g, lit(jsString(`${b.name} Member`)))
    .replace(/__GYM_NAME__/g, lit(esc(b.name)));
};

type App = 'public' | 'admin' | 'member';

/** The installable app's manifest for this gym (used when the backend does not serve it) */
export const brandManifest = (base: Record<string, unknown>, app: App, b: DeployBrand): Record<string, unknown> => {
  if (app === 'admin') {
    return { ...base, name: `${b.name} Admin`, short_name: `${b.name} Admin`, description: `${fullName(b)} staff app`,
      background_color: INK_PAPER_HEX, theme_color: INK_PAPER_HEX };
  }
  if (app === 'member') {
    return { ...base, name: `${b.name} Member`, short_name: `${b.name} Member`, description: `${fullName(b)} member app: membership, check-in and renewals`,
      background_color: INK_PAPER_HEX, theme_color: INK_PAPER_HEX };
  }
  return { ...base, name: fullName(b), short_name: b.name, description: `${fullName(b)}: membership, store and member services` };
};

export const buildRobots = (b: DeployBrand): string => [
  'User-agent: *',
  'Allow: /',
  '',
  '# Private / transactional pages',
  'Disallow: /admin',
  'Disallow: /member',
  'Disallow: /check-in',
  'Disallow: /payment/',
  'Disallow: /renew-membership/',
  'Disallow: /thank-you',
  'Disallow: /renewal-thank-you',
  ...(b.siteUrl ? ['', `Sitemap: ${b.siteUrl}/sitemap.xml`] : []),
  '',
].join('\n');
