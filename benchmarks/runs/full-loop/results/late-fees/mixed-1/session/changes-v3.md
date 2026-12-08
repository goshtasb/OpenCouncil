# Response to Objections

The Council Lead has reviewed the Chief Engineer's verification findings at commit `ec5e99f` and accepts all 9 objections. The empirical codebase evidence compels every required modification. Below is the item-by-item resolution:

1. **Objection 1 (FR-5 Batch Flow Flaw & Stale Write in Step 6): Accepted.**
   - *Evidence & Impact*: In v2, Step 2 marked `invoice.status = 'overdue'` on the `store.all()` snapshot, while Steps 3–4 fetched and saved `fresh`, leaving `fresh.status` as `'open'`. Step 6 attempted to save `fresh || invoice`, which either discarded the overdue transition or reintroduced the stale write forbidden by Ruling R3 and Constitution §2. Furthermore, if `fresh` was undefined (due to concurrent deletion), Step 4 would throw.
   - *Resolution*: Adopted the Chief Engineer's unified single-flow lifecycle executed strictly on `fresh`:
     1. Filter initial candidates from `store.all()` using `isOpen(candidate)` (avoiding unnecessary I/O for paid/void invoices).
     2. Re-fetch candidate fresh via `fresh = await store.get(candidate.id)`. If `!fresh || !isOpen(fresh)`, skip immediately.
     3. Check input validity via `isLateFeeInputValid(fresh)`. If invalid, increment `lateFeesSkippedMalformed` and skip.
     4. Evaluate status transition: if `fresh.status === 'open' && daysPastDue(fresh, now) > 0`, set `fresh.status = 'overdue'`, increment `overdueCount`, and flag `modified = true`.
     5. Evaluate fee assessment: if `options.lateFeesEnabled !== false && isLateFeeEligible(fresh, now)`, append the fee line, increment `lateFeesApplied`, add to `lateFeesAmountCents`, and flag `modified = true`.
     6. If `modified`, call `await store.save(fresh)` exactly once with zero intervening `await` between evaluation and persistence, and increment `changed`.
   - *Acceptance Criterion Added*: An `'open'` invoice 30+ days past due ends a single batch execution with `status: 'overdue'`, exactly one `late_fee` line item, and `changed: 1`.

2. **Objection 2 (Deterministic Concurrency Seam & Status-Only Race Coverage): Accepted.**
   - *Evidence & Impact*: The in-memory store in `src/store.js:7-9` provides no native lifecycle hooks to intercept operations between `store.all()` and `store.get()`. Without an explicit test wrapper, concurrency tests cannot be deterministically reproduced. Furthermore, testing only the fee path neglected the status-transition path (`src/jobs/nightly.js:10-14`), which suffered from the same stale-overwrite defect.
   - *Resolution*: Specified an explicit test wrapper store in the Test Plan (`createConcurrentStore`) where `all()` retrieves records and immediately simulates a concurrent payment save (`store.save({ ...inv, paidAt: NOW, status: 'paid' })`) before returning the original snapshot. Added two distinct test cases: (a) an eligible fee candidate (35 days overdue) where `paidAt` survives and no fee is added, and (b) an invoice 10 days past due (status change only) where `paidAt` survives and status is not overwritten to `'overdue'`.

3. **Objection 3 (Unobservable Malformed Input, Missing Lines Throw, and Validation Seam): Accepted.**
   - *Evidence & Impact*: `src/` contains no logging infrastructure, making "MUST log a warning" untestable. Predicates calling `invoice.lines.some` or `invoiceTotal` throw unhandled `TypeError` exceptions if `lines` is undefined, violating fail-closed safety (Constitution §2). Returning a bare boolean from `isLateFeeEligible` prevented telemetry from distinguishing ineligible invoices from malformed records.
   - *Resolution*:
     - Added Predicate 0: `Array.isArray(invoice.lines)` preceding all property access.
     - Defined and exported a dedicated pure function `isLateFeeInputValid(invoice)` in `src/invoices.js` validating object existence, `Array.isArray(invoice.lines)`, and safe millisecond timestamp (`typeof invoice.dueDate === 'number' && Number.isFinite(invoice.dueDate) && invoice.dueDate >= MIN_TIMESTAMP_MS`).
     - Replaced the untestable logger requirement with a formal telemetry counter: `lateFeesSkippedMalformed`.
     - Added three unit/integration test cases: missing `lines`, seconds-based `dueDate` (`1769817600`), and string `dueDate` (`'2026-03-01'`), asserting the run completes cleanly and increments `lateFeesSkippedMalformed` (satisfying Constitution §4).

4. **Objection 4 (Batch Telemetry Contract & Mixed Batch Verification): Accepted.**
   - *Evidence & Impact*: v2 listed telemetry fields without specifying counting rules for dual-transition invoices (overdue + fee), and lacked test assertions verifying the return structure against Constitution §4.
   - *Resolution*: Explicitly defined all telemetry counters: `changed` counts distinct invoices persisted via `store.save` (preserving backward compatibility); `overdueCount` counts status transitions from `'open'` to `'overdue'`; `lateFeesApplied` counts fee lines appended; `lateFeesAmountCents` sums fee cents; `lateFeesSkippedMalformed` counts invalid inputs. Added a comprehensive integration test `returns exact telemetry for a mixed batch` asserting `assert.deepEqual` against the full return payload.

5. **Objection 5 (Kill Switch Operational Context & External Caller Realities): Accepted.**
   - *Evidence & Impact*: The claim of "instant operational deactivation" in v2 failed to acknowledge that the cron runner described in `README.md:23` is external to this repository. Disabling fees requires invoking `runNightly(store, now, { lateFeesEnabled: false })` via an external deployment or runner change.
   - *Resolution*: Updated Scope Item 7, Journey 5, and Rollback Step 1 to state explicitly that `lateFeesEnabled` is an option passed by callers. Documented that triggering the switch in production depends on configuring the external caller/runner, and recorded the external cron harness as an unverified dependency in the PRD's Unverified Claims table.

6. **Objection 6 (Elimination of `late_fee_waiver` & Ledger Export Crash): Accepted.**
   - *Evidence & Impact*: v2 allowed `late_fee_waiver` as an alternative line kind. Because `src/ledger.js:KIND_ACCOUNTS` only maps `late_fee`, encountering `late_fee_waiver` triggers `throw new Error(...)` at `src/ledger.js:18`, crashing `monthEndExport` (Constitution §1, §8).
   - *Resolution*: Completely eradicated `late_fee_waiver` across all sections. Mandated that fee reversals strictly use `{ kind: 'late_fee', description: 'Late fee reversal', amount: -feeAmount }`. Preserved the test verifying negative amounts post to Account 4100, and added a test asserting that an invoice containing a fee and reversal is not charged again by `runNightly`.

7. **Objection 7 (Documentation Remediation FR-9 & Mailer Wording Corrections): Accepted.**
   - *Evidence & Impact*: `README.md:13-14` documents `dueDate` as Unix seconds (`1769817600`), contradicting the codebase which operates in milliseconds (`src/invoices.js:4`, `test/helpers.js:3`). S-03 §6 mandates updating stale documentation during modifications. Additionally, Problem Statement item 2 and Journey 1 claimed the nightly job dispatches reminders, which is unverified (`runNightly` does not invoke `remindersDue`).
   - *Resolution*: Added **FR-9** with Given/When/Then criteria requiring `README.md` to be updated to specify milliseconds and document late fee rules. Reworded all reminder references to state that `remindersDue` computes notifications dynamically from `invoiceTotal(invoice)` without asserting automated dispatch.

8. **Objection 8 (Traceability Gaps, Dedicated `test/ledger.test.js`, and Store I/O Bounds): Accepted.**
   - *Evidence & Impact*: FR-1 (description generation) lacked a dedicated test; FR-8 (comment fix) was mapped to an unrelated calculation test; FR-4 was mapped to `formatInvoice` without verifying line appending; NFR-1's test name mismatched its specification and did not verify that non-open invoices skip `store.get`; and placing ledger tests in `test/reminders.test.js` violated S-02 §6 (co-location) and S-02 §3 (single responsibility per test file).
   - *Resolution*:
     - Created a dedicated unit test for FR-1 dynamic description generation.
     - Marked FR-8 as verified via Code Review / static inspection.
     - Traced FR-4 to an explicit test verifying `invoice.lines` appends the object and `invoiceTotal` rises by `feeAmount`.
     - Updated NFR-1 and its test description to verify `<= 1 get` and `<= 1 save` per candidate, explicitly asserting `store.get` is never called for non-open invoices.
     - Established a dedicated `test/ledger.test.js` test file adjacent to `src/ledger.js` for all Account 4100 and export assertions.

9. **Objection 9 (Empirical Success Metric Baselines & External Data Sources): Accepted.**
   - *Evidence & Impact*: v2 stated a 100.00% baseline for "Late Fee Accuracy Rate" (a brand-new feature) and cited database queries for "Overdue Invoices at Day 45+", referencing a Postgres database that is unverified and not in this checkout.
   - *Resolution*: Corrected the baseline for Late Fee Accuracy Rate to `N/A (new feature)` and Overdue Invoices to `Unmeasured`. Explicitly labeled the measurement mechanisms as external to this codebase and unverified in this repository.