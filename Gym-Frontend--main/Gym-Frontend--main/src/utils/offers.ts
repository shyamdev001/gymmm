import type { Settings } from './apiClient';

export type Offer = NonNullable<Settings['offers']>[number];

/**
 * Mirrors the server (utils/formatters.js isOfferLive + calculateDiscountedPrice) so the
 * price shown on the site is exactly the price charged.
 */
export const isOfferLive = (offer: Offer | null | undefined, now: Date = new Date()): boolean => {
  if (!offer || !offer.isActive) return false;
  if (offer.validUntil && new Date(offer.validUntil) < now) return false;
  return true;
};

/** Empty / missing applicablePlans means the offer applies to every plan. */
export const offerAppliesToPlan = (offer: Offer, planKey: string): boolean =>
  !Array.isArray(offer.applicablePlans) || offer.applicablePlans.length === 0
    ? true
    : offer.applicablePlans.includes(planKey);

export const findLiveOfferForPlan = (
  offers: Offer[] | null | undefined,
  planKey: string,
  now: Date = new Date()
): Offer | undefined =>
  (offers || []).find((o) => isOfferLive(o, now) && offerAppliesToPlan(o, planKey));

/** Final price after the offer; percentage discounts are rounded to whole rupees. */
export const applyOfferDiscount = (basePrice: number, offer: Offer): number => {
  const value = Number(offer.discountValue) || 0;
  const discount =
    offer.discountType === 'percentage' ? Math.round((basePrice * value) / 100) : value;
  return Math.max(0, basePrice - discount);
};

export type OfferStatus = 'live' | 'off' | 'ended';

/** Why an offer is or isn't lowering prices right now. */
export const offerStatus = (offer: Offer, now: Date = new Date()): OfferStatus => {
  if (!offer.isActive) return 'off';
  if (offer.validUntil && new Date(offer.validUntil) < now) return 'ended';
  return 'live';
};

/** Index of the offer that prices this plan: the first live one covering it (the server's rule), or -1. */
export const winningOfferIndex = (offers: Offer[], planKey: string, now: Date = new Date()): number =>
  offers.findIndex((o) => isOfferLive(o, now) && offerAppliesToPlan(o, planKey));

const IST_OFFSET = '+05:30';
const istYmd = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

/** An Indian date (YYYY-MM-DD) and time (HH:MM) as a stored moment, at the end of that minute. */
export const isoFromIstParts = (date: string, time: string): string =>
  new Date(`${date}T${time}:59.999${IST_OFFSET}`).toISOString();

/** A stored moment as an Indian date and time, or null when unreadable. */
export const istPartsFromIso = (iso: string): { date: string; time: string } | null => {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
  return { date: istYmd(d), time };
};

/** Quick end dates, all at 11:59 pm India time. */
export const istEndPreset = (kind: '3days' | 'week' | 'month', now: Date = new Date()): string => {
  const [y, m, d] = istYmd(now).split('-').map(Number);
  // Plain calendar maths in UTC on the Indian date, so the browser's zone can't shift it
  const base = new Date(Date.UTC(y, m - 1, d));
  if (kind === '3days') base.setUTCDate(base.getUTCDate() + 3);
  else if (kind === 'week') base.setUTCDate(base.getUTCDate() + 7);
  else base.setUTCFullYear(y, m, 0); // day 0 of next month = last day of this one
  return isoFromIstParts(base.toISOString().slice(0, 10), '23:59');
};
