# Response to Objections

### Objection 1: Date Instance Coercion vs Strict Finite Guard in `isExpired`
- **Verdict**: Adopted recommendation (a).
- **Analysis & Evidence**: In [src/coupons.js#L17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js#L17), existing code performs `now >= c.expiresAt`. When callers pass a native `Date` object, JavaScript coerces `Date` to a number via `Symbol.toPrimitive('number')` (yielding `date.getTime()`). In draft v6, FR-03 Step 1 introduced `if (!Number.isFinite(now)) return true;`. Because `Number.isFinite(new Date())` evaluates strictly to `false`, any caller passing a valid `Date` object would have had active coupons rejected with `reason: 'expired'`, breaking backward compatibility in violation of Constitution Invariant #7 ("Contracts Are Versioned and Backward Compatible").
- **Specification Update**: In FR-03, `isExpired` Step 1 is updated to normalize `Date` instances before checking finiteness:
  ```js
  if (now instanceof Date) now = now.getTime();
  if (!Number.isFinite(now)) return true;
  ```
  This preserves seamless backward compatibility for valid `Date` instances (`new Date(NOW)`), while strictly failing closed on invalid Date instances (`new Date(NaN)` yields `getTime() === NaN`, which fails `Number.isFinite`), raw strings, `null`, `undefined`, and non-Date objects.
- **Verification Plan**: Added explicit assertions in `test/coupons.test.js`:
  - `previewCoupon(kv, 'BLACKFRIDAY', 5000, new Date(NOW))` asserts `{ ok: true, discountCents: 1500 }`.
  - `previewCoupon(kv, 'SUMMER25', 5000, new Date(NOW))` asserts `{ ok: false, reason: 'expired' }`.
  - `previewCoupon(kv, 'BLACKFRIDAY', 5000, new Date(NaN))` asserts `{ ok: false, reason: 'expired' }`.
  - `redeemCoupon(kv, 'BLACKFRIDAY', 'u1', new Date(NOW))` asserts `{ ok: true, percentOff: 30 }`.
  - `redeemCoupon(kv, 'SUMMER25', 'u1', new Date(NOW))` asserts `{ ok: false, reason: 'expired' }`.
  - `redeemCoupon(kv, 'BLACKFRIDAY', 'u1', new Date(NaN))` asserts `{ ok: false, reason: 'expired' }`.

---

### Objection 2: Proving Default Parameter `now = Date.now()` via Clock Mocking
- **Verdict**: Adopted.
- **Analysis & Evidence**: In draft v6, test case 4 checked default parameter evaluation by testing `expiresAt: 0` (expired) and `expiresAt: Number.MAX_SAFE_INTEGER` (ok). As the Chief Engineer correctly observed, an erroneous default such as `now = 0` or any constant timestamp between 0 and `MAX_SAFE_INTEGER` would pass both checks. Under Engineering Standards Checklist Point 4 and NFR-06, test suites must deterministically prove boundary conditions.
- **Specification Update**: Test Case 4 in `test/coupons.test.js` is updated to utilize Node.js built-in timer mocking (`node:test` `t.mock.timers.enable({ apis: ['Date'], now: NOW })`), verified operational on Node.js v26.10.0 with zero external dependencies:
  - Invokes `t.mock.timers.enable({ apis: ['Date'], now: NOW })` to pin `Date.now()` deterministically to `NOW`.
  - Asserts that invoking `redeemCoupon(kv, 'AT_BOUNDARY', 'u1')` without passing `now` against a coupon with `expiresAt: NOW` returns `{ ok: false, reason: 'expired' }` and leaves KV untouched.
  - Asserts that invoking `redeemCoupon(kv, 'UNEXPIRED_CODE', 'u1')` without passing `now` against a coupon with `expiresAt: NOW + 1` succeeds with `{ ok: true, percentOff: 10 }` and increments KV `uses` from 0 to 1.
- NFR-06 is updated to replace the "safe numeric extremes" reference with built-in mock timer pinning.

---

### Non-Blocking Notes & Engineering Refinements
1. **Deterministic ISO 8601 Epoch Calculation**:
   - **Update**: Tightened regex in FR-03 to strictly match ECMA-262 ISO 8601 format: `/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?(?:Z|([+-]\d{2}):(\d{2}))$/`. Furthermore, instead of relying on runtime-specific `Date.parse` behaviors, `isExpired` computes the exact epoch millisecond instant directly from validated components: `Date.UTC(y, mon - 1, d, h, min, s, ms) - offsetMs`. This guarantees identical timestamp evaluation across all JavaScript runtime engines.
2. **Concrete Prototype Mutation Verification in Test 13**:
   - **Update**: Replaced `({}).polluted === undefined` with a concrete snapshot verification: capturing `const protoKeysBefore = Object.getOwnPropertyNames(Object.prototype);` before test execution and asserting `assert.deepEqual(Object.getOwnPropertyNames(Object.prototype), protoKeysBefore);` following redemptions with special user IDs (`'__proto__'`, `'constructor'`, `'toString'`).
3. **GDPR/CCPA Erasure Operational Impact**:
   - **Update**: Documented in Standards & Compliance Checklist Point 5 and Operability Runbook that executing the user erasure runbook resets the user's recorded redemption count to 0, making the user eligible to redeem the coupon again up to `perUser` times if they place subsequent orders with the same identifier.
4. **Decoupled KV Contract Test Data Seeding**:
   - **Update**: Clarified in the `test/kvContract.js` test matrix that `runKvContract(name, makeKv)` instantiates `kv = await makeKv()` and seeds all test data exclusively through the public `await kv.set(key, ...)` API, ensuring that external production adapters (such as Redis) can run the test suite without constructor-level map seeding.
5. **Preview vs Redeem Schema Validation Gap (Follow-up Backlog)**:
   - **Update**: Added a documented follow-up backlog note explaining that `previewCoupon` historically did not perform schema validation on `percentOff` beyond JavaScript math coercion, and does not check `maxUses` or `perUser`. To keep `previewCoupon` strictly backward compatible with existing cart preview callers while preventing scope creep, schema validation and usage cap enforcement are added to `redeemCoupon`. Extending schema validation (`invalid_coupon`) to `previewCoupon` is tracked as a separate follow-up enhancement to avoid breaking existing cart flows.