import { describe, expect, it } from 'vitest';
import { istEndPreset, istPartsFromIso, isoFromIstParts, offerStatus, winningOfferIndex, type Offer } from './offers';

const offer = (o: Partial<Offer>): Offer => ({ name: 'x', description: '', discountType: 'fixed', discountValue: 100, applicablePlans: [], isActive: true, ...o });
const NOW = new Date('2026-12-22T10:00:00.000Z'); // 3:30 pm on 22 Dec in India

describe('offerStatus', () => {
  it('is live when switched on with no end, or an end still ahead', () => {
    expect(offerStatus(offer({}), NOW)).toBe('live');
    expect(offerStatus(offer({ validUntil: '2026-12-31T18:29:59.000Z' }), NOW)).toBe('live');
  });
  it('is off when switched off, and ended when the end has passed', () => {
    expect(offerStatus(offer({ isActive: false }), NOW)).toBe('off');
    expect(offerStatus(offer({ validUntil: '2026-12-01T00:00:00.000Z' }), NOW)).toBe('ended');
  });
});

describe('winningOfferIndex (same rule as the server: first live offer covering the plan)', () => {
  const list = [
    offer({ name: 'off', isActive: false, applicablePlans: ['1month'] }),
    offer({ name: 'diwali', applicablePlans: ['1month', '3month'] }),
    offer({ name: 'all', applicablePlans: [] }),
  ];
  it('skips offers that are not live and picks the first that covers the plan', () => {
    expect(winningOfferIndex(list, '1month', NOW)).toBe(1);
    expect(winningOfferIndex(list, '6month', NOW)).toBe(2);
  });
  it('is -1 when no live offer covers the plan', () => {
    expect(winningOfferIndex([list[0]], '1month', NOW)).toBe(-1);
  });
});

describe('India time for offer end dates', () => {
  it('turns an Indian date and time into the moment, whatever the browser zone', () => {
    expect(isoFromIstParts('2026-12-31', '23:59')).toBe('2026-12-31T18:29:59.999Z');
    expect(isoFromIstParts('2026-12-31', '09:30')).toBe('2026-12-31T04:00:59.999Z');
  });
  it('reads a stored moment back as an Indian date and time', () => {
    expect(istPartsFromIso('2026-12-31T18:29:59.999Z')).toEqual({ date: '2026-12-31', time: '23:59' });
    expect(istPartsFromIso('nonsense')).toBeNull();
  });
  it('presets end at 11:59 pm India time', () => {
    expect(istEndPreset('3days', NOW)).toBe('2026-12-25T18:29:59.999Z');
    expect(istEndPreset('week', NOW)).toBe('2026-12-29T18:29:59.999Z');
    expect(istEndPreset('month', NOW)).toBe('2026-12-31T18:29:59.999Z');
  });
  it('end of month uses the Indian date near midnight and short months', () => {
    // 31 Jan 20:00 UTC is already 1 Feb in India
    expect(istEndPreset('month', new Date('2027-01-31T20:00:00.000Z'))).toBe('2027-02-28T18:29:59.999Z');
  });
});
