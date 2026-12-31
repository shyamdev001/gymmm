import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The site's Content-Security-Policy allows scripts only from this site (plus the QR library the
 * print pages load). Any inline script or on…= handler in a page would then silently not run.
 */
const root = path.join(__dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
const netlifyCsp = read('netlify.toml').match(/Content-Security-Policy = "([^"]+)"/)?.[1] || '';
const vercelCsp = (JSON.parse(read('vercel.json')).headers as Array<{ headers: Array<{ key: string; value: string }> }>)
  .flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy')?.value || '';
const scriptSrc = (csp: string) => (csp.match(/script-src ([^;]+);/)?.[1] || '').trim().split(/\s+/);

describe('Content-Security-Policy', () => {
  test('scripts only from this site and the listed QR library host: no inline, no any-https, no blob', () => {
    expect(scriptSrc(netlifyCsp)).toEqual(["'self'", 'https://cdnjs.cloudflare.com']);
    expect(netlifyCsp).toContain("object-src 'none'");
  });

  test('Netlify and Vercel send the same policy', () => {
    expect(vercelCsp).toBe(netlifyCsp);
  });

  test('no page has an inline script or inline event handler (they would be blocked)', () => {
    const pages = ['index.html', ...fs.readdirSync(path.join(root, 'public')).filter((f) => f.endsWith('.html')).map((f) => `public/${f}`)];
    for (const page of pages) {
      const html = read(page);
      const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>/g)].filter((m) => !/type="application\/(ld\+)?json"/.test(m[1]));
      expect(inline, page).toHaveLength(0);
      expect(html, page).not.toMatch(/\son[a-z]+="/);
    }
  });

  test('the QR page builders do not create inline handlers either', () => {
    for (const f of fs.readdirSync(path.join(root, 'public/qr')).filter((n) => n.endsWith('.js'))) {
      expect(read(`public/qr/${f}`), f).not.toMatch(/\son[a-z]+=\\?"/);
    }
  });

  test('every external script a page loads is allowed by the policy', () => {
    const allowed = scriptSrc(netlifyCsp).filter((s) => s.startsWith('https://'));
    const pages = ['index.html', ...fs.readdirSync(path.join(root, 'public')).filter((f) => f.endsWith('.html')).map((f) => `public/${f}`)];
    for (const page of pages) {
      for (const m of read(page).matchAll(/<script[^>]*\bsrc="(https?:[^"]+)"/g)) {
        expect(allowed.some((host) => m[1].startsWith(host + '/')), `${page}: ${m[1]}`).toBe(true);
      }
    }
  });
});
