import { useEffect, useMemo } from 'react';
import { buildSeo } from '../config/seo';
import { DEPLOY_BRAND } from '../config/deployBrand';
import { useGymInfoStore } from '../store/useGymInfoStore';

const t = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
/** The backend's placeholder name before the gym saves its own */
const PLACEHOLDER_NAME = 'my gym';

const setMeta = (attr: 'name' | 'property', key: string, content: string) => {
  let tag = document.head.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!tag) {
    tag = document.createElement('meta');
    tag.setAttribute(attr, key);
    document.head.appendChild(tag);
  }
  tag.setAttribute('content', content);
};

/**
 * Sets per-page SEO tags (title, description, canonical, robots, Open Graph, Twitter).
 * Pass a path from PAGE_SEO (src/config/seo.ts), or explicit values.
 */
export function useSEO(opts: { canonicalPath: string; title?: string; description?: string; noindex?: boolean }) {
  // The gym's saved name and contacts (Admin → Settings) win over the deployment's env once loaded.
  // Read from the store only: the pages that show the gym already fetch it.
  const gymInfo = useGymInfoStore((st) => st.gymInfo);
  const { PAGE_SEO, SITE_NAME, SITE_URL, DEFAULT_OG_IMAGE } = useMemo(() => buildSeo({
    ...DEPLOY_BRAND,
    name: (t(gymInfo?.name).toLowerCase() === PLACEHOLDER_NAME ? '' : t(gymInfo?.name)) || DEPLOY_BRAND.name,
    city: t(gymInfo?.city) || DEPLOY_BRAND.city,
    phone: t(gymInfo?.footer?.contactPhone) || t(gymInfo?.phone) || DEPLOY_BRAND.phone,
    // A saved address is the whole address: don't mix it with the env's street, region and PIN code
    ...(t(gymInfo?.address) ? { street: t(gymInfo?.address), region: '', postalCode: '' } : {}),
  }), [gymInfo]);
  const base = PAGE_SEO[opts.canonicalPath];
  const title = opts.title ?? base?.title ?? SITE_NAME;
  const description = opts.description ?? base?.description ?? '';
  const noindex = opts.noindex ?? base?.noindex ?? false;
  const path = opts.canonicalPath;

  useEffect(() => {
    const url = `${SITE_URL}${path}`;
    document.title = title;
    setMeta('name', 'description', description);
    setMeta('name', 'robots', noindex ? 'noindex, nofollow' : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1');

    let canonical = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.rel = 'canonical';
      document.head.appendChild(canonical);
    }
    canonical.href = url;

    setMeta('property', 'og:title', title);
    setMeta('property', 'og:description', description);
    setMeta('property', 'og:url', url);
    setMeta('property', 'og:image', DEFAULT_OG_IMAGE);
    setMeta('name', 'twitter:title', title);
    setMeta('name', 'twitter:description', description);
    setMeta('name', 'twitter:image', DEFAULT_OG_IMAGE);
  }, [title, description, noindex, path, SITE_URL, DEFAULT_OG_IMAGE]);
}
