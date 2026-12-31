import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { readDeployBrand, type DeployBrand } from './src/config/deployBrand';
import { buildSeo } from './src/config/seo';
import { brandIndexHtml, brandManifest, buildRobots, withoutAddressTags } from './scripts/brandHtml';
import { buildRedirects, buildTomlRedirects, assertApiConfigured } from './scripts/hostingRedirects';

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/**
 * After build, write dist/<route>.html for each page in PAGE_SEO with that page's
 * title/description/canonical/OG tags baked in, plus a fresh sitemap.xml.
 * Crawlers and link-preview bots that don't run JS then see the right tags per URL.
 * (Netlify serves these files before the SPA fallback in _redirects.)
 */
const seoPrerender = (brand: DeployBrand): Plugin => {
  let outDir = path.resolve(__dirname, 'dist');
  let failed = false;
  return {
  name: 'seo-prerender',
  apply: 'build',
  configResolved(config) { outDir = path.resolve(config.root, config.build.outDir); },
  buildEnd(err) { failed = Boolean(err); },
  closeBundle() {
    // After a failed build, leave the output alone so the real error is the one reported
    if (failed) return;
    const { PAGE_SEO, SITE_URL, DEFAULT_OG_IMAGE } = buildSeo(brand);
    const dist = outDir;
    const hosting = { API_PROXY_TARGET: process.env.API_PROXY_TARGET, NETLIFY_PROXY_SIGNATURE: process.env.NETLIFY_PROXY_SIGNATURE };
    fs.writeFileSync(path.join(dist, '_redirects'), buildRedirects(hosting));
    // Signed forward: Netlify signs only netlify.toml rules, and reads them after the build.
    // Only on Netlify's builders (NETLIFY=true), so a local build never edits the file.
    const tomlRules = buildTomlRedirects(hosting);
    if (tomlRules && process.env.NETLIFY === 'true') fs.appendFileSync(path.join(__dirname, 'netlify.toml'), tomlRules);
    // This gym's installable apps (used whenever the backend's own manifest is not reachable) and robots.txt
    for (const [file, app] of [['manifest.json', 'public'], ['manifest-admin.json', 'admin'], ['manifest-member.json', 'member']] as const) {
      const p = path.join(dist, file);
      fs.writeFileSync(p, JSON.stringify(brandManifest(JSON.parse(fs.readFileSync(p, 'utf-8')), app, brand), null, 2) + '\n');
    }
    fs.writeFileSync(path.join(dist, 'robots.txt'), buildRobots(brand));
    const template = fs.readFileSync(path.join(dist, 'index.html'), 'utf-8');
    const today = new Date().toISOString().slice(0, 10);
    const sitemap: string[] = [];

    for (const [route, seo] of Object.entries(PAGE_SEO)) {
      const url = esc(`${SITE_URL}${route}`);
      const set = (v: string) => (_: string, start: string) => start + v;
      const robots = seo.noindex
        ? 'noindex, nofollow'
        : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';
      // Function replacements so a gym's own text is taken literally ($ patterns are not expanded)
      const html = template
        .replace(/<title>.*?<\/title>/s, () => `<title>${esc(seo.title)}</title>`)
        .replace(/(<meta name="description" content=")[^"]*/, set(esc(seo.description)))
        .replace(/(<meta name="robots" content=")[^"]*/, set(robots))
        .replace(/(<link rel="canonical" href=")[^"]*/, set(url))
        .replace(/(<meta property="og:title" content=")[^"]*/, set(esc(seo.title)))
        .replace(/(<meta property="og:description" content=")[^"]*/, set(esc(seo.description)))
        .replace(/(<meta property="og:url" content=")[^"]*/, set(url))
        .replace(/(<meta property="og:image" content=")[^"]*/, set(esc(DEFAULT_OG_IMAGE)))
        .replace(/(<meta name="twitter:title" content=")[^"]*/, set(esc(seo.title)))
        .replace(/(<meta name="twitter:description" content=")[^"]*/, set(esc(seo.description)));

      // Flat files (dist/member.html), NOT folders (dist/member/index.html): for a folder, Netlify
      // 301-redirects /member -> /member/. That made the installed iPhone apps (manifest start_url
      // /member and /admin/login) start with a redirect, and left canonical + sitemap URLs pointing
      // at redirects. Netlify serves member.html at /member directly (200).
      const page = SITE_URL ? html : withoutAddressTags(html);
      const out = route === '/' ? path.join(dist, 'index.html') : path.join(dist, `${route.slice(1)}.html`);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, page);

      if (!seo.noindex && SITE_URL) {
        const priority = route === '/' ? '1.0' : route === '/join' ? '0.9' : '0.8';
        sitemap.push(`  <url>
    <loc>${url}</loc>
    <lastmod>${today}</lastmod>
    <priority>${priority}</priority>
  </url>`);
      }
    }

    fs.writeFileSync(
      path.join(dist, 'sitemap.xml'),
      `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemap.join('\n')}
</urlset>
`
    );
  },
  };
};

/** Fill index.html's head with this gym (dev and build alike), see scripts/brandHtml.ts */
const brandIndex = (brand: DeployBrand): Plugin => ({
  name: 'brand-index-html',
  transformIndexHtml: { order: 'pre', handler: (html) => brandIndexHtml(html, brand) },
});

// https://vitejs.dev/config/
/** Stop a production build that has no way to reach the gym's backend. */
const apiConfigGuard = (): Plugin => ({
  name: 'api-config-guard',
  apply: 'build',
  configResolved(config) {
    assertApiConfigured({
      VITE_API_URL: config.env.VITE_API_URL,
      API_PROXY_TARGET: process.env.API_PROXY_TARGET,
      VERCEL: process.env.VERCEL,
    });
  },
});

export default defineConfig(({ mode }) => {
  // One deployment per gym: its name, city, contacts and site address come from its env (see .env.example)
  const brand = readDeployBrand(loadEnv(mode, __dirname, 'VITE_'));
  if (mode === 'production' && brand.name === 'Gym') console.warn('[brand] VITE_GYM_NAME is not set: pages and the installed apps will just say "Gym".');
  if (mode === 'production' && !brand.siteUrl) {
    console.warn(loadEnv(mode, __dirname, 'VITE_').VITE_SITE_URL
      ? '[brand] VITE_SITE_URL must be a full address starting with https:// — it is not used.'
      : '[brand] VITE_SITE_URL is not set: the sitemap is left empty and pages carry no canonical or preview address.');
  }
  return {
  plugins: [react(), apiConfigGuard(), brandIndex(brand), seoPrerender(brand)],
  build: {
    // Increase chunk size warning limit slightly (our admin panel is intentionally large)
    chunkSizeWarningLimit: 600,
    // Vite injects modulepreload links for dynamic imports — keeps default polyfill
    modulePreload: { polyfill: true },
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Group ALL lucide icons into one chunk (eliminates ~25 individual HTTP requests)
          if (id.includes('lucide-react')) return 'icons';
          // Group date-fns into its own cacheable chunk
          if (id.includes('date-fns')) return 'date-fns';
          // Group recharts + d3 (only needed for Reports tab — keeps main bundle lighter)
          if (id.includes('recharts') || id.includes('d3-')) return 'recharts';
          // Canvas confetti dynamic chunk
          if (id.includes('canvas-confetti')) return 'confetti';
          // React core — rarely changes, so a separate immutable chunk is ideal
          if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/')) return 'react-vendor';
        },
      }
    },
    // Inject CSS via <link> but allow us to control loading via the HTML template
    cssCodeSplit: true,
  },
  server: {
    proxy: {
      '/manifest.json': {
        target: process.env.VITE_DEV_API_TARGET || 'http://localhost:3000',
        changeOrigin: true,
        rewrite: () => '/api/settings/manifest/public',
      },
      '/manifest-admin.json': {
        target: process.env.VITE_DEV_API_TARGET || 'http://localhost:3000',
        changeOrigin: true,
        rewrite: () => '/api/settings/manifest/admin',
      },
      '/manifest-member.json': {
        target: process.env.VITE_DEV_API_TARGET || 'http://localhost:3000',
        changeOrigin: true,
        rewrite: () => '/api/settings/manifest/member',
      },
    },
  },
  };
});


