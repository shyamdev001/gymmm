/**
 * Short rupee labels for chart axes, in Indian units.
 * 950 → "₹950", 1350 → "₹1.35k", 1800 → "₹1.8k", 125000 → "₹1.25L", 25000000 → "₹2.5Cr".
 */
const trim = (n: number) => String(Number(n.toFixed(2)));

export const compactINR = (value: number): string => {
  const n = Number(value) || 0;
  const sign = n < 0 ? '-' : '';
  const a = Math.abs(n);
  if (a >= 1e7) return `${sign}₹${trim(a / 1e7)}Cr`;
  if (a >= 1e5) return `${sign}₹${trim(a / 1e5)}L`;
  if (a >= 1e3) return `${sign}₹${trim(a / 1e3)}k`;
  return `${sign}₹${Math.round(a)}`;
};

/**
 * Round axis ticks from 0 up to at least `max`: steps of 1, 2, 2.5 or 5 × a power of ten.
 * niceTicks(1800) → [0, 500, 1000, 1500, 2000].
 */
export const niceTicks = (max: number, count = 4): number[] => {
  const top = Number(max) || 0;
  if (top <= 0) return [0];
  const raw = top / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow);
  const ticks: number[] = [];
  for (let t = 0; t < top + step - 1e-9; t += step) ticks.push(Math.round(t * 100) / 100);
  return ticks;
};
