VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 4

**What I checked against commit `abc83b1`:**
- `npm test` passes all 7 tests across 3 files.
- The line counts the draft gives for all 6 source files match: invoices 25, ledger 28, money 17, reminders 23, store 13, nightly 18.
- `src/store.js:9` currently overwrites whatever is stored (last write wins). `src/jobs/nightly.js:9-12` saves only when it changes an invoice from `open` to `overdue`. `src/ledger.js:17-18` throws on any line kind it has no account for.
- I ran the fee arithmetic in Node with `roundMoney`:
  - `12999*0.015` = `194.98499999999999`, which rounds to `195`.
  - `108000*0.015` rounds to `1620`.
  - `10*0.015` rounds to `0`, so it is skipped as `zero_fee`.
  - `1000000*0.015` rounds to `15000`.
- I confirmed that `Date.UTC(2026,10,16)` is `2026-11-16T00:00:00.000Z`.
- Draft v4 objections 1–4 are fixed in the text of v5.

---

**1. `POST_EFFECTIVE_NOW` is used everywhere but never defined. As written, the tests for Ruling R2 and FR-10 can't be built (Constitution §5, contract check 4).**
- **Evidence:** FR-1, FR-2, FR-3, FR-7, FR-10, FR-11 and Tests 1–22 all use `POST_EFFECTIVE_NOW`. No value is given anywhere in the draft. The existing test clock is `NOW = Date.UTC(2026, 2, 15, 2, 0, 0)` (`test/helpers.js:3`), which is eight months before `LATE_FEE_EFFECTIVE_AT`.
- **Why it matters:** Any new test that builds on `invoice()` from `test/helpers.js:4-9` will be classed as `pre_effective_date`. Some fixtures also only work if `POST_EFFECTIVE_NOW` is at least 5 days after `LATE_FEE_EFFECTIVE_AT`:
  - FR-10 `inv_1` and the FR-1 fixture use `dueDate = POST_EFFECTIVE_NOW - 35d`. They are only eligible if that date plus 30 days is on or after `LATE_FEE_EFFECTIVE_AT`.
  - Ruling R2 makes a test mandatory that depends on this value.
- **Required change:**
  - Define `POST_EFFECTIVE_NOW = Date.UTC(2026, 11, 20, 2, 0, 0)` in `test/helpers.js`. This matches the Day 30 date in User Journey 1. I checked: it is 34.08 days after the effective date, and the FR-10 `inv_1` fixture is eligible at that time.
  - Export it next to `NOW`, and leave `NOW` unchanged so the 7 existing tests keep their current behaviour.
  - Say in the Test Plan that `helpers.invoice()` defaults are relative to `NOW`, so post-effective fixtures must override `dueDate` explicitly.

**2. The draft never says how `runNightly` recognises a `VersionConflictError` that comes from another store adapter. A real production conflict could abort the whole batch (Constitution §2; 02 Coding Practices §5).**
- **Evidence:** FR-8.6 and Tier 3 only say "If `store.save` throws `VersionConflictError`". Unverified Claim 3 expects the Postgres adapter to throw an error that matches by `err.name === 'VersionConflictError'`.
- **Why it matters:** If the implementation uses `err instanceof VersionConflictError` (the class from `src/store.js`), an adapter's own error class won't match. The conflict then becomes an "unexpected" error, and FR-10.4 aborts and rethrows. That is the opposite of NFR-6, which says a conflict must not abort the batch. Nothing in this repo fixes the contract at that boundary.
- **Required change:**
  - FR-8.6 should state that detection is `err?.name === 'VersionConflictError'`, so it works across store implementations.
  - Test 18's spy store should throw a plain `Error` with `name = 'VersionConflictError'`, not the imported class. Add one assertion that any other error name still aborts with `aborted: true`.

**3. `store.save` reads a missing version as 1 but skips the version check when the stored record has none, so stale versioned writes get through (Constitution §1, §2).**
- **Evidence:**
  - FR-8.2 says reads return `existing.version ?? 1`.
  - FR-8.3 throws only when `existing.version != null && existing.version !== inv.version`.
  - `createStore` keeps seed records as they were passed in (`src/store.js:5`), so stored records have no `version` until their first save.
- **Failure scenario:** A seeded record with no stored version is saved with `inv.version: 7`, or any stale value. It is accepted silently and stored as version 8. Reads say the current version is 1, but writes skip the check, so there are two definitions of "current version" in one module.
- **Required change:**
  - Compare against `const current = existing.version ?? 1` and throw when `existing && current !== inv.version`.
  - Add a case to Test 23: a seeded record with no version, saved with `version: 2`, must throw `VersionConflictError`.

**4. The draft says it has a "sunset timeline", but none is specified. Constitution §7 requires one.**
- **Evidence:** "Contracts Are Versioned and Backward Compatible" (Constitution §7) requires "a deprecation path and sunset timeline". Draft v5 claims compliance ("establishing a sunset timeline" in Invariants §7, and "during the sunset window" in Claim 3). FR-8.3, ADR-001 and the Rollout section never give a date, a release, or an exit condition after which saves without a version will throw.
- **Testing gap:** Test 23 says unversioned saves "log a deprecation warning" without saying how. A bare `console.warn` puts noise in the test output and can't be asserted on.
- **Required change:**
  - State the sunset in FR-8.3 and ADR-001. That means a concrete date or release, plus the condition that triggers it (for example, Claim 3(c) audit confirms every external writer round-trips `version`).
  - Make the warning text name that sunset.
  - In Test 23, capture the warning with `t.mock.method(console, 'warn')` and assert it was called once with a `[DEPRECATION]` prefix.

---

**Not checked:**
- Anything outside this repository: the production Postgres adapter, its `invoice_lines.kind` constraints, the payment worker, the cron wrapper and log shipping, and the downstream accounting import (Unverified Claims 2–6). In this checkout they are pre-deployment gates only. The code paths that fail closed for them (`supportsVersionedSave`, the `1e12` guard) are covered by Tests 4 and 17 as specified.
- No linter, typechecker or formatter is configured (`package.json:5` defines only `test`), so none was run.
- No implementation exists yet. I checked the Test Plan for consistency against the current code and the arithmetic above, not against implemented code.