import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * End-to-end journeys across the website, staff app, member app and kiosk.
 * `npm run e2e` starts a throwaway backend (e2e/server.cjs, in-memory database, fictional people)
 * and this app on their own ports, so it never touches a real gym or the dev servers.
 */
const API_PORT = 3100;
const WEB_PORT = 5180;
const READY_PORT = 3199; // e2e/server.cjs opens this only after its seed is written

/** Playwright's own Chromium if installed, else the newest one already on this machine */
const chromiumPath = (): string | undefined => {
  if (process.env.E2E_CHROME) return process.env.E2E_CHROME;
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH
    || (process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || '', 'ms-playwright') : path.join(os.homedir(), '.cache', 'ms-playwright'));
  try {
    const builds = fs.readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)));
    for (const b of builds) {
      const exe = process.platform === 'win32'
        ? path.join(root, b, 'chrome-win64', 'chrome.exe')
        : path.join(root, b, 'chrome-linux', 'chrome');
      if (fs.existsSync(exe)) return exe;
    }
  } catch { /* fall through to Playwright's default */ }
  return undefined;
};
const executablePath = chromiumPath();

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1, // one shared test database: journeys run in order
  // No retries: the tests share one seeded database, so a retry would start from a changed state
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    timezoneId: 'Asia/Kolkata',
    locale: 'en-IN',
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 860 } }, testIgnore: /phone\.spec/ },
    { name: 'phone', use: { ...devices['Pixel 7'] }, testMatch: /phone\.spec/ },
  ],
  webServer: [
    {
      command: 'node e2e/server.cjs',
      url: `http://127.0.0.1:${READY_PORT}`,
      env: { E2E_API_PORT: String(API_PORT), E2E_READY_PORT: String(READY_PORT), E2E_WEB_ORIGIN: `http://localhost:${WEB_PORT}` },
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      command: `npx vite --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      // Everything, the app manifests included, goes to the test server; no backup backends
      env: { VITE_API_URL: `http://localhost:${API_PORT}`, VITE_DEV_API_TARGET: `http://localhost:${API_PORT}`, VITE_API_FALLBACK_URLS: '' },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
