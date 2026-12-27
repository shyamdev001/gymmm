# Phase 1 · Batch 3: money and date bugs (TDD evidence)

Workflow: ECC `tdd-workflow`. Every bug got a failing test first (RED), then the smallest fix
(GREEN). There are no git checkpoints because the project is local-only by owner decision, so
this file is the record.

- Runner: `node --test` via `npm run test:integration` (mongodb-memory-server replica set).
- Test file: `Gym-Backend-main/Gym-Backend-main/tests/integration/batch3.test.js` (30 tests).
- Source: the reviewer findings from Phase 0 and batches 1–2. No `*.plan.md` was used.

## User journeys

1. As a gym owner on a UTC-hosted server, I want a plan bought at 05:10 IST on 1 Mar to end on 1 Apr, so members get the days they paid for.
2. As an owner, I want the midnight job to expire only members who really lapsed, and to send each notice once, so that a member renewed at 23:59 is not told they expired.
3. As a member, I want "7 days left" to arrive 7 calendar days before my end date.
4. As a desk user, I want my plan edit to never erase a payment confirmed at the same moment.
5. As a store manager, I want stock counts to stay correct when orders expire, while I edit a product, and when two people buy the last unit.
6. As a trainer, I want a double tap on "punch session" to use one session, not two.
7. As an owner, I want salary sync, old-payment entries, attendance rows and member paging to never corrupt data.

## Task report

| # | Bug (file) | RED evidence (before fix) | Fix | GREEN |
|---|------------|---------------------------|-----|-------|
| 1 | End dates used server-local time (`utils/formatters.js`) | `server timezone UTC` and `America/New_York` failed; `Asia/Kolkata` passed | Month maths on the IST wall clock using UTC getters; day plans add exact days | 3/3 |
| 2 | The expiry job's read-then-save could re-expire a just-renewed member and send duplicates (`services/subscriptionService.js`) | "renewed while running" failed; "run twice" failed; "reports what it did" failed | Per-member `findOneAndUpdate` claim (notify only if claimed); job returns `{expired, reminded, failed}`; cron endpoint answers 500 on partial failure | pass |
| 3 | Reminders off by one day (evening end times) | "7 days left" sent nothing; a "1 Day" notice went out on the expiry day itself | `istDaysLeft`, plus a per-member key `expiryReminderKey` (`<days>d:<end date>`) so each reminder is sent once | pass |
| 4 | `updateUser` wrote the whole `membershipHistory` array back (`controllers/userController.js`) | "renewal confirmed during a plan change is kept" failed; "paid online during edit" was re-priced | Per-entry `$set`/`$unset` with `arrayFilters`, matched only while the entry still has the status that was read | pass |
| 5 | Two servers could restore an expired order's stock twice (`services/paymentService.js`) | stock ended at 13, expected 10 | Conditional claim of the sale before stock is restored | pass |
| 6 | Product edit spread `req.body` and overwrote live stock (`controllers/storeController.js`) | stock overwritten (10 instead of 8); `createdAt` writable | Field whitelist; stock applied as the difference from `previousStockQuantity` (sent by the form), never below 0 (409) | pass |
| 7 | A PT double tap burned two sessions (`controllers/ptController.js`) | usedSessions 2 | `lastPunchAt` 2-minute guard inside the same atomic filter; 409 with a clear message | pass |
| 8 | Attendance sync wrote `frozen`, which the schema doesn't allow | row.status = "frozen" | Values whitelisted, `runValidators` | pass |
| 9 | Member list `limit` was uncapped | limit 100000 accepted | page ≥ 1, limit 0..500 (0 = all, kept for current screens until batch 4) | pass |
| 10 | Recording an OLD payment rolled the member back to that plan | plan became `1month` | Live plan and dates move only for entries dated on or after the current start (IST day) | pass |
| 11 | Payroll sync double-booked salaries | 2 expenses | `payrollKey` (staff + month) with a partial unique index; 409; month/year validated | pass |
| 12 | Store race: the loser saw a raw Mongo "Write conflict" message | raw error text | Conditional `$inc` inside the transaction; conflicts become a friendly 409 | pass |
| 13 | "Start of day" used server time (import, admin renew, admin create, billing expiry) | `istStartOfDay is not a function` | `istStartOfDay` / `istEndOfDay` / `istDateFromParts` helpers used at those 5 places | 2/2 |

Already passing before any fix, kept as regression guards: day plans are exact; frozen members are skipped; a normal plan change re-prices the entry; confirming by hand sets `paidAt`; a negative page is not a 500; a today-dated entry renews the member.

## Commands and results

- RED: `node --test tests/integration/batch3.test.js` on unfixed code: 21 tests, 6 pass, 15 fail. Then the second RED group: the day helpers 0/2, and the smaller items 2 pass / 5 fail.
- GREEN: `npm run test:integration` gave **125 tests, 125 pass, 0 fail** (about 65 s).
- Lint: ESLint `no-undef` on all changed backend files gave 0 errors (warnings were already there).
- Frontend: `tsc --noEmit -p tsconfig.app.json` exits 0 (`StoreManagement.tsx` now sends `previousStockQuantity`).

## Known gaps and follow-ups

- A coverage tool isn't set up for `node --test` here. Coverage is by behaviour, as in the table above.
- `getAllUsers` still returns every member when no `limit` is given; the current screens depend on this. Batch 4 (frontend) should switch them to paging and then make paging the default.
- The member phone-PIN login is postponed by the owner and remains open.
- The PT guard window (2 minutes) is fixed in code. It could become a setting later.
- Reminder emails still go out in the same run (no queue). The WhatsApp/Meta queue in Phase 4 will take this over.
- ECC code and security review results go below.

## ECC review round (`ecc:code-reviewer` and `ecc:security-reviewer`)

Neither reviewer found a CRITICAL issue. Every finding below got a failing test first (RED: 8 security items and 7 code items), then a fix.

| Finding | Fix |
|---|---|
| Code H1: dates printed one day early in messages, emails and PDFs on UTC hosts | `timeZone: 'Asia/Kolkata'` on all 35 server date formats, plus a `formatIstDate` helper. A test scans `controllers`, `services`, `utils` and `routes` so a date format without a timezone can't come back. A second test renders the receipt date under `TZ=UTC`. |
| Code H2: an old payment was appended last, so data-health saw `plan_mismatch` and the auto-fix rolled the plan back | Old entries are now filed in date order. Tested with `checkMembership`. |
| Code M1 / Sec L4: an edit could overwrite a renewal or payment that came in meanwhile | Conditional write: same `__v`, plan, end date and payment status, and the entry still in the state that was read. Otherwise 409 and nothing changes. |
| Code M2 / Sec M3: undelivered notices were reported as sent | Notifiers report delivery. Undelivered counts as `failed`, and the reminder key is released so the next run retries. |
| Code M3: payroll keyed by name, so two staff named "Ravi" clashed | Keyed by `staffId` (the screen now sends it), with the name as fallback. |
| Code L1: garbage dates caused a 500 | 400 in update, admin renew and admin create. |
| Code L2: `"15d"` on an unknown plan added 15 months | Handled as days. |
| Sec H1 / M1: anonymous stock hoarding, unbounded order lines | Checkout limiter (10 per 15 minutes per network), at most 20 lines and 50 per line, string caps, a phone or email required, at most 3 open unpaid orders per phone or email (429). |
| Sec M2: stock release not atomic, ran only when the shop was opened | Claim, restore and payment cancel run in one transaction. The release drains in batches and also runs from the midnight cron. |
| Sec L1: raw errors on public checkout | Only deliberate messages are shown; everything else gets a generic message, and the detail is logged. |
| Sec L2: `previousStockQuantity` not bounded | Must be 0..100000 (400). |
| Sec L3: deleted members could get notices | Both job queries skip `isDeleted`. |
| Sec L5: CSV accepted 3-digit years | Only 2- or 4-digit years, between 1950 and 2100. |

Final run: `npm run test:integration` gave **141 tests, 141 pass, 0 fail** (about 65 s). ESLint `no-undef` across controllers, services, utils, routes, models and server.js gave 0 errors. Frontend `tsc` exits 0.

Open, and deliberately not part of this batch:
- **Sec L3 (rest):** bound the `startDate` of public self-signups. This needs a product decision.
- **Code M1 (frontend part):** the edit modal should send only the fields that changed (batch 4).
- **Outside this batch:** the public `POST /api/payments/create-store` returns `error.message` (next backend batch); `sendEmail` logs the recipient and SMTP user (PII in logs, next batch).
