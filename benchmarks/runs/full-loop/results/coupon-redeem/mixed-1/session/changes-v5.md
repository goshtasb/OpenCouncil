# Response to Objections

### 1. Caller Non-Finite Clock / Tampering Protection (`now = null`, `'string'`, `NaN`)
- **Verdict**: ADOPTED.
- **Evidence & Action**: The Chief Engineer's empirical evaluation is exact: in JavaScript, `null >= 1793534400000` evaluates to `false`, `'2026-12-01' >= 1793534400000` evaluates to `false`, and `NaN >= 1793534400000` evaluates to `false`. Without explicit validation of `now`, passing a non-finite or non-numeric timestamp bypasses expiration comparisons and fails open. Per Project Constitution Invariant #2 ("Guards Wrap Outcomes, Not Entry Points ... Any degraded or fallback path must fail closed safely rather than bypassing invariant checks") and Invariant #3 ("Structural Solutions Over Symptom Patching"), `isExpired(expiresAt, now)` MUST validate `now` before evaluating any coupon properties:
  ```js
  if (!Number.isFinite(now)) return true;
  ```
  Placing this check as Step 1 guarantees that any invalid caller clock (including `null`, strings, `NaN`, objects, or `undefined` passed explicitly) causes `isExpired` to evaluate to `true`, failing closed immediately with `{ ok: false, reason: 'expired' }` and leaving KV untouched across both `previewCoupon` and `redeemCoupon`, even for coupons where `expiresAt: null`.
- **Draft Updates**:
  - Updated **Problem Statement & Impact** (Item 3) and **Risks & Mitigations** (Risk 4) to detail non-finite caller timestamp vulnerabilities.
  - Updated **FR-03** to establish Step 1: `if (!Number.isFinite(now)) return true`.
  - Updated **FR-04** (Step 2) to document that non-finite `now` values trigger expiration failure prior to coupon schema checks.
  - Added explicit test cases to **Test Case 2** (`previewCoupon`) and **Test Case 6** (`redeemCoupon`) verifying that `now = null`, `now = '2026-12-01'`, and `now = NaN` on `BLACKFRIDAY` fail closed with `{ ok: false, reason: 'expired' }` and leave KV state strictly unmodified.

### 2. Contract Runner Isolation & External Reuse (`test/kvContract.js`)
- **Verdict**: ADOPTED.
- **Evidence & Action**: The Chief Engineer's architectural finding under Standard 02 Coding Practices §1.1 (Single Responsibility) and the verification gate for Unverified Claims 1 & 2 is compelling. Exporting `runKvContract` from `test/kv.test.js` forces external consumers (e.g. the production Redis adapter repository) to load `../src/kv` (which does not exist in that repository) and implicitly registers the local in-memory suite as a side effect.
- **Draft Updates**:
  - Isolated the reusable contract suite into `test/kvContract.js`, which imports exclusively `node:test` and `node:assert/strict` and exports `runKvContract(name, makeKv)`.
  - Because `package.json#L5` specifies `"test": "node --test test/*.test.js"`, the file `test/kvContract.js` will not be executed directly by the Node test runner glob, avoiding duplicate or unconfigured executions.
  - Configured `test/kv.test.js` to import `createKv` from `../src/kv` and `runKvContract` from `./kvContract`, executing `runKvContract('in-memory createKv', () => createKv())`.
  - Updated **Solution & Scope**, **NFR-05**, **Test Matrix**, **Traceability Matrix**, and **Unverified Claims 1 & 2** verification gates to reflect this modular decoupling.

### 3. Verification Alignment for Absent Schema Properties (`delete coupon.percentOff`, `delete coupon.perUser`)
- **Verdict**: ADOPTED.
- **Evidence & Action**: The Chief Engineer's citation of Constitution Invariant #4 ("Verifiable & Observable Telemetry") and Invariant #5 ("Fixed Means Tested") is correct: Draft v4's response claimed test coverage for missing `percentOff`, yet Test Case 7 omitted tests verifying that an absent `percentOff` or absent `perUser` property fails closed with `invalid_coupon`. Because FR-04.3 specifies that `maxUses` and `perUser` MUST be strictly `null` or safe non-negative integers (absent/`undefined` fails closed), omitting `delete coupon.perUser` creates a latent regression risk where a loose `perUser != null` check would treat an omitted property as "no limit" and fail open.
- **Draft Updates**:
  - Expanded **Test Case 7** in `test/coupons.test.js` to explicitly test `delete coupon.percentOff` and `delete coupon.perUser`, asserting `{ ok: false, reason: 'invalid_coupon' }` and verifying that KV state remains identical to the pre-call snapshot via `assert.deepEqual`.
  - Harmonized **FR-04** and the **Traceability Matrix** to explicitly cite these two missing-property test gates.

### Response to Non-Blocking Note on Test Suite Line Budgets
- **Acknowledged & Formalized**: Under Standard 02 Coding Practices §3, 250 lines is a review trigger and proxy for cohesion, not an arbitrary execution ceiling. In **NFR-05** and the **Test Plan**, we project `test/coupons.test.js` at ~230 lines; if test implementation expands beyond 250 lines, the team is explicitly authorized to split along the natural behavioral boundary into `test/couponsRedeem.test.js` (redemption mechanics, limits, concurrency) and `test/couponsExpiry.test.js` (preview and redemption date normalization, timezone, and clock validation) rather than compressing assertions.