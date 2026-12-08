VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 4

**What I checked.** On `abc83b1`, `node --test test/*.test.js` gives 7 pass and 0 fail. I read every file under `src/`, `test/`, `README.md` and `docs/chart-of-accounts.md`.

I recomputed the numbers in the draft:
- The draft's date fixtures resolve as claimed. The FR-10 `inv_3` invoice is 69 days past due, and its due date plus 30 days is 2026-11-11, before 2026-11-16, so it falls in `preEffectiveDate`. The FR-3 boundary invoice reaches exactly `LATE_FEE_EFFECTIVE_AT`.
- `roundMoney(t * 0.015)` matches exact integer rounding `floor((15t + 500) / 1000)` for every total `t` from 1 to 2,000,000 cents. So R1's formula has no rounding error in that range.
- The examples check out: 1620 for the R1 invoice and 195 for 12999.

Draft v4 resolves objections 1–8 from round 3 as written. Four new problems remain:

1. **The `disabled` and `storeUnversioned` buckets contradict each other, so the conservation rule can't be tested (FR-8.3, FR-8 AC, FR-10.2, FR-11.2; Constitution §4).**
   - FR-8.3 says fee assessment is skipped "for every invoice (counted as `skipped.storeUnversioned`)".
   - The FR-8 AC and Journey 5 say `storeUnversioned` "matches the count of past-due invoices".
   - FR-10.2 says every invoice goes in exactly one bucket. Under the AC wording, an unversioned store's not-yet-due and paid invoices have no defined bucket.
   - The draft never says which wins when the flag is off **and** the store is unversioned. It also doesn't say whether a paid invoice with the flag off counts as `disabled` or `notOpen`.
   - Test 17 and Test 16 each use one invoice, so neither catches this.
   - **Fix:** State one precedence order:
     1. `disabled` for every invoice when the flag is off;
     2. else `storeUnversioned` for every invoice;
     3. else the `lateFeeLine` skip reason, or `lateFeesAssessed`;
     4. `versionConflict` overrides any of these when a save collides.
   - Change the FR-8 AC to "equals total invoices".
   - Add a mixed fixture (one paid, one not due, one eligible) for both the flag-off and unversioned cases, asserting the exact counts and the conservation sum.

2. **No default for `options`, and the logger in `finally` can hide the real error (FR-10.4, FR-11; 02 Coding Practices §5; NFR-2).**
   - The current signature is `src/jobs/nightly.js:5` `runNightly(store, now = Date.now())`. Existing callers pass two arguments (`test/nightly.test.js:10,17`), and so does the FR-11 AC.
   - Without a default, `options.lateFeesEnabled` throws a `TypeError`.
   - `options.log` is never called optional. If it is missing, calling it inside `finally` throws. A throw inside `finally` replaces the original error, so the "rethrown" error in FR-10.4 would be lost.
   - **Fix:**
     - Specify `options = {}`.
     - Default `log` to a no-op.
     - Call `log` once inside `finally`, wrapped so a logger failure can't replace the batch error.
     - Add tests for the two-argument call and for running with no `log`.
   - Test 16 changes `process.env` while the suite runs. Per NFR-2, the flag-parsing cases should run through an injected `options.lateFeesEnabled`, or through a pure flag-resolver function given an env object. Any test that does touch `process.env` must restore it in `t.after`.

3. **NFR-1's measurement contradicts Tests 18 and 21.**
   - NFR-1 asserts `spyStore.saveCallCount === result.changed`.
   - In Test 18 and the FR-10 abort AC, `save` is called and then throws, so attempts are greater than `changed`. FR-10 also doesn't say whether `changed` counts save attempts or successful saves.
   - **Fix:** Define `changed` as successful saves. Then either count only saves that return in the spy, or limit the NFR-1 assertion to a conflict-free mixed batch, and assert `attempts === changed + versionConflict` in Test 18.

4. **The new `store.save` check breaks existing writers immediately, with no deprecation path (Constitution §7; FR-8.2; ADR item 6).**
   - Under FR-8.2, `currentVersion = inv.version ?? 1`. Once the nightly job saves a record (stored `version: 2`), any later save from a writer that builds the object without `version` gets `currentVersion = 1` and throws `VersionConflictError`.
   - Today `src/store.js:9` accepts every save. ADR item 6 calls version-less writers "deprecated", but they actually break on day one with no sunset timeline. That violates §7: "change additively, with a deprecation path and sunset timeline".
   - The payment worker in Journey 4 is not in this repo (I found no writer besides `runNightly`). Whether it round-trips `version` can't be checked here. The claim at `src/store.js:3`, "production swaps in the Postgres one with the same interface", is also unverified.
   - **Fix:**
     - Have `all()` and `get()` return `version: existing.version ?? 1`, so records read from the store always carry a version.
     - `save()` checks only when `inv.version` is present. A version-less save keeps today's last-write-wins behaviour, still bumps the version, and logs a deprecation warning.
     - `runNightly` always saves objects it read from `all()`, so Journey 4 stays protected.
     - Add `test/store.test.js` cases: a version-less write succeeds, and a stale versioned write throws.
     - Say where `VersionConflictError` is defined and exported (`src/store.js`). The production adapter must throw that same `name`; add this to the pre-deployment gate for Unverified Claim 3, together with payment-worker compatibility.

Minor items, not counted as objections:
- The FR-1 AC expects `amount: 195` but names no lines. The helper default line (`test/helpers.js:7`, 450000) would give 6750. State `lines: [{ kind: 'item', amount: 12999 }]` in the AC, as Test 1 already does.
- The FR-10 abort AC (`changed: 1`) needs invoice 1 named as one that changes.

Not checked:
- The external Postgres adapter, the payment worker, the cron wrapper and the accounting import. None of them are in this checkout.
- The production DB schema and the epoch units it stores.
- `.council/` contract files beyond the standards quoted in the brief.
- No linter, typechecker or formatter is set up (`package.json:5` defines only `test`), so none was run.
- I wrote no prototype of the proposed changes, because this checkout is read-only.