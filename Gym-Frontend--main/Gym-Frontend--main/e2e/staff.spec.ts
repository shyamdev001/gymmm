import { test, expect } from '@playwright/test';
import { seed, staffSignIn, openSection, setFeature } from './helpers';

test.describe('staff app', () => {
  test('a wrong password is refused with a plain message', async ({ page }) => {
    await page.goto('/admin/login');
    await page.getByPlaceholder('you@yourgym.com').fill(seed().accounts.owner.email);
    await page.getByLabel('Password', { exact: true }).fill('not-the-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page).toHaveURL(/\/admin\/login/);
  });

  test('the owner adds a member who paid cash, and finds them in the list', async ({ page }) => {
    await staffSignIn(page, 'owner');
    await openSection(page, /^Members$/);
    await page.getByRole('button', { name: 'Add member' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Full name').fill('Nisha Kulkarni');
    await dialog.getByLabel(/^Mobile/).fill('9820055555');
    await dialog.getByLabel('Email').fill('nisha.kulkarni@member.test');
    await dialog.getByText('Female', { exact: true }).click();
    await dialog.getByRole('button', { name: /add member|save|create/i }).last().click();
    await expect(dialog).toBeHidden();
    await page.getByPlaceholder('Name, phone or email').fill('Nisha');
    await expect(page.getByRole('button', { name: /Nisha Kulkarni/ }).first()).toBeVisible();
  });

  test('a renewal request from the app is approved, and its new end date shows', async ({ page }) => {
    const m = seed().members.renewal;
    await staffSignIn(page, 'owner');
    await openSection(page, /^Renewals/);
    const approve = page.getByRole('button', { name: `Approve ${m.name}'s renewal` });
    // The list updates before the server answers, so wait for the server's yes
    const saved = page.waitForResponse((r) => r.url().includes('/api/users/approve/') && r.request().method() === 'PATCH');
    await approve.click();
    expect((await saved).status()).toBe(200);
    await expect(approve).toHaveCount(0);

    // She was 2 days from the end; six more months puts her well past 150 days
    await openSection(page, /^Members$/);
    await page.getByPlaceholder('Name, phone or email').fill(m.name);
    const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: new RegExp(m.name) }) });
    await expect(row.getByText(/days left/)).toHaveText(/^(1[5-9]\d|2\d\d) days left$/);
  });

  test.describe('shop switch', () => {
    // Shared database: put the shop back on even if a step fails
    test.afterEach(async ({ request }) => { await setFeature(request, 'store', true); });

    test('turning the shop off closes it for visitors, and on opens it again', async ({ page, browser }) => {
      await staffSignIn(page, 'owner');
      await page.goto('/admin?section=settings');
      const shop = page.getByRole('switch', { name: /shop|store/i }).first();
      await expect(shop).toHaveAttribute('aria-checked', 'true');
      const saved = page.waitForResponse((r) => r.url().endsWith('/api/settings') && ['PUT', 'PATCH'].includes(r.request().method()));
      await shop.click();
      expect((await saved).ok()).toBe(true);
      await expect(shop).toHaveAttribute('aria-checked', 'false');

      const visitor = await browser.newPage();
      await visitor.goto(page.url().replace(/\/admin.*$/, '/store'));
      await expect(visitor.getByText(/shop is closed/i)).toBeVisible();
      await visitor.close();

      await shop.click();
      await expect(shop).toHaveAttribute('aria-checked', 'true');
    });
  });

  test('the front desk can’t open the owner’s settings', async ({ page }) => {
    await staffSignIn(page, 'receptionist');
    await page.goto('/admin?section=settings');
    // Wait until the app has drawn its menu, so "nothing there" isn't just "not loaded yet"
    const nav = page.getByRole('navigation', { name: 'Sections' });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('button', { name: /^Members$/ })).toBeVisible();
    await expect(nav.getByRole('button', { name: /^WhatsApp$/ })).toHaveCount(0);
    await expect(page.getByRole('switch', { name: /shop|store/i })).toHaveCount(0);
  });
});
