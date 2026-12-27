import fs from 'node:fs';
import path from 'node:path';
import { expect, type APIRequestContext, type Page } from '@playwright/test';

/** What e2e/server.cjs seeded for this run (random sign-ins, fictional people) */
export interface Seed {
  api: string;
  accounts: Record<'owner' | 'receptionist', { email: string; password: string }>;
  members: Record<'app' | 'kiosk' | 'renewal' | 'lapsed' | 'noPhoto' | 'forgot' | 'reject', { name: string; phone: string; pin?: string; email?: string }>;
}

/** Emails the test server "sent" (kept in e2e/.cache/outbox.json, never delivered) */
export const outbox = (): Array<{ to: string; subject: string; text: string; at: number }> =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), 'e2e', '.cache', 'outbox.json'), 'utf8'));

/** A signed-in token on the test server, for checking what the server itself allows */
export const tokenFor = async (request: APIRequestContext, who: 'owner' | 'receptionist') => {
  const s = seed();
  const login = await request.post(`${s.api}/api/auth/login`, { data: s.accounts[who] });
  expect(login.ok()).toBe(true);
  return (await login.json()).token as string;
};

export const seed = (): Seed => JSON.parse(fs.readFileSync(path.join(process.cwd(), 'e2e', '.cache', 'accounts.json'), 'utf8'));

/** Sign in to the staff app the way a person does */
export const staffSignIn = async (page: Page, who: 'owner' | 'receptionist') => {
  const { email, password } = seed().accounts[who];
  await page.goto('/admin/login');
  await page.getByPlaceholder('you@yourgym.com').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/admin(\?|$)/);
};

/** Open a staff section from the sidebar (opening the menu first on narrow screens) */
export const openSection = async (page: Page, label: RegExp | string) => {
  const nav = page.getByRole('navigation', { name: 'Sections' });
  const menu = page.getByRole('button', { name: /open menu/i });
  await expect(nav.or(menu).first()).toBeVisible(); // wait for the app to finish loading
  if (!(await nav.isVisible())) await menu.click();
  await nav.getByRole('button', { name: label }).first().click();
};

/** Owner-signed request straight to the test server: for putting shared state back after a test */
export const setFeature = async (request: APIRequestContext, key: string, on: boolean) => {
  const s = seed();
  const login = await request.post(`${s.api}/api/auth/login`, { data: s.accounts.owner });
  expect(login.ok()).toBe(true);
  const { token } = await login.json();
  const res = await request.put(`${s.api}/api/settings`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { gymInfo: { features: { [key]: on } } },
  });
  expect(res.ok()).toBe(true);
};
