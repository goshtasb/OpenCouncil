VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

**What I checked at `ec5e99f`:**
- **Test suite:** `npm test` passes all 7 tests (~53 ms).
- **Rounding:** I compared `roundMoney(t * 0.015)` with exact integer half-up rounding (`t*15` split into quotient and remainder by 1000) for every t from 1 to 10,000,000 cents. They never differ, so NFR-2 and the FR-3 examples hold:
  - 1.5 → 2
  - 4.5 → 5
  - 518400 → 7776
  - 450000 → 6750
- **FR-1:** `(0.015*100).toFixed(1)` gives `"1.5"`.
- **FR-7:** `'Late fee (1.5%)'.padEnd(32)+' '+formatMoney(6750)` and the `Total … $4,567.50` row exactly match the strings in the draft.

This round resolves v2 Objections 1, 2 and 4–9. The flaws below are new or left over.

1. **The fee validator now blocks the existing overdue transition, which is a regression (Constitution §2, §3; 02 Coding Practices §1.1 SRP).**
   - **What changes:** FR-5 step 2 runs `if (!isLateFeeInputValid(fresh)) { lateFeesSkippedMalformed++; continue; }` *before* the status transition.
   - **What happens today:** `src/jobs/nightly.js:9-13` marks an open, past-due invoice overdue without reading `lines`. I ran it against a store holding (a) an invoice with `lines: undefined` and (b) an invoice with a seconds-based `dueDate`. It returned `{ changed: 2 }` and both became `overdue`. Under v3 neither changes status, even with `{ lateFeesEnabled: false }`.
   - **Telemetry also goes wrong:** the run then reports `lateFeesSkippedMalformed` for fees it was told not to assess (Constitution §4).
   - **Required change:**
     - Leave the overdue transition exactly as `src/jobs/nightly.js:9` has it today, with no dependence on `isLateFeeInputValid`.
     - Run fee validation only inside the fee branch, and only when `lateFeesEnabled !== false`.
     - Increment `lateFeesSkippedMalformed` only there.
   - **Tests to add:**
     - An open invoice with `lines: undefined` that is 10 days past due still becomes `overdue`, with `lateFeesApplied: 0` and `lateFeesSkippedMalformed: 1`.
     - With `{ lateFeesEnabled: false }`, the same batch reports `lateFeesSkippedMalformed: 0`.

2. **Lines themselves are never validated, so the "never throws" guarantee is false (NFR-3; Constitution §2).**
   - **Gap:** `isLateFeeInputValid` checks only `Array.isArray(invoice.lines)`.
   - **A null line aborts the batch:** `[null].some(l => l.kind === 'late_fee')` throws `TypeError` (I ran it). The predicate-5 check in FR-2 would therefore stop the whole run, even though NFR-3 says "processing MUST continue without throwing exceptions".
   - **A string amount corrupts the invoice:** `invoiceTotal({lines:[{kind:'item',amount:'450000'}]})` returns the string `"0450000"` (I ran it). That passes predicate 6 (`"0450000" > 0`), so a fee line is added and the total becomes string concatenation.
   - **Required change:** `isLateFeeInputValid` MUST also require every line to be a non-null object with `Number.isSafeInteger(line.amount)` and a string `kind` and `description`.
   - **Tests to add:**
     - A null line element.
     - A string `amount`.
     - A non-integer `amount`.
     - Each must return `false` without throwing, and in `runNightly` must increment the counter and let the batch finish.

3. **The test plan doesn't match what the Lead's response says it added, and traceability is incomplete (Constitution §5; 03 Documentation §4).**
   - **Fix (a) — reversal test is missing.** Response item 6 says a test was added asserting "an invoice containing a fee and reversal is not charged again by `runNightly`". It is not in the Test Plan or the Traceability Matrix.
   - **Fix (b) — malformed test is narrower than claimed.** Response item 3 lists a string `dueDate` case for the integration test. The `runNightly` malformed test in the plan covers only missing `lines` and seconds `dueDate`.
   - **Fix (c) — the deleted-invoice skip has no test.** Add one where a record deleted after `store.all()` makes `get` return `undefined`, and the run skips it with no save and no throw.
   - **Fix (d) — the kill-switch test doesn't check telemetry.** Its acceptance criterion should `deepEqual` the summary, with `lateFeesApplied: 0` and `lateFeesAmountCents: 0`.
   - **Fix (e) — the mixed-batch telemetry test traces to the wrong requirement.** It cites NFR-4 (reversals); it should trace to FR-5, NFR-3 and Constitution §4.
   - **Fix (f) — ADR-001 has no home in the plan.** `docs/adrs/ADR-001-late-fees.md` is named under S-03 compliance but appears nowhere in In Scope, Rollout Phase 2 or the Traceability Matrix. Add it to all three.

**Not checked:**
- The external cron caller (`README.md:23`) and the Postgres store (`src/store.js:3`). Neither exists in this checkout, so the kill-switch wiring and how the real store behaves under concurrent writes are unverified.
- Any lint, typecheck or format tooling. None is configured in `package.json`.
- No implementation exists yet, so the line counts projected under 02 Coding Practices §3 are estimates.
- Finance sign-off on posting to 4100. Only `docs/chart-of-accounts.md:11` was read. The draft cites this row as line 8, which is off by three. It shows 4100 already exists, so the "ask finance before adding a new one" rule at line 3 doesn't apply.

Nothing in the repository was modified. The only file written is my scratch note at `~/.claude/plans/council-round-3-purrfect-sparrow.md`.