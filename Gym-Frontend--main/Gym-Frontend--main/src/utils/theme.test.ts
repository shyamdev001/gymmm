import { describe, expect, test } from 'vitest';
import {
  DEFAULT_THEME, THEME_PRESETS, INK_PAPER_HEX,
  contrastRatio, generateBrandRamp, generateInkBrandRamp, getColourClash, getColourNotes, toOklch,
  computeThemeCssVars, rgbToHex,
} from './theme';

const hexOf = (rgb: string) => '#' + rgb.split(' ').map((n) => Number(n).toString(16).padStart(2, '0')).join('');
const hueGap = (a: string, b: string) => {
  const d = Math.abs(toOklch(a).h - toOklch(b).h) % 360;
  return d > 180 ? 360 - d : d;
};

describe('the standard colour', () => {
  test('a new gym starts in programme blue', () => {
    expect(DEFAULT_THEME.primaryHex).toBe('#265caa');
    expect(THEME_PRESETS[0].hex).toBe('#265caa');
  });

  test('ready-made colours have plain names, are distinct, and none is gold', () => {
    const names = THEME_PRESETS.map((p) => p.name);
    for (const n of names) expect(n).toMatch(/^[A-Z][a-z]+( [a-z]+)?$/);
    expect(names.join(' ')).not.toMatch(/fit|pulse|power|iron|flame|royal/i);
    expect(new Set(THEME_PRESETS.map((p) => p.hex)).size).toBe(THEME_PRESETS.length);
    for (const p of THEME_PRESETS) expect(getColourClash(p.hex), p.name).toBeNull();
  });
});

describe('the gym colour prints as chosen on white paper', () => {
  test('the button fill is the colour exactly as chosen', () => {
    expect(generateBrandRamp('#2f5b50')['500']).toBe('47 91 80');
    expect(generateBrandRamp('#f59e0b')['500']).toBe('245 158 11');
  });

  test('text on every ready-made colour reads, in white or navy, never black', () => {
    for (const p of THEME_PRESETS) {
      const v = computeThemeCssVars({ ...DEFAULT_THEME, primaryHex: p.hex });
      expect(['255 255 255', '18 38 66']).toContain(v['--brand-contrast']);
      expect(contrastRatio(hexOf(v['--brand-500']), hexOf(v['--brand-contrast'])), p.name).toBeGreaterThanOrEqual(4.5);
      const ink = generateInkBrandRamp(p.hex);
      expect(contrastRatio(hexOf(ink['500']), INK_PAPER_HEX), p.name).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(hexOf(ink['500']), hexOf(ink.contrast)), p.name).toBeGreaterThanOrEqual(4.5);
      expect(hueGap(hexOf(ink['500']), p.hex), p.name).toBeLessThan(12);
    }
  });
});

describe('a colour too close to gold is pointed out', () => {
  test('gold, amber, mustard and tan clash; green, navy, red, orange, coral, brown and olive do not', () => {
    for (const hex of ['#cbb27a', '#f59e0b', '#d4af37', '#c9a227', '#eab308', '#b8860b', '#d2b48c']) expect(getColourClash(hex), hex).not.toBeNull();
    for (const hex of ['#2f5b50', '#1f3a5f', '#8b2e2e', '#2563eb', '#f97316', '#ff7f50', '#8b5e34', '#808000']) expect(getColourClash(hex), hex).toBeNull();
  });
});

describe('buttons stay readable when hovered and pressed', () => {
  const sweep: string[] = [];
  for (let r = 0; r <= 255; r += 51) for (let g = 0; g <= 255; g += 51) for (let b = 0; b <= 255; b += 51) sweep.push(rgbToHex(r, g, b));
  const colours = [...THEME_PRESETS.map((p) => p.hex), '#f59e0b', '#dc2626', '#000000', '#ffffff', '#808080', ...sweep];

  test('on the website', () => {
    for (const hex of colours) {
      const v = computeThemeCssVars({ ...DEFAULT_THEME, primaryHex: hex });
      const text = hexOf(v['--brand-contrast']);
      for (const k of ['--brand-500', '--brand-hover', '--brand-press']) {
        expect(contrastRatio(hexOf(v[k]), text), `${hex} ${k}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(v['--brand-hover'], hex).not.toBe(v['--brand-500']);
      expect(v['--brand-press'], hex).not.toBe(v['--brand-500']);
    }
  });

  test('in the staff app, member app and kiosk', () => {
    for (const hex of colours) {
      const v = computeThemeCssVars({ ...DEFAULT_THEME, primaryHex: hex });
      const text = hexOf(v['--brand-ink-contrast']);
      for (const k of ['--brand-ink-500', '--brand-ink-hover', '--brand-ink-press']) {
        expect(contrastRatio(hexOf(v[k]), text), `${hex} ${k}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(v['--brand-ink-hover'], hex).not.toBe(v['--brand-ink-500']);
    }
  });
});

describe('the colour notes in settings', () => {
  test('a pale yellow gets the "too light" note', () => {
    expect(getColourNotes('#fff3a0').join(' ')).toMatch(/light/i);
  });
  test('the standard colour gets no note', () => {
    expect(getColourNotes('#2f5b50')).toEqual([]);
  });
});
