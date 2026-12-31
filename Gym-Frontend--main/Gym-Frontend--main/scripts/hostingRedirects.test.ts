import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildRedirects, buildTomlRedirects, assertApiConfigured } from './hostingRedirects';

describe('hosting redirects (Netlify _redirects), generated per gym at build time', () => {
  test('with API_PROXY_TARGET the site forwards /api and the app manifests to that gym\'s backend', () => {
    const out = buildRedirects({ API_PROXY_TARGET: 'https://api.mygym.in/' });
    expect(out.split('\n')).toEqual([
      '/api/*  https://api.mygym.in/api/:splat  200!',
      '/manifest.json  https://api.mygym.in/api/settings/manifest/public  200!',
      '/manifest-admin.json  https://api.mygym.in/api/settings/manifest/admin  200!',
      '/manifest-member.json  https://api.mygym.in/api/settings/manifest/member  200!',
      '/*  /index.html  200',
      '',
    ]);
  });

  test('without it only the single-page fallback is written', () => {
    expect(buildRedirects({})).toBe('/*  /index.html  200\n');
  });

  test('a non-https or malformed target is refused (build fails loudly)', () => {
    expect(() => buildRedirects({ API_PROXY_TARGET: 'http://api.mygym.in' })).toThrow(/https/);
    expect(() => buildRedirects({ API_PROXY_TARGET: 'not a url' })).toThrow(/https/);
  });

  test('no other gym\'s hosts remain in the hosting or page files', () => {
    const root = path.join(__dirname, '..');
    const text = ['netlify.toml', 'vite.config.ts', 'index.html', 'vercel.json', 'api/cron-wake-up.js']
      .map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
    expect(text).not.toMatch(/star-?gym-?backend|dovjfipbt|gym-product-backend|\.vercel\.app|onrender\.com/i);
    expect(fs.existsSync(path.join(root, 'public/_redirects'))).toBe(false);
  });

  test('a production build with no backend address at all fails instead of deploying a dead site', () => {
    expect(() => assertApiConfigured({})).toThrow(/VITE_API_URL|API_PROXY_TARGET/);
    expect(() => assertApiConfigured({ API_PROXY_TARGET: 'https://api.g.in' })).not.toThrow();
    expect(() => assertApiConfigured({ VITE_API_URL: 'https://api.g.in' })).not.toThrow();
    // Vercel cannot use the Netlify forward: it needs VITE_API_URL
    expect(() => assertApiConfigured({ API_PROXY_TARGET: 'https://api.g.in', VERCEL: '1' })).toThrow(/VITE_API_URL/);
  });
});

describe('signed forward (NETLIFY_PROXY_SIGNATURE set): rules go to netlify.toml, /api signed', () => {
  const env = { API_PROXY_TARGET: 'https://api.mygym.in/', NETLIFY_PROXY_SIGNATURE: 'secret-value' };

  test('the /api rule is signed with the env var NAME (never the secret), in order, ending with the page fallback', () => {
    const toml = buildTomlRedirects(env);
    expect(toml).not.toContain('secret-value');
    const blocks = toml.split('[[redirects]]').slice(1);
    expect(blocks).toHaveLength(5);
    expect(blocks[0]).toContain('from = "/api/*"');
    expect(blocks[0]).toContain('to = "https://api.mygym.in/api/:splat"');
    expect(blocks[0]).toContain('force = true');
    expect(blocks[0]).toContain('signed = "NETLIFY_PROXY_SIGNATURE"');
    expect(blocks.slice(1).join('')).not.toContain('signed');
    expect(blocks[4]).toContain('from = "/*"');
    expect(blocks[4]).not.toContain('force');
  });

  test('_redirects then holds no rules, so its page fallback can never catch /api first', () => {
    expect(buildRedirects(env)).not.toMatch(/^\//m);
  });

  test('without the signature nothing changes: _redirects as before, nothing for netlify.toml', () => {
    expect(buildTomlRedirects({ API_PROXY_TARGET: 'https://api.mygym.in' })).toBe('');
    expect(buildRedirects({ API_PROXY_TARGET: 'https://api.mygym.in' })).toContain('/api/*  https://api.mygym.in/api/:splat  200!');
    expect(buildTomlRedirects({ NETLIFY_PROXY_SIGNATURE: 'x' })).toBe('');
  });

  test('the appended rules are valid TOML next to the file\'s own settings', () => {
    const toml = fs.readFileSync(path.join(__dirname, '..', 'netlify.toml'), 'utf8') + buildTomlRedirects(env);
    // Every [[redirects]] block has exactly one from/to/status
    const blocks = toml.split('[[redirects]]').slice(1).map((b) => b.split(/\n\[/)[0]);
    for (const b of blocks) {
      expect(b.match(/^\s*from = /gm)).toHaveLength(1);
      expect(b.match(/^\s*to = /gm)).toHaveLength(1);
      expect(b.match(/^\s*status = 200$/gm)).toHaveLength(1);
    }
  });
});
