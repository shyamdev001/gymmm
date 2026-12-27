import { test, expect } from '@playwright/test';
import { seed, outbox } from './helpers';

test.describe('member app on a phone', () => {
  test('a wrong PIN and an unknown number get the same answer, so numbers can’t be fished for', async ({ page }) => {
    const m = seed().members.app;
    const tryIn = async (phone: string, pin: string) => {
      await page.goto('/member');
      await page.getByLabel('Mobile number').fill(phone);
      await page.getByLabel('Login PIN').fill(pin);
      await page.getByRole('button', { name: 'Sign in' }).click();
      const alert = page.getByRole('alert');
      await expect(alert).toContainText('Incorrect mobile number or PIN');
      return alert.textContent();
    };
    const wrongPin = m.pin === '274915' ? '384926' : '274915';
    const known = await tryIn(m.phone, wrongPin);
    const unknown = await tryIn('9820099999', wrongPin);
    expect(unknown).toBe(known);
  });

  test('a member signs in and sees their membership', async ({ page }) => {
    const m = seed().members.app;
    await page.goto('/member');
    await page.getByLabel('Mobile number').fill(m.phone);
    await page.getByLabel('Login PIN').fill(String(m.pin));
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText(m.name.split(' ')[0]).first()).toBeVisible();
    await expect(page.getByText(/3 months/i).first()).toBeVisible();
    // Nothing wider than the phone: no sideways scrolling
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('a member who forgot their PIN sets a new one with the code from their email, and is signed in', async ({ page }) => {
    const m = seed().members.forgot;
    await page.goto('/member');
    await page.getByRole('button', { name: /first time here, or forgot your pin/i }).click();
    await page.getByLabel('Mobile number').fill(m.phone);
    await page.getByRole('button', { name: 'Send code' }).click();

    // The code arrives by email (the test server keeps it in its outbox instead of sending it)
    let code = '';
    await expect.poll(() => {
      const mail = outbox().filter((e) => e.to === m.email).pop();
      code = mail?.text.match(/\b(\d{6})\b/)?.[1] || '';
      return code;
    }, { timeout: 10_000 }).toMatch(/^\d{6}$/);

    await page.getByLabel('Code from the email').fill(code);
    await page.getByLabel('New PIN', { exact: true }).fill('583914');
    await page.getByLabel('Confirm new PIN', { exact: true }).fill('583914');
    await page.getByRole('button', { name: 'Set PIN' }).click();
    await expect(page.getByRole('heading', { name: m.name })).toBeVisible();
  });
});
