import { test, expect } from '@playwright/test';

test.describe('public website', () => {
  test('the home page carries the gym’s own name and a way to join', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/');
    await expect(page).toHaveTitle(/.+/);
    await expect(page.getByText(/ironside/i).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /join/i }).or(page.getByRole('button', { name: /join/i })).first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('every main page opens without errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
    for (const route of ['/about', '/gallery', '/contact', '/join', '/store']) {
      await page.goto(route);
      // Exactly one main area per page, so screen readers can jump straight to it
      await expect(page.locator('main, [role="main"]')).toHaveCount(1);
      await expect(page.locator('main')).toBeVisible();
    }
    expect(errors).toEqual([]);
  });
});
