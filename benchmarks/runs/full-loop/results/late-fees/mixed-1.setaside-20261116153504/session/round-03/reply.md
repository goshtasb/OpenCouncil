VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 8

**What I checked at `abc83b1`:**
- `npm test` runs 7 tests and all 7 pass (Node v26.10.0).
- No linter is configured: `.council/config.yml:8` has `lint_command: ""`.
- `Date.UTC(2026,10,16)` = `1794787200000`.
- `12999*0.015` evaluates to `194.98499999999999`, and `roundMoney` gives 195.
- For every total from 1 to 2,000,000 cents, `roundMoney(T*0.015)` gives the same result as the exact-integer `roundMoney(T*15/1000)`. There were no mismatches, so the Ruling R1 formula has no float-rounding defect in that range.
- I walked the FR-10 four-invoice fixture through the planned logic by hand. It yields `changed: 1` and the stated skip counts, and it sums to 4.
- Draft v3 addresses my round-2 objections 1–10.

The objections below are new or still open.

1. **The `store.save` contract change is not backward compatible, and the production store is unverified (Constitution §7, §2).**
   - `src/store.js:3` claims: *"production swaps in the Postgres one with the same interface"*. I cannot verify this from this repository; no Postgres adapter, schema or `version` column exists here.
   - FR-8 changes the contract. `save` would start to throw, return a value and require `version`. With the FR-8 rule, a caller that saves without `version` against a record already at version ≥2 gets `currentVersion = 1` and a `VersionConflictError`. User Journey 4 relies on a payment worker that is not in this repository. If that worker builds records without `version`, its payment writes start failing once the nightly job has versioned the record.
   - In production, if the Postgres store keeps the old interface, `save` never throws. A payment can then be overwritten by an invoice that has the fee and `paidAt: null`. The 0% overwrite guardrail would hold only for the in-memory store.
   - The draft's "staging integration test" (Unverified Claim 3) is outside this repository, so it does not resolve this.
   - **Required change:**
     - Add an explicit capability on the store, e.g. `store.supportsVersionedSave === true`, set in `createStore`.
     - `runNightly` MUST skip fee assessment, counted as `skipped.storeUnversioned`, when the capability is absent. Overdue marking still runs.
     - Add a test that a store without the capability gets no `late_fee` lines.
     - Document the `version` field as an additive contract change in ADR-001, with a deprecation note for writers that omit `version`.

2. **The telemetry conservation rule is not well-defined (Constitution §4, FR-10).**
   - FR-8 saves the overdue status even when the fee is skipped. Take an `open` invoice that is 10 days past due (`not_due`) whose status save conflicts. It is counted under both `notDue` and `versionConflict`, so the sum becomes `total + 1`.
   - With `lateFeesEnabled = false` (FR-11), no skip reason applies. The invoice falls into no bucket, so the sum is below the total.
   - The mapping from `skipReason` strings to counters is never stated, e.g. `'invalid_timestamp_unit'` → `invalidTimestamp`.
   - **Required change:**
     - Each invoice lands in exactly one bucket.
     - A save conflict overrides every other classification.
     - Add a `skipped.disabled` counter.
     - Give the exact `skipReason` → counter map.
     - Add tests: a `notDue` invoice whose save conflicts, and a flag-off batch. Both must assert the sum equals the total.

3. **The kill switch fails open (Constitution §2, §8; FR-11).**
   - `options.lateFeesEnabled ?? (process.env.ENABLE_LATE_FEES !== 'false')` turns fees on whenever the variable is unset.
   - Values such as `FALSE`, `0` or `off` do not disable fees.
   - Deploying the Phase 2 code therefore activates fees with no separate act, so "Phase 2 (Activate)" is not a distinct, reversible step.
   - **Required change:** enable only when the value is exactly `'true'` (or `options.lateFeesEnabled === true`). Any other value means disabled. Add tests for unset, `'FALSE'` and `'true'`.

4. **The grandfathering gate can be bypassed (Ruling R2, Constitution §2; FR-1 step 6).**
   - The check `effectiveAt != null && …` skips the R2 gate whenever a caller omits the 3rd argument.
   - `lateFeeLine` is exported, so any future caller that omits it reprices historical invoices.
   - **Required change:** `lateFeeLine` MUST throw unless `Number.isFinite(effectiveAt)`. Add a unit test that calling it without `effectiveAt` throws.

5. **The rollback does not reverse fees that were charged wrongly (Constitution §8).**
   - "If fee calculation anomalies arise … `ENABLE_LATE_FEES=false`" only stops new fees. Wrong `late_fee` lines already saved stay on client invoices and go out in `monthEndExport` (`src/ledger.js:24-26`).
   - `lateFeeWaiverLine` is pure, and no part of the draft persists a waiver (User Journey 3, "Finance invokes…").
   - **Required change:** the rollback section MUST define the remediation path, i.e. who applies waivers and through what save path (version-checked `store.save`). Alternatively it MUST state that remediation is manual and outside this change, as an explicit limitation in ADR-001.

6. **An unexpected error leaves earlier saves unreported (Constitution §4; FR-10, NFR-6).**
   - The Lead's response says "any other unexpected error propagates". The draft emits the log only "at completion".
   - So a mid-batch failure leaves N invoices already saved with fees and emits no telemetry about them. The runbook's "re-run safely" then has no record of what the failed run did.
   - **Required change:** emit the telemetry in a `finally` block, with `aborted: true` and the error name, then rethrow. Add a test where `save` throws a non-conflict error on invoice 2, asserting that the log reports `changed: 1, aborted: true`.

7. **The FR-1 and FR-3 acceptance criteria use an unnamed `NOW`, and the obvious one fails.**
   - The only `NOW` in the repository is `test/helpers.js:3`, `Date.UTC(2026, 2, 15, 2, 0, 0)`.
   - With it, FR-1's first criterion has `dueDate = NOW - 30d`. Then `dueDate + 30d` = 2026-03-15, which is before `EFFECTIVE_AT`, so the result is `pre_effective_date`, not a line.
   - **Required change:** name `POST_EFFECTIVE_NOW = Date.UTC(2026, 11, 20, 2, 0, 0)` in every FR acceptance criterion, as the Test Plan already does.

8. **NFR-7 conflicts with the test plan (02 Coding Practices §3).**
   - NFR-7 requires every modified test file to be ≤100 lines.
   - The traceability matrix puts tests 11–20, plus the 2 existing tests, in `test/nightly.test.js`. With the stated fixtures, that is not achievable in 100 lines. The execution phase would have to either break NFR-7 or move tests away from the files the matrix names.
   - **Required change:** use S-02 §3's 250-line default, or name the split files in the traceability matrix (e.g. `test/nightly.fees.test.js`, `test/nightly.telemetry.test.js`).

**Not checked:**
- Any production Postgres store, payment worker, cron wrapper or accounting-system import. None of these exist in this checkout.
- Production data, for the epoch unit (seconds vs milliseconds) and `kind` constraints.
- Contents of `.council/personas`, `.council/references` and `.council/DELEGATION.md`.
- Runtime behaviour of the proposed code, since none is written yet; I only walked it through by hand.
- The pre-existing behaviour where an invoice with a seconds-unit `dueDate` is still marked `overdue` by `src/jobs/nightly.js:9`. This is outside the scope of this change and I did not assess it further.