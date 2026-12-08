VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 1

**What I checked at `6ab10ff`.** I read `src/coupons.js`, `src/kv.js`, `src/wallet.js`, `test/fixtures.js`, `test/coupons.test.js`, `test/wallet.test.js` and `package.json`. `npm test` runs `node --test test/*.test.js`; on the clean checkout 3 of 3 tests pass and 0 fail.

**The draft's facts hold up:**
- Every line reference I checked is accurate: `src/coupons.js:3-7`, `:14-19` and `:17`; `src/kv.js:17` and `:21-32`; `src/wallet.js:3-19`; `test/fixtures.js:4`, `:6`, `:8` and `:9`.
- **Repro 2:** I worked it out from the code; I did not run it. `HALLOWEEN15` expires `'2026-11-01T07:00:00.000Z'`, which is before `NOW = Date.UTC(2026,10,1,12)`. At `src/coupons.js:17`, a number compared with a string becomes `NaN` and evaluates to false, so the baseline returns `{ ok: true, discountCents: 750 }`. The draft's stated red result is correct.
- **Repro 3:** also worked out, not run. With `now = null`, `null >= Date.UTC(2026,8,1)` becomes `0 >= …`, which is false. So `SUMMER25` returns `{ ok: true, discountCents: 1250 }`. The stated red result is correct.
- **FR-001:** `(kv, code, userId, now = Date.now())` has `.length === 3`. Correct.
- **FR-010:** the "A null maxUses or perUser means no limit" wording it targets matches `src/coupons.js:6`.
- **Round 5 rulings:** all four are adopted.
  - **Ruling 1:** `test/kvStubs.js` now lands in Commit 1.
  - **Ruling 2:** the ADRs are numbered in commit order (001 and 002 in Commit 1, 003 in Commit 2). On rollback, ADR-003 is kept and superseded by ADR-004.
  - **Ruling 3:** the North Star metric is now measured only by the NFR-002 race tests and `kv.get` read-backs.
  - **Ruling 4:** the executor must run the red tests at `6ab10ff` and keep that output in the execution log.
- **Ruling order:** FR-006 checks failures in the order R1, R7 and R8 set: `unknown_code`, `expired`, `usage_limit_reached`, `invalid_user_uses`, `user_limit_reached`, `missing_user_id`, `invalid_percent_off`. R9 fires before any I/O. Both match the rulings.

1. **Commit 1 as written would include tests that cannot pass until Commit 2. That breaks the "Commit 1 passes `npm test` independently" requirement (Constitution §5 and §8; Ruling 1).**
   - **Evidence:**
     - The Rollout section says Commit 1 "adds reproduction and clock tests in `test/coupons.test.js`". The Test Plan defines "the reproduction tests" as Repro 1, 2 and 3.
     - Repro 1 asserts `typeof redeemCoupon === 'function'`. The FR-001 test asserts the exports deep-equal `['getCoupon','previewCoupon','redeemCoupon']`. At Commit 1, `module.exports` is still `{ getCoupon, previewCoupon }` (`src/coupons.js:21`), so both would fail.
     - NFR-001 also says the 0-get/0-update clock checks are "verified independently in both Commit 1 and Commit 2". The `redeemCoupon` half of that, and the test `'rejects non-finite now with TypeError before any I/O in redeemCoupon'`, cannot exist in Commit 1.
     - The draft never says which tests go in which commit. As written, a reader cannot tell whether "Commit 1 is green on its own" holds, and the most literal reading makes Commit 1 red.
   - **Required change:** add a "Commit" column to the Test Matrix or the Traceability Matrix, and state explicitly:
     - **Commit 1:** Repro 2, Repro 3, and the `previewCoupon` clock test (the 0-get/0-update check with `createCountingKv`). Also the two existing tests.
     - **Commit 2:** Repro 1, the FR-001 exports and arity test, the `redeemCoupon` clock test, and the rest of the redemption matrix.
     - **NFR-001 wording:** change it to "previewCoupon: verified in Commit 1; redeemCoupon: verified in Commit 2".
     - **Repro 1 red run:** Ruling 4 still holds, because Repro 1 is run red against the unmodified `6ab10ff` file. State that this red run happens before Commit 2's change to `src/coupons.js`. This is a wording fix; the design does not change.

**Not checked:**
- I did not run any of the proposed new tests; they do not exist yet. The Repro 2 and Repro 3 red results above are worked out from the code, not executed.
- I did not check the production Redis or Lua behaviour behind `src/kv.js:17`. The draft already marks that as unverified, and it cannot be verified from this repository.
- I did not check the admin tool's date format behind the claim at `test/fixtures.js:7`. It is also unverifiable here and already marked unverified.
- I did not check any order-placement caller of `redeemCoupon`. None exists in this checkout.
- I did not check any lint, typecheck or format tooling. None is configured in `package.json:5`.
- I did not check `node_modules` or the lockfile. Neither is present, and the project has zero dependencies.
- I did not read `.council/` beyond the standards and constitution supplied in the prompt.