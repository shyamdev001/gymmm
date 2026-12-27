/**
 * The gym's colour, prepared for white paper: emails, receipts and PDFs.
 *   fill   - the colour itself, for buttons and rules
 *   onFill - text printed on a fill (white or black, whichever reads; black always reaches 4.5:1
 *            where white doesn't)
 *   ink    - the colour as text on white: darkened (same hue, in OKLab) until it reads at 4.5:1
 *   wash   - a pale tint for panels behind dark text
 * Same OKLab maths as the frontend (src/utils/theme.ts), which lifts colours for its dark pages;
 * here they are darkened for white paper.
 */
const DEFAULT_HEX = '#265caa'; // programme blue (Pictogram), the standard colour

const normalizeHex = (input) => {
  if (typeof input !== 'string') return null;
  const s = input.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(s)) return `#${s.split('').map((c) => c + c).join('')}`.toLowerCase();
  return /^[0-9a-f]{6}$/i.test(s) ? `#${s}`.toLowerCase() : null;
};
const toRgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const toHex = (rgb) => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;

const lin = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const unlin = (v) => 255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
const luminance = (hex) => { const [r, g, b] = toRgb(hex).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

const toOklab = (hex) => {
  const [r, g, b] = toRgb(hex).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const fromOklab = ([L, a, b]) => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return toHex([unlin(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), unlin(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), unlin(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)]);
};

const brandColours = (input) => {
  const fill = normalizeHex(input) || DEFAULT_HEX;
  const onFill = contrast('#ffffff', fill) >= contrast('#000000', fill) ? '#ffffff' : '#000000';
  const [L, a, b] = toOklab(fill);
  let ink = fill;
  for (let down = 0.02; contrast(ink, '#ffffff') < 4.5 && L - down >= 0; down += 0.02) ink = fromOklab([L - down, a, b]);
  if (contrast(ink, '#ffffff') < 4.5) ink = '#000000';
  const W = toOklab('#ffffff');
  const t = 0.9; // 90% toward white
  const wash = fromOklab([L + (W[0] - L) * t, a * (1 - t), b * (1 - t)]);
  return { fill, onFill, ink, wash };
};

module.exports = { brandColours, contrast, normalizeHex, DEFAULT_HEX };
