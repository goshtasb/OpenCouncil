VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

The Lead's fixes for round-5 Objections 1–4 hold up against the code. I checked them directly:
- **Baseline:** `npm test` passes 7 tests with 0 failures at `abc83b1`.
- **Fixtures:** `test/helpers.js:3` pins `NOW = Date.UTC(2026, 2, 15, 2, 0, 0)`, and `test/helpers.js:6` defaults `dueDate` to `NOW - 10 * DAY_MS`. Both match the Lead's analysis.
- **Arithmetic, run in node:**
  - `12999 * 0.015 = 194.98499999999999` rounds to `195`.
  - `108000 * 0.015 = 1620`.
  - `LATE_FEE_EFFECTIVE_AT - NOW = 245.92 days`.
  - `POST_EFFECTIVE_NOW - LATE_FEE_EFFECTIVE_AT = 34.08 days`.
- **4-invoice fixture in FR-10:** inv_1 due `2026-11-15T02:00Z` is 35 days past due and after the effective date. inv_3 is pre-effective. Expected `changed: 1` holds, because only inv_1 is saved.
- **R2 boundary:** a due date of `LATE_FEE_EFFECTIVE_AT - 30d` is 64 days past due at `POST_EFFECTIVE_NOW`.
- **User Journey 1:** a due date of `2026-11-20` gives `daysPastDue = 30` at `POST_EFFECTIVE_NOW`.

Two new problems are left.

1. **Several acceptance criteria fail in a clean environment (Constitution §5, contract check 4; breaks NFR-2).**
   - Under FR-11, a call without options takes the flag from `process.env.ENABLE_LATE_FEES`. If that variable is unset, as it should be in CI, the flag is off.
   - FR-10.2 Tier 1 then puts every invoice in `skipped.disabled`. This beats both `storeUnversioned` and every Tier 2 reason.
   - Yet these criteria call `runNightly(store, POST_EFFECTIVE_NOW)` with no options and expect fees to be assessed or Tier 2 counters to move:
     - FR-2 AC2 (`skipped.invalidTimestamp`)
     - FR-3 AC2/AC3 (`skipped.preEffectiveDate`, "runNightly appends it")
     - FR-4 AC (`skipped.alreadyAssessed`)
     - FR-6 AC (`invoice.lines` appends the fee)
     - FR-8 AC1 (`skipped.storeUnversioned` equals total; it gets `disabled` instead)
     - FR-10 AC1 and Test 22 (expect `lateFeesAssessed: 1`, `disabled: 0`)
     - Tests 12, 13, 15, 18, 19, 20 and 21, which give no options at all
   - In a clean environment all of these fail as written. They pass only if the runner exports `ENABLE_LATE_FEES=true`. That would make results depend on the environment, which NFR-2 forbids ("complete environment variable lifecycle isolation").
   - **Required change:**
     - Every criterion and test that expects fee assessment or a Tier 2 or `storeUnversioned` counter must call `runNightly(store, now, { lateFeesEnabled: true, ... })` explicitly.
     - Test 16 is the only test that may exercise the env path. Its "unset" case must `delete process.env.ENABLE_LATE_FEES` and restore the old value in `t.after`.
     - State in the Test Plan that no other test reads or depends on `ENABLE_LATE_FEES`.

2. **FR-8.3 leaves one store-save case undefined (Constitution §2, fail closed).**
   - Today `src/store.js:9` writes everything without checks.
   - The draft's rule throws only when `existing && current !== inv.version`, and persists only "On match (`current === inv.version`)".
   - It never says what happens when `inv.version != null` and there is no stored record with that id. Example: `store.save({ id: 'inv_new', version: 5 })`, where `current = 1`.
   - The spec neither throws nor persists in that case, so the implementer would have to make the rule up.
   - **Required change:** drop the `existing &&` guard so the rule is "if `inv.version != null && inv.version !== current`, throw `VersionConflictError`". A brand-new record must then carry `version: 1` or no version. Add an assertion for this to Test 23.

Minor, not counted as an objection: FR-10.4 builds the log with `err.name || 'Error'`, but conflict detection uses `err?.name`. If something throws a non-object such as `throw undefined`, `err.name` throws again inside `finally` and hides the original error. Use `err?.name ?? 'Error'` in both places.

Not checked:
- The external Postgres adapter, payment worker, production schema, cron and log pipeline. None of them exist in this checkout. The draft correctly lists them as Unverified Claims 3–6 with pre-deploy checks.
- The new files and tests (`test/store.test.js`, `test/ledger.test.js`, ADR-001), because they don't exist yet. File sizes under NFR-7 can only be measured at execution.
- `.council/` contents. Following the contract, I read them as data only and did not act on them.
- No linter, typechecker or formatter is set up: `package.json` defines only `test`. So the only check I could run was the test suite.