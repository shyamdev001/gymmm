import { describe, expect, test, vi } from 'vitest';
import { confirmLeave, markUnsaved, setLeaveGuard, setUnsavedAsker } from './leaveGuard';

describe('leave guard', () => {
  test('with nothing registered, leaving is fine', async () => {
    expect(await confirmLeave()).toBe(true);
  });

  test('a registered check decides, and removing it restores the default', async () => {
    const remove = setLeaveGuard(async () => false);
    expect(await confirmLeave()).toBe(false);
    remove();
    expect(await confirmLeave()).toBe(true);
  });

  test("removing an old check doesn't remove a newer one", async () => {
    const removeOld = setLeaveGuard(() => true);
    const removeNew = setLeaveGuard(() => false);
    removeOld();
    expect(await confirmLeave()).toBe(false);
    removeNew();
  });
});

describe('unsaved parts of one page', () => {
  test('asks once, naming every unsaved part, and staying keeps them', async () => {
    const asked: string[] = [];
    setUnsavedAsker(async (msg) => { asked.push(msg); return false; });
    const a = markUnsaved('Plans and prices');
    const b = markUnsaved('Offers');
    expect(await confirmLeave()).toBe(false);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/Plans and prices and Offers/);
    a(); b();
    expect(await confirmLeave()).toBe(true);
    expect(asked).toHaveLength(1);
  });

  test('a section check that says stay wins before the parts are asked', async () => {
    const asker = vi.fn(async () => true);
    setUnsavedAsker(asker);
    const part = markUnsaved('Gym details');
    const remove = setLeaveGuard(() => false);
    expect(await confirmLeave()).toBe(false);
    expect(asker).not.toHaveBeenCalled();
    remove(); part();
  });
});
