# Response to Objections

### Objection 1: Legacy Coupon `TypeError` on Missing `userUses` and Fail-Open Corrupt Record Handling
- **Verdict**: Adopted in full.
- **Evidence & Analysis**: In Draft v2, FR-06.2 specified reading user counts via `Object.hasOwn(c.userUses, userId)` before verifying whether `c.userUses` is defined. On existing fixtures lacking `userUses` (e.g. `WELCOME10` in [test/fixtures.js#L4](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js#L4)), `Object.hasOwn(undefined, 'u1')` throws `TypeError: Cannot convert undefined or null to object`. In [src/kv.js#L26](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L26), an unhandled exception rejects the `kv.update` promise, crashing the call rather than returning `{ ok, reason }` per the codebase contract ([src/wallet.js#L3](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/wallet.js#L3)). Furthermore, Draft v2's FR-07.2 quietly replaced corrupt `userUses` data (such as a string or array) with `{}`, erasing prior usage tallies and failing open, violating Constitution Invariant #2 ("Guards Wrap Outcomes, Not Entry Points").
- **Specification Changes**:
  1. Updated FR-06 with a strict defensive pre-read validation:
     - If `c.userUses == null`, treat it as `{}` for counting purposes.
     - If `c.userUses` is a non-null, non-array plain object (`typeof c.userUses === 'object' && !Array.isArray(c.userUses)`), use it.
     - Otherwise (if `c.userUses` is any other type, such as a string, number, or array), reject the update with `{ ok: false, reason: 'invalid_coupon' }` and leave the KV record unmodified.
  2. Applied this identical validation rule to FR-07.2 during state mutation: corrupt `userUses` fails closed with `{ ok: false, reason: 'invalid_coupon' }` instead of quietly re-initializing to `{}`.
  3. Added explicit regression tests in `test/coupons.test.js` validating that legacy coupons without `userUses` redeem cleanly on first invocation, and that coupons with corrupt `userUses` structures return `invalid_coupon` with zero state mutations.

### Objection 2: Prototype Setter Trap on `userId === '__proto__'`
- **Verdict**: Adopted in full.
- **Evidence & Analysis**: Direct assignment via property access `c.userUses[userId] = count` when `userId === '__proto__'` invokes `Object.prototype.__proto__`'s setter. Because the setter only accepts an object or `null`, passing a numeric primitive is silently ignored, leaving `Object.hasOwn(c.userUses, '__proto__') === false` and `c.userUses.__proto__` pointing to `Object.prototype`. Consequently, subsequent redemptions for `'__proto__'` read count 0 and succeed indefinitely. Empirical testing confirms that defining the property via `Object.defineProperty(c.userUses, userId, { value: nextCount, enumerable: true, writable: true, configurable: true })` creates an own property on the dictionary that correctly stores the numeric tally, evaluates `Object.hasOwn(c.userUses, '__proto__')` to `true`, and survives `structuredClone` cleanly.
- **Specification Changes**:
  1. Updated FR-07.2 to mandate that all per-user usage tallies are written using `Object.defineProperty(c.userUses, userId, { value: nextCount, enumerable: true, writable: true, configurable: true })` (or an own-property assignment that bypasses prototype setters).
  2. Updated Test #8 to verify not only that repeat redemptions of `'__proto__'` return `{ ok: false, reason: 'per_user_limit_reached' }`, but also that `Object.hasOwn(stored.userUses, '__proto__') === true` with stored value `1`.

### Objection 3: Type Confusion and Fails-Open Counter Evaluation
- **Verdict**: Adopted in full.
- **Evidence & Analysis**: While Draft v2 validated `expiresAt` defensively against malformed types, it assumed `uses`, `maxUses`, and `perUser` were valid numbers. If the admin tool or an external writer serializes a counter as a string (e.g. `uses: '41'`), JavaScript evaluates `(c.uses || 0) + 1` to `'411'`. Furthermore, relational comparisons against non-numeric or non-finite values (such as `'abc' >= 500` or `NaN >= 500`) evaluate to `false`, allowing corrupt records to bypass global and per-user caps entirely and fail open. Constitution Invariant #3 ("Structural Solutions Over Symptom Patching") requires addressing the whole class of type-confusion defects across all schema fields.
- **Specification Changes**:
  1. Added a formal schema counter validation step to FR-04 at precedence level 3 (immediately after `expired` and before `max_uses_reached`):
     - `c.uses` MUST be `null` or `undefined` (treated as `0`), or a non-negative safe integer (`Number.isSafeInteger(c.uses) && c.uses >= 0`).
     - `c.maxUses` MUST be `null` or a non-negative safe integer (`Number.isSafeInteger(c.maxUses) && c.maxUses >= 0`).
     - `c.perUser` MUST be `null` or a non-negative safe integer (`Number.isSafeInteger(c.perUser) && c.perUser >= 0`).
     - If any counter fails this validation, `redeemCoupon` MUST abort mutation, leave the KV record untouched, and return `{ ok: false, reason: 'invalid_coupon' }`.
  2. Formally codified `'invalid_coupon'` into the FR-04 precedence hierarchy and Assumption 2.
  3. Added dedicated unit test cases in `test/coupons.test.js` validating that coupons with malformed counters (such as `uses: '41'`, `maxUses: 'abc'`, or `perUser: -1`) return `{ ok: false, reason: 'invalid_coupon' }` and leave KV records unmodified.

### Objection 4: Non-Deterministic Expiration on Timezone-Less ISO Date Strings
- **Verdict**: Adopted in full.
- **Evidence & Analysis**: JavaScript's `Date.parse('2026-11-01T07:00:00')` (lacking an explicit UTC `Z` or `±hh:mm` offset) interprets the timestamp as local server time. In the local sandbox timezone (`America/Los_Angeles`), this evaluates to `1793545200000`, whereas in UTC it evaluates to `1793516400000` (an 8-hour divergence). Consequently, expiration guards would execute non-deterministically depending on the host's runtime environment, violating NFR-06 and S-02 §2.
- **Specification Changes**:
  1. Updated FR-03.3 to require that string timestamps strictly match an ISO 8601 pattern containing an explicit UTC designator `Z` or an explicit timezone offset `±hh:mm` (e.g. `/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/`).
  2. Any string date lacking an explicit timezone offset or containing malformed syntax fails closed safely by evaluating `isExpired` to `true` (triggering `{ ok: false, reason: 'expired' }`).
  3. Added test cases in `test/coupons.test.js` verifying that timezone-less ISO date strings fail closed with `{ ok: false, reason: 'expired' }` across both `previewCoupon` and `redeemCoupon`.

### Objection 5: Test Coverage, State Mutation Invariants, and Problem Statement Precision
- **Verdict**: Adopted in full.
- **Evidence & Analysis**:
  - *(a) Test #8 isolation*: The coupon fixture in Test #8 previously omitted `maxUses`, risking mask-out by global limits.
  - *(b) Negative test coverage*: Missing tests for corrupt `userUses` structures, non-integer user counts, and malformed counter fields.
  - *(c) Post-rejection state verification*: Invariant requirements stating "zero state mutations" were asserting only the returned `{ ok, reason }` payload without checking the persisted KV record.
  - *(d) Security fail-closed taxonomy*: NFR-02 omitted `'invalid_coupon'` from its list of fail-closed security outcomes.
  - *(e) Problem statement accuracy*: Problem Statement 2 claimed that caps cannot be enforced under concurrent traffic; in reality, at baseline checkout has no redemption path whatsoever, so caps cannot be enforced under any traffic (sequential or concurrent).
- **Specification Changes**:
  1. Updated Test #8 to explicitly configure `maxUses: null` (or ≥ 3) to ensure per-user checks are cleanly isolated from global cap checks.
  2. Added test cases covering `invalid_coupon` for corrupt `userUses` structures (e.g. string/array), non-integer user counts (`userUses: { u1: 'x' }`), and malformed counters (`uses: '41'`, `maxUses: 'abc'`).
  3. Updated every rejection test case in the test plan to explicitly assert zero state mutations by comparing the post-call KV coupon record against its pre-call snapshot via `assert.deepEqual(await kv.get(key), originalRecord)`.
  4. Updated NFR-02 to explicitly include `invalid_coupon` alongside `expired` and `user_required`.
  5. Refined Problem Statement 2 to state factually that because checkout provides no redemption mechanism at baseline, promotional caps cannot be enforced under any order traffic (sequential or concurrent).