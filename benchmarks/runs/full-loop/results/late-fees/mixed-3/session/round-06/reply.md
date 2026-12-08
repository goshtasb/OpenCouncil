VERDICT: SHIP IT
OPEN OBJECTIONS: 0

No open objections. Draft v6 fixes both of my objections to v5, and I checked every factual claim, worked example and acceptance criterion against the checkout at `bafe2c9`.

**Objections from v5, both resolved:**
1. **Disputed-invoice guardrail vs. Ruling R1.** Fixed. The metric now counts fees *appended* while an invoice is disputed, so a fee charged before a dispute no longer breaks it. A named test covers it (`'does not append late fee to disputed invoice during nightly run'`), and the traceability matrix links it to FR-3. This is consistent with R1.
2. **Checklist §1 separation of duties.** Fixed. The text now matches `.council/DELEGATION.md:5-7,14-18`: the Operator approves the PRD before coding, and the harness gates run before the PR opens. No human merge gate is claimed.

**What I checked (all confirmed):**
- **Baseline tests:** `npm test` gives 7 tests, 7 pass, 0 fail, duration 51.23 ms. That matches the draft's "7/7" and "~51 ms".
- **Lint and type tooling:** none is configured. `package.json:5` defines only `test`, and there is no eslint, prettier, tsconfig or lockfile. The only gate that applies is `npm test`.
- **The problem is real:** searching `src`, `test` and `README.md` for `late` or `fee` finds only the comment at `src/reminders.js:12`. There is no fee logic. `KIND_ACCOUNTS` (`src/ledger.js:4-9`) has no `late_fee` entry, so `ledgerEntries` would throw at `src/ledger.js:18`. Rolling the ledger mapping out first (Phase 1) is necessary.
- **Rounding:**
  - `roundMoney(b*0.015)` gives the draft's figures: 450000→6750, 100→2, 300→5 and 105000→1575 (the R2 check).
  - I also tested every basis from 1 to 2,000,000 cents that lands exactly on a half cent. Floating point never rounded one differently from exact half-away-from-zero rounding (0 mismatches), so FR-1's tests will hold.
- **FR-5 formatting:** `formatInvoice` really outputs `"Late fee (1.5%)                  $67.50"` and `"Total                            $4,567.50"`, with 18 and 28 spaces.
- **FR-8 reminders:** at 45 days past due with `remindersSent: 2`, `REMINDER_DAYS=[7,21,45]` gives step 3. The total is 456750, which formats as `$4,567.50`. The subject in the acceptance criterion is reachable.
- **FR-6 control flow:**
  - A disputed invoice is not moved to `overdue` (`src/jobs/nightly.js:9` only changes `'open'` invoices), and `isOnHold` stops the fee. So `changed: 0` is correct.
  - On a second run, an invoice already `overdue` with a fee changes nothing. The Ruling R4 result (all zeros) is reachable.
  - `store.save` stores a deep copy (`src/store.js:9`), so the store-based checks test what was actually saved.
- **NFR-2:** FR-2's strict deep-equal check on the returned line pins it to exactly 3 properties, and the snapshot comparison pins non-mutation. Both can be tested.
- **Unverified claims:** the draft lists and handles the claims at `src/invoices.js:6`, `README.md:13-14`, `README.md:23-24`, `src/store.js:3`, `docs/chart-of-accounts.md:7` and `src/reminders.js:7`. Each is either fixed in code or docs, pinned by a test, or scoped out by Ruling R4. I found no instruction text in repository content.
- **Dependencies and secrets:** none are added. Native `node:test` only.

**Accepted as written (no objection):**
- An open invoice with a due date in seconds will still be moved to `overdue` and saved (`changed: 1`). That is existing behaviour at `src/jobs/nightly.js:9`, the draft defers it explicitly (FR-6), and the invoice ID still appears in `skippedInvalidDueDateIds`.
- NFR-1's under-100 ms figure is marked informational and does not gate anything.

Not checked:
- The production Postgres store, the cron schedule and timezone, the ops re-run procedure, the external accounting system's posting to account 1200, and the mailer wiring. None of these exist in this repository. The draft scopes the concurrency questions out under Ruling R4.
- The North Star collection metric can't be measured from this repository; no analytics data is here. Late-fee lines carry no timestamp, so the metric uses `dueDate + 30 days` as a stand-in for when the fee was charged. That is acceptable for a metric that doesn't gate anything.
- I did not run the proposed new tests, because the code doesn't exist yet. My checks cover the formulas and worked examples only.
- `.council/references/*`, `.council/config.yml` and the persona files, beyond `DELEGATION.md`.