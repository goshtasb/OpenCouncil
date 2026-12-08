VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 7

I re-checked v2 against commit `bafe2c9`. `npm test` passes 7 tests in 51.3 ms on Node v26.10.0. I also ran node simulations against the real `src/store.js`; my checkout stayed read-only.

These v2 items check out against the code:
- The formatting strings in FR-5 match. `'Late fee (1.5%)'` is 15 chars, so `padEnd(32)` plus one separator gives 18 spaces. `'Total'` gives 28.
- The FR-8 reminder subject `"Invoice inv_1: $4,567.50 is 45 days overdue"` is what `src/reminders.js:17` produces.
- The numbers 6750 and 1575 in FR-1 and R2 are correct.
- Every `file:line` citation I checked is correct (`src/ledger.js:4-9,18`, `src/reminders.js:12-13`, `docs/chart-of-accounts.md:11`, `test/helpers.js:3-9`).

1. **The concurrency safety claims are false, and the concurrency test proves nothing (Constitution §4; Constitution §2).** I ran two concurrent copies of v2's FR-6 logic through `Promise.all` against `createStore`:
   - Both runs returned `{ changed: 1, lateFeesAssessed: 1 }`, but only one fee line was stored. So the telemetry reports 2 fees assessed when 1 was saved.
   - Only one line survives because `save` replaces the whole document (`src/store.js:9`). Nothing reads `id`, so the "structural deduplication across storage adapters" claim (Invariants §3) is unverified.
   - The risk also applies to money. `runNightly` acts on a snapshot it read earlier (`src/jobs/nightly.js:7`) and then saves it (`:11`). I recorded a payment after `store.all()` and before `save`. The run overwrote it: `paidAt` went back to `null`, status went back to `overdue`, and a fee was charged on a paid invoice. The same read-then-save pattern already exists for status changes. This feature makes it charge money.
   - Unverified claims behind the draft: `src/store.js:3` ("production swaps in the Postgres one with the same interface"), and README `:23-24`, which describes re-runs by hand (one after another), not runs at the same time.
   - **Change:** delete the `Promise.all` acceptance criterion, the "parallel execution tests verify concurrency safety" text, and the "structural deduplication across storage adapters" text. Keep the sequential re-run test. List concurrent runs and mid-run payments as an open risk, or fix them per the question below.

2. **When the due-date check fails, the result is silent (Constitution §4).** `lateFeeLine` returns `null` when `dueDate < 1e12`. `runNightly` then reports `lateFeesAssessed: 0`, which looks the same as having nothing to charge. `README.md:13-14` says production timestamps are in seconds. This repo can't show which is true. If the README is right, the feature does nothing in production and gives no signal. Meanwhile `nightly.js:9` keeps marking every invoice overdue.
   - **Change:** add `lateFeesSkippedInvalidDueDate` (a count) to the `runNightly` return value. Add an acceptance criterion and test where an invoice with `dueDate: 1769817600` gives a count of 1. Reword the README edit to say "the code requires milliseconds", not "production data is milliseconds".

3. **The `id` field breaks R2's line shape and duplicates the duplicate check (Constitution §1).** R2 says assessment MUST append only `{ kind, description, amount }`. FR-2 adds `id: '${invoice.id}:late_fee'` and checks for duplicates in two ways (`kind === 'late_fee' || id === ...`). No code or store reads `id` (see 1). The second check also has an odd effect: any non-fee line with that id would block the fee.
   - **Change:** drop `id`. Check for an existing fee by `kind === 'late_fee'` only. Remove `id?` from NFR-4 and checklist item 10.

4. **The rounding test is labelled wrong and can't tell rounding rules apart.** `105 * 0.015` is 1.575, which is not a half-cent, so every rounding mode gives 2. `roundMoney`'s negative branch (`src/money.js:5`) can never run, because a basis ≤ 0 returns 0 first. I compared `roundMoney(b * 0.015)` with exact integer rounding for every basis from 1 to 1e8 cents: no differences. So Risk 5's "floating-point drift" is not a real risk here.
   - **Change:** use real half-cent cases, basis 100 → 2 and basis 300 → 5. Reword Risk 5 to match.

5. **Some targets can't be measured with this repo (Constitution §4; contract rule 4).**
   - "100% branch coverage" (checklist item 4): no coverage tooling is set up (`package.json:5`).
   - "≤ 120 ms total suite runtime" as a "gating CI check": the repo has no CI config (no `.github/`). It also brings back the wall-clock gating the Lead removed in response #9. The "~62–72 ms" baseline doesn't reproduce; I got 51.3 ms.
   - **Change:** drop both, or make them non-gating and name the command that measures them (for example `node --test --experimental-test-coverage`).

6. **The draft states claims as if they were checked (Constitution §4).**
   - The Executive Summary says the Engineer verdict found "all 13 objections addressed" and the draft was "rigorously validated". **Change:** say "Chief Engineer v2 verdict: pending".
   - Unverified Claims items 3 and 4 say in-memory tests "prove idempotency for any adapter". Tests in this repo can't check a Postgres adapter that isn't here. **Change:** mark them as still unverified and leftover risk.
   - "Deploy prior to 02:00 UTC": README `:23` doesn't give a timezone. **Change:** drop "UTC" or mark it as a claim.

7. **The ledger tests are in the wrong file (02 Coding Practices §6).** The plan puts the 4100 ledger and `monthEndExport` tests in `test/reminders.test.js`. **Change:** create `test/ledger.test.js` and move the existing `test/reminders.test.js:13-16` test into it in the same Phase 1 commit.

QUESTION FOR ARCHITECT: Must `runNightly` stop a payment or dispute recorded mid-run from being overwritten, and stop runs at the same time from double-counting `lateFeesAssessed`? If so, should that be a version-checked save added to the store interface (`{ all, get, save }`)? Or are runs at the same time and mid-run writes out of scope, with README `:23-24` meaning re-runs one after another only?

Not checked:
- The production Postgres store, the cron scheduler, the reminder mailer and the accounting system. None of them are in this repo.
- Whether production `dueDate` values are in seconds or milliseconds.
- Whether a 1.5% fee is legal and enforceable under client contracts.
- How product metrics (DSO, pay-within-14-days) would be collected from accounting data.
- Whether `--experimental-test-coverage` works the same way on Node v26.