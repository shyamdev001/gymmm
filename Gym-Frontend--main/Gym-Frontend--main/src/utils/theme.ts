export type SurfacePreset = 'slate' | 'zinc' | 'stone';
export type ThemeSource = 'preset' | 'logo' | 'custom';
export type PwaMode = 'dark' | 'light' | 'tinted';

export interface AppTheme {
  primaryHex: string;
  surface: SurfacePreset;
  source: ThemeSource;
  pwaMode: PwaMode;
}

export const DEFAULT_THEME: AppTheme = {
  // Standard blue (Technical Label, DESIGN.md): the dye until a gym picks its own
  primaryHex: '#265caa',
  surface: 'slate',
  source: 'preset',
  pwaMode: 'dark',
};

export const THEME_STORAGE_KEY = 'gym_theme_vars_v1';

/** Inks that print well under the gold foil: deep, distinct hues, plain names */
export const THEME_PRESETS: Array<{ name: string; hex: string; surface?: SurfacePreset }> = [
  { name: 'Programme blue', hex: '#265caa', surface: 'slate' },
  { name: 'Deep green', hex: '#2f5b50', surface: 'slate' },
  { name: 'Navy', hex: '#1f3a5f', surface: 'slate' },
  { name: 'Deep red', hex: '#8b2e2e', surface: 'stone' },
  { name: 'Teal', hex: '#1f6f6b', surface: 'slate' },
  { name: 'Plum', hex: '#5b3a5e', surface: 'zinc' },
  { name: 'Steel blue', hex: '#3d6a8a', surface: 'slate' },
  { name: 'Brick', hex: '#a4472c', surface: 'stone' },
  { name: 'Cobalt', hex: '#2f4fa3', surface: 'slate' },
];

type ShadeKey = '50' | '100' | '200' | '300' | '400' | '500' | '600' | '700' | '800' | '900' | '950';

export const SURFACE_DARK_HEX: Record<SurfacePreset, string> = {
  slate: '#020617',
  zinc: '#09090b',
  stone: '#0c0a09',
};

export const SURFACE_PALETTES: Record<SurfacePreset, Record<ShadeKey, string>> = {
  slate: {
    '50': '248 250 252',
    '100': '241 245 249',
    '200': '226 232 240',
    '300': '203 213 225',
    '400': '148 163 184',
    '500': '100 116 139',
    '600': '71 85 105',
    '700': '51 65 85',
    '800': '30 41 59',
    '900': '15 23 42',
    '950': '2 6 23',
  },
  zinc: {
    '50': '250 250 250',
    '100': '244 244 245',
    '200': '228 228 231',
    '300': '212 212 216',
    '400': '161 161 170',
    '500': '113 113 122',
    '600': '82 82 91',
    '700': '63 63 70',
    '800': '39 39 42',
    '900': '24 24 27',
    '950': '9 9 11',
  },
  stone: {
    '50': '250 250 249',
    '100': '245 245 244',
    '200': '231 229 228',
    '300': '214 211 209',
    '400': '168 162 158',
    '500': '120 113 108',
    '600': '87 83 78',
    '700': '68 64 60',
    '800': '41 37 36',
    '900': '28 25 23',
    '950': '12 10 9',
  },
};

export const normalizeHex = (input?: string | null): string | null => {
  if (!input || typeof input !== 'string') return null;
  const cleaned = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) return `#${cleaned.toLowerCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return `#${cleaned.split('').map((c) => c + c).join('').toLowerCase()}`;
  }
  return null;
};

export const hexToRgb = (hex: string): [number, number, number] => {
  const norm = normalizeHex(hex) || DEFAULT_THEME.primaryHex;
  const n = parseInt(norm.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

export const rgbToHex = (r: number, g: number, b: number): string =>
  '#' +
  [r, g, b]
    .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
    .join('');

const rgbToHsl = (r: number, g: number, b: number): [number, number, number] => {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
};

const hslToRgb = (h: number, s: number, l: number): [number, number, number] => {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
};

const relativeLuminance = ([r, g, b]: [number, number, number]): number => {
  const toLinear = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
};

export const contrastRatio = (hexA: string, hexB: string): number => {
  const l1 = relativeLuminance(hexToRgb(hexA));
  const l2 = relativeLuminance(hexToRgb(hexB));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
};

/** Returns high-contrast slate-950 ('2 6 23') or crisp white ('255 255 255') for text placed on primaryHex */
export const getContrastRgb = (primaryHex: string): string => {
  const darkScore = contrastRatio(primaryHex, '#18191c');
  const lightScore = contrastRatio(primaryHex, '#ffffff');
  return darkScore >= lightScore ? '24 25 28' : '255 255 255';
};

export const getContrastHex = (primaryHex: string): '#18191c' | '#ffffff' =>
  getContrastRgb(primaryHex) === '24 25 28' ? '#18191c' : '#ffffff';

const mixRgb = (a: [number, number, number], b: [number, number, number], weightB: number): [number, number, number] => [
  Math.round(a[0] + (b[0] - a[0]) * weightB),
  Math.round(a[1] + (b[1] - a[1]) * weightB),
  Math.round(a[2] + (b[2] - a[2]) * weightB),
];

// ---- OKLab: mixing here keeps a colour's hue as it lightens (sRGB mixing turns deep greens grey)
type Rgb = [number, number, number];
type Lab = [number, number, number];
const toLinear = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const fromLinear = (v: number) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)));
const rgbToOklab = ([r, g, b]: Rgb): Lab => {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};
const oklabToRgb = ([L, a, b]: Lab): Rgb => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
};
/** Mix two colours in OKLab (weightB of b) */
const mixOklab = (a: Rgb, b: Rgb, weightB: number): Rgb => {
  const [A, B] = [rgbToOklab(a), rgbToOklab(b)];
  return oklabToRgb([A[0] + (B[0] - A[0]) * weightB, A[1] + (B[1] - A[1]) * weightB, A[2] + (B[2] - A[2]) * weightB]);
};
/** Lightness 0..1, chroma and hue in degrees */
export const toOklch = (hex: string): { l: number; c: number; h: number } => {
  const [L, a, b] = rgbToOklab(hexToRgb(hex));
  return { l: L, c: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 };
};
/**
 * Raise a colour's lightness (OKLCH, same hue and strength) until it reaches the contrast asked for
 * against a background. Mixing toward white instead would also wash the colour out.
 */
const liftUntil = (base: Rgb, bgHex: string, ratio: number): Rgb => {
  if (contrastRatio(rgbToHex(...base), bgHex) >= ratio) return base;
  const [L, a, b] = rgbToOklab(base);
  for (let up = 0.02; L + up <= 1; up += 0.02) {
    const c = oklabToRgb([L + up, a, b]);
    if (contrastRatio(rgbToHex(...c), bgHex) >= ratio) return c;
  }
  return [255, 255, 255];
};

/** A mid-tone no text can sit on (neither white nor navy reaches 4.5:1) is deepened, hue kept, until white text reads */
const deepenForWhiteText = (base: Rgb): Rgb => {
  const hex = rgbToHex(...base);
  if (Math.max(contrastRatio(hex, '#ffffff'), contrastRatio(hex, '#18191c')) >= 4.5) return base;
  const [L, a, b] = rgbToOklab(base);
  for (let down = 0.02; L - down >= 0; down += 0.02) {
    const c = oklabToRgb([L - down, a, b]);
    if (contrastRatio(rgbToHex(...c), '#ffffff') >= 4.5) return c;
  }
  return [18, 38, 66];
};

/** The darkest website background: brand text on the dark website is checked against it */

const rgbFrom = (rgb: string): Rgb => rgb.split(' ').map(Number) as Rgb;

/**
 * A hover or pressed shade of a button fill: moved away from the text colour (so the text only
 * gets easier to read); where the fill is already at the end of the range it steps back toward
 * the text, but never below 4.5:1.
 */
const buttonState = (fill: Rgb, textHex: string, amount: number): Rgb => {
  const [L, a, b] = rgbToOklab(fill);
  const away = rgbToOklab(hexToRgb(textHex))[0] < L ? 1 : -1;
  const fillHex = rgbToHex(...fill);
  for (const d of [away * amount, -away * amount * 0.5, -away * amount * 0.25, -away * amount * 2]) {
    const c = oklabToRgb([Math.min(1, Math.max(0, L + d)), a, b]);
    const hex = rgbToHex(...c);
    if (hex !== fillHex && contrastRatio(hex, textHex) >= 4.5) return c;
  }
  return fill;
};

export const generateBrandRamp = (primaryHex: string): Record<ShadeKey, string> => {
  const base = hexToRgb(primaryHex);
  const white: [number, number, number] = [255, 255, 255];
  const deep: [number, number, number] = [10, 14, 24];
  const rgbStr = (c: [number, number, number]) => `${c[0]} ${c[1]} ${c[2]}`;
  // The product is on optic-white paper (Technical Label): 500 is the gym's colour exactly as chosen,
  // and text on it is picked for contrast (getContrastRgb)
  const ink = deepenForWhiteText(base);
  return {
    '50': rgbStr(mixRgb(base, white, 0.92)),
    '100': rgbStr(mixRgb(base, white, 0.82)),
    '200': rgbStr(mixRgb(base, white, 0.64)),
    '300': rgbStr(mixOklab(ink, white, 0.42)),
    '400': rgbStr(mixOklab(ink, white, 0.18)),
    '500': rgbStr(ink),
    '600': rgbStr(mixRgb(base, deep, 0.16)),
    '700': rgbStr(mixRgb(base, deep, 0.34)),
    '800': rgbStr(mixRgb(base, deep, 0.52)),
    '900': rgbStr(mixRgb(base, deep, 0.70)),
    '950': rgbStr(mixRgb(base, deep, 0.84)),
  };
};

/**
 * A gym colour in the gold family (as the website actually prints it) blends with the gold foil
 * used for lines, highlights and focus rings, so its buttons stop standing out.
 */
export const getColourClash = (hex: string): string | null => {
  const { l, c, h } = toOklch(rgbToHex(...rgbFrom(generateBrandRamp(hex)['500'])));
  return c >= 0.05 && l >= 0.55 && l <= 0.9 && h >= 65 && h <= 100
    ? 'Close to the gold used for lines and highlights, so buttons can blend into them. A deeper or cooler colour stands apart.'
    : null;
};

/** Notes to show under the colour picker; empty when the colour is fine everywhere */
export const getColourNotes = (hex: string): string[] => [
  getColourClash(hex),
  contrastRatio(hex, '#ffffff') < 2.2 ? 'Very light: on white backgrounds, text in this colour is hard to read.' : null,
].filter((n): n is string => Boolean(n));

export const getDarkSafeAccentHex = (primaryHex: string, darkBgHex: string): string => {
  if (contrastRatio(primaryHex, darkBgHex) >= 3.2) return primaryHex;
  const [r, g, b] = hexToRgb(primaryHex);
  const [h, s] = rgbToHsl(r, g, b);
  if (s < 0.12) return '#f8fafc';
  const [nr, ng, nb] = hslToRgb(h, Math.max(0.55, s), 0.62);
  return rgbToHex(nr, ng, nb);
};

/** The deep reference paper the in-app brand ramp is checked against (kept for contrast checks). */
export const INK_PAPER_HEX = '#0b1114';
/** The product's near-white ground (src/styles/studio.css), for the phone's status bar. */
export const LABEL_PAPER_HEX = '#fafaf9';
const INK_TEXT_HEX = '#edf0ea';
const INK_DARK_TEXT_HEX = '#0b1114';

/**
 * The gym colour re-inked for dark paper. Same shade names as the light ramp, so existing
 * classes keep their meaning: 50-200 are washes, 500 is the filled button, 600-950 are text tints.
 * The fill is lifted toward white until it separates from the paper (3:1), and the text on it is
 * whichever of the paper or the light ink reads better.
 */
export const generateInkBrandRamp = (primaryHex: string): Record<ShadeKey | 'contrast' | 'hover' | 'press', string> => {
  const base = hexToRgb(primaryHex);
  const paper = hexToRgb(INK_PAPER_HEX);
  const white: [number, number, number] = [255, 255, 255];
  const rgbStr = (c: [number, number, number]) => `${c[0]} ${c[1]} ${c[2]}`;
  const toHex = (c: [number, number, number]) => rgbToHex(c[0], c[1], c[2]);
  // Lifted in OKLab so a deep colour keeps its hue; the fill separates from the paper (3:1)
  let fill = liftUntil(base, INK_PAPER_HEX, 3);
  const bestText = (c: Rgb) => Math.max(contrastRatio(toHex(c), INK_DARK_TEXT_HEX), contrastRatio(toHex(c), INK_TEXT_HEX));
  // ...and whichever ink is printed on it reads (4.5:1): mid-tones go lighter until the dark ink does
  for (let w = 0.04; bestText(fill) < 4.5 && w <= 1; w += 0.04) fill = mixOklab(fill, white, 0.04);
  const fillHex = toHex(fill);
  const onFill =
    contrastRatio(fillHex, INK_DARK_TEXT_HEX) >= contrastRatio(fillHex, INK_TEXT_HEX) ? INK_DARK_TEXT_HEX : INK_TEXT_HEX;
  return {
    '50': rgbStr(mixRgb(paper, base, 0.16)),
    '100': rgbStr(mixRgb(paper, base, 0.24)),
    '200': rgbStr(mixRgb(paper, base, 0.38)),
    '300': rgbStr(mixRgb(fill, paper, 0.3)),
    '400': rgbStr(mixRgb(fill, white, 0.14)),
    '500': rgbStr(fill),
    '600': rgbStr(mixOklab(base, white, 0.45)),
    '700': rgbStr(mixOklab(base, white, 0.58)),
    '800': rgbStr(mixOklab(base, white, 0.7)),
    '900': rgbStr(mixOklab(base, white, 0.8)),
    '950': rgbStr(mixOklab(base, white, 0.9)),
    contrast: rgbStr(hexToRgb(onFill)),
    // button states, kept readable with the text printed on them
    hover: rgbStr(buttonState(fill, onFill, 0.05)),
    press: rgbStr(buttonState(fill, onFill, 0.1)),
  };
};

export const sanitizeTheme =(raw?: Partial<AppTheme> | null): AppTheme => {
  const hex = normalizeHex(raw?.primaryHex) || DEFAULT_THEME.primaryHex;
  const surface: SurfacePreset = raw?.surface && raw.surface in SURFACE_PALETTES ? raw.surface : DEFAULT_THEME.surface;
  const source: ThemeSource =
    raw?.source === 'logo' || raw?.source === 'custom' || raw?.source === 'preset' ? raw.source : 'preset';
  const pwaMode: PwaMode =
    raw?.pwaMode === 'light' || raw?.pwaMode === 'tinted' || raw?.pwaMode === 'dark'
      ? raw.pwaMode
      : DEFAULT_THEME.pwaMode;
  return { primaryHex: hex, surface, source, pwaMode };
};

export const computeThemeCssVars = (theme: AppTheme): Record<string, string> => {
  const ramp = generateBrandRamp(theme.primaryHex);
  const surfacePalette = SURFACE_PALETTES[theme.surface] || SURFACE_PALETTES.slate;
  const pwaMode: PwaMode = theme.pwaMode || 'dark';
  const baseRgb = hexToRgb(theme.primaryHex);
  const darkBgHex = SURFACE_DARK_HEX[theme.surface] || '#020617';
  const darkBaseRgb = hexToRgb(darkBgHex);
  const whiteRgb: [number, number, number] = [255, 255, 255];
  const rgbStr = (c: [number, number, number]) => `${c[0]} ${c[1]} ${c[2]}`;

  const vars: Record<string, string> = {
    '--brand-hex': theme.primaryHex,
    // Text on the website's filled buttons: chosen against the fill actually printed (brand-500)
    '--brand-contrast': getContrastRgb(rgbToHex(...rgbFrom(ramp['500']))),
    '--surface-dark-hex': darkBgHex,
  };
  (Object.keys(ramp) as ShadeKey[]).forEach((k) => {
    vars[`--brand-${k}`] = ramp[k];
    vars[`--surface-${k}`] = surfacePalette[k];
  });
  const siteText = rgbToHex(...rgbFrom(vars['--brand-contrast']));
  vars['--brand-hover'] = rgbStr(buttonState(rgbFrom(ramp['500']), siteText, 0.05));
  vars['--brand-press'] = rgbStr(buttonState(rgbFrom(ramp['500']), siteText, 0.1));
  const inkRamp = generateInkBrandRamp(theme.primaryHex);
  (Object.keys(inkRamp) as Array<keyof typeof inkRamp>).forEach((k) => {
    vars[`--brand-ink-${k}`] = inkRamp[k];
  });

  if (pwaMode === 'light') {
    vars['--pwa-bg'] = surfacePalette['50'];
    vars['--pwa-card'] = '255 255 255';
    vars['--pwa-card-alt'] = surfacePalette['100'];
    vars['--pwa-border'] = surfacePalette['200'];
    vars['--pwa-text'] = surfacePalette['900'];
    vars['--pwa-muted'] = surfacePalette['500'];
    vars['--pwa-nav-bg'] = '255 255 255';
    vars['--pwa-accent'] = ramp['500'];
    vars['--pwa-accent-contrast'] = vars['--brand-contrast'];
    vars['--pwa-meta-hex'] = '#ffffff';
  } else if (pwaMode === 'tinted') {
    const tintedBg = mixRgb(baseRgb, whiteRgb, 0.92);
    const tintedAlt = mixRgb(baseRgb, whiteRgb, 0.86);
    const tintedBorder = mixRgb(baseRgb, whiteRgb, 0.78);
    vars['--pwa-bg'] = rgbStr(tintedBg);
    vars['--pwa-card'] = '255 255 255';
    vars['--pwa-card-alt'] = rgbStr(tintedAlt);
    vars['--pwa-border'] = rgbStr(tintedBorder);
    vars['--pwa-text'] = surfacePalette['900'];
    vars['--pwa-muted'] = surfacePalette['600'];
    vars['--pwa-nav-bg'] = '255 255 255';
    vars['--pwa-accent'] = ramp['500'];
    vars['--pwa-accent-contrast'] = vars['--brand-contrast'];
    vars['--pwa-meta-hex'] = rgbToHex(tintedBg[0], tintedBg[1], tintedBg[2]);
  } else {
    const darkAccentHex = getDarkSafeAccentHex(theme.primaryHex, darkBgHex);
    const darkBg = mixRgb(darkBaseRgb, baseRgb, 0.05);
    vars['--pwa-bg'] = rgbStr(darkBg);
    vars['--pwa-card'] = surfacePalette['900'];
    vars['--pwa-card-alt'] = surfacePalette['800'];
    vars['--pwa-border'] = surfacePalette['800'];
    vars['--pwa-text'] = '248 250 252';
    vars['--pwa-muted'] = surfacePalette['400'];
    vars['--pwa-nav-bg'] = rgbStr(darkBg);
    vars['--pwa-accent'] = rgbStr(hexToRgb(darkAccentHex));
    vars['--pwa-accent-contrast'] = getContrastRgb(darkAccentHex);
    vars['--pwa-meta-hex'] = rgbToHex(darkBg[0], darkBg[1], darkBg[2]);
  }

  return vars;
};

/**
 * A theme being tried out in Settings. While set it wins over the saved theme, so the app
 * re-applying the saved one (after any settings save) can't knock the preview off screen.
 */
let previewTheme: Partial<AppTheme> | null = null;
export const setThemePreview = (theme: Partial<AppTheme> | null): void => {
  previewTheme = theme;
};

export const applyThemeToDom = (rawTheme?: Partial<AppTheme> | null, isDarkMetaRoute = false): AppTheme => {
  const theme = sanitizeTheme(previewTheme ?? rawTheme);
  if (typeof document === 'undefined') return theme;
  const vars = computeThemeCssVars(theme);
  const root = document.documentElement;
  root.dataset.pwaMode = theme.pwaMode;
  for (const [key, val] of Object.entries(vars)) {
    root.style.setProperty(key, val);
  }
  const metaThemeColor = document.querySelector('meta[name="theme-color"]');
  if (metaThemeColor) {
    // staff and member apps are printed on the dark security paper, whatever the saved member look
    metaThemeColor.setAttribute('content', isDarkMetaRoute ? INK_PAPER_HEX : theme.primaryHex);
  }
  try {
    localStorage.setItem(
      THEME_STORAGE_KEY,
      JSON.stringify({
        vars,
        primaryHex: theme.primaryHex,
        darkHex: INK_PAPER_HEX,
        pwaMode: theme.pwaMode,
      })
    );
  } catch {
    // Ignore storage restrictions
  }
  return theme;
};

export const updateDynamicFavicon = (logoUrl?: string, surface: SurfacePreset = 'slate') => {
  if (typeof document === 'undefined') return;
  const url = typeof logoUrl === 'string' ? logoUrl.trim() : '';
  const bgHex = (SURFACE_DARK_HEX[surface] || '#020617').replace('#', '');
  const iconLink = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  const appleLink = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  const cloudMatch = url.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload)(\/.+)$/);
  if (cloudMatch) {
    if (iconLink) iconLink.href = `${cloudMatch[1]}/c_pad,w_64,h_64,b_rgb:${bgHex},f_png${cloudMatch[2]}`;
    if (appleLink) appleLink.href = `${cloudMatch[1]}/c_pad,w_180,h_180,b_rgb:${bgHex},f_png${cloudMatch[2]}`;
  } else if (url) {
    if (iconLink) iconLink.href = url;
    if (appleLink) appleLink.href = url;
  } else {
    if (iconLink) iconLink.href = '/icons/favicon-32.png';
    if (appleLink) appleLink.href = '/icons/apple-touch-icon.png';
  }
};

/** Extracts 1-4 vibrant candidate hex colors from a gym logo image URL using an offscreen Canvas. */
export const extractColorsFromLogo = async (imageUrl: string): Promise<string[]> => {
  const loadImage = (src: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not decode logo image'));
      img.src = src;
    });

  // If remote Cloudinary CORS fails or proxy is available, also allow same-origin /img fallback if matching
  const img = await loadImage(imageUrl);
  const canvas = document.createElement('canvas');
  const size = 64;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D unavailable');

  ctx.drawImage(img, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);

  // 30 hue buckets (12deg each)
  const buckets = new Map<number, { weight: number; rSum: number; gSum: number; bSum: number; hSum: number }>();

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 128) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const [h, s, l] = rgbToHsl(r, g, b);
    // Ignore near-white, near-black, and low-saturation neutral grays
    if (l > 0.88 || l < 0.12 || s < 0.18) continue;

    const bucket = Math.floor(h / 12) % 30;
    const weight = (0.4 + s) * (1 - Math.abs(l - 0.5));
    const entry = buckets.get(bucket) || { weight: 0, rSum: 0, gSum: 0, bSum: 0, hSum: 0 };
    entry.weight += weight;
    entry.rSum += r * weight;
    entry.gSum += g * weight;
    entry.bSum += b * weight;
    entry.hSum += h * weight;
    buckets.set(bucket, entry);
  }

  const sorted = [...buckets.values()].sort((a, b) => b.weight - a.weight);
  const picks: Array<{ hex: string; hue: number }> = [];

  for (const item of sorted) {
    const hue = item.hSum / item.weight;
    const tooClose = picks.some((p) => {
      const diff = Math.abs(p.hue - hue);
      return Math.min(diff, 360 - diff) < 28;
    });
    if (tooClose) continue;

    const avgR = item.rSum / item.weight;
    const avgG = item.gSum / item.weight;
    const avgB = item.bSum / item.weight;
    const [ch, cs, cl] = rgbToHsl(avgR, avgG, avgB);
    // Keep UI-safe lightness (avoid super washed-out or almost-black brand colors)
    const clampedL = Math.max(0.36, Math.min(0.58, cl));
    const clampedS = Math.max(0.45, cs);
    const [nr, ng, nb] = hslToRgb(ch, clampedS, clampedL);
    picks.push({ hex: rgbToHex(nr, ng, nb), hue });
    if (picks.length >= 4) break;
  }

  return picks.map((p) => p.hex);
};
