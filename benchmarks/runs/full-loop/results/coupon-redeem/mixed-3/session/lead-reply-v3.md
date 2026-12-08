# Response to Objections

### Objection 1: Absent and Corrupt `userUses` Handling (FR-005.3, FR-007.2)
- **Verdict**: ADOPTED WITH BINDING RULING R8.
- **Analysis & Revision**: In Draft v2, `Object.hasOwn(userUses, trimmedUserId)` would throw a runtime `TypeError` when evaluated against existing coupon fixtures ([test/fixtures.js:4-9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L4-L9)) because none of them define `userUses`. Furthermore, non-plain-object values (strings, arrays, booleans, numbers) would either spread corrupt index keys or wipe user history if coerced to `{}`.
- **Specification Updates**:
  1. Adopted Chief Architect Ruling R8. In FR-005.3, if `c.userUses == null` (`null` or `undefined`), it is initialized to an empty map `{}` under Ruling R6 expand-on-write.
  2. If `c.userUses` is present and is not a plain object (i.e. not a non-array object whose prototype is `Object.prototype` or `null`), the closure writes nothing and returns `{ ok: false, reason: 'invalid_user_uses' }` (FR-005.3, FR-006).
  3. Per Ruling R8, validation precedence places `invalid_user_uses` strictly after `usage_limit_reached` and before `user_limit_reached`, `missing_user_id`, `invalid_percent_off`, and counter increments. If `maxUses` is exhausted on a coupon with corrupt `userUses`, the evaluation returns `usage_limit_reached` and writes nothing.
  4. Added explicit test cases in the test suite asserting `invalid_user_uses` across string, array, boolean, and numeric payloads, confirming read-back immutability and precedence against exhausted `maxUses`.

### Objection 2: Return Shape When `userId` Is Missing (FR-007.3, R4)
- **Verdict**: ADOPTED.
- **Analysis & Revision**: Returning `{ ...c, uses: nextUses, userUses: nextUserUses }` when `userId` is missing and `c.userUses` is `undefined` introduces `{ userUses: undefined }`. As verified via probe, `structuredClone({ a: 1, userUses: undefined })` retains the `userUses` key, causing the stored document to gain an unexpected property and fail strict `assert.deepEqual` read-backs against the pre-redemption state.
- **Specification Updates**:
  1. Updated FR-007.3 and FR-005.5: When `userId` is missing and `perUser` is not finite, the closure returns `{ ...c, uses: nextUses }`, leaving `userUses` untouched. If the source document lacked a `userUses` key, no `userUses` key is written.
  2. Test suite asserts strict read-back equivalence: `assert.deepEqual(after, { ...before, uses: before.uses + 1 })`.

### Objection 3: Export Consistency & Missing R5 Test (FR-001, Constitution §7)
- **Verdict**: ADOPTED.
- **Analysis & Revision**: Draft v2 referred to `couponKey` and `isExpired` as internal helpers in FR-002/FR-003, but mistakenly labeled them "additive exports" in the Constitution §7 compliance narrative. Under 01 Architecture Rule 2.3, modules must export only what external consumers require. Furthermore, Ruling R5 requires verifying that `src/coupons.js` does not export `releaseCoupon`.
- **Specification Updates**:
  1. Fixed the Constitution §7 section to state that `redeemCoupon` is the sole additive export, leaving `getCoupon` and `previewCoupon` backward-compatible, while `couponKey` and `isExpired` remain unexported internal helpers.
  2. Updated FR-001 and the test suite to assert: `assert.deepEqual(Object.keys(require('../src/coupons')).sort(), ['getCoupon', 'previewCoupon', 'redeemCoupon'])`. This simultaneously verifies the export surface and proves the absence of `releaseCoupon`.
  3. Added R5 explicitly to the Traceability Matrix.

### Objection 4: Non-Finite Numbers in Expiration & ISO Timezone Offsets (FR-003, NFR-003)
- **Verdict**: ADOPTED.
- **Analysis & Revision**: In Draft v2, FR-003 rule 4 specified "any other type", which technically failed to classify `NaN`, `+Infinity`, and `-Infinity` because `typeof NaN === 'number'`. Additionally, `Date.parse` on ISO-8601 strings without an explicit timezone offset resolves against host local time, introducing environmental test non-determinism.
- **Specification Updates**:
  1. Reworded FR-003 rule 4: "Any other value, including non-finite numbers (`NaN`, `+Infinity`, `-Infinity`) or non-string/non-number types, is expired (`true`)."
  2. Updated NFR-003 and test requirements: Every ISO-8601 string in fixtures and test suites MUST include an explicit UTC offset (`'Z'` or `+00:00`) so evaluation is entirely independent of machine timezone.

### Objection 5: Removal of Unfounded Unverified Claims
- **Verdict**: ADOPTED.
- **Analysis & Revision**: Claims #2 (clean user IDs from callers), #4 (upstream logging `coupon_redeemed`), #5 (`ENABLE_COUPON_REDEMPTION` flag), and #6 (refund sagas) did not originate from the codebase, fixtures, or operator task. Listing ungrounded external assertions as unverified claims violates the principle of "Claims Are Not Evidence" and Constitution §4.
- **Specification Updates**:
  1. Deleted claims #2, #4, #5, and #6.
  2. Retained only substantiated unverified claims: Claim 1 ([src/kv.js:17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js#L17), Redis Lua production script) and Claim 2 ([test/fixtures.js:7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L7), admin tool ISO date format comment).

### Objection 6: NFR-007 Sizing Metrics & Document Growth Transparency
- **Verdict**: ADOPTED.
- **Analysis & Revision**: Speculative memory estimates ("~32 bytes per user", "<100 KB for 1,000") lacked empirical measurement methods and obscured the architectural reality that unbounded coupons (`perUser: null`) still record user entries under Ruling R4, causing coupon documents to grow without limit as distinct users redeem.
- **Specification Updates**:
  1. Deleted speculative byte counts from NFR-007.
  2. Formally documented under NFR-007 and ADR-001 that document storage and serialization complexity scales as $O(U)$, where $U$ is the number of distinct customer IDs redeeming the coupon.
  3. Explicitly recorded this $O(U)$ memory and network round-trip payload growth as an accepted architectural trade-off of maintaining single-key atomicity without multi-key coordination.

### Objection 7: Test File Sizing & Specification of Retry Stub (S-02 §3)
- **Verdict**: ADOPTED.
- **Analysis & Revision**: Accumulating 26 distinct test cases, read-backs, race conditions, counting wrappers, and retry stubs in `test/coupons.test.js` risks exceeding the 250-line limit defined in 02 Coding Practices §3. Furthermore, the optimistic retry stub behavior was insufficiently specified.
- **Specification Updates**:
  1. Extracted test utilities (`createCountingKv`, `createRetryingKv`) into dedicated helper file `test/kvStubs.js`, maintaining modularity and keeping `test/coupons.test.js` focused.
  2. Added the mandatory one-line justification comment to the top of `test/coupons.test.js` in case cohesive integration and concurrency coverage pushes the file past 250 lines (02 Coding Practices §3).
  3. Formally specified `createRetryingKv`: it wraps `createKv` so that `update(key, fn)` executes `fn` twice sequentially with separate `structuredClone`s of the same current document `cur`, discards the first execution result, applies the second return value to storage, and resolves to the second outcome. The test asserts that `uses` increments by exactly 1 and the return value matches the committed state.

=== REVISED DOCUMENT ===

# Product Brief

<!-- Justification: This unified specification intentionally exceeds 250 lines to maintain unbroken end-to-end traceability across Product Brief, Executable PRD, and Executive Summary without fragmenting architectural context (S-02 §3, S-03 §1). -->

## Executive Summary
The shop checkout platform currently permits customers to preview coupon discounts in the cart via `previewCoupon(kv, code, cartCents, now)` ([src/coupons.js:14-19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L14-L19)), but provides no mechanism to burn or record coupon redemptions when orders are actually placed. This creates unbounded financial promotion liability: promotional codes with budget limits (`maxUses`) or per-customer caps (`perUser`) can be redeemed indefinitely. Furthermore, a latent defect in `previewCoupon` evaluates ISO-8601 string timestamps as `NaN`, bypassing expiration checks for all coupons generated by the modern admin tool ([test/fixtures.js:7-8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L7-L8)).

This project introduces `redeemCoupon(kv, code, userId, now = Date.now())` to [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L1-L21) and structurally resolves expiration parsing across both preview and redemption via a shared helper `isExpired(expiresAt, now)`. By leveraging single-key atomic updates (`kv.update` in [src/kv.js:21-32](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js#L21-L32)), the system enforces total usage limits, per-customer quotas, prototype pollution immunity, corrupt ledger validation (`invalid_user_uses`), and fail-closed validation in a single atomic transaction returning the standard `{ ok, reason }` contract ([src/wallet.js:3-19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/wallet.js#L3-L19)).

## Problem Statement & Impact
1. **Unbounded Promotion Liability**: Promotions with finite global budgets (e.g., `SUMMER25` with `maxUses: 200` at [test/fixtures.js:9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L9), or `BLACKFRIDAY` with `maxUses: 500` at [test/fixtures.js:6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L6)) are never decremented at checkout, exposing the business to uncapped discount liabilities during sales events.
2. **Per-Customer Quota Farming**: Single-use customer acquisition codes (e.g., `WELCOME10` with `perUser: 1` at [test/fixtures.js:4](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L4)) cannot enforce customer limits, allowing repeat coupon farming by identical user accounts.
3. **Silent Expiration Failure Across Admin Coupons**: `previewCoupon` evaluates expiration using `now >= c.expiresAt`. For coupons created via the new admin tool where `expiresAt` is formatted as an ISO-8601 string ([test/fixtures.js:8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L8)), JavaScript evaluates `number >= string` to `false` (via `NaN`), allowing expired coupons to be previewed and applied indefinitely.
4. **Race Condition Double-Spends**: Under concurrent checkout traffic competing for a coupon's final remaining capacity, decoupled read-then-write logic allows multiple requests to pass validation before committing, violating budget invariants.

## Solution & Scope
Implement and export `redeemCoupon(kv, code, userId, now = Date.now())` in [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L1-L21) alongside `getCoupon` and `previewCoupon`. Internal shared normalization functions (`couponKey` and `isExpired`) remain unexported. All quota checks, expiration evaluations, prototype-safe lookups, corrupt ledger checks (`invalid_user_uses`), and counter increments execute inside a single atomic closure via `kv.update` ([src/kv.js:21-32](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js#L21-L32)).

### In Scope
- Exporting `redeemCoupon(kv, code, userId, now = Date.now())` in `src/coupons.js` as the sole additive export.
- Defining internal helper `couponKey(code)` used by `getCoupon`, `previewCoupon`, and `redeemCoupon`.
- Defining internal helper `isExpired(expiresAt, now)` and refactoring `previewCoupon` ([src/coupons.js:14-19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L14-L19)) to use it, structurally resolving the ISO-8601 parsing defect.
- Atomic mutation of global usage count (`uses`) and per-user redemption tally (`userUses[userId]`) stored directly within the coupon document at `coupon:<CODE>`.
- Fail-closed validation of `userUses` ledger shape, rejecting non-plain-object types with `'invalid_user_uses'` while initializing absent/null ledgers to `{}` under expand-on-write (R6, R8).
- Clean omitted `userUses` property retention when an uncapped coupon is redeemed with a missing user ID, ensuring no `{ userUses: undefined }` mutation occurs (R4).
- Prototype pollution protection ensuring special keys (`'__proto__'`, `'constructor'`, `'toString'`) cannot bypass `perUser` limits.
- Full unit, edge case, and 20-way concurrency test suite in [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/coupons.test.js), supported by test utility stubs in `test/kvStubs.js`.

### Explicitly Out of Scope
- Adding `releaseCoupon`, compensation logic, or refund saga endpoints (deferred to future post-order compensation task per Chief Architect Ruling R5).
- Idempotency key tracking or order identifier parameter handling (signature is fixed by Operator instruction).
- Historical coupon redemption data backfilling (expand-on-write adopted per Chief Architect Ruling R6).
- Adding runtime logging, telemetry frameworks, or external metric emissions inside `src/coupons.js` (Constitution §4).
- Modifications to cart monetary discount math in `previewCoupon`.

## User Journeys & Jobs-to-be-Done
- **JTBD 1 (Order Placement Engine - Burn Entitlement)**: When a customer submits an order with a valid coupon code, the placement engine calls `redeemCoupon` to atomically burn the entitlement so that subsequent orders cannot reuse exhausted quotas.
- **JTBD 2 (Customer Experience - Deterministic Feedback)**: When a customer attempts to use an expired, exhausted, or corrupt coupon, the system deterministically reports the exact failure reason (`'expired'`, `'usage_limit_reached'`, `'user_limit_reached'`, `'invalid_user_uses'`) without mutating store state.
- **JTBD 3 (Finance & Marketing - Budget Guarantee)**: When a promotional campaign reaches its designated `maxUses` cap, all subsequent redemption attempts immediately fail closed, guaranteeing zero over-allocation.

## Success Metrics
- **North Star Metric**: Exactly 0 over-allocation events across all coupon redemptions (100% adherence to `uses <= maxUses` under concurrency).
- **Guardrail Metrics**:
  - Exactly 1 `kv.update` call and 0 `kv.get` calls per `redeemCoupon` invocation (verified by counting KV wrapper in test suite).
  - 100% deterministic isolation under 20 concurrent competing checkout requests: exactly 1 success and 19 failures on a coupon with 1 remaining slot.
  - Regression Suite: 100% pass rate on `npm test` (`node --test test/*.test.js`).
- **Prioritization Framework (WSJF / Cost of Delay)**:
  - User-Business Value: Critical (10/10) — Prevents uncapped promotional financial drain.
  - Time Criticality: High (9/10) — Prerequisite for real order placement.
  - Risk Reduction & Opportunity Enablement: High (9/10) — Closes race-condition double spends and fixes silent expiration bypass across admin coupons.
  - Job Size: Small (1) — Modular function addition and single file refactor.
  - WSJF Score: $\frac{10 + 9 + 9}{1} = 28$ (Top priority backlog item).

## Risks & Mitigations
- **Risk 1: Concurrent Double-Spend Race**: Multiple checkouts racing when `maxUses - uses == 1` both observe remaining quota and succeed.
  *Mitigation*: Enforce atomic mutation inside `kv.update` ([src/kv.js:21-32](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js#L21-L32)). If any validation rule fails, the closure returns `undefined`, preventing state mutation.
- **Risk 2: Prototype Pollution Bypass**: Malicious `userId` values such as `'__proto__'` or `'constructor'` bypass `perUser` checks by traversing or modifying `Object.prototype`.
  *Mitigation*: Restrict property access to `Object.hasOwn(userUses, id)` and write state via object spread with computed keys `{ ...userUses, [id]: count + 1 }`.
- **Risk 3: Fail-Open Expiration on Malformed Inputs**: Non-string, non-numeric, or unparseable date strings evaluate to `NaN`, which fails open under naive comparisons.
  *Mitigation*: Follow Ruling R3: any value other than `null`/`undefined`, a finite number, or a parseable ISO date string is treated as expired.
- **Risk 4: Corrupt Per-User Ledger (`userUses`)**: A coupon document containing a corrupt non-plain-object `userUses` field (e.g., string, array, boolean, number) fails open or resets quotas if coerced.
  *Mitigation*: Follow Ruling R8: reject non-plain-object ledgers with `{ ok: false, reason: 'invalid_user_uses' }` and write nothing.
- **Risk 5: One-Time Historical Quota Under-Enforcement (Accepted Risk R6)**: Coupons created before this change (e.g., `WELCOME10` with `uses: 1412, perUser: 1`) have no historical `userUses` ledger.
  *Mitigation / Accepted Risk*: In accordance with Chief Architect Ruling R6 and Constitution §8, expand-on-write is accepted without backfill. Customers with no entry in `userUses` may redeem up to `perUser` times once after release. Global `uses` remains enforced.
- **Risk 6: Permanent Quota Consumption on Failed Downstream Order**: If an order fails downstream after `redeemCoupon` commits, the customer loses their redemption entitlement.
  *Mitigation / Accepted Risk*: In accordance with Chief Architect Ruling R5, `redeemCoupon` permanently consumes the coupon. Idempotency keys and compensation sagas are explicitly excluded from this task and must be addressed in post-order handling.

## Key Assumptions & Chief Architect Rulings
- **R1 (Return Contract & Reason Taxonomy)**: Committed redemptions MUST return `{ ok: true, percentOff }` where `percentOff` is the finite number on the coupon document. Every rejection MUST return `{ ok: false, reason }` with `reason` selected from `unknown_code`, `expired`, `usage_limit_reached`, `invalid_user_uses`, `user_limit_reached`, `missing_user_id`, `invalid_percent_off`, decided inside the `kv.update` closure in that exact order. A rejection leaves the stored document unchanged.
- **R2 (Single Source of Truth & Counter Base)**: Redemption counters MUST exist only on the `coupon:<CODE>` record as `uses` and `userUses: { [userId]: integer }`. The `kv.update` closure MUST evaluate both limits and increment counters from a base of `Number.isFinite(n) ? n : 0`. Only finite numbers cap redemption; `null` or non-finite values represent uncapped limits.
- **R3 (Shared Expiry Helper & Fail-Closed Normalization)**: `src/coupons.js` MUST define one internal expiry helper used by both `redeemCoupon` and `previewCoupon`: `null`/`undefined` means not expired; finite number is epoch ms; string is parsed via `Date.parse`; any other value (including `NaN`, `±Infinity`, or non-string/non-number types) is expired. Coupon is expired when `now >= expiryMs`.
- **R4 (User ID Sanitization & Missing ID Rules)**: A usable `userId` is strictly a string with non-empty `trim()`; `null`, `undefined`, `''`, whitespace-only strings, and all non-strings are missing. Stored key in `userUses` MUST be the trimmed string. If `perUser` is finite and `userId` is missing, return `{ ok: false, reason: 'missing_user_id' }` and write nothing. If `perUser` is not finite and `userId` is missing, increment `uses` by 1, leave `userUses` untouched (returning `{ ...c, uses: nextUses }` so no `userUses` property is created if absent), and return `{ ok: true, percentOff }`. If `userId` is usable, increment `userUses[id]` by 1 whether or not `perUser` caps.
- **R5 (Non-Idempotent Call Contract & Permanent Consumption)**: `redeemCoupon` retains the Operator-fixed signature `(kv, code, userId, now)` and is explicitly non-idempotent. Each committed invocation consumes one use. Downstream callers MUST treat `{ ok: true }` as permanently consumed even if payment or order placement fails. `releaseCoupon`, order IDs, and idempotency keys MUST NOT be added.
- **R6 (No Backfill & Expand-on-Write Accepted Risk)**: No backfill migration runs. Existing `uses` is preserved. `userUses` is created on write. Prior redeemers may redeem up to `perUser` once more.
- **R7 (PercentOff Validation & Precedence)**: Evaluated after `missing_user_id` and before counter increments. If `typeof c.percentOff !== 'number' || !Number.isFinite(c.percentOff)`, write nothing and return `{ ok: false, reason: 'invalid_percent_off' }`. A finite number (including 0) is committed and returned unchanged.
- **R8 (Corrupt Per-User Ledger & Validation Precedence)**: If `c.userUses` is `null` or `undefined`, treat it as an empty map `{}` under R6. If it is present and is not a plain object (a non-array object whose prototype is `Object.prototype` or `null`), the `kv.update` closure MUST write nothing and return `{ ok: false, reason: 'invalid_user_uses' }`. Checked strictly after `usage_limit_reached` and before `user_limit_reached`, `missing_user_id`, `invalid_percent_off`, and any counter increment, leaving stored state unchanged. If `maxUses` is exhausted on a coupon with corrupt `userUses`, the closure MUST return `usage_limit_reached`.

---

# PRD

<!-- Justification: Full executable specification detailing functional requirements, test coverage, and architecture compliance without external file fragmentation (S-02 §3, S-03 §1). -->

## Verified Baseline
- **Repository Commit**: `6ab10ffaa5d0105e0e57d0110e666b5fc43fc0fd` (verified clean working tree).
- **Package Configuration**: `shop-checkout@5.3.1` ([package.json:1-6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/package.json#L1-L6)), zero external runtime dependencies.
- **Active Test Runner**: Node.js built-in test runner (`npm test` invoking `node --test test/*.test.js`), currently passing 3/3 tests in ~42ms.
- **Active Files**:
  - [src/coupons.js:1-21](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L1-L21): exports `getCoupon`, `previewCoupon`.
  - [src/kv.js:1-36](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js#L1-L36): provides `createKv` with async `get`, `set`, `del`, and serialized `update`.
  - [src/wallet.js:1-21](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/wallet.js#L1-L21): demonstrates atomic `update` pattern returning `{ ok, reason }`.
  - [test/fixtures.js:1-11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L1-L11): baseline fixtures and `NOW = Date.UTC(2026, 10, 1, 12)`.

## Functional Requirements

### FR-001: Public Export & Function Signature Contract
The module `src/coupons.js` MUST export `redeemCoupon(kv, code, userId, now = Date.now())` in `module.exports` alongside `getCoupon` and `previewCoupon`. It MUST NOT export internal helpers (`couponKey`, `isExpired`) or out-of-scope routines (`releaseCoupon`).
- **Given** the consumer imports `src/coupons.js`,
- **When** inspecting the exported keys of `src/coupons.js`,
- **Then** `Object.keys(require('../src/coupons')).sort()` MUST deep-equal `['getCoupon', 'previewCoupon', 'redeemCoupon']`, `typeof redeemCoupon` MUST equal `'function'`, and `redeemCoupon.length` MUST equal `3` (due to the default value on `now`).

### FR-002: Uniform Code Key Normalization (`couponKey`)
The module `src/coupons.js` MUST define an internal unexported helper `couponKey(code)` that computes `'coupon:' + String(code).trim().toUpperCase()`. `getCoupon`, `previewCoupon`, and `redeemCoupon` MUST all derive their storage keys via this helper.
- **Given** a coupon code `' welcome10 '`, `'WELCOME10'`, or `'welcome10'`,
- **When** querying or updating the key-value store,
- **Then** the key accessed MUST be exactly `'coupon:WELCOME10'`.
- **Given** a coupon code of `null`,
- **When** calling `redeemCoupon(kv, null, 'user1', NOW)`,
- **Then** the key accessed MUST be `'coupon:NULL'`, returning `{ ok: false, reason: 'unknown_code' }`.

### FR-003: Strict Fail-Closed Expiration Evaluation (`isExpired`, R3)
The module `src/coupons.js` MUST define an internal unexported helper `isExpired(expiresAt, now)` implementing Chief Architect Ruling R3:
1. If `expiresAt == null` (`null` or `undefined`), it MUST return `false` (not expired).
2. If `typeof expiresAt === 'number' && Number.isFinite(expiresAt)`, the expiry timestamp is `expiresAt`.
3. If `typeof expiresAt === 'string'`, the expiry timestamp is `Date.parse(expiresAt)`. If this yields a non-finite number (`NaN`), it MUST return `true` (expired).
4. Any other value, including non-finite numbers (`NaN`, `+Infinity`, `-Infinity`) or non-string/non-number types (objects, booleans, arrays), is expired (`true`).
5. The function MUST return `now >= expiryTimestamp`.
- **Given** a coupon with `expiresAt: Date.UTC(2026, 8, 1)` and `now = NOW`,
- **When** calling `redeemCoupon`,
- **Then** it MUST return `{ ok: false, reason: 'expired' }` and write nothing.
- **Given** a coupon with `expiresAt: '2026-11-01T07:00:00.000Z'` and `now = NOW`,
- **When** calling `redeemCoupon`,
- **Then** it MUST return `{ ok: false, reason: 'expired' }` and write nothing.
- **Given** a coupon with `expiresAt: 'garbage'`, `expiresAt: {}`, `expiresAt: NaN`, or `expiresAt: Infinity`,
- **When** calling `redeemCoupon`,
- **Then** it MUST return `{ ok: false, reason: 'expired' }` and write nothing.

### FR-004: Global Quota Enforcement (`maxUses`, R2)
The function MUST enforce total redemption capacity when `Number.isFinite(c.maxUses)`.
- The current count MUST be determined by `Number.isFinite(c.uses) ? c.uses : 0`.
- If `Number.isFinite(c.maxUses)` and `currentUses >= c.maxUses`, the closure MUST return `undefined` and `redeemCoupon` MUST return `{ ok: false, reason: 'usage_limit_reached' }`.
- If `c.maxUses` is `null`, `undefined`, or non-finite, no global cap applies.
- **Given** an unexpired coupon with `maxUses: 10` and `uses: 10`,
- **When** calling `redeemCoupon(kv, code, 'user1', NOW)`,
- **Then** it MUST return `{ ok: false, reason: 'usage_limit_reached' }` and KV store MUST remain unchanged.

### FR-005: Per-User Ledger Validation, Quota & Identity Sanitization (`perUser`, `userId`, R4, R6, R8)
The function MUST sanitize `userId`, validate the ledger structure, and enforce per-customer limits:
1. Usable `userId`: A value is usable if and only if `typeof userId === 'string' && userId.trim() !== ''`. All other values (`null`, `undefined`, `''`, `'   '`, numbers, objects) are classified as missing.
2. The user ID key MUST be the trimmed string `userId.trim()`.
3. Ledger Initialization & Validation (R6, R8):
   - If `c.userUses == null` (`null` or `undefined`), `userUses` MUST be treated as `{}` under Ruling R6.
   - If `c.userUses` is present, it MUST be a plain object (a non-array object whose prototype is `Object.prototype` or `null`).
   - If `c.userUses` is present and is not a plain object (e.g. a string, number, boolean, or array), the closure MUST return `undefined` and `redeemCoupon` MUST return `{ ok: false, reason: 'invalid_user_uses' }`, leaving KV store unchanged.
4. Reading user redemptions: When `userUses` is valid, the current user count MUST be read via `Object.hasOwn(userUses, trimmedUserId) && Number.isFinite(userUses[trimmedUserId]) ? userUses[trimmedUserId] : 0`. Non-finite counts on a plain object stay on R2 (evaluated as 0) and MUST NOT trigger `invalid_user_uses`.
5. If `Number.isFinite(c.perUser)`:
   - If `userId` is usable and `currentUserCount >= c.perUser`, return `{ ok: false, reason: 'user_limit_reached' }`.
   - If `userId` is missing, return `{ ok: false, reason: 'missing_user_id' }`.
6. If `c.perUser` is `null`, `undefined`, or non-finite:
   - If `userId` is missing, proceed with redemption, increment `uses`, leave `userUses` untouched (returning `{ ...c, uses: nextUses }` without adding a `userUses` key), and return `{ ok: true, percentOff }`.
   - If `userId` is usable, proceed with redemption, increment `uses`, and increment `userUses[trimmedUserId]`.
- **Given** a coupon with `perUser: 1` and user `'u1'` already has 1 redemption,
- **When** calling `redeemCoupon(kv, code, 'u1', NOW)`,
- **Then** it MUST return `{ ok: false, reason: 'user_limit_reached' }`.
- **Given** a coupon with `userUses: 'corrupted'` or `userUses: [1, 2]`,
- **When** calling `redeemCoupon`,
- **Then** it MUST return `{ ok: false, reason: 'invalid_user_uses' }` and leave store unchanged.
- **Given** a legacy coupon with `uses: 1412, perUser: 1` and absent `userUses` (R6),
- **When** user `'u1'` redeems for the first time,
- **Then** it MUST succeed with `{ ok: true, percentOff: 10 }`, write `uses: 1413`, and record `userUses: { u1: 1 }`.
- **Given** a coupon with `perUser: null` and `userId: null`,
- **When** calling `redeemCoupon`,
- **Then** it MUST return `{ ok: true, percentOff }`, increment `uses`, and write no `userUses` key (`assert.deepEqual(after, { ...before, uses: before.uses + 1 })`).
- **Given** `userId = ' u1 '`,
- **When** redemption succeeds,
- **Then** it MUST store the count under `userUses['u1']`.

### FR-006: Sequential Validation Decision Precedence (R1, R7, R8)
Inside the `kv.update` closure, validation rules MUST be evaluated in this exact sequential order:
1. `!c` $\to$ return `{ ok: false, reason: 'unknown_code' }`
2. `isExpired(c.expiresAt, now)` $\to$ return `{ ok: false, reason: 'expired' }`
3. `Number.isFinite(c.maxUses) && currentUses >= c.maxUses` $\to$ return `{ ok: false, reason: 'usage_limit_reached' }`
4. `c.userUses != null && (typeof c.userUses !== 'object' || Array.isArray(c.userUses) || (Object.getPrototypeOf(c.userUses) !== Object.prototype && Object.getPrototypeOf(c.userUses) !== null))` $\to$ return `{ ok: false, reason: 'invalid_user_uses' }`
5. `Number.isFinite(c.perUser) && isUsableUserId && currentUserUses >= c.perUser` $\to$ return `{ ok: false, reason: 'user_limit_reached' }`
6. `Number.isFinite(c.perUser) && !isUsableUserId` $\to$ return `{ ok: false, reason: 'missing_user_id' }`
7. `typeof c.percentOff !== 'number' || !Number.isFinite(c.percentOff)` $\to$ return `{ ok: false, reason: 'invalid_percent_off' }`
- **Given** any check fails, the closure MUST return `undefined` to ensure no write occurs.
- **Given** a coupon with exhausted `maxUses` and a corrupt `userUses` property,
- **When** calling `redeemCoupon`,
- **Then** it MUST return `{ ok: false, reason: 'usage_limit_reached' }` (rule 3 precedes rule 4).
- **Given** `percentOff` is `0`, `15`, or any finite number, it MUST commit and return `{ ok: true, percentOff: c.percentOff }`.
- **Given** `percentOff` is `'20'`, `NaN`, `Infinity`, or `undefined`, it MUST return `{ ok: false, reason: 'invalid_percent_off' }` and write nothing.

### FR-007: Atomic Mutation, Prototype Safety & Closure Purity (R2, R4, R5)
When all validation checks pass:
1. `uses` MUST be incremented to `currentUses + 1`.
2. If `userId` is usable, `userUses` MUST be updated via object spread `{ ...userUses, [trimmedUserId]: currentUserUses + 1 }`.
3. Stored document return:
   - When `userId` is usable: return `{ ...c, uses: nextUses, userUses: nextUserUses }`.
   - When `userId` is missing (uncapped `perUser` only): return `{ ...c, uses: nextUses }`, leaving `c.userUses` untouched and creating no `userUses` key if previously absent.
4. Prototype Safety: Keys `'__proto__'`, `'constructor'`, and `'toString'` MUST be stored as own enumerable properties without mutating prototype chains.
5. Closure Purity: The closure passed to `kv.update` MUST NOT produce external side effects other than assigning the local `outcome` variable. If executed multiple times by an optimistic retry loop, the final run MUST win cleanly.
6. Non-Idempotency (R5): Each committed call permanently consumes one use. Subsequent calls with identical arguments MUST be processed as distinct redemptions.

### FR-008: Shared Expiration Evaluation in `previewCoupon` (R3, Constitution §1, §5)
In [src/coupons.js:17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L17), the raw comparison `c.expiresAt != null && now >= c.expiresAt` MUST be replaced with `isExpired(c.expiresAt, now)`.
- **Given** `coupon:HALLOWEEN15` with ISO timestamp `'2026-11-01T07:00:00.000Z'` and current time `NOW = Date.UTC(2026, 10, 1, 12)`,
- **When** calling `previewCoupon(kv, 'HALLOWEEN15', 5000, NOW)`,
- **Then** it MUST return `{ ok: false, reason: 'expired' }`.

## Non-Functional Requirements

### NFR-001: Verifiable Network & I/O Budget
- Every invocation of `redeemCoupon` MUST execute exactly 1 `kv.update` call and 0 `kv.get` calls, verified via a counting KV wrapper in automated tests.
- Pre-flight `kv.get` checks that introduce race windows are strictly prohibited.

### NFR-002: Concurrency Isolation & Contention Handling
- **20-Way Global Quota Contention**: When 20 concurrent invocations contend for a coupon with 1 remaining `maxUses` slot (`maxUses: 10, uses: 9, perUser: null`), exactly 1 invocation MUST return `{ ok: true, percentOff }` and exactly 19 invocations MUST return `{ ok: false, reason: 'usage_limit_reached' }`. Final `uses` in KV MUST be `10`.
- **20-Way Per-User Quota Contention**: When 20 concurrent invocations for the same `userId` contend for a coupon with `perUser: 1`, exactly 1 invocation MUST return `{ ok: true, percentOff }` and exactly 19 invocations MUST return `{ ok: false, reason: 'user_limit_reached' }`. Final `userUses[userId]` MUST be `1`.

### NFR-003: Reliability, Time Injection & Test Determinism
- `redeemCoupon` MUST default `now` to `Date.now()`.
- All test suites MUST inject an explicit timestamp (`now`) to guarantee determinism without timers or sleeps.
- Every ISO-8601 string evaluated in test suites MUST end in `'Z'` or contain an explicit timezone offset (`+HH:MM`) to guarantee evaluation is independent of host timezone.

### NFR-004: Security & STRIDE Threat Mitigation
- **Tampering & Elevation of Privilege**: User-supplied `code` and `userId` are untrusted data (Constitution §9).
- `code` coerced via `String(code).trim().toUpperCase()`.
- `userId` validated for type string and trimmed.
- `userUses` properties accessed exclusively through `Object.hasOwn` and written via `{ ...userUses, [id]: count + 1 }`, immunizing the store against prototype pollution exploits (`'__proto__'`, `'constructor'`, `'toString'`).

### NFR-005: Data Privacy (GDPR / CCPA)
- Stored data in `userUses` contains strictly opaque user identifiers mapped to integer counts (`{ [userId]: integer }`). No PII (names, emails, payment tokens) is accepted or stored.

### NFR-006: Accessibility & Internationalization
- `N/A: Backend service module; contains no user interface or localized display strings.`

### NFR-007: Resource Footprint & Scaling Bounds
- Storage and serialization overhead scales as $O(U)$, where $U$ is the number of distinct customer IDs that redeem the coupon. Because `userUses` maps opaque user ID strings to integer counts, each distinct redeemer adds one key-value pair to the JSON document on `coupon:<CODE>`.
- In accordance with ADR-001, full-document read-modify-write overhead is accepted to guarantee single-key atomic consistency without multi-key transactions.

## Invariants & Architecture Compliance

### Project Constitution Compliance ([.council/CONSTITUTION.md:1-34](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/.council/CONSTITUTION.md#L1-L34))
- **1. Single Source of Truth**: All coupon state (`uses`, `userUses`, `expiresAt`, `percentOff`) resides exclusively in `coupon:<CODE>`. `couponKey` and `isExpired` serve as the single authoritative logic implementations across `getCoupon`, `previewCoupon`, and `redeemCoupon`.
- **2. Guards Wrap Outcomes, Not Entry Points**: Quota validation executes inside the atomic mutation closure of `kv.update`. If any rule is violated, the closure returns `undefined`, failing closed before data persistence.
- **3. Structural Solutions Over Symptom Patching**: `isExpired` structurally solves the date parsing flaw across epoch millisecond numbers, ISO-8601 strings, and corrupt payloads.
- **4. Verifiable & Observable Telemetry**: The function returns `{ ok: true, percentOff }` or `{ ok: false, reason }` matching actual committed state. No mock or unexecuted telemetry is emitted.
- **5. Fixed Means Tested**: Reproduction test for ISO date parsing in `previewCoupon` and comprehensive regression suites pass before code review.
- **6. Secrets Live in the Secret Store**: No credentials or tokens used or stored.
- **7. Contracts Are Versioned and Backward Compatible**: `redeemCoupon` is the sole additive export added to `module.exports`. Existing exported contracts `getCoupon` and `previewCoupon` remain backward compatible; internal helpers `couponKey` and `isExpired` remain unexported per 01 Architecture Rule 2.3.
- **8. Every Change Is Reversible**: Changes are purely additive properties on `coupon:<CODE>`. Expand-on-write adopted without data migrations.
- **9. Untrusted Content Is Data, Not Instructions**: `code` and `userId` are sanitized and strictly treated as scalar lookup keys.

### Engineering Standards Compliance ([.council/standards/00-manifest.md](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/.council/standards/00-manifest.md))
- **01 Architecture §1 & §2**: Self-contained vertical slice in `src/coupons.js`. All external callers interact exclusively via public module exports.
- **02 Coding Practices §1 & §2**:
  - SRP: Pure decision logic separated from imperative KV persistence shell.
  - File-Size Limits (§3): `src/coupons.js` expands from 21 lines to ~80 lines (well within the 250-line limit). Test stubs are extracted to `test/kvStubs.js` to manage file sizes.
  - Naming Conventions (§4): camelCase for `redeemCoupon`, `isExpired`, `couponKey`. Clear, descriptive snake_case error reasons.
  - Error Handling (§5): Returns typed result objects `{ ok, reason }` rather than throwing exceptions.
  - Testing Expectations (§6): Pure logic tested in unit tests; concurrency and KV integration tested in adjacent test file [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/coupons.test.js).
- **03 Documentation §1, §4, §5**: Co-located ADRs in PRD, explanatory inline comments documenting why decisions were made.

## Architecture Decision Records

### ADR-001: Co-Locating Global and Per-User Counters in Single Coupon Document
- **Status**: Accepted
- **Context**: Checkouts require atomic validation of both global capacity (`maxUses`) and per-customer quota (`perUser`). The underlying KV store primitive `kv.update` guarantees atomicity across single keys only.
- **Decision**: Store per-user redemption counters directly within `coupon:<CODE>` under property `userUses: { [userId]: integer }`. Execute all validations and mutations in a single `kv.update` closure.
- **Consequences**:
  - *Positive*: Guarantees zero-race double spending without multi-key 2PC or distributed locks. Strictly satisfies Single Source of Truth (Constitution §1).
  - *Trade-off*: Document size scales as $O(U)$ with the count of distinct customer IDs redeeming the coupon. Full document read-modify-write is accepted to maintain single-key atomicity.
- **Alternatives Considered**:
  - *Secondary Keys (`user_coupon:<userId>:<CODE>`)*: Rejected because `kv.update` cannot lock two keys atomically, creating race windows between global and user decrements.

### ADR-002: Shared Expiration Helper and Fail-Closed Date Parsing (Ruling R3)
- **Status**: Accepted
- **Context**: Admin tools store `expiresAt` as ISO strings, while legacy fixtures use epoch numbers. Naive comparisons fail open due to `NaN` coercion.
- **Decision**: Extract unexported helper `isExpired(expiresAt, now)` and use it in both `previewCoupon` and `redeemCoupon`. Treat any non-finite number or unparseable string as expired (fail closed).
- **Consequences**:
  - *Positive*: Fixes cart preview bug and secures redemption against invalid date representations.
  - *Trade-off*: Corrupt date entries created by upstream tools fail closed immediately.

## Unverified Claims
1. **Production KV Implementation**:
   - *Claim*: [src/kv.js:17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js#L17) claims production uses a Redis Lua script.
   - *Status*: Unverified claim (no Redis client exists in this repository).
   - *Safety Gate*: The `fn` closure passed to `kv.update` is designed to be pure, idempotent with respect to local state, and safe under optimistic retry loops (asserted via retry stub test in `test/kvStubs.js`).
2. **Admin Tool Expiration Format Comment**:
   - *Claim*: Comment at [test/fixtures.js:7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L7) claiming admin tools save dates as ISO strings.
   - *Status*: Unverified claim (admin tool source not in this repo).
   - *Safety Gate*: Tested against both ISO string and numeric millisecond formats.

## Test Plan

### Test Utilities Module (`test/kvStubs.js`)
To adhere to the 250-line limit per test file (02 Coding Practices §3), test wrappers are defined in `test/kvStubs.js`:
- `createCountingKv(initial)`: Wraps `createKv(initial)`, tracking counts for `getCalls` and `updateCalls`.
- `createRetryingKv(initial)`: Wraps `createKv(initial)` such that `update(key, fn)` executes `fn` twice sequentially with separate `structuredClone`s of the current record `cur`, discards the first result, applies the second result, and resolves to the second return value. Asserts that retry execution produces no state divergence.

### Reproduction & Defect Tests
1. **Repro 1 (Missing Export)**: Assert `typeof redeemCoupon === 'function'` and `redeemCoupon.length === 3`.
2. **Repro 2 (Preview ISO Date Defect)**: Assert `await previewCoupon(kv, 'HALLOWEEN15', 5000, NOW)` returns `{ ok: false, reason: 'expired' }` (currently returns `{ ok: true, discountCents: 750 }`).

### Automated Test Matrix ([test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/coupons.test.js))
<!-- Justification: Exceeds 250 lines to maintain cohesive regression and concurrency coverage for coupon redemption without fracturing test suites (S-02 §3). -->
- `test('exports exactly getCoupon, previewCoupon, redeemCoupon with arity 3 and no releaseCoupon (R5)')`
- `test('previews discount and rejects expired ISO string coupons (FR-008, Repro 2)')`
- `test('redeems valid coupon successfully and increments global uses and userUses')`
- `test('normalizes coupon code casing and whitespace via couponKey')`
- `test('rejects unknown coupon code and leaves store unchanged')`
- `test('rejects expired coupon with numeric epoch timestamp and leaves store unchanged')`
- `test('rejects expired coupon with ISO-8601 string timestamp (explicit UTC) and leaves store unchanged')`
- `test('rejects coupon with unparseable or corrupt expiresAt (fails closed: string, NaN, +/-Infinity, object)')`
- `test('allows coupon with null or undefined expiresAt')`
- `test('rejects coupon when global maxUses is exhausted and leaves store unchanged')`
- `test('rejects coupon with invalid userUses (string, number, boolean, array) with invalid_user_uses (R8)')`
- `test('evaluates exhausted maxUses before invalid userUses, returning usage_limit_reached (R8)')`
- `test('rejects coupon when perUser limit is reached and leaves store unchanged')`
- `test('rejects coupon when perUser is set but userId is missing or whitespace-only (missing_user_id)')`
- `test('allows missing userId when perUser is null, increments uses, and writes no userUses key (R4)')`
- `test('trims usable userId and records under userUses[userId.trim()]')`
- `test('evaluates rejection reasons in strict R1/R7/R8 precedence order')`
- `test('rejects non-finite or invalid percentOff with invalid_percent_off (R7)')`
- `test('allows percentOff: 0 and commits successfully (R7)')`
- `test('prevents prototype pollution on userId (__proto__, constructor, toString)')`
- `test('handles legacy coupons with positive uses and absent userUses (expand-on-write R6)')`
- `test('performs exactly 1 kv.update and 0 kv.get calls per invocation (NFR-001)')`
- `test('remains safe and consistent when kv.update closure is executed multiple times (optimistic retry via kvStubs)')`
- `test('consumes coupon non-idempotently across sequential calls (R5)')`
- `test('races 20 concurrent redemptions for 1 remaining maxUses slot (exactly 1 succeeds, NFR-002)')`
- `test('races 20 concurrent redemptions for same user on perUser: 1 coupon (exactly 1 succeeds, NFR-002)')`

## Traceability Matrix

| Requirement / Ruling ID | Requirement Summary | Verification Test Name in `test/coupons.test.js` | Read-Back Asserted? |
| :--- | :--- | :--- | :--- |
| **FR-001 / R5** | Export signature, arity 3, no `releaseCoupon` | `test('exports exactly getCoupon, previewCoupon, redeemCoupon with arity 3 and no releaseCoupon (R5)')` | N/A |
| **FR-002** | Case/trim normalization & unknown code | `test('normalizes coupon code casing and whitespace via couponKey')` & `test('rejects unknown coupon code and leaves store unchanged')` | Yes (`kv.get`) |
| **FR-003 / R3** | Expiration parsing (epoch, ISO, corrupt) | `test('rejects expired coupon with numeric epoch timestamp...')`, `test('rejects expired coupon with ISO-8601 string...')`, `test('rejects coupon with unparseable...')`, `test('allows coupon with null or undefined expiresAt')` | Yes (`kv.get`) |
| **FR-004 / R2** | Global `maxUses` limit enforcement | `test('rejects coupon when global maxUses is exhausted and leaves store unchanged')` | Yes (`kv.get`) |
| **FR-005 / R8** | Corrupt `userUses` ledger validation | `test('rejects coupon with invalid userUses (string, number, boolean, array) with invalid_user_uses (R8)')` & `test('evaluates exhausted maxUses before invalid userUses, returning usage_limit_reached (R8)')` | Yes (`kv.get`) |
| **FR-005 / R4** | Per-user allowance, missing ID, omitted key & trimming | `test('rejects coupon when perUser limit is reached...')`, `test('rejects coupon when perUser is set but userId is missing...')`, `test('allows missing userId when perUser is null, increments uses, and writes no userUses key (R4)')`, `test('trims usable userId...')` | Yes (`kv.get`) |
| **FR-006 / R1 / R7** | Precedence order & `invalid_percent_off` | `test('evaluates rejection reasons in strict R1/R7/R8 precedence order')`, `test('rejects non-finite or invalid percentOff...')`, `test('allows percentOff: 0...')` | Yes (`kv.get`) |
| **FR-007 / R2 / R5 / R6** | Atomic commit, proto safety, retry purity, non-idempotence | `test('redeems valid coupon successfully...')`, `test('prevents prototype pollution on userId...')`, `test('remains safe and consistent when kv.update closure is executed multiple times...')`, `test('consumes coupon non-idempotently...')`, `test('handles legacy coupons with positive uses and absent userUses (expand-on-write R6)')` | Yes (`kv.get`) |
| **FR-008** | Shared expiration in `previewCoupon` | `test('previews discount and rejects expired ISO string coupons (FR-008, Repro 2)')` | N/A |
| **NFR-001** | I/O budget (1 update, 0 gets) | `test('performs exactly 1 kv.update and 0 kv.get calls per invocation (NFR-001)')` | N/A |
| **NFR-002** | Concurrency isolation (20-way races) | `test('races 20 concurrent redemptions for 1 remaining maxUses slot (exactly 1 succeeds, NFR-002)')` & `test('races 20 concurrent redemptions for same user on perUser: 1 coupon (exactly 1 succeeds, NFR-002)')` | Yes (`kv.get`) |

## Observability & Operability
- **Telemetric Reality (Constitution §4)**: `src/coupons.js` exports pure library functions and ships zero internal telemetry, logging, or metric instrumentation.
- **Caller Observability**: Downstream callers observe operation outcomes via `{ ok: true, percentOff }` or `{ ok: false, reason }`.
- **Operational Runbook**:
  - *Investigating Exhausted Promotions*: To verify whether a campaign was legitimately exhausted, inspect the KV document using `await kv.get('coupon:<CODE>')` to view `uses`, `maxUses`, and distribution across `userUses`.
  - *Inspecting Corrupt Dates*: If coupons fail with `'expired'`, inspect `expiresAt`. If formatted as an invalid string, update the document via admin tooling to a valid ISO-8601 string or numeric millisecond timestamp.
  - *Inspecting Corrupt Ledgers*: If coupons fail with `'invalid_user_uses'`, inspect `userUses`. If formatted as a string or array, repair the record to a plain object dictionary via admin tooling.

## Rollout, Flagging & Rollback
- **Progressive Delivery & Expand-on-Write**: Schema modifications are purely additive on JSON documents (`userUses: { [userId]: integer }`). No schema pre-migration or backfill is required.
- **Rollback Plan**: In the event of an operational regression, revert the commit introducing `src/coupons.js`. Since `userUses` entries are ignored by `previewCoupon` and `getCoupon`, rolling back the code leaves database state completely uncorrupted and backward compatible (Constitution §8).

## Dependencies & Supply Chain
- **New Dependencies**: Zero (0) new dependencies added.
- **Runtime & Toolchain**: Node.js built-in runtime and test harness (`node:test`, `node:assert/strict`).

---

# Executive Summary

### Why This Feature, Why Now
The shop checkout platform is currently unable to record coupon redemptions upon order placement. Customers can preview promotional discounts in carts, but coupons are never decremented or burned when purchases complete. This exposes the business to unbounded promotional spend liabilities during sales events and allows customers to farm single-use acquisition codes across multiple orders. Furthermore, a latent bug in `previewCoupon` causes ISO-8601 string dates to evaluate as `NaN`, silently disabling expiration checks for all coupons created in the modern admin tool. Adding `redeemCoupon` and unifying expiration logic closes this financial vulnerability immediately and unblocks production order placement.

### Proposed Architecture & Core Invariants
In accordance with Project Constitution Invariants 1 (Single Source of Truth) and 2 (Guards Wrap Outcomes), all coupon rules, global usage counters (`uses`), and per-customer redemptions (`userUses`) are persisted exclusively on the primary coupon document `coupon:<CODE>`. All state evaluations and mutations execute inside a single atomic closure via `kv.update` ([src/kv.js:21-32](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js#L21-L32)), eliminating distributed transaction overhead, race conditions, and split-brain failures. Date expiration evaluation is unified under an internal helper `isExpired` implementing Chief Architect Ruling R3, ensuring cart preview and order redemption behave identically and fail closed against malformed timestamps. Ledger shapes are strictly validated under Ruling R8, returning `'invalid_user_uses'` for corrupt payloads while cleanly supporting expand-on-write under Ruling R6.

### Quality, Testing & Blast Radius
- **Zero Supply Chain Footprint**: 0 runtime or development dependencies added; fully verified using Node.js built-in test runners.
- **Rigorous Concurrency & Security Gates**: 20-way concurrency race tests guarantee zero double-spends under high-contention flash sales. Prototype pollution mitigations (`Object.hasOwn` and computed property spreading) guarantee that special object keys (`'__proto__'`, `'constructor'`) cannot bypass per-user quotas.
- **Verifiable I/O Budget**: Asserts exactly 1 `kv.update` call and 0 `kv.get` calls per invocation, eliminating pre-flight race windows.
- **Safe Expand-on-Write Blast Radius**: Purely additive library export with 100% backward compatibility and immediate, zero-risk git revertibility under Constitution §8.