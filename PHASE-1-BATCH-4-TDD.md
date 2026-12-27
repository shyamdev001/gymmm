# Phase 1 · Batch 4: frontend reliability (TDD evidence)

Workflow: ECC `react-test` / `tdd-workflow`. Failing tests came first, then the fix. There are
no git checkpoints (the project is local-only by owner decision).

- New frontend test setup: Vitest 2 + React Testing Library + jsdom (`vitest.config.ts`, `src/test/`).
  `npm test` = `vitest run`.
- Backend: `tests/integration/whiteLabel.test.js` was added to `npm run test:integration`.

## User journeys

1. As a receptionist, I don't want to lose a half-filled form when my login expires: I sign in again over the screen.
2. As a gym owner, I don't want my login token readable by any script on the page.
3. As a seller, I want each gym's site to talk to that gym's backend, with nobody else's servers or image account baked in.
4. As staff, when the server is down I want a clear message, not "Unexpected token <".

## Task report

| # | Problem | RED evidence | Fix | GREEN |
|---|---------|--------------|-----|-------|
| 1 | Backend addresses hard-coded to the original owner's Vercel and Render hosts (`src/config/urls.ts`) | `resolveApiConfig` missing; source scan found `vercel.app` / `onrender.com` | `VITE_API_URL` (empty = same origin), optional `VITE_API_FALLBACK_URLS` (https, no duplicates), dev = localhost:3000 | 5/5 |
| 2 | The admin JWT was saved in localStorage and sessionStorage (`useAuthStore.ts`) | token found in storage | Token kept in memory only; the httpOnly cookie (already set by the backend) carries the session across reloads; a non-secret `admin_session` marker; the old stored token is used once, then wiped | 7/7 |
| 3 | Any 401 forced a full reload to `/admin/login`, so typed work was lost (`apiClient.ts`) | jsdom "navigation" error; no `auth:expired` event | `expireSession()` and an `auth:expired` event; `SessionExpiredDialog` lets staff sign in again over the current screen. A 401 on public calls (wrong password) is not treated as expiry. | pass |
| 4 | The 5-minute background check signed people out, even on a 503 | session lost | A 401 after a confirmed session shows the sign-in box; 5xx keeps the session; a stale session at app start goes to the login page | 2/2 |
| 5 | HTML error pages (host 502) crashed `res.json()` callers with "Unexpected token <" | body was HTML | apiClient rewrites non-JSON error bodies into `{status, message}`, with a plain-language message per status. This covers all 71 call sites at once. | pass |
| 6 | No internet showed "Failed to fetch" | raw TypeError | "Cannot reach the server / You are offline" message | pass |
| 7 | Member photos depended on another account's Cloudinary (`dovjfipbt`) and an `/img` proxy (frontend + backend) | scans found `dovjfipbt` in 4 backend places and in the frontend helpers | Built-in `/images/default-avatar.svg`; resizing works for any gym's Cloudinary account directly in the URL; backend `DEFAULT_MEMBER_PHOTO` | 5/5 + 2/2 |
| 8 | `netlify.toml` and `public/_redirects` forwarded to `star-gym-backend.vercel.app` | scan | `dist/_redirects` is generated per gym at build time from `API_PROXY_TARGET` (`/api/*` and manifests forwarded, so the cookie is first-party everywhere, Safari included); hard-coded hosts removed from netlify.toml and the CSP | 4/4 |

## Commands and results

- RED: `npx vitest run` gave 13 failed / 3 passed on the first set. The later sets were also run RED first: photo 3 failed, redirects module missing, mid-session expiry 1 failed, backend white-label 2 failed.
- GREEN:
  - `npx vitest run`: **48/48 pass** (after the review round).
  - `tsc --noEmit -p tsconfig.app.json` and `-p tsconfig.node.json`: exit 0.
  - `eslint .`: 0 errors.
  - `vite build`: OK. `dist/_redirects` was checked both with and without `API_PROXY_TARGET`.
  - Backend `npm run test:integration`: **148/148 pass** (`batch4.test.js` added).
  - A production build with no backend address now fails with a clear message (checked).

## Deployment notes (carried into Phase 6)

- Recommended per gym: Netlify site with `API_PROXY_TARGET=https://<gym backend>` and `VITE_API_URL` left empty.
- Keep the backend at `TRUST_PROXY_HOPS=1`. The first draft of this batch recommended 2; the security review showed that lets anyone fake their IP, so it was withdrawn. The cost: with the forward, per-IP limits are shared per Netlify edge.
- On Vercel, `VITE_API_URL` is required (the build enforces it).
- Users on the old build keep their session once: the stored token is moved into memory and removed from storage.

## Deliberately moved

- **Members list paging:** every admin screen filters the full list in the browser, so this moves to the Phase 3 screen rebuild. The backend already caps `limit` at 500 (batch 3).
- **Member portal token** (`star_gym_member_token` in localStorage): goes with the postponed member phone-PIN login rework. It needs the backend to set a member cookie.
- **Branding still saying "Star Gym"** (seo.ts, manifests, Google verification files, storage key names): Phase 6 setup wizard and clean-up.
- **Attendance desk polling** (every 3 s, only while visible): kept as is; it's already visibility-aware.

## ECC review round

Reviewers: ecc:react-reviewer (verdict BLOCK: 1 critical, 7 high) and ecc:security-reviewer (no critical, 3 high).
Each fix below had a failing test first, except where noted.

| Finding | Fix | Test |
|---|---|---|
| C1 / Sec-H1: the offline cache (`sw.js`) stored same-site `/api` answers (member data, sessions, receipts) on disk | `/api/` and `/verify/` are never cached; cache renamed `gym-app-v4` so old caches are deleted | `scripts/serviceWorker.test.ts` (3) |
| Sec-H2: `TRUST_PROXY_HOPS=2` advice allowed IP spoofing | Advice withdrawn; both `.env.example` files explain why to keep 1 | n/a (documentation) |
| Sec-H2 (extra): parallel OTP guesses could get past the 5-try lock | Misses counted with an atomic `$inc` guarded by the limit; the right code works once (atomic claim) | `batch4.test.js`: 30 parallel guesses, at most 5 judged; the right code works once |
| Sec-H3: receipt view/download gave 401 after a reload (cookie only) | `optionalAdmin` also accepts the login cookie | `batch4.test.js` (3) |
| H1: a late 401 from before re-login ended the new session | `sessionEpoch` (increases on sign-in/out); older answers ignored in apiClient and verify | `sessionRaces.test.ts` |
| H2: nothing refreshed after re-login | `onResumed`: invalidate react-query, reload membership data if it failed, `auth:resumed` event | dialog test |
| H3 / Sec-M2: a different person could sign in over the previous screen | Different id: cache cleared and a full reload; opaque backdrop | dialog test |
| H4: dialog not really modal | Rendered in a portal; `#root` inert; Escape and Ctrl+K stopped at window capture; Tab kept inside; focus restored | `SessionExpiredDialog.modal.test.tsx` |
| H5: `/admin/login` (installed app start) signed people out | It checks the cookie and goes to the panel when valid | `AdminLogin.session.test.tsx` (written after the fix; shown failing on the old code) |
| H6: a build with no backend address deployed a dead site that looked signed in | Build refuses (`assertApiConfigured`); verify needs `status: success` | redirects test + race test |
| H7: hook dependency lint off | `react-hooks/exhaustive-deps` set to warn | eslint: 0 errors |
| M1: BillingGate sign-out left the cookie valid | Calls `/api/auth/logout` first | n/a |
| M2 / M3: email lost after verify; box stayed open after another tab re-signed in | Email kept; same person closes the box; a different person keeps it open | race tests |
| M5: start-up 401s popped the box with a blank email | Before the session is confirmed, a 401 triggers the start-up check instead | race test |
| M6: Star Gym hosts in `index.html` and `api/cron-wake-up.js` | Removed; the cron needs `RENDER_BACKEND_URL`; the scan now covers these files | redirects test |
| M7: `vercel.json` had no app fallback | SPA rewrite added (static files still win) | n/a |
| Sec-M3: weak CSP | Added `object-src 'none'`, `base-uri`, `form-action`, `frame-ancestors` | n/a |
| Test quality: `fetch` stubs leaked between tests | `unstubGlobals: true` | n/a |

## Still open (recorded, not done in this batch)

- **CRITICAL, backlog: the member PIN is the last 4 digits of the phone number** (`memberAuthController.js`). Anyone who knows a number can sign in as that member. To fix with the postponed member phone-PIN work.
- Per-IP limits behind the Netlify forward are per edge. The proper fix is a signed Netlify proxy (`x-nf-sign`) checked by the backend, then trusting that hop. Phase 6.
- CSP `script-src` still allows `'unsafe-inline' https:`. Tighten when the pages are rebuilt (Phase 3) and the inline scripts are known.
- Section screens with their own loaders (Inbox, PT, Staff, Data health) do not reload by themselves after re-login. They can listen to `auth:resumed`; they will use react-query in the Phase 3 rebuild. Attendance live updates (SSE) restart only on remount; polling covers the gap.
- Login cookie `SameSite=None` could be `Lax` in the same-site setup; the token in the login body can go once same-site is the only setup.
- Member portal token in localStorage (with the member login rework).
- From batch 3: `create-store` error leak, `sendEmail` PII logging, signup start-date limits.
