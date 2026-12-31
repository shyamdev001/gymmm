import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { readDeployBrand } from '../src/config/deployBrand';
import { buildSeo } from '../src/config/seo';
import { brandIndexHtml, brandManifest, buildRobots } from './brandHtml';

const root = path.resolve(__dirname, '..');
const ironside = readDeployBrand({
  VITE_GYM_NAME: 'Ironside Fitness',
  VITE_GYM_CITY: 'Pune',
  VITE_GYM_REGION: 'Maharashtra',
  VITE_GYM_STREET: '12 Mill Road',
  VITE_GYM_POSTAL_CODE: '411001',
  VITE_GYM_PHONE: '+919800012345',
  VITE_GYM_EMAIL: 'desk@ironside.example',
  VITE_SITE_URL: 'https://ironside.example/',
});

describe('each deployment carries its own gym, set once in its env', () => {
  test('reads the gym from env, with a neutral name when none is set', () => {
    expect(ironside).toMatchObject({ name: 'Ironside Fitness', city: 'Pune', siteUrl: 'https://ironside.example' });
    expect(readDeployBrand({}).name).toBe('Gym');
    expect(readDeployBrand({}).siteUrl).toBe('');
  });

  test('page titles and descriptions use this gym and make no claims nobody gave us', () => {
    const seo = buildSeo(ironside);
    expect(seo.PAGE_SEO['/'].title).toBe('Ironside Fitness | Gym in Pune');
    expect(seo.PAGE_SEO['/member']).toMatchObject({ title: 'Member app | Ironside Fitness', noindex: true });
    expect(seo.PAGE_SEO['/contact'].description).toContain('+919800012345');
    const all = JSON.stringify(seo);
    expect(all).not.toMatch(/best|premier|state-of-the-art|certified/i);
    expect(seo.DEFAULT_OG_IMAGE).toBe('https://ironside.example/icons/icon-512.png');
  });

  test('the page head is filled from this gym; facts it did not give are left out', () => {
    const template = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const html = brandIndexHtml(template, ironside);
    expect(html).not.toMatch(/__GYM_|<!--\s*BRAND_HEAD\s*-->/);
    expect(html).toContain('<title>Ironside Fitness | Gym in Pune</title>');
    expect(html).toContain('<meta name="apple-mobile-web-app-title" content="Ironside Fitness" />');
    expect(html).not.toContain('google-site-verification');
    expect(html).not.toMatch(/geo\.position|openingHours|founder/);
    const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
    const club = ld.find((d) => Array.isArray(d['@type']) && d['@type'].includes('Gym'));
    expect(club).toMatchObject({ name: 'Ironside Fitness', telephone: '+919800012345', address: { addressLocality: 'Pune', postalCode: '411001' } });

    const withVerification = brandIndexHtml(template, readDeployBrand({ VITE_GYM_NAME: 'A', VITE_GOOGLE_SITE_VERIFICATION: 'abc"<x' }));
    expect(withVerification).toContain('<meta name="google-site-verification" content="abc&quot;&lt;x" />');
    expect(brandIndexHtml(template, readDeployBrand({ VITE_GYM_NAME: 'Tom & Co <b>' }))).toContain('<title>Tom &amp; Co &lt;b&gt;</title>');
  });

  test('installed apps and robots.txt carry this gym, on the ink paper for staff and members', () => {
    const member = brandManifest(JSON.parse(fs.readFileSync(path.join(root, 'public/manifest-member.json'), 'utf8')), 'member', ironside);
    expect(member).toMatchObject({ name: 'Ironside Fitness Member', short_name: 'Ironside Fitness Member', theme_color: '#0b1114', background_color: '#0b1114' });
    const admin = brandManifest(JSON.parse(fs.readFileSync(path.join(root, 'public/manifest-admin.json'), 'utf8')), 'admin', ironside);
    expect(admin).toMatchObject({ short_name: 'Ironside Fitness Admin', theme_color: '#0b1114' });
    expect(buildRobots(ironside)).toContain('Sitemap: https://ironside.example/sitemap.xml');
    expect(buildRobots(readDeployBrand({}))).not.toContain('Sitemap:');
  });
});

describe('no other gym is left in what ships', () => {
  // Saved-browser keys keep their old names on purpose (renaming them would sign members out);
  // members never see them.
  const legacyStorageKey = /['"](star_gym_member_|star_gym_member_plans|stargym-)/;
  const files = [
    'index.html', 'public/robots.txt', 'public/sitemap.xml', 'public/qr-poster.html',
    ...fs.readdirSync(path.join(root, 'public')).filter((f) => f.endsWith('.json')).map((f) => `public/${f}`),
    ...fs.readdirSync(path.join(root, 'public/qr')).map((f) => `public/qr/${f}`),
  ];
  const walk = (dir: string): string[] => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? walk(`${dir}/${d.name}`) : /\.(ts|tsx)$/.test(d.name) && !/\.test\./.test(d.name) ? [`${dir}/${d.name}`] : []);

  test('no Star Gym, Petlad or that gym\'s contact details anywhere', () => {
    const offenders: string[] = [];
    for (const f of [...files, ...walk('src')]) {
      fs.readFileSync(path.join(root, f), 'utf8').split('\n').forEach((line, i) => {
        if (legacyStorageKey.test(line)) return;
        if (/star[ _-]?gym|petlad|krishiv|9101321032|9313720714|smit patel/i.test(line)) offenders.push(`${f}:${i + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});

describe('a gym\'s own settings are taken literally', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

  test('a $ in the gym name stays a $ (no replacement patterns, no runaway page)', () => {
    for (const name of ['Cash$$ Gym', 'A$& Gym', "A$' Gym", 'A$` Gym']) {
      const out = brandIndexHtml(html, readDeployBrand({ VITE_GYM_NAME: name }));
      expect(out.length).toBeLessThan(html.length * 2);
      expect(out).toContain(`<title>${name.replace(/&/g, "&amp;")}</title>`);
      // The home-screen app titles are made from this tag at run time (public/boot/head.js)
      expect(out).toContain(`<meta name="application-name" content="${name.replace(/&/g, '&amp;')}" />`);
    }
  });

  test('a site address without https:// is not used (search engines need the full address)', () => {
    expect(readDeployBrand({ VITE_SITE_URL: 'ironside.in' }).siteUrl).toBe('');
    expect(readDeployBrand({ VITE_SITE_URL: 'https://ironside.in/' }).siteUrl).toBe('https://ironside.in');
  });

  test('with no site address, no half addresses are printed for search engines and link previews', () => {
    const out = brandIndexHtml(html, readDeployBrand({ VITE_GYM_NAME: 'Ironside Fitness' }));
    expect(out).not.toMatch(/rel="canonical"|property="og:url"|property="og:image|name="twitter:image"/);
    expect(out).not.toMatch(/"url":"\//);
  });
});

describe('no made-up facts on a new gym\'s site', () => {
  const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
  test('no default opening hours, member counts or founding year', () => {
    for (const f of ['src/components/Footer.tsx', 'src/components/ResetPassword.tsx', 'src/components/Home.tsx', 'src/components/About.tsx']) {
      expect(read(f), f).not.toMatch(/6:00 AM - 9:00 AM|4:00 PM - 9:00 PM|target(=\{|: )(400|365)\b|: 2025;|Certified trainers|We founded/);
    }
  });
});
