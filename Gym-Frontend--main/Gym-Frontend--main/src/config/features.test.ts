import { describe, expect, test } from 'vitest';
import { FEATURES, readFeatures, sectionAllowed } from './features';
import { NAV_GROUPS } from '../components/Admin/adminNav';

describe('per-gym switches', () => {
  test('everything is on until the gym turns it off, including for gyms saved before switches existed', () => {
    const all = readFeatures(undefined);
    for (const f of FEATURES) expect(all[f.key], f.key).toBe(true);
    const some = readFeatures({ features: { store: false } });
    expect(some.store).toBe(false);
    expect(some.plans).toBe(true);
  });

  test('switching a feature off hides its pages from the staff menu', () => {
    const off = readFeatures({ features: { store: false, personalTraining: false, plans: false } });
    const shown = NAV_GROUPS.flatMap((g) => g.items).filter((i) => sectionAllowed(i.id, off)).map((i) => i.id);
    expect(shown).not.toContain('store');
    expect(shown).not.toContain('store-revenue');
    expect(shown).not.toContain('pt');
    expect(shown).not.toContain('plans');
    expect(shown).toContain('members');
    expect(sectionAllowed('store', readFeatures(undefined))).toBe(true);
  });
});
