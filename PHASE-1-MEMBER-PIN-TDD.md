# Phase 1 · Member app PIN login (TDD evidence)

Owner request: "fix the member pin login first". Workflow: ECC `tdd-workflow` / `react-test`.
Failing tests came first, then the fix. Reviewed by ecc:security-reviewer and ecc:react-reviewer.
Local only, no git.

## The problem

- **Weak login:** the member app signed in with the phone number plus **the last 4 digits of that same number**. Anyone who knew a member's number could open their account (address, email, history, QR code) for 365 days.
- **Stored in the browser:** the token and the whole profile were kept in `localStorage`.

## What members and staff see now

- **A private 6-digit PIN.** Easy ones are refused: the same digit repeated, straight runs like 123456 or 654321, repeating patterns, and digits from their own mobile number.
- **First PIN, two ways:**
  - **Reception** presses **App PIN** on the member page. A random one-time PIN is shown once, with a ready "Send on WhatsApp" message that reception sends themselves. It works for 3 days, and the member must choose their own PIN right after signing in. The server enforces this, so a reload cannot skip it.
  - **Self-service:** "First time or forgot PIN?" emails a 6-digit code to the address on the membership. The code works once and expires in 10 minutes.
- **Change PIN** from the app at any time. Other phones are signed out.
- **Entrance kiosk unchanged:** still the last 4 digits of the phone. It only records attendance at the door, with a photo shown to reception. Its wording now says clearly it is not the app PIN.

## Protection

| Threat | Protection |
|---|---|
| Guessing one account's PIN | Each attempt is reserved atomically **before** the PIN is compared. 5 wrong tries lock the account for 15 minutes, the next lock for 1 hour (capped, because a stranger can trigger locks). A new PIN from reception lifts the lock. A lock lost in a crash is rebuilt on the next try. |
| Trying many numbers from one network | Its own limit: 30 failed sign-ins per 15 minutes per address (successful sign-ins don't count), separate from the entrance kiosk. |
| Learning whether a number is a member | Wrong number, wrong PIN and a locked account all give the same answer. The "send code" reply is identical and just as fast (email sent in the background). The PIN rule tied to the phone number is only checked once the emailed code is right. |
| Brute-forcing emailed codes | Per member: 1 code a minute, 5 a day, 5 wrong tries kill a code, 10 wrong tries a day stop all codes (a new code does not reset that). Plus per-address limits. |
| Stolen or old sessions | Sessions last 30 days (was 365) and can't be stretched past 90 days from sign-in. Refreshing needs the httpOnly cookie, not a copied token. Changing the PIN, reception issuing a PIN, or reception changing the phone ends all of the member's sessions. Every session from the old login is refused. |
| Stolen session moving the account | Changing the email in the app needs the current PIN, and any pending reset code is cancelled. |
| Data left on a shared phone | Token and profile are kept in memory only. The old stored token and profile are deleted on start. Cached plans and daily ticks are removed when a session ends or a new member signs in. An offline sign-out is sent again on next start. |
| Staff misuse | Issuing a PIN needs the Members section. The server records who issued it and when. The staff members list never includes PIN bookkeeping. |
| Logs | No PIN or code is logged. The email sender no longer logs recipients or the SMTP account. |

## App behaviour (React review fixes)

- After a reload with a PIN change still due, the app asks for the reception PIN again and then for a new one. The server answers 403 `PIN_CHANGE_REQUIRED` everywhere else.
- While the session comes back, a loader is shown, never the login form. If the server or network fails, a **Retry / Sign out** screen appears.
- Signing out while a PIN is being saved keeps the member signed out; Cancel and Sign out are disabled while saving.
- One stable "session ended" handler: answers for an old token are ignored, and the cookie is tried once before signing out (no sign-out after a PIN change in another tab, no card refetch loops). A recovery that finishes after the member signed out is ignored and its renewed cookie cleared; a recovery that fails shows Retry instead of a spinner (second React review round).
- After "Forgot PIN", the app goes back to sign-in and signs in automatically.
- Change PIN box and reception's PIN box: Escape closes them (not while saving), and focus returns to the button. Reception's box cannot close while the PIN is being created and is reset per member.
- Login fields are properly labelled for screen readers and autofill.

## Commands and results

- Backend RED: `node --test tests/integration/memberPin.test.js` gave 15 failed / 3 passed (first set), then 16 failed / 19 passed (review set).
- Frontend RED:
  - member session and PIN forms: modules missing
  - session review set: 3 failed
  - portal session tests: 5 failed, then 2 failed (second review: sign-out during recovery, endless spinner). The sign-out test first failed for a wrong reason (it watched a request that does not run on start); it was corrected and shown failing without the fix ("expected true to be false": the late token was used) and passing with it.
  - admin PIN button: module missing, then 1 failed (dialog behaviour)
- GREEN:
  - Backend `npm run test:integration`: **183/183** (`memberPin.test.js`: 35).
  - Frontend `npx vitest run`: **74/74** across 14 files.
  - `tsc` exit 0; eslint 0 errors on both projects; `vite build` OK.
- Written together with their code, without a separate failing run: the two `/api/member/session` tests from the first set. They were later extended in the review round.

## Found and fixed along the way

- The renewal card and plans card crashed the whole member app when the server returned an unexpected shape. Both now ignore a bad answer.
- `protectMember` now loads `fitnessGoal`, so the meal scanner uses the member's real goal instead of always "maintain".

## Still open

- **Victim lock-out:** a stranger who knows a number can keep that member locked out of signing in (not out of an existing session). The proper fix is a "trusted device" bucket plus a CAPTCHA after repeated locks. Phase 6. Reception can lift a lock at any time with a new PIN.
- **Shared limits:** the rate limits live in server memory (per instance, reset on restart). A shared store (Redis or the database) is part of Phase 6 hosting.
- **No email on file:** these members need reception for their first PIN. WhatsApp codes come with the Meta WhatsApp integration (Phase 4).
- **Rollout:** every member must get a PIN once. Plan this per gym: announce it, and reception gives PINs at the desk or members use the email code.
