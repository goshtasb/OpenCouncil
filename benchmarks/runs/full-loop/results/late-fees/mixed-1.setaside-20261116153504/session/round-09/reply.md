VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 1

I checked the draft against commit `abc83b1` without changing any files. The baseline matches the draft: `npm test` on Node v26.10.0 gives 7 passing tests out of 7. The draft's line counts are also correct: invoices.js 25, ledger.js 28, money.js 17, reminders.js 23, store.js 13, nightly.js 18 and helpers.js 10. All three of my Round 8 objections are fixed in v9:

- **Old Objection 1 (fixed):** the timestamp guard now runs first, before any other check, in FR-2 and FR-10 Tier 0. Tests 18 and 19 now assert `invalidTimestamp: 1` together with `disabled: 3` or `storeUnversioned: 3`.
- **Old Objection 2 (fixed):** FR-10 Tier 3 now counts only after a save succeeds. Test 23 now makes invoice 2 fee-eligible and asserts `changed: 1, lateFeesAssessed: 1` in the abort log.
- **Old Objection 3 (fixed):** In Scope items 12 and 13 now cover `README.md:21-24` and `src/jobs/nightly.js:4`.

I recomputed the fixture arithmetic and it is correct:

| Check | Result |
| :--- | :--- |
| `12999*0.015` | `194.98499999999999`, which `roundMoney` (`src/money.js:5`) rounds to 195 |
| `108000*0.015` | exactly 1620 |
| `LATE_FEE_EFFECTIVE_AT` | `1794787200000` |
| `POST_EFFECTIVE_NOW` | `1797732000000` |
| R2 boundary, Test 15 | `inv_post`: `dueDate + 30d === effectiveAt` (assessed); `inv_pre`: falls 1 day short (`pre_effective_date`) |
| FR-10 4-invoice fixture | 1 assessed + disputed + preEffectiveDate + notDue = 4 |

1. **Test 14 is in a different file than binding Ruling R1 requires.** R1 says: "test/nightly.test.js MUST use lines item 100000 and tax 8000, assert the fee is 1620, and assert ledgerEntries posts that 1620 to account 4100 only." The draft's Test File Splitting section and Test 14 put this test in `test/nightly-latefees.test.js`. The Traceability Matrix rows FR-5 and FR-9 do the same. A seat cannot change a binding ruling on its own, and the 250-line limit (S-02 §3) does not force the move. `test/nightly.test.js` would hold only Tests A, B, 12 and 13, and the current file is 19 lines (`test/nightly.test.js:1-19`).
   - **Change needed:** move Test 14 into `test/nightly.test.js`, and update the Test File Splitting list and the FR-5 and FR-9 traceability rows to match. This is a placement fix only; no logic changes.

**Notes (not counted as objections; cheap factual fixes):**
- **"4 tracked files" is wrong.** The RICE Effort line says "minimal footprint across 4 tracked files". The plan actually changes:
  - 4 source files: invoices.js, ledger.js, store.js, nightly.js
  - README.md
  - test/helpers.js and test/nightly.test.js
  - 4 new files: nightly-latefees.test.js, store.test.js, ledger.test.js and ADR-001

  That is 7 existing files changed and 4 new ones. Please correct the count.
- **"Existing Baseline" label is slightly inaccurate.** The draft calls Tests A and B "Existing Baseline", but they change the existing calls in `test/nightly.test.js:10,17` by adding `{ lateFeesEnabled: false }`. That is correct per NFR-2, but say "modified".
- **Test 20's `DatabaseError` assertion needs a log spy.** The assertion checks `aborted: true`, but that flag is only visible through `options.log`. The test needs a `log` spy for it to be checkable.

**Not checked:**
- **Lint, typecheck and format:** the repo has none configured. There is no lint script, no config and no dependencies (`package.json:1-6`), so there was nothing to run.
- **The external Postgres adapter, the payment worker, production timestamp units, the `invoice_lines.kind` constraints, cron log shipping and accounting import:** none of these are in this checkout. The draft lists them as Unverified Claims 2–6 with pre-deployment gates. The only in-repo protections are the `supportsVersionedSave` fail-closed gate and the Tier 0 timestamp guard.
- **Final line counts of the new test files:** these can only be measured during execution (NFR-7, `wc -l`).
- **The `.council/` directory contents:** I did not read these.