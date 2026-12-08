VERDICT: SHIP IT
OPEN OBJECTIONS: 0

**Round 7 objection: resolved.** The Success Metrics table now gives "N/A — no redemption path at HEAD" as the baseline for both Key Derivation Parity Rate and Nullish Map Error Defense Rate. The parity row also notes the single derivation at `src/coupons.js:10`, as Ruling 1 asked. I checked this against HEAD. `grep -rn "coupon:\|userUses\|redeem" src test` finds key derivation only at `src/coupons.js:10`, plus the JSDoc at `:4` and the fixture seeds. It finds no `redeem` or `userUses` code anywhere.

**What I checked before the SHIP IT verdict (contract Verification Rules 1–5):**

1. **Existing tests around the changed code.** I ran `npm test` (`node --test test/*.test.js`, Node v26.10.0) at `4603b426`: 3 tests, 3 pass, 0 fail. These are `previews a discount`, `rejects unknown and expired codes` and `spends credit once even when two checkouts race`. That matches the "3/3 passing at HEAD" baseline.
2. **Lint, typecheck and format rules.** `package.json:5` defines only the `test` script. I did not find any linter, typecheck or formatter config in the repo root, `src/` or `test/`, so nothing beyond the test runner applies.
3. **The problem reproduces at HEAD.**
   - `src/coupons.js:17` compares `now >= c.expiresAt`.
   - `1793534400000 >= "2026-11-01T07:00:00.000Z"` evaluates to `false`, so `HALLOWEEN15` (`test/fixtures.js:8`) previews as active at `NOW`.
   - `null >= 1793516400000` also evaluates to `false`, which confirms the non-finite clock bypass.
   - `src/coupons.js:21` exports only `getCoupon` and `previewCoupon`, so no redemption path exists.
4. **Every requirement can be tested as written.**
   - Each FR has a Given/When/Then and a named test in the traceability matrix.
   - The R5, R7 and R8 compliance tests all appear in the Test Plan: the exact R5 seed, HALLOWEEN15 with `null`/`NaN`/`-Infinity`, `'not-a-date'` with `NaN`, STAFF20 under `now: null`, and `percentOff` values `NaN`/`-1`/`101`/`'10'`/`0`/`100`.
   - NFR-1 is measured by `npm test`. NFR-6, NFR-7 and checklist items 9 and 12 are correctly marked N/A.
   - I ran each language claim the draft depends on through `node -e`, and all held:
     - `Date.UTC(2026,10,1,12) === 1793534400000`.
     - `Date.parse('2026-11-01T07:00:00.000Z') === Date.UTC(2026,10,1,7) === 1793516400000`.
     - `{...{}, ['__proto__']: 1}` survives `structuredClone` as an own property with `Object.prototype` intact (supports FR-8 and Risk 5).
     - `Object.hasOwn` with a throwing `toString()` key throws (supports the FR-4 condition 6 precondition and NFR-4).
     - `structuredClone(Promise)` throws `DataCloneError` (supports NFR-3).
     - An async function with four parameters, the last one defaulted, has `.length === 3` (supports FR-1).
   - The stub-KV prototype test and the spy-KV `unknown_code` test are consistent with a design that does all validation inside `kv.update` (`src/kv.js:21-32`). The outcome is closed over and returned per R2, and the callback returns only the next document or `undefined`.
5. **The plan is safe to land.**
   - No new dependencies.
   - No schema migration: the only new field is `userUses`, added when `perUser != null` per R1.
   - Rollback is a single revert. Leftover `userUses`/`uses` fields are harmless to HEAD's `getCoupon`/`previewCoupon`.
   - No secrets in the draft or fixtures.
   - No telemetry is promised, which is consistent with how the Observability section scopes it.

**One non-blocking wording note, not an objection.** The "Current Status" paragraph of the Executive Summary says "the council has reached unanimous evidence-compelled agreement" while this round was still open. That sentence becomes accurate only once this verdict is recorded. If the Lead revises the draft again for any other reason, it would read more accurately as "submitted for final sign-off".

**Unverified claims still standing.** These are carried correctly in the draft's "Unverified Claims" section and the external pre-deployment gate:
- `src/kv.js:6-7`: "Same interface as the Redis-backed one in production".
- `src/kv.js:17,19`: "a Lua script in production … Calls on the same key run one at a time".

This repository can't verify either one. The draft doesn't treat them as verified. It requires `runKvContract(makeRedisKv)` to pass in staging before rollout and says that gate is not delivered here. That's the right treatment, and the in-memory mock's serialization will be pinned by `test/kv-contract.test.js`.

Not checked:
- `src/wallet.js` beyond the draft's citation of it as the `{ ok, reason }` / `kv.update` reference pattern. It is out of scope and unchanged.
- The `.council/` directory contents.
- The production Redis client, Lua script and admin tool. None of them are in this checkout.
- Line-count estimates for the files to be written (`~90`, `~210`, `~55`, `~5`). These can only be measured once the code exists; the draft names a split if `test/coupons.test.js` approaches 250 lines.
- Behaviour on Node versions other than v26.10.0. `package.json` doesn't pin an engines field; the draft relies on `Object.hasOwn` (Node ≥16.9) and the global `structuredClone` (Node ≥17).