import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { resolveApiConfig } from './urls';

describe('backend address (one deployment per gym)', () => {
  test('production with no VITE_API_URL talks to its own site (/api on the same origin)', () => {
    expect(resolveApiConfig({ PROD: true })).toEqual({ base: '', fallbacks: [] });
  });

  test('production uses VITE_API_URL, without a trailing slash', () => {
    expect(resolveApiConfig({ PROD: true, VITE_API_URL: 'https://api.mygym.in/' }).base).toBe('https://api.mygym.in');
  });

  test('optional backup backends come from VITE_API_FALLBACK_URLS (clean, no duplicates, https only)', () => {
    const cfg = resolveApiConfig({
      PROD: true,
      VITE_API_URL: 'https://api.mygym.in',
      VITE_API_FALLBACK_URLS: ' https://backup.mygym.in/ , https://api.mygym.in, not a url, http://insecure.example ',
    });
    expect(cfg.fallbacks).toEqual(['https://backup.mygym.in']);
  });

  test('development defaults to the local backend', () => {
    expect(resolveApiConfig({ PROD: false }).base).toBe('http://localhost:3000');
    expect(resolveApiConfig({ PROD: false, VITE_API_URL: 'http://192.168.1.5:3000' }).base).toBe('http://192.168.1.5:3000');
  });

  test('no other gym\'s servers are baked into the app', () => {
    const src = fs.readFileSync(path.join(__dirname, 'urls.ts'), 'utf8');
    expect(src).not.toMatch(/vercel\.app|onrender\.com|netlify\.app|star-?gym/i);
  });
});
