# Response to Objections

### Objection 1 (Test counts in pass criteria & Repro 1 red-run baseline state)
**Adopted in full per Chief Architect Ruling 1 (STANDS).**

1. **Reconciliation of Test Counts with Active Runner (`npm test`)**:
   - `package.json:5` configures `npm test` as `node --test test/*.test.js`, executing both `test/coupons.test.js` and `test/wallet.test.js` (which contains 1 baseline concurrency test, [test/wallet.test.js:7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/wallet.test.js#L7)).
   - **Commit 1 Pass Criteria**: Corrected from the inaccurate "5/5" to **6 pass, 0 fail** under `npm test` (5 tests in `test/coupons.test.js` + 1 test in `test/wallet.test.js`).
     - The 5 tests in `test/coupons.test.js` are:
       1. `test('previews a discount')` (existing baseline)
       2. `test('rejects unknown and expired codes')` (existing baseline)
       3. `test('previews discount and rejects expired ISO string coupons (FR-008, Repro 2)')`
       4. `test('rejects non-finite now with TypeError before any I/O in previewCoupon (FR-009, R9, Repro 3)')` (which asserts 0 `kv.get` calls via `createCountingKv`)
       5. `test('allows omitted or undefined now in previewCoupon using Date.now() default (FR-009, R9)')`
   - **Commit 2 Pass Criteria**: Corrected from the inaccurate "all 30 tests" to **33 pass, 0 fail** under `npm test` (32 tests in `test/coupons.test.js` [5 from Commit 1 + 27 new tests] + 1 test in `test/wallet.test.js`).
   - All references across the Executive Summary, Success Metrics, Test Plan reproduction protocol, Rollout, and Architecture Compliance sections have been updated to these exact counts.

2. **Unification of Repro 1 Red-Run State**:
   - Resolved the ambiguity between baseline commit `6ab10ff` and the Commit 1 working tree.
   - Per Ruling 1 and Constitution §5 (Fixed Means Tested), Repro 1 MUST be executed red against the **Commit 1 tree immediately before modifying `src/coupons.js` in Commit 2**. This guarantees the only valid pre-image for which §5's fail-then-pass proof of Commit 2 holds, logging the failing `typeof redeemCoupon === 'undefined'` assertion before applying Commit 2's implementation.