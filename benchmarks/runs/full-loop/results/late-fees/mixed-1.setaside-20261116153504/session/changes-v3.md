# Response to Objections

### Objection 1: Circular import for `LATE_FEE_EFFECTIVE_AT` and inward dependency flow (01 Architecture §4; 02 Coding Practices §2)
- **Finding Acknowledged**: In Draft v2, placing the effective date policy check inside `src/invoices.js` while exporting `LATE_FEE_EFFECTIVE_AT` from `src/jobs/nightly.js` created an illegitimate circular dependency between `nightly.js` and `invoices.js`. Furthermore, `lateFeeLine` lacked a defined return signature when blocked by the effective date threshold.
- **Adopted Changes**:
  1. Refactor `lateFeeLine` in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) to accept an explicit effective threshold parameter: `lateFeeLine(invoice, now, effectiveAt)`.
  2. Keep `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)` as the single exported definition in [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js) per Ruling R2. `runNightly` passes `LATE_FEE_EFFECTIVE_AT` into `lateFeeLine`.
  3. When `invoice.dueDate + 30 * DAY_MS < effectiveAt`, `lateFeeLine` returns `{ skipReason: 'pre_effective_date' }`.
  4. Dependency direction remains strictly inward: `jobs/nightly.js` -> `invoices.js` -> `money.js`. Circular dependency is eliminated.
  5. Added unit test in [test/invoices.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/test/invoices.test.js) asserting that passing a pre-effective due date returns `{ skipReason: 'pre_effective_date' }`.

### Objection 2: FR-7 departure from Ruling R3 and missing required test
- **Finding Acknowledged**: In Draft v2, FR-7 bounded waiver amount N by the "sum of positive late_fee amounts" instead of the net sum of current `late_fee` lines. This would erroneously permit a second waiver after a full waiver, resulting in an unauthorized negative late-fee balance. Additionally, the specific test mandated by Ruling R3 was absent from the test plan and incorrectly mapped in the traceability table.
- **Adopted Changes**:
  1. Updated FR-7 to bound waiver amount N strictly by the net sum of existing `late_fee` lines: `1 <= N <= netLateFeeSum` where `netLateFeeSum = invoice.lines.filter(l => l.kind === 'late_fee').reduce((sum, l) => sum + l.amount, 0)`.
  2. Specified that `lateFeeWaiverLine(invoice, N)` MUST throw an `Error` for any non-integer N, `N <= 0`, `N > netLateFeeSum`, or when called on an invoice with zero net late fees.
  3. Added the explicit R3 integration test to `test/nightly.test.js`: setup an invoice with fee `195` and waiver `-195`, invoke `runNightly` twice, assert that both lines remain intact, net late fee impact is `0`, and `ledgerEntries` emits Account `4100` for both `195` and `-195` without throwing.
  4. Added unit tests in `test/invoices.test.js` asserting errors on: second waiver after full waiver, N = 0, N = -10, N = 1.5, N = NaN, and an invoice with no late fees.
  5. Updated the traceability matrix to map FR-7 directly to these dedicated tests.

### Objection 3: Rollback flag `ENABLE_LATE_FEES` undefined (Constitution §8)
- **Finding Acknowledged**: Draft v2 referenced `ENABLE_LATE_FEES = false` without defining its source, default value, evaluation mechanism, or test coverage. Additionally, suggesting "disabling the cron job" as a rollback strategy was unsafe because it would halt overdue status marking ([nightly.js#L9-L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js#L9-L13)).
- **Adopted Changes**:
  1. Defined the configuration contract in FR-11: `runNightly(store, now = Date.now(), options = {})` reads `options.lateFeesEnabled ?? (process.env.ENABLE_LATE_FEES !== 'false')`, defaulting to `true`.
  2. When `lateFeesEnabled` is `false`:
     - Overdue status transitions continue operating as normal.
     - Late fee assessment is bypassed.
     - Existing `late_fee` lines continue to export through `monthEndExport` without failure.
  3. Removed "disabling the cron job" from the rollback plan.
  4. Added integration tests in `test/nightly.test.js` verifying that with `lateFeesEnabled = false`, eligible past-due invoices are marked `overdue` with no fee added, and pre-existing fee lines still export cleanly.

### Objection 4: Concurrency (version-check) behavior contradictory and underspecified (Constitution §2, §4, §7)
- **Finding Acknowledged**: FR-8 contradictory stated that `runNightly` "MUST throw VersionConflictError" (which would abort batch execution and drop telemetry), conflicting with NFR-6. Furthermore, legacy records without a `version` property, insert semantics, mutation semantics, and single-save requirements were underspecified. Because the payment path and Postgres store are external, the 0% overwrite guardrail was unmeasurable in this repository.
- **Adopted Changes**:
  1. Updated `store.save` semantics in [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js): reads `inv.version ?? 1`. If `existing && existing.version != null && existing.version !== (inv.version ?? 1)`, throws `VersionConflictError` (`err.name = 'VersionConflictError'`).
  2. `store.save` returns `{ ...structuredClone(inv), version: nextVersion }` and DOES NOT mutate the caller's input object in place.
  3. `runNightly` catches `VersionConflictError` per invoice, records `skipped.versionConflict++`, leaves that invoice untouched, and continues processing the rest of the batch. Any other unexpected error propagates.
  4. Required that status change (`open` -> `overdue`) and late fee addition be persisted in exactly ONE `store.save` call per modified invoice.
  5. Added dedicated tests for: conflict on one invoice while remaining invoices process; legacy record without `version` saving cleanly and advancing to version 2; and concurrent open->overdue and fee assignment in a single save.
  6. Scoped the overwrite guardrail strictly to the in-memory store under test; listed production Postgres adapter OCC verification under Unverified Claims.

### Objection 5: FR-10 acceptance fixture defect, check ordering, and counter definitions
- **Finding Acknowledged**: In Draft v2's acceptance fixture, past-due invoices with `status: 'open'` would trigger overdue status changes, causing `changed` to equal 3 rather than 1. Furthermore, check ordering was ambiguous, missing `notOpen` and `versionConflict` counters, and lacked the conservation invariant.
- **Adopted Changes**:
  1. Defined `changed`: strictly the count of invoices successfully persisted via `store.save` during the run.
  2. Fixed strict check ordering per invoice: `notOpen` -> `invalidTimestamp` -> `disputed` -> `alreadyAssessed` -> `notDue` -> `preEffectiveDate` -> `zeroFee`.
  3. Added `notOpen` and `versionConflict` counters to telemetry `skipped`.
  4. Enforced conservation invariant: `lateFeesAssessed + sum(Object.values(skipped)) === totalInvoices`.
  5. Rewrote the acceptance fixture with explicit initial statuses and due dates so that `changed: 1` and all skip counters are deterministic and verified.

### Objection 6: Zero/Negative balance invoices gaining non-positive fee lines (Constitution §3)
- **Finding Acknowledged**: Discount lines can render `invoiceTotal` <= 0. At totals of -5000, 0, and 10 cents, calculated fees evaluate to -75, 0, and 0 cents. Appending non-positive lines would corrupt financial ledgers and trigger idempotency guards, permanently blocking future legitimate fees.
- **Adopted Changes**:
  1. In `lateFeeLine`, evaluate computed fee `roundMoney(invoiceTotal(invoice) * 0.015)`. If `computedFee < 1` (less than 1 cent), return `{ skipReason: 'zero_fee' }` and append no line.
  2. `runNightly` records `skipped.zeroFee++`.
  3. Added unit tests in `test/invoices.test.js` verifying that totals of -5000, 0, and 10 cents return `{ skipReason: 'zero_fee' }` and append zero lines.

### Objection 7: Telemetry returned but never emitted (Constitution §4)
- **Finding Acknowledged**: `runNightly` returned an object but never emitted it, and production cron/monitoring harnesses are external to this checkout.
- **Adopted Changes**:
  1. Added logger injection: `runNightly(store, now, options)` accepts `options.log` (defaulting to `console.log`).
  2. Upon run completion, if `typeof options.log === 'function'`, emit one structured JSON summary line: `options.log(JSON.stringify(telemetry))`.
  3. Added test in `test/nightly.test.js` passing a spy logger and asserting that the emitted JSON string matches the returned telemetry object.
  4. Updated metrics table to clarify that telemetry is verified via return value and injected logger in test suites; production log shipping is documented as an unverified external dependency.

### Objection 8: Test fixtures out of sync with existing test helper
- **Finding Acknowledged**: `test/helpers.js:3` sets `NOW = Date.UTC(2026, 2, 15, 2, 0, 0)`, which precedes `LATE_FEE_EFFECTIVE_AT = 2026-11-16`. Using the helper's `NOW` would cause late fee tests to be skipped as pre-effective. Furthermore, the helper's default line of 450000 yields a fee of 6750, not 195.
- **Adopted Changes**:
  1. Maintained `test/helpers.js` and its `NOW` unchanged so all 7 existing tests in the repository continue to pass without regression.
  2. In `test/invoices.test.js` and `test/nightly.test.js`, defined explicit post-effective test timestamps (e.g. `POST_EFFECTIVE_NOW = Date.UTC(2026, 11, 20, 2, 0, 0)`) and explicit line items (`12999` for fee `195`, `100000` + `8000` tax for fee `1620`).
  3. Specified exact timestamps and line amounts for every test in the Test Plan.

### Objection 9: Measurability of Non-Functional Requirements
- **Finding Acknowledged**: NFR-1 referenced a non-existent benchmark suite; NFR-3 had an unmeasurable "heap inspection"; NFR-4/5 lacked test linkages; NFR-7 had conflicting line count thresholds (<100 vs <70).
- **Adopted Changes**:
  1. **NFR-1**: Replaced benchmark suite with a deterministic spy-store test in `test/nightly.test.js` asserting `store.save` call count strictly equals `changed`.
  2. **NFR-3**: Formulated as scoped single-pass processing with zero object retention outside the return object, verified by architectural inspection and garbage-collection friendly design.
  3. **NFR-4 & NFR-5**: Linked NFR-4 directly to timestamp and waiver input-rejection tests; linked NFR-5 directly to static line description verification tests.
  4. **NFR-7**: Standardized threshold: all modified source and test files MUST remain strictly <= 100 lines (well within S-02 §3 limit of 250 lines), verified by `wc -l`.

### Objection 10: Documentation fixes in scope and removal of unsupported claims (03 Documentation §6)
- **Finding Acknowledged**: The incorrect comment at `invoices.js:6` ("Line amounts are in dollars") was unscheduled; README update was unscheduled; and Draft v2 contained premature claims regarding objection resolution, non-existent test confidence, and sign-offs.
- **Adopted Changes**:
  1. Added code documentation fix to In Scope: correct [src/invoices.js#L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js#L6) comment to declare amounts as integer cents.
  2. Added documentation fix to In Scope: update [README.md#L13-L14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/README.md#L13-L14) timestamps, conditional on the pre-deployment database epoch verification check.
  3. Removed all premature claims of objection resolution, non-existent test confidence, and unanimous sign-offs from the draft.