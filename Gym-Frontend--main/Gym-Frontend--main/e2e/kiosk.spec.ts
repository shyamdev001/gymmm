import { test, expect, type Page } from '@playwright/test';
import { seed } from './helpers';

/** Type digits on the kiosk's on-screen keypad and press Check in */
const tapIn = async (page: Page, digits: string) => {
  await page.goto('/check-in');
  const keys = page.getByRole('group', { name: 'Number keys' });
  for (const d of digits) await keys.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Check in', exact: true }).click();
};

test.describe('front-desk kiosk', () => {
  test('a member checks in with the last 4 digits of their phone, once a day', async ({ page }) => {
    const m = seed().members.kiosk;
    await tapIn(page, m.phone.slice(-4));
    const done = page.getByRole('status', { name: 'Checked in' });
    await expect(done).toBeVisible();
    await expect(done).toContainText(m.name.split(' ')[0]);

    await tapIn(page, m.phone.slice(-4));
    await expect(page.getByRole('status', { name: 'Already checked in today' })).toBeVisible();
  });

  test('a lapsed member is told at once that their membership has ended', async ({ page }) => {
    await tapIn(page, seed().members.lapsed.phone.slice(-4));
    await expect(page.getByRole('status', { name: 'Membership has ended' })).toBeVisible();
  });

  test('a member with no photo is asked for one first, and can step back', async ({ page }) => {
    const m = seed().members.noPhoto;
    await tapIn(page, m.phone.slice(-4));
    const ask = page.getByRole('dialog', { name: 'Add a photo of your face' });
    await expect(ask).toContainText(m.name.split(' ')[0]);
    await ask.getByRole('button', { name: 'Cancel' }).click();
    await expect(ask).toBeHidden();
  });

  test('an unknown number gets a clear answer', async ({ page }) => {
    await tapIn(page, '0007');
    await expect(page.getByRole('alert')).toContainText('Member not found');
  });
});
