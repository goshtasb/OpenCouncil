VERDICT: SHIP IT
OPEN OBJECTIONS: 0

No open objections. Each of my round-3 objections is fixed in Draft v4, and I checked every claim below against commit `ec5e99f`.

**Previous objections, checked against v4**
1. **Status change no longer depends on fee validation (Obj 1).** In FR-5, the overdue check runs before the fee branch, and the fee branch only runs when `options.lateFeesEnabled !== false`. `lateFeesSkippedMalformed` is counted only inside that branch. This keeps today's behaviour at `src/jobs/nightly.js:8-13`, where the status path never reads `lines`: `isOpen` at `src/invoices.js:11-13` and `daysPastDue` at `:15-17` don't touch it. The acceptance criteria cover both kill-switch states, with exact `deepEqual` on the summary.
2. **Line-level validation (Obj 2).** `isLateFeeInputValid` now checks every line: not null, an object, a non-empty string `kind`, a string `description`, and a safe-integer `amount`. That closes three failure paths I found:
   - a `TypeError` in `.some(l => l.kind…)` when a line is `null`;
   - string concatenation in `invoiceTotal` at `src/invoices.js:8` when an amount is a string;
   - a crash in `formatInvoice` at `src/invoices.js:20`, which calls `l.description.padEnd`, when a description is missing.
3. **Test plan and traceability (Obj 3a–f).** All six sub-items now appear in both the Test Plan and the Traceability Matrix: the reversal test, the full set of malformed inputs, the deleted-record skip, exact kill-switch telemetry, the corrected mixed-batch trace, and the FR-10 ADR. The chart-of-accounts citation is now `docs/chart-of-accounts.md:11`, which is the 4100 "Other income" row.

**Checks I ran**
- **Existing tests:** `npm test` (`package.json:5`) gives 7 pass, 0 fail, about 50 ms. The tests around the changed code are `test/nightly.test.js:8-19`, `test/invoices.test.js:7-17`, and the ledger test at `test/reminders.test.js:13-16`.
- **Lint and types:** nothing to run. `package.json` defines only a `test` script; I found no linter, typecheck or formatter config.
- **Problem reproduces:** `runNightly` (`src/jobs/nightly.js:5-16`) only changes status. No code in `src/` adds a fee line, and `KIND_ACCOUNTS` (`src/ledger.js:4-9`) has no `late_fee` entry. Today, a `late_fee` line would make `ledgerEntries` throw at `src/ledger.js:18`.
- **Rounding (NFR-2):** I compared `roundMoney(n * 0.015)` with exact integer half-away-from-zero rounding (`floor((15n + 500) / 1000)`) for every n from 1 to 10,000,000 cents. There were 0 mismatches. The FR-3 cases also come out exactly: 100 → 2, 300 → 5, 450000 → 6750, 518400 → 7776.
- **Fee label (FR-1):** `(0.015*100).toFixed(1)` evaluates to `"1.5"`, so the label is `'Late fee (1.5%)'`.
- **Invoice formatting (FR-7):** I ran the real `formatInvoice`. Its output contains both expected strings exactly: `"Late fee (1.5%)                  $67.50"` and `"Total                            $4,567.50"`.
- **Concurrency test helper:** `createConcurrentStore` wraps the real `createStore` (`src/store.js:4-11`), which clones on every get and save, so the "payment lands after `all()`" scenario can be reproduced deterministically. The flow has no `await` between deciding eligibility and calling `save`, as Ruling R3 requires.
- **Safe to land:** the ledger mapping ships first and is never removed, and rolling back means reverting Phase 2 while keeping that mapping. Fees are reversed by adding offsetting `late_fee` lines, which post to 4100 without throwing. No new dependencies and no secrets. The return value grows from `{ changed }` to a larger object; `changed` keeps its name and meaning, so the change is additive (Constitution §7).
- **Testable requirements:** every FR and NFR has a deterministic check. Tests use the fixed `NOW` from `test/helpers.js:3`, and NFR-1 is measured with a store spy that counts calls. The DSO and Day-45 metrics are correctly labelled as unmeasured and external.

**Notes for implementation (not objections)**
- **How I read Ruling R3 on saves:** R3 says a fresh read showing an existing `late_fee` line must skip `save`. I read that as covering the fee write only. An invoice still marked `'open'` that already has a `late_fee` line can only come from a manual data edit, and the draft would still save its move to overdue. If the Architect meant every save, the FR-5 status branch needs a guard.
- **Seconds-based due dates:** the FR-5 criterion "seconds `dueDate` … 10 days past due" can't literally hold. A `dueDate` in seconds reads as about 20,500 days past due in milliseconds. The test should build that invoice from a raw seconds value, not from `NOW - 10*DAY_MS`. Either way, the status change still happens.
- **File size:** `test/nightly.test.js` will likely approach the 250-line limit in 02 Coding Practices §3 with about 14 new tests. Split the concurrency and I/O-bound tests into their own file if it does.

Not checked:
- **Kill switch in production:** no cron job or runner in this repo calls `runNightly`. The README claims one at `README.md:23`, but I can't verify it, so whether `{ lateFeesEnabled: false }` can actually be passed in production is unconfirmed. The in-repo rollback (reverting Phase 2) doesn't depend on it.
- **Postgres store:** the "same interface" claim at `src/store.js:3` is unverified because the adapter isn't in this checkout. With a real async database, a payment that lands between `get` and `save` could still be overwritten. Ruling R3 accepted that remaining risk and deferred optimistic concurrency.
- **Not in this repo:** the reminder mailer (`src/reminders.js:7`), any ERP or DSO reporting, and the downstream accounting system that receives the export.
- **`.council/` files:** I didn't review them beyond the standards text supplied in this prompt.