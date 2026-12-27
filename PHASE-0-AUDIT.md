# Phase 0 – Check-up report

**Date:** 21 Dec 2026  
**Code:** `Gym-Backend-main` (Node/Express/MongoDB) and `Gym-Frontend--main` (React/Vite)  
**Backup of the original, untouched:** `D:\Final Gym\GYM FINAL _original-backup`

## Verdict

**Production audit: 46/100, blocked.**

It should not be sold or put live yet. The main reasons:
- member login has no real secret;
- staff permissions are mostly for show;
- every copy trusts another gym's (StarGym Petlad's) website addresses and secrets.

The good news: the core money and attendance code is careful. Most fixes are targeted, not rewrites.

## What was run

| Check | Result |
|---|---|
| Install (backend 399 packages, frontend 309) | OK |
| Backend "test" script | Only a lint check for undefined variables. It passes, but it isn't a real test. |
| Backend integration tests (45) | 44 pass. The 1 failure only happens because no UPI ID is set in the test setup; with one set, all pass. |
| Frontend type-check | 0 errors |
| Frontend lint | 0 errors, 10 small warnings |
| Frontend build | OK. Heaviest parts: xlsx 143 KB, charts 111 KB, main 111 KB (compressed sizes). |
| Server start on a temporary database | OK. Health check passes, and admin pages refuse anyone not logged in. |
| Package vulnerability scan | Not possible: this PC uses a mirror npm registry that has no audit service. `xlsx 0.18.5` and `multer 1.x` are known to carry old vulnerabilities. |

## Must fix before selling (blockers)

1. **Member login is phone number plus the last 4 digits of the same phone.**
   - Anyone who knows a member's number can log in as them for a year.
   - That exposes their address and payments, lets them link their own fingerprint, and use the AI coach on the gym's bill.
   - `memberAuthController.js:107`
2. **The public check-in endpoint lists members.**
   - Trying every 4-digit ending reveals each member's name, photo and plan.
   - It also lets anyone check in members who aren't there.
   - `attendanceController.js:142`
3. **Another gym's addresses and secrets are built in.**
   - StarGym, Petlad and test-server addresses are trusted for logins, CORS and fingerprint check-in.
   - Two check-in "secrets" are hard-coded and public.
   - Every gym you sell to would inherit them.
   - `server.js:79`, `webauthnController.js:15`, `memberAuthController.js:327`, `config/urls.js`
4. **Receptionist permissions are only hidden in the screens, not enforced on the server.**
   - Any staff login can list, edit and approve members, and see settings and payments.
   - It can also add "confirmed" payments with any amount, so revenue can be faked or hidden.
   - `middleware/auth.js:297`, `routes/userRoutes.js:37`
5. **The billing lock is off by default**, fails open on errors, and covers only the admin screens.
6. **Server configs default to development mode**, which allows every website and shows internal error details (`ecosystem.config.js`).
7. **The payment webhook treats any status except "failed" as paid**, and never checks the amount (`paymentRoutes.js:106`).
8. **Admin and member login tokens are stored in the browser's storage, where malicious code could read them** (`useAuthStore.ts`, `MemberPortal.tsx`).
9. **A real person's UPI payment QR is shipped publicly**: `public/qr/anshpaymentQR.jpeg`.

## Next most valuable fixes

- **The midnight expiry job can wrongly expire a member who was just renewed**, and it re-sends reminders when it runs twice (`subscriptionService.js:32`).
- **Month calculations depend on the server's timezone.** On a UTC host, end dates can be up to 3 days short (`formatters.js:101`).
- **Reminders fire a day early**: the "7 days" one goes at 6 days, and "1 day" on the expiry day itself.
- **Editing a member can erase a payment** confirmed at the same moment (`userController.js:803`).
- **Store stock can double** when expired orders are released on two servers.
- **Admin edits can overwrite stock** with an older number.
- **WhatsApp messages use free text**, which Meta rejects outside 24 hours, and the failures are logged as "sent".
- **Personal training sales are missing from revenue.**
- **PT session punches can be counted twice** on a double tap.
- **The members list downloads every member on every visit.** Attendance refreshes every 3 seconds.
- **A 16.7 MB video autoplays**, and many images and fonts are heavy for cheap phones.
- **Any 401 reloads the whole page**, so staff lose what they were typing.
- **Login lockout is keyed by email only**, so an attacker can keep the owner locked out.
- **Rate limits are per server process.**

## Clean-up (dead code and files)

- **Backend:**
  - `userControllerPaginationUpdate.js` (empty), `test-cloudinary*.js`, `find_duplicates.js`, `find_matching_last4.js` (it dumps member names and phones)
  - `test_all_apis.js`, `scratch/`, `public/test-upload.html`, `middleware/licenseCheck.js` (it unlocks everything), two plan `.md` files
  - unused revenue functions in `subscriptionService.js`
- **Frontend:**
  - `Gym3DStage.tsx`, `AthleteMotionVisual.tsx`, `Tilt3DCard.tsx`, `SubscriptionLock.tsx`, `SystemCheck.tsx`
  - unused images, the `.vite/` cache, and a leftover `vite.config.ts.timestamp-*` file
- **Hard-coded "Star Gym"** in the page title, app manifests, offline cache and storage keys.

## Why the UI looks AI-made

- **The same template on every screen:** a tiny grey uppercase label, a huge bold heading, then rounded cards with a thin border.
- **Pills with dots, glass blur and gold glows on near-black.** That's the default "dark gym website" look.
- **Generic wording**, such as "Real-time membership analytics…" and "Welcome back".
- **Motion with no purpose:** the page-change shutter, tilting cards, and an unused 3D barbell.
- **Three different visual styles stitched together:** a light admin, a dark website, and a third style for the member app.
- **No shared building blocks:** 22 pop-ups each made by hand, and 383 places with text smaller than 12 px.

## Tests that don't exist yet (Phase 5)

- The midnight expiry job and reminders.
- Webhook statuses.
- Revenue totals across India-time month boundaries.
- Month math on a UTC server.
- Store stock under simultaneous orders.
- Personal training.
- Membership freeze.
- Bulk import.
- Expenses and payroll.
- Behaviour when email or WhatsApp fails.
- What each staff role can and cannot do.

## Plan from here

| Phase | Content |
|---|---|
| 1 | Fix blockers 1–9, the "next most valuable" list and the clean-up. Add a test for each fix. |
| 2 | Choose a design direction (2–3 previews), then build the design system. |
| 3 | Redesign the member screens, then the admin screens. |
| 4 | Add an on/off switch for each feature per gym, a member PIN or WhatsApp OTP login, and a proper WhatsApp setup. |
| 5 | Full test pass: API, browser click-through, phone sizes, slow network. |
| 6 | Ready to sell: a setup wizard for each new gym, one-click Render setup, backups, and a guide. |
