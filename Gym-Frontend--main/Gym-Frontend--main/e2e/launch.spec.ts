import { test, expect } from '@playwright/test';
import { seed, staffSignIn, openSection, tokenFor } from './helpers';

// Phase 6 launch journeys: the paths a new gym relies on in its first week.
test.describe('launch journeys', () => {
  test('a visitor joins online paying cash at the desk, and the owner finds them', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/join');

    // Every plan is a choice a keyboard can reach
    const plans = page.getByRole('radiogroup', { name: /choose a plan/i });
    await expect(plans.getByRole('radio').first()).toBeVisible();
    await plans.getByRole('radio').first().focus();
    await page.keyboard.press('Space');
    await expect(plans.getByRole('radio').first()).toBeChecked();

    await page.getByLabel('Full name').fill('Tara Menon');
    await page.getByLabel('Email').fill('tara.menon@member.test');
    await page.getByLabel('Mobile number').fill('9820088888');
    const gender = page.getByRole('radiogroup', { name: 'Gender' });
    await gender.getByText('Female', { exact: true }).click();
    await expect(gender.getByRole('radio', { name: 'Female' })).toBeChecked();
    await page.getByLabel('Address').fill('Aundh, Pune');
    const pay = page.getByRole('radiogroup', { name: /how you'll pay/i });
    await pay.getByText(/cash at the desk/i).click();
    await expect(pay.getByRole('radio', { name: /cash at the desk/i })).toBeChecked();

    const sent = page.waitForResponse((r) => r.url().includes('/api/users/register') && r.request().method() === 'POST');
    await page.getByRole('button', { name: /send my registration/i }).click();
    expect((await sent).status()).toBeLessThan(300);
    await expect(page).toHaveURL(/\/thank-you/);
    expect(errors).toEqual([]);

    await staffSignIn(page, 'owner');
    await openSection(page, /^Members$/);
    await page.getByPlaceholder('Name, phone or email').fill('Tara');
    await expect(page.getByRole('button', { name: /Tara Menon/ }).first()).toBeVisible();
  });

  test('a renewal request is rejected after one confirm, and the membership is left as it was', async ({ page }) => {
    const m = seed().members.reject;
    await staffSignIn(page, 'owner');
    await openSection(page, /^Renewals/);
    await page.getByRole('button', { name: `Reject ${m.name}'s renewal` }).click();

    // One confirm, inline; Keep backs out
    const confirm = page.getByRole('group', { name: `Drop ${m.name}'s renewal request?` });
    await expect(confirm).toBeVisible();
    const saved = page.waitForResponse((r) => r.url().includes('/api/users/reject-renewal/'));
    await confirm.getByRole('button', { name: 'Reject' }).click();
    expect((await saved).status()).toBe(200);
    await expect(page.getByRole('button', { name: `Reject ${m.name}'s renewal` })).toHaveCount(0);

    // Still about three days from the end: nothing was added
    await openSection(page, /^Members$/);
    await page.getByPlaceholder('Name, phone or email').fill(m.name);
    const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: new RegExp(m.name) }) });
    await expect(row.getByText(/Ends in/)).toHaveText(/^Ends in [1-4] days?$/);
  });

  test('the front desk runs members and renewals but sees no money and no staff list', async ({ page, request }) => {
    await staffSignIn(page, 'receptionist');
    const nav = page.getByRole('navigation', { name: 'Sections' });
    await expect(nav).toBeVisible();
    for (const allowed of [/^Members$/, /^Renewals/, /^Attendance/]) {
      await expect(nav.getByRole('button', { name: allowed }).first()).toBeVisible();
    }
    for (const barred of [/^Revenue/, /^Expenses/, /^Staff/]) {
      await expect(nav.getByRole('button', { name: barred })).toHaveCount(0);
    }

    // The server refuses too, not just the menu
    const s = seed();
    const token = await tokenFor(request, 'receptionist');
    const auth = { headers: { Authorization: `Bearer ${token}` } };
    expect((await request.get(`${s.api}/api/staff`, auth)).status()).toBe(403);
    expect((await request.get(`${s.api}/api/expenses`, auth)).status()).toBe(403);
  });
});
