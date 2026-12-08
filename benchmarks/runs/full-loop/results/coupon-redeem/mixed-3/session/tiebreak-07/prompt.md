# Council Tie-Break — Session 20261117041926-coupon-redeem, Round 7

## Task
Checkout needs to actually use coupons up, not just preview them. Add `redeemCoupon(kv, code, userId, now)` to `src/coupons.js`. It's called when the order is placed, and it should respect the coupon's usage limits.


## Current Draft
# Product Brief

<!-- Justification: This unified specification intentionally exceeds 250 lines to maintain unbroken end-to-end traceability across Product Brief, Executable PRD, and Executive Summary without fragmenting architectural context (S-02 §3, S-03 §1). -->

## Executive Summary
The shop checkout platform currently permits customers to preview coupon discounts in the cart via `previewCoupon(kv, code, cartCents, now)` ([src/coupons.js:14-19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L14-L19)), but provides no mechanism to burn or record coupon redemptions when orders are actually placed. This creates unbounded financial promotion liability: promotional codes with budget limits (`maxUses`) or per-customer caps (`perUser`) can be redeemed indefinitely. Furthermore, a latent defect in `previewCoupon` evaluates ISO-8601 string timestamps as `NaN`, bypassing expiration checks for coupons whose `expiresAt` is formatted as an ISO string (e.g. fixture `HALLOWEEN15`, [test/fixtures.js:8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L8)). In addition, passing a non-finite caller clock (`now = null` or `NaN`) skips default argument initialization and causes expiration checks to fail open.

This project introduces `redeemCoupon(kv, code, userId, now = Date.now())` to [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L1-L21), structurally resolves expiration parsing across both preview and redemption via a shared helper `isExpired(expiresAt, now)`, enforces strict fail-closed caller clock validation (`TypeError` on non-finite `now` per Ruling R9), and maintains the schema declaration comment across staged commits. By leveraging single-key atomic updates (`kv.update` in [src/kv.js:21-32](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js#L21-L32)), the system enforces total usage limits, per-customer quotas, prototype pollution immunity, corrupt ledger validation (`invalid_user_uses`), and fail-closed validation in a single atomic transaction returning the standard `{ ok, reason }` contract ([src/wallet.js:3-19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/wallet.js#L3-L19)).

Rollout is delivered via two separate commits:
- **Commit 1**: Fixes `previewCoupon` date normalization, validates caller clock with counting KV stubs in `test/kvStubs.js`, updates schema documentation, adds `docs/adrs/ADR-001-shared-expiry-helper.md` and `docs/adrs/ADR-002-staged-delivery.md`, and adds Repro 2, Repro 3, and the preview clock tests to `test/coupons.test.js`, passing `npm test` completely independently.
- **Commit 2**: Introduces `redeemCoupon`, updates schema documentation, adds `docs/adrs/ADR-003-coupon-counters-on-document.md`, and supplies Repro 1 (verified red prior to editing `src/coupons.js`), the redeem clock test, and the full redemption test matrix.

Rollback is staged so that callers cease calling `redeemCoupon` before Commit 2's code is reverted, preserving the date parsing fix and preventing downstream runtime exceptions. Rollback reverts only Commit 2's `src/` and `test/` changes, preserving `ADR-003-coupon-counters-on-document.md` in `docs/adrs/` and adding a superseding ADR per 03 Documentation §4.

## Problem Statement & Impact
1. **Unbounded Promotion Liability**: Promotions with finite global budgets (e.g., `SUMMER25` with `maxUses: 200` at [test/fixtures.js:9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L9), or `BLACKFRIDAY` with `maxUses: 500` at [test/fixtures.js:6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L6)) are never decremented at checkout, exposing the business to uncapped discount liabilities during sales events.
2. **Per-Customer Quota Farming**: Single-use customer acquisition codes (e.g., `WELCOME10` with `perUser: 1` at [test/fixtures.js:4](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L4)) cannot enforce customer limits, allowing repeat coupon farming by identical user accounts.
3. **Silent Expiration Failure Across ISO String Coupons**: `previewCoupon` evaluates expiration using `now >= c.expiresAt`. For coupons whose `expiresAt` is formatted as an ISO-8601 string (e.g. fixture `HALLOWEEN15`, [test/fixtures.js:8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L8)), JavaScript evaluates `number >= string` to `false` (via `NaN`), allowing expired coupons to be previewed.
4. **Fail-Open Expiration on Non-Finite Caller Clock (`now`)**: When callers supply `now = null` or `NaN`, JavaScript parameter defaults do not trigger, and `now >= expiresAt` evaluates to `false`, allowing expired coupons to bypass expiration checks.
5. **Race Condition Double-Spends**: Under concurrent checkout traffic competing for a coupon's final remaining capacity, decoupled read-then-write logic allows multiple requests to pass validation before committing, violating budget invariants.

## Solution & Scope
Implement and export `redeemCoupon(kv, code, userId, now = Date.now())` in [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L1-L21) alongside `getCoupon` and `previewCoupon`. Internal shared normalization functions (`couponKey` and `isExpired`) remain unexported. All quota checks, expiration evaluations, prototype-safe lookups, corrupt ledger checks (`invalid_user_uses`), and counter increments execute inside a single atomic closure via `kv.update` ([src/kv.js:21-32](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js#L21-L32)). Both `previewCoupon` and `redeemCoupon` strictly validate that `now` is a finite number before executing any I/O, throwing a `TypeError` otherwise (Ruling R9).

### In Scope
- Staged delivery across two conventional commits:
  1. `fix(coupons): normalize expiration evaluation and validate caller clock in previewCoupon` (adds `test/kvStubs.js`, `ADR-001-shared-expiry-helper.md`, `ADR-002-staged-delivery.md`, Repro 2, Repro 3, and preview clock test)
  2. `feat(coupons): add atomic redeemCoupon with quota, identity, and ledger validation` (adds `ADR-003-coupon-counters-on-document.md`, Repro 1, redeem clock test, and full redemption test matrix)
- Exporting `redeemCoupon(kv, code, userId, now = Date.now())` in `src/coupons.js` as the sole additive export.
- Defining internal helper `couponKey(code)` used by `getCoupon`, `previewCoupon`, and `redeemCoupon`.
- Defining internal helper `isExpired(expiresAt, now)` and refactoring `previewCoupon` ([src/coupons.js:14-19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L14-L19)) to use it, structurally resolving the ISO-8601 parsing defect.
- Validating `now` before I/O in both `previewCoupon` and `redeemCoupon`: rejecting non-finite values (`null`, `NaN`, `±Infinity`, string, boolean, object) with a `TypeError` containing `'now'` (R9).
- Introducing test utility stubs in `test/kvStubs.js` during Commit 1 so that caller clock validation and 0-I/O tests execute and pass independently in Commit 1.
- Maintaining the schema declaration comment at `src/coupons.js:3-7` across Commit 1 and Commit 2 (Constitution §1, 03 Documentation §6).
- Creating sequentially numbered physical ADR files in `docs/adrs/` adhering to 03 Documentation §4 (`ADR-001` and `ADR-002` in Commit 1; `ADR-003` in Commit 2).
- Atomic mutation of global usage count (`uses`) and per-user redemption tally (`userUses[userId]`) stored directly within the coupon document at `coupon:<CODE>`.
- Fail-closed validation of `userUses` ledger shape, rejecting non-plain-object types with `'invalid_user_uses'` while initializing absent/null ledgers to `{}` under expand-on-write (R6, R8).
- Clean omitted `userUses` property retention when an uncapped coupon is redeemed with a missing user ID, ensuring no `{ userUses: undefined }` mutation occurs (R4).
- Prototype pollution protection ensuring special keys (`'__proto__'`, `'constructor'`, `'toString'`) cannot bypass `perUser` limits.
- Full unit, edge case, and 20-way concurrency test suite in [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/coupons.test.js), partitioned cleanly between Commit 1 and Commit 2.

### Explicitly Out of Scope
- Adding `releaseCoupon`, compensation logic, or refund saga endpoints (deferred to future post-order compensation task per Chief Architect Ruling R5).
- Idempotency key tracking or order identifier parameter handling (signature is fixed by Operator instruction).
- Historical coupon redemption data backfilling (expand-on-write adopted per Chief Architect Ruling R6).
- Adding runtime logging, telemetry frameworks, or external metric emissions inside `src/coupons.js` (Constitution §4).
- Delivering production Redis key-scanning audit scripts or claiming production measurement outside the repository's single-key KV interface (Constitution §4, Ruling 3).
- Modifications to cart monetary discount math in `previewCoupon`.

## User Journeys & Jobs-to-be-Done
- **JTBD 1 (Order Placement Engine - Burn Entitlement)**: When a customer submits an order with a valid coupon code, the placement engine calls `redeemCoupon` to atomically burn the entitlement so that subsequent orders cannot reuse exhausted quotas.
- **JTBD 2 (Customer Experience - Deterministic Feedback)**: When a customer attempts to use an expired, exhausted, or corrupt coupon, the system deterministically reports the exact failure reason (`'expired'`, `'usage_limit_reached'`, `'user_limit_reached'`, `'invalid_user_uses'`, `'missing_user_id'`, `'invalid_percent_off'`) without mutating store state.
- **JTBD 3 (Finance & Marketing - Budget Guarantee)**: When a promotional campaign reaches its designated `maxUses` cap, all subsequent redemption attempts immediately fail closed, guaranteeing zero over-allocation.
- **JTBD 4 (Developer & Systems Reliability - Defensive Clock Contracts)**: When a caller passes an invalid clock argument (`null`, `NaN`, string) to preview or redeem, the system immediately rejects with a programmer error (`TypeError`) before performing I/O, preventing corrupted or bypassed expiration checks.

## Success Metrics
- **North Star Metric**: Exactly 0 over-allocation events across all coupon redemptions (`uses <= maxUses` when finite), verified and measured strictly within this repository by the NFR-002 20-way concurrency race test suite (`kv.get` read-backs). No measurement claim is made on out-of-repo production key scans (Constitution §4, Ruling 3).
- **Guardrail Metrics**:
  - Exactly 1 `kv.update` call and 0 `kv.get` calls per successful `redeemCoupon` invocation (verified in Commit 2).
  - Exactly 0 `kv.get` calls when `now` is non-finite in `previewCoupon` (asserted in Commit 1), and exactly 0 `kv.get` and 0 `kv.update` calls when `now` is non-finite in `redeemCoupon` (asserted in Commit 2), verified via `createCountingKv` from `test/kvStubs.js`.
  - 100% deterministic isolation under 20 concurrent competing checkout requests: exactly 1 success and 19 failures on a coupon with 1 remaining slot.
  - Regression Suite: 100% pass rate on `npm test` (`node --test test/*.test.js`) across both Commit 1 (5/5 tests passing: 2 existing + Repro 2 + Repro 3 + preview clock 0-I/O test) and Commit 2 (all 30 tests passing) independently.
- **Prioritization Framework (WSJF / Cost of Delay)**:
  - User-Business Value: Critical (10/10) — Prevents uncapped promotional financial drain.
  - Time Criticality: High (9/10) — Prerequisite for real order placement.
  - Risk Reduction & Opportunity Enablement: High (9/10) — Closes race-condition double spends, fixes silent expiration bypass across ISO string coupons, and eliminates fail-open clock bypasses.
  - Job Size: Small (1) — Modular function addition and single file refactor.
  - WSJF Score: $\frac{10 + 9 + 9}{1} = 28$ (Top priority backlog item).

## Risks & Mitigations
- **Risk 1: Concurrent Double-Spend Race**: Multiple checkouts racing when `maxUses - uses == 1` both observe remaining quota and succeed.
  *Mitigation*: Enforce atomic mutation inside `kv.update` ([src/kv.js:21-32](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js#L21-L32)). If any validation rule fails, the closure returns `undefined`, preventing state mutation.
- **Risk 2: Prototype Pollution Bypass**: Malicious `userId` values such as `'__proto__'` or `'constructor'` bypass `perUser` checks by traversing or modifying `Object.prototype`.
  *Mitigation*: Restrict property access to `Object.hasOwn(userUses, id)` and write state via object spread with computed keys `{ ...userUses, [id]: count + 1 }`.
- **Risk 3: Fail-Open Expiration on Malformed Inputs**: Non-string, non-numeric, or unparseable date strings evaluate to `NaN`, which fails open under naive comparisons.
  *Mitigation*: Follow Ruling R3: any value other than `null`/`undefined`, a finite number, or a parseable ISO date string is treated as expired.
- **Risk 4: Fail-Open Expiration on Non-Finite Caller Clock (`now`)**: Callers passing `now = null` or `NaN` bypass default parameter evaluation and evade expiration guards.
  *Mitigation*: Follow Ruling R9: reject non-finite `now` values with a `TypeError` before executing any I/O.
- **Risk 5: Corrupt Per-User Ledger (`userUses`)**: A coupon document containing a corrupt non-plain-object `userUses` field (e.g., string, array, boolean, number) fails open or resets quotas if coerced.
  *Mitigation*: Follow Ruling R8: reject non-plain-object ledgers with `{ ok: false, reason: 'invalid_user_uses' }` and write nothing.
- **Risk 6: One-Time Historical Quota Under-Enforcement (Accepted Risk R6)**: Coupons created before this change (e.g., `WELCOME10` with `uses: 1412, perUser: 1`) have no historical `userUses` ledger.
  *Mitigation / Accepted Risk*: In accordance with Chief Architect Ruling R6 and Constitution §8, expand-on-write is accepted without backfill. Customers with no entry in `userUses` may redeem up to `perUser` times once after release. Global `uses` remains enforced.
- **Risk 7: Permanent Quota Consumption on Failed Downstream Order**: If an order fails downstream after `redeemCoupon` commits, the customer loses their redemption entitlement.
  *Mitigation / Accepted Risk*: In accordance with Chief Architect Ruling R5, `redeemCoupon` permanently consumes the coupon. Idempotency keys and compensation sagas are explicitly excluded from this task and must be addressed in post-order handling.
- **Risk 8: Revert Breakage of Callers or Preview Fix (Mitigated via Staged Commits & Immutable ADRs)**: Reverting a monolithic commit leaves active order-placement callers with `TypeError: redeemCoupon is not a function` and re-breaks ISO expiration preview.
  *Mitigation*: Split work into Commit 1 (expiration and clock fix, `test/kvStubs.js`, `ADR-001`, `ADR-002`, Repro 2, Repro 3, preview clock tests) and Commit 2 (`redeemCoupon`, `ADR-003`, Repro 1, redeem clock test, redemption test matrix). In a rollback, order-placement callers cease calling `redeemCoupon` first, then only Commit 2's `src/` and `test/` changes are reverted; Commit 1 remains in production. `ADR-003` is retained in `docs/adrs/` and superseded by `ADR-004` rather than deleted via blanket `git revert` (Ruling 2, 03 Documentation §4).

## Key Assumptions & Chief Architect Rulings
- **R1 (Return Contract & Reason Taxonomy)**: Committed redemptions MUST return `{ ok: true, percentOff }` where `percentOff` is the finite number on the coupon document. Every rejection MUST return `{ ok: false, reason }` with `reason` selected from `unknown_code`, `expired`, `usage_limit_reached`, `invalid_user_uses`, `user_limit_reached`, `missing_user_id`, `invalid_percent_off`, decided inside the `kv.update` closure in that exact order. A rejection leaves the stored document unchanged.
- **R2 (Single Source of Truth & Counter Base)**: Redemption counters MUST exist only on the `coupon:<CODE>` record as `uses` and `userUses: { [userId]: integer }`. The `kv.update` closure MUST evaluate both limits and increment counters from a base of `Number.isFinite(n) ? n : 0`. Only finite numbers cap redemption; non-finite values represent uncapped limits.
- **R3 (Shared Expiry Helper & Fail-Closed Normalization)**: `src/coupons.js` MUST define one internal expiry helper used by both `redeemCoupon` and `previewCoupon`: `null`/`undefined` means not expired; finite number is epoch ms; string is parsed via `Date.parse`; any other value (including `NaN`, `±Infinity`, or non-string/non-number types) is expired. Coupon is expired when `now >= expiryMs`.
- **R4 (User ID Sanitization & Missing ID Rules)**: A usable `userId` is strictly a string with non-empty `trim()`; `null`, `undefined`, `''`, whitespace-only strings, and all non-strings are missing. Stored key in `userUses` MUST be the trimmed string. If `perUser` is finite and `userId` is missing, return `{ ok: false, reason: 'missing_user_id' }` and write nothing. If `perUser` is not finite and `userId` is missing (including non-strings like `42` or `{a:1}`), increment `uses` by 1, leave `userUses` untouched (returning `{ ...c, uses: nextUses }` so no `userUses` property is created if absent, and never adding keys like `"[object Object]"` or `"42"`), and return `{ ok: true, percentOff }`. If `userId` is usable, increment `userUses[id]` by 1 whether or not `perUser` caps.
- **R5 (Non-Idempotent Call Contract & Permanent Consumption)**: `redeemCoupon` retains the Operator-fixed signature `(kv, code, userId, now)` and is explicitly non-idempotent. Each committed invocation consumes one use. Downstream callers MUST treat `{ ok: true }` as permanently consumed even if payment or order placement fails. `releaseCoupon`, order IDs, and idempotency keys MUST NOT be added. Increments committed to `uses` or `userUses` prior to any code rollback are permanent.
- **R6 (No Backfill & Expand-on-Write Accepted Risk)**: No backfill migration runs. Existing `uses` is preserved. `userUses` is created on write. Prior redeemers may redeem up to `perUser` once more.
- **R7 (PercentOff Validation & Precedence)**: Evaluated after `missing_user_id` and before counter increments. If `typeof c.percentOff !== 'number' || !Number.isFinite(c.percentOff)`, write nothing and return `{ ok: false, reason: 'invalid_percent_off' }`. A finite number (including 0) is committed and returned unchanged.
- **R8 (Corrupt Per-User Ledger & Validation Precedence)**: If `c.userUses` is `null` or `undefined`, treat it as an empty map `{}` under R6. If it is present and is not a plain object (a non-array object whose prototype is `Object.prototype` or `null`), the `kv.update` closure MUST write nothing and return `{ ok: false, reason: 'invalid_user_uses' }`. Checked strictly after `usage_limit_reached` and before `user_limit_reached`, `missing_user_id`, `invalid_percent_off`, and any counter increment, leaving stored state unchanged. If `maxUses` is exhausted on a coupon with corrupt `userUses`, the closure MUST return `usage_limit_reached`.
- **R9 (Caller Clock Validation & Pre-I/O TypeError)**: A usable `now` is strictly `typeof now === 'number' && Number.isFinite(now)`. An omitted argument or `undefined` is the only value that selects the default `Date.now()` on both `redeemCoupon` and `previewCoupon`. Every other value (`null`, `NaN`, `±Infinity`, a string, a boolean, or an object) MUST reject the returned promise with a `TypeError` whose message contains `'now'`, thrown before any `kv.get` or `kv.update`, with no write and no new reason string (`'expired'` MUST NOT be reused and `now` MUST NOT be passed through `Date.parse`).

---

# PRD

<!-- Justification: Full executable specification detailing functional requirements, test coverage, and architecture compliance without external file fragmentation (S-02 §3, S-03 §1). -->

## Verified Baseline
- **Repository Commit**: `6ab10ffaa5d0105e0e57d0110e666b5fc43fc0fd` (verified clean working tree).
- **Package Configuration**: `shop-checkout@5.3.1` ([package.json:1-6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/package.json#L1-L6)), zero external runtime dependencies.
- **Active Test Runner**: Node.js built-in test runner (`npm test` invoking `node --test test/*.test.js`), currently passing 3/3 tests in ~43ms.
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
1. Usable `userId`: A value is usable if and only if `typeof userId === 'string' && userId.trim() !== ''`. All other values (`null`, `undefined`, `''`, `'   '`, numbers like `42`, objects like `{ a: 1 }`) are classified as missing.
2. The user ID key MUST be the trimmed string `userId.trim()`.
3. Ledger Initialization & Validation (R6, R8):
   - If `c.userUses == null` (`null` or `undefined`), `userUses` MUST be treated as `{}` under Ruling R6.
   - If `c.userUses` is present, it MUST be a plain object (a non-array object whose prototype is `Object.prototype` or `null`).
   - If `c.userUses` is present and is not a plain object (e.g. a string `'corrupted'`, number `42`, boolean `true`, or array `[1, 2]`), the closure MUST return `undefined` and `redeemCoupon` MUST return `{ ok: false, reason: 'invalid_user_uses' }`, leaving KV store unchanged.
4. Reading user redemptions: When `userUses` is valid, the current user count MUST be read via `Object.hasOwn(userUses, trimmedUserId) && Number.isFinite(userUses[trimmedUserId]) ? userUses[trimmedUserId] : 0`. Non-finite counts on a plain object stay on R2 (evaluated as 0) and MUST NOT trigger `invalid_user_uses`.
5. If `Number.isFinite(c.perUser)`:
   - If `userId` is usable and `currentUserCount >= c.perUser`, return `{ ok: false, reason: 'user_limit_reached' }`.
   - If `userId` is missing (`null`, `undefined`, `''`, `'   '`, or non-strings like `{ a: 1 }`), return `{ ok: false, reason: 'missing_user_id' }` and write nothing.
6. If `c.perUser` is `null`, `undefined`, or non-finite:
   - If `userId` is missing (`null`, `undefined`, `''`, `'   '`, `42`, `{ a: 1 }`), proceed with redemption, increment `uses`, leave `userUses` untouched (returning `{ ...c, uses: nextUses }` without adding a `userUses` key, and never creating keys like `"[object Object]"` or `"42"`), and return `{ ok: true, percentOff }`.
   - If `userId` is usable, proceed with redemption, increment `uses`, and increment `userUses[trimmedUserId]`.
- **Given** a coupon with `perUser: 1` and user `'u1'` already has 1 redemption,
- **When** calling `redeemCoupon(kv, code, 'u1', NOW)`,
- **Then** it MUST return `{ ok: false, reason: 'user_limit_reached' }`.
- **Given** a coupon with `userUses: 'corrupted'`, `userUses: 42`, `userUses: true`, or `userUses: [1, 2]`,
- **When** calling `redeemCoupon`,
- **Then** it MUST return `{ ok: false, reason: 'invalid_user_uses' }` and leave store unchanged.
- **Given** a legacy coupon with `uses: 1412, perUser: 1` and absent `userUses` or `userUses: null` (R6, R8),
- **When** user `'u1'` redeems for the first time,
- **Then** it MUST succeed with `{ ok: true, percentOff: 10 }`, write `uses: 1413`, and record `userUses: { u1: 1 }`.
- **Given** an unexpired coupon with `perUser: null` and `userId` is missing (`null`, `undefined`, `''`, `'   '`, `42`, or `{ a: 1 }`),
- **When** calling `redeemCoupon`,
- **Then** it MUST return `{ ok: true, percentOff }`, increment `uses`, and leave `userUses` strictly untouched, asserted by `assert.deepEqual(after, { ...before, uses: before.uses + 1 })` once where `userUses` is absent and once where `userUses: { x: 1 }`.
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
- **Given** a coupon with exhausted `maxUses` and a corrupt `userUses` property (e.g. `'corrupted'`),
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
6. Non-Idempotency (R5): Each committed call permanently consumes one use. Two sequential calls for the same user on a coupon with `perUser: 1` MUST yield exactly one `{ ok: true, percentOff }` and one `{ ok: false, reason: 'user_limit_reached' }`, with `uses` increased by exactly 1.

### FR-008: Shared Expiration Evaluation in `previewCoupon` (R3, Constitution §1, §5)
In [src/coupons.js:17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L17), the raw comparison `c.expiresAt != null && now >= c.expiresAt` MUST be replaced with `isExpired(c.expiresAt, now)`.
- **Given** `coupon:HALLOWEEN15` with ISO timestamp `'2026-11-01T07:00:00.000Z'` and current time `NOW = Date.UTC(2026, 10, 1, 12)`,
- **When** calling `previewCoupon(kv, 'HALLOWEEN15', 5000, NOW)`,
- **Then** it MUST return `{ ok: false, reason: 'expired' }`.

### FR-009: Caller Clock Validation (`now`, R9, Constitution §2, §4)
Both `previewCoupon` and `redeemCoupon` MUST validate `now` before performing any I/O:
1. If `now === undefined`, the parameter default `now = Date.now()` takes effect and is valid.
2. If `now !== undefined` and `typeof now !== 'number' || !Number.isFinite(now)` (including `null`, `NaN`, `±Infinity`, strings, booleans, and objects), the function MUST immediately throw a `TypeError` whose message contains `'now'`.
3. In both functions, this check MUST execute before `kv.get` or `kv.update`.
4. When `now` is invalid, the function MUST NOT perform any KV reads or writes (0 gets, 0 updates), MUST NOT reuse `'expired'`, and MUST NOT pass `now` through `Date.parse`.
- **Given** a caller invokes `previewCoupon(kv, 'SUMMER25', 5000, null)`, `previewCoupon(kv, 'SUMMER25', 5000, NaN)`, or `previewCoupon(kv, 'SUMMER25', 5000, '2026-11-01T00:00:00.000Z')`,
- **When** the returned promise is awaited,
- **Then** it MUST reject with `TypeError` matching `/now/`, assert 0 `kv.get` calls via `createCountingKv`, and leave the store unchanged (`kv.get` read-back).
- **Given** a caller invokes `redeemCoupon(kv, 'SUMMER25', 'u1', null)`, `redeemCoupon(kv, 'SUMMER25', 'u1', NaN)`, or `redeemCoupon(kv, 'SUMMER25', 'u1', '2026-11-01T00:00:00.000Z')`,
- **When** the returned promise is awaited,
- **Then** it MUST reject with `TypeError` matching `/now/`, assert 0 `kv.update` and 0 `kv.get` calls via `createCountingKv`, and leave the store unchanged (`kv.get` read-back).
- **Given** `now` is omitted or passed as `undefined`,
- **When** calling `previewCoupon` or `redeemCoupon`,
- **Then** the function MUST NOT throw a `TypeError` and MUST evaluate using the current timestamp.

### FR-010: Schema Declaration Comment Maintenance (Constitution §1, 03 Documentation §6)
The module-level schema declaration comment in [src/coupons.js:3-7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L3-L7) MUST be maintained across staged commits:
- **Commit 1**: MUST update the comment to document that `expiresAt` is epoch milliseconds (number) or an ISO-8601 string, and that non-string/non-number or unparseable values fail closed as expired.
- **Commit 2**: MUST update the comment to document `userUses: { [trimmedUserId]: integer }` (created on first write, R6) and update the uncapped limit wording from "A null maxUses or perUser means no limit" to "a non-finite maxUses or perUser means no limit" (R2).

### FR-011: Physical Architecture Decision Records (`docs/adrs/`, 03 Documentation §4)
The project MUST persist formal Architecture Decision Records under directory `docs/adrs/` adhering to the 03 Documentation §4 template, numbered sequentially in commit order, and kept under 150 lines:
- **Commit 1**: Creates `docs/adrs/ADR-001-shared-expiry-helper.md` and `docs/adrs/ADR-002-staged-delivery.md`.
- **Commit 2**: Creates `docs/adrs/ADR-003-coupon-counters-on-document.md`.
- **Rollback Invariant**: In the event of code rollback, `ADR-003-coupon-counters-on-document.md` is preserved in `docs/adrs/` and superseded by a new ADR (`ADR-004`), ensuring accepted architecture records remain immutable per S-03 §4 and Ruling 2.

## Non-Functional Requirements

### NFR-001: Verifiable Network & I/O Budget
- Every successful invocation of `redeemCoupon` MUST execute exactly 1 `kv.update` call and 0 `kv.get` calls, verified in Commit 2 via `createCountingKv` from `test/kvStubs.js` in automated tests.
- Pre-flight `kv.get` checks that introduce race windows are strictly prohibited.
- When `now` is non-finite, `previewCoupon`: verified in Commit 1; `redeemCoupon`: verified in Commit 2, MUST execute exactly 0 `kv.get` calls and 0 `kv.update` calls (R9), verified using `createCountingKv` from `test/kvStubs.js`.

### NFR-002: Concurrency Isolation & Contention Handling
- **20-Way Global Quota Contention**: When 20 concurrent invocations contend for a coupon with 1 remaining `maxUses` slot (`maxUses: 10, uses: 9, perUser: null, expiresAt: null`), exactly 1 invocation MUST return `{ ok: true, percentOff }` and exactly 19 invocations MUST return `{ ok: false, reason: 'usage_limit_reached' }`. Final `uses` in KV read back via `kv.get` MUST be `10`.
- **20-Way Per-User Quota Contention**: When 20 concurrent invocations for the same `userId` contend for an unexpired coupon with uncapped global uses (`maxUses: null` or `maxUses >= 20`, `expiresAt: null`, `perUser: 1`), exactly 1 invocation MUST return `{ ok: true, percentOff }` and exactly 19 invocations MUST return `{ ok: false, reason: 'user_limit_reached' }`. Zero invocations may return `'usage_limit_reached'`. Final `userUses[userId]` read back via `kv.get` MUST be `1`.

### NFR-003: Reliability, Time Injection & Test Determinism
- `redeemCoupon` and `previewCoupon` MUST default `now` to `Date.now()`.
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
- In accordance with ADR-003, full-document read-modify-write overhead is accepted to guarantee single-key atomic consistency without multi-key transactions.

## Invariants & Architecture Compliance

### Project Constitution Compliance ([.council/CONSTITUTION.md:1-34](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/.council/CONSTITUTION.md#L1-L34))
- **1. Single Source of Truth**: All coupon state (`uses`, `userUses`, `expiresAt`, `percentOff`) resides exclusively in `coupon:<CODE>`. `couponKey` and `isExpired` serve as the single authoritative logic implementations across `getCoupon`, `previewCoupon`, and `redeemCoupon`. Schema comment at `src/coupons.js:3-7` is kept synchronized with actual data structures (FR-010).
- **2. Guards Wrap Outcomes, Not Entry Points**: Quota validation executes inside the atomic mutation closure of `kv.update`. If any rule is violated, the closure returns `undefined`, failing closed before data persistence. Clock validation executes before any I/O, preventing fail-open execution on corrupt clocks (R9).
- **3. Structural Solutions Over Symptom Patching**: `isExpired` structurally solves the date parsing flaw across epoch millisecond numbers, ISO-8601 strings, and corrupt payloads. Non-finite clocks are rejected structurally with `TypeError`.
- **4. Verifiable & Observable Telemetry**: The function returns `{ ok: true, percentOff }` or `{ ok: false, reason }` matching actual committed state. No mock or unexecuted telemetry is emitted. Clock programmer errors throw `TypeError` rather than claiming a coupon expired. North Star metric claims only in-repo testable observations (Ruling 3).
- **5. Fixed Means Tested**: Reproduction tests for missing export (Repro 1), ISO date parsing in `previewCoupon` (Repro 2), and caller clock validation (Repro 3) demonstrably fail on baseline commit `6ab10ffaa5d0105e0e57d0110e666b5fc43fc0fd` against unmodified `src/coupons.js`. The executor MUST run Repro 2 and Repro 3 red in Commit 1, and run Repro 1 red against unmodified `src/coupons.js` at `6ab10ff` before modifying `src/coupons.js` in Commit 2, retain the failing execution output in the execution log, and prove that tests pass cleanly after the respective fixes are applied.
- **6. Secrets Live in the Secret Store**: No credentials or tokens used or stored.
- **7. Contracts Are Versioned and Backward Compatible**: `redeemCoupon` is the sole additive export added to `module.exports`. Rollout is split into two commits so that reverting `redeemCoupon` does not alter `previewCoupon`. Rollback sequence requires stopping caller invocations first, ensuring consumers are never broken with runtime `TypeError` exceptions. Internal helpers `couponKey` and `isExpired` remain unexported per 01 Architecture Rule 2.3.
- **8. Every Change Is Reversible**: Changes are delivered in two staged commits. Schema modifications are purely additive properties on `coupon:<CODE>`. Expand-on-write adopted without data migrations. In the event of rollback, committed increments to `uses` and `userUses` remain durable in KV store (R5). Rollback leaves Commit 1 in production and passes `npm test` independently.
- **9. Untrusted Content Is Data, Not Instructions**: `code` and `userId` are sanitized and strictly treated as scalar lookup keys.

### Engineering Standards Compliance ([.council/standards/00-manifest.md](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/.council/standards/00-manifest.md))
- **01 Architecture §1 & §2**: Self-contained vertical slice in `src/coupons.js`. All external callers interact exclusively via public module exports.
- **02 Coding Practices §1 & §2**:
  - SRP: Pure decision logic separated from imperative KV persistence shell.
  - File-Size Limits (§3): `src/coupons.js` expands from 21 lines to ~85 lines (well within the 250-line limit). Test stubs are extracted to `test/kvStubs.js` in Commit 1 to manage test file sizes. The primary test file [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/coupons.test.js) includes a one-line justification comment at its top per §3.
  - Naming Conventions (§4): camelCase for `redeemCoupon`, `isExpired`, `couponKey`. Clear, descriptive snake_case error reasons.
  - Error Handling (§5): Returns typed result objects `{ ok, reason }` for expected coupon validation failures; throws `TypeError` for caller programmer errors on `now` (R9).
  - Testing Expectations (§6): Pure logic tested in unit tests; concurrency and KV integration tested in adjacent test file [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/coupons.test.js).
- **03 Documentation §1, §4, §5, §6**:
  - §4 ADRs: Dedicated files created under `docs/adrs/` numbered in commit sequence (`ADR-001-shared-expiry-helper.md`, `ADR-002-staged-delivery.md`, `ADR-003-coupon-counters-on-document.md`). In rollback, accepted ADRs are immutable: `ADR-003` is preserved and superseded by `ADR-004`.
  - §5 Inline Comments: Concise comments explaining why logic exists.
  - §6 Documentation Maintenance: Module schema comment at `src/coupons.js:3-7` maintained across commits (FR-010).

## Architecture Decision Records

### ADR-001: Shared Expiration Helper and Fail-Closed Date Parsing (Ruling R3, R9)
- **Location**: `docs/adrs/ADR-001-shared-expiry-helper.md`
- **Status**: Accepted (Delivered in Commit 1)
- **Context**: Admin tools store `expiresAt` as ISO strings, while legacy fixtures use epoch numbers. Naive comparisons fail open due to `NaN` coercion. Furthermore, non-finite caller clocks (`now = null` or `NaN`) fail open.
- **Decision**: Extract unexported helper `isExpired(expiresAt, now)` used in both `previewCoupon` and `redeemCoupon`. Treat any non-finite number or unparseable string as expired (fail closed). Reject non-finite `now` arguments with `TypeError` before any I/O (Ruling R9).
- **Consequences**:
  - *Positive*: Fixes cart preview bug, secures redemption against invalid date representations, and guarantees fail-closed execution on clock errors.
  - *Trade-off*: Corrupt date entries created by upstream tools fail closed immediately.
- **Alternatives Considered**:
  - *Parsing `now` with `Date.parse` or treating invalid `now` as expired*: Rejected by Ruling R9 because clock errors are caller programmer errors, not coupon domain states.

### ADR-002: Two-Commit Staged Delivery and Revert Decoupling
- **Location**: `docs/adrs/ADR-002-staged-delivery.md`
- **Status**: Accepted (Delivered in Commit 1)
- **Context**: Bundling the `previewCoupon` expiration fix and the new `redeemCoupon` export in a single commit couples bug-fix rollback with feature rollback. If `redeemCoupon` must be reverted due to checkout caller issues, reverting a single commit would also undo the expiration fix in `previewCoupon` and crash active callers with a `TypeError`.
- **Decision**: Ship the changes in two discrete commits:
  1. Commit 1: Fix ISO expiration evaluation and validate caller clock in `previewCoupon` via shared `isExpired`, update schema comment, add `test/kvStubs.js` (with `createCountingKv` and `createRetryingKv`), add `docs/adrs/ADR-001-shared-expiry-helper.md` and `docs/adrs/ADR-002-staged-delivery.md`, and add Repro 2, Repro 3, and preview clock tests to `test/coupons.test.js`.
  2. Commit 2: Export `redeemCoupon`, introduce `couponKey`, update schema comment, add `docs/adrs/ADR-003-coupon-counters-on-document.md`, and add Repro 1, the redeem clock test, and the full redemption test matrix.
  Enforce staged rollback: order-placement callers cease calling `redeemCoupon` before Commit 2 code is rolled back. Rollback reverts only Commit 2's `src/` and `test/` changes. `ADR-003` is retained in `docs/adrs/` and superseded by `ADR-004` rather than deleted via blanket `git revert` (Ruling 2, 03 Documentation §4). Commit 1 remains in production.
- **Consequences**:
  - *Positive*: Preserves cart preview reliability even if redemption needs to be rolled back. Prevents caller crash cascades. Retains architectural history.
  - *Trade-off*: Requires coordinating caller deployment with Commit 2 rollout and rollback.
- **Alternatives Considered**:
  - *Single Monolithic Commit*: Rejected because it entangles unrelated operational blast radiuses.

### ADR-003: Co-Locating Global and Per-User Counters in Single Coupon Document
- **Location**: `docs/adrs/ADR-003-coupon-counters-on-document.md`
- **Status**: Accepted (Delivered in Commit 2)
- **Context**: Checkouts require atomic validation of both global capacity (`maxUses`) and per-customer quota (`perUser`). The underlying KV store primitive `kv.update` guarantees atomicity across single keys only.
- **Decision**: Store per-user redemption counters directly within `coupon:<CODE>` under property `userUses: { [userId]: integer }`. Execute all validations and mutations in a single `kv.update` closure.
- **Consequences**:
  - *Positive*: Guarantees zero-race double spending without multi-key 2PC or distributed locks. Strictly satisfies Single Source of Truth (Constitution §1).
  - *Trade-off*: Document size scales as $O(U)$ with the count of distinct customer IDs redeeming the coupon. Full document read-modify-write is accepted to maintain single-key atomicity.
- **Alternatives Considered**:
  - *Secondary Keys (`user_coupon:<userId>:<CODE>`)*: Rejected because `kv.update` cannot lock two keys atomically, creating race windows between global and user decrements.

## Unverified Claims
1. **Production KV Implementation**:
   - *Claim*: [src/kv.js:17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js#L17) claims production uses a Redis Lua script.
   - *Status*: Unverified claim (no Redis client exists in this repository).
   - *Safety Gate*: The `fn` closure passed to `kv.update` is designed to be pure, idempotent with respect to local state, and safe under optimistic retry loops (asserted via retry stub test in `test/kvStubs.js`).
2. **Admin Tool Expiration Format Comment**:
   - *Claim*: Comment at [test/fixtures.js:7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L7) claiming new admin tools save dates as ISO strings.
   - *Status*: Unverified claim (admin tool source code is not in this repository; behavior is verified against fixture `HALLOWEEN15` only).
   - *Safety Gate*: Tested against both ISO string and numeric millisecond formats.

## Test Plan

### Test Utilities Module (`test/kvStubs.js`)
To adhere to the 250-line limit per test file (02 Coding Practices §3) and allow Commit 1 to verify its own 0-I/O budget independently (Ruling 1), test wrappers are defined in `test/kvStubs.js` during Commit 1:
- `createCountingKv(initial)`: Wraps `createKv(initial)`, tracking counts for `getCalls` and `updateCalls`.
- `createRetryingKv(initial)`: Wraps `createKv(initial)` such that `update(key, fn)` executes `fn` twice sequentially with separate `structuredClone`s of the current record `cur`, discards the first result, applies the second result, and resolves to the second return value. Asserts that retry execution produces no state divergence.

### Reproduction & Defect Tests
The executor MUST execute the reproduction tests against unmodified `src/coupons.js` at baseline commit `6ab10ffaa5d0105e0e57d0110e666b5fc43fc0fd`, retain the failing test execution output in the execution log, and prove they pass after the respective fixes are applied (Constitution §5, Ruling 4):
- **Commit 1 Reproduction Protocol**:
  1. **Repro 2 (Preview ISO Date Defect)**: Assert `await previewCoupon(kv, 'HALLOWEEN15', 5000, NOW)` returns `{ ok: false, reason: 'expired' }` (demonstrably fails on `6ab10ff` returning `{ ok: true, discountCents: 750 }`).
  2. **Repro 3 (Preview Non-Finite Clock Defect)**: Assert `await previewCoupon(kv, 'SUMMER25', 5000, null)` rejects with `TypeError` matching `/now/` (demonstrably fails on `6ab10ff` returning `{ ok: true, discountCents: 1250 }`).
  3. The executor runs Repro 2 and Repro 3 red against unmodified `src/coupons.js` at `6ab10ff`, logs the failing output, applies Commit 1, and verifies `npm test` passes cleanly (5 passing tests: 2 existing + Repro 2 + Repro 3 + preview clock 0-I/O test).
- **Commit 2 Reproduction Protocol**:
  1. **Repro 1 (Missing Export)**: Assert `typeof redeemCoupon === 'function'` and `redeemCoupon.length === 3` (demonstrably fails against `src/coupons.js` at `6ab10ff` where `typeof redeemCoupon === 'undefined'`).
  2. In accordance with Ruling 4, the executor runs Repro 1 red against `src/coupons.js` before applying Commit 2's modification to `src/coupons.js`, logs the failing output, applies Commit 2, and verifies all 30 tests in the test suite pass cleanly.

### Automated Test Matrix ([test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/coupons.test.js))
The file begins with the required justification comment per S-02 §3:
`// Justification: Exceeds 250 lines to maintain cohesive regression, edge case, and concurrency coverage without fracturing test suites (S-02 §3).`

| Test Name | Commit | Scope & Target Behavior |
| :--- | :---: | :--- |
| `test('previews a discount')` | **Commit 1** | Existing test: baseline fixture discount preview on valid coupon |
| `test('rejects unknown and expired codes')` | **Commit 1** | Existing test: baseline unknown code and epoch numeric expiration |
| `test('previews discount and rejects expired ISO string coupons (FR-008, Repro 2)')` | **Commit 1** | Validates ISO-8601 string expiration evaluation via `isExpired` |
| `test('rejects non-finite now with TypeError before any I/O in previewCoupon (FR-009, R9, Repro 3)')` | **Commit 1** | Rejects `null`, `NaN`, string clocks with `TypeError` matching `/now/` and asserts 0 `kv.get` calls via `createCountingKv` |
| `test('allows omitted or undefined now in previewCoupon using Date.now() default (FR-009, R9)')` | **Commit 1** | Validates that omitting `now` or passing `undefined` does not throw `TypeError` |
| `test('exports exactly getCoupon, previewCoupon, redeemCoupon with arity 3 and no releaseCoupon (FR-001, R5, Repro 1)')` | **Commit 2** | Validates public exports, function arity 3, and absence of `releaseCoupon` (run red against `6ab10ff` before modifying `src/coupons.js`) |
| `test('rejects non-finite now with TypeError before any I/O in redeemCoupon (FR-009, R9)')` | **Commit 2** | Rejects `null`, `NaN`, string clocks with `TypeError` matching `/now/` and asserts 0 `kv.get` and 0 `kv.update` calls via `createCountingKv` |
| `test('allows omitted or undefined now in redeemCoupon using Date.now() default (FR-009, R9)')` | **Commit 2** | Validates that omitting `now` or passing `undefined` in `redeemCoupon` does not throw `TypeError` |
| `test('redeems valid coupon successfully and increments global uses and userUses')` | **Commit 2** | Happy path redemption incrementing `uses` and initializing `userUses[userId]` |
| `test('normalizes coupon code casing and whitespace via couponKey')` | **Commit 2** | Trims and uppercases code parameter |
| `test('rejects unknown coupon code and leaves store unchanged')` | **Commit 2** | Returns `{ ok: false, reason: 'unknown_code' }` and leaves KV unchanged |
| `test('rejects expired coupon with numeric epoch timestamp and leaves store unchanged')` | **Commit 2** | Returns `{ ok: false, reason: 'expired' }` for expired epoch ms |
| `test('rejects expired coupon with ISO-8601 string timestamp (explicit UTC) and leaves store unchanged')` | **Commit 2** | Returns `{ ok: false, reason: 'expired' }` for expired ISO string |
| `test('rejects coupon with unparseable or corrupt expiresAt (fails closed: string, NaN, +/-Infinity, object)')` | **Commit 2** | Returns `{ ok: false, reason: 'expired' }` for corrupt expiration |
| `test('allows coupon with null or undefined expiresAt')` | **Commit 2** | Treats null/undefined expiry as uncapped and commits redemption |
| `test('rejects coupon when global maxUses is exhausted and leaves store unchanged')` | **Commit 2** | Returns `{ ok: false, reason: 'usage_limit_reached' }` |
| `test('rejects coupon with invalid userUses (string, number, boolean, array) with invalid_user_uses (R8)')` | **Commit 2** | Returns `{ ok: false, reason: 'invalid_user_uses' }` for non-plain-object ledger |
| `test('evaluates exhausted maxUses before invalid userUses, returning usage_limit_reached (R8)')` | **Commit 2** | Asserts precedence: rule 3 (`usage_limit_reached`) precedes rule 4 (`invalid_user_uses`) |
| `test('rejects coupon when perUser limit is reached and leaves store unchanged')` | **Commit 2** | Returns `{ ok: false, reason: 'user_limit_reached' }` when quota reached |
| `test('rejects finite perUser coupon when userId is missing (null, undefined, empty string, whitespace-only, non-string object) with missing_user_id (R4)')` | **Commit 2** | Returns `{ ok: false, reason: 'missing_user_id' }` and writes nothing |
| `test('allows missing and non-string userId (null, undefined, empty string, whitespace-only, number, object) when perUser is null, increments uses, and leaves userUses unchanged (R4)')` | **Commit 2** | Commits redemption, increments `uses`, leaves `userUses` untouched (asserted via deepEqual) |
| `test('trims usable userId and records under userUses[userId.trim()]')` | **Commit 2** | Verifies trimmed key storage (`' u1 '` $\to$ `'u1'`) |
| `test('evaluates rejection reasons in strict R1/R7/R8 precedence order')` | **Commit 2** | Verifies complete 7-step decision waterfall order |
| `test('rejects non-finite or invalid percentOff with invalid_percent_off (R7)')` | **Commit 2** | Returns `{ ok: false, reason: 'invalid_percent_off' }` for missing, NaN, Infinity, string |
| `test('allows percentOff: 0 and commits successfully (R7)')` | **Commit 2** | Commits redemption with `{ ok: true, percentOff: 0 }` |
| `test('prevents prototype pollution on userId (__proto__, constructor, toString)')` | **Commit 2** | Verifies prototype pollution immunity using `Object.hasOwn` |
| `test('handles legacy coupons with positive uses and absent or null userUses (expand-on-write R6, R8)')` | **Commit 2** | Verifies expand-on-write without backfill on legacy records |
| `test('performs exactly 1 kv.update and 0 kv.get calls per successful invocation (NFR-001)')` | **Commit 2** | Verifies I/O budget via `createCountingKv` |
| `test('remains safe and consistent when kv.update closure is executed multiple times (optimistic retry via kvStubs)')` | **Commit 2** | Verifies closure idempotency via `createRetryingKv` |
| `test('consumes coupon non-idempotently across sequential calls, asserting uses increments by 1 on perUser: 1 (R5)')` | **Commit 2** | Verifies sequential non-idempotency |
| `test('races 20 concurrent redemptions for 1 remaining maxUses slot (exactly 1 succeeds, NFR-002)')` | **Commit 2** | 20-way concurrency race on global capacity |
| `test('races 20 concurrent redemptions for same user on perUser: 1 coupon (exactly 1 succeeds, NFR-002)')` | **Commit 2** | 20-way concurrency race on per-user quota |

## Traceability Matrix

| Requirement / Ruling ID | Requirement Summary | Commit | Verification Test Name in `test/coupons.test.js` | Read-Back Asserted? |
| :--- | :--- | :---: | :--- | :--- |
| **FR-001 / R5** | Export signature, arity 3, no `releaseCoupon` | **Commit 2** | `test('exports exactly getCoupon, previewCoupon, redeemCoupon with arity 3 and no releaseCoupon (FR-001, R5, Repro 1)')` | N/A |
| **FR-002** | Case/trim normalization & unknown code | **Commit 2** | `test('normalizes coupon code casing and whitespace via couponKey')` & `test('rejects unknown coupon code and leaves store unchanged')` | Yes (`kv.get`) |
| **FR-003 / R3** | Expiration parsing (epoch, ISO, corrupt) | **Commit 1 & 2** | `test('rejects expired coupon with numeric epoch timestamp...')`, `test('rejects expired coupon with ISO-8601 string...')`, `test('rejects coupon with unparseable...')`, `test('allows coupon with null or undefined expiresAt')` | Yes (`kv.get`) |
| **FR-004 / R2** | Global `maxUses` limit enforcement | **Commit 2** | `test('rejects coupon when global maxUses is exhausted and leaves store unchanged')` | Yes (`kv.get`) |
| **FR-005 / R8** | Corrupt `userUses` ledger validation (`'corrupted'`, `42`, `true`, `[1, 2]`) | **Commit 2** | `test('rejects coupon with invalid userUses (string, number, boolean, array) with invalid_user_uses (R8)')` & `test('evaluates exhausted maxUses before invalid userUses, returning usage_limit_reached (R8)')` | Yes (`kv.get`) |
| **FR-005 / R4** | Missing ID rejection on finite `perUser` (`null`, `undefined`, `''`, `'   '`, `{ a: 1 }`) | **Commit 2** | `test('rejects finite perUser coupon when userId is missing (null, undefined, empty string, whitespace-only, non-string object) with missing_user_id (R4)')` | Yes (`kv.get`) |
| **FR-005 / R4** | Missing ID acceptance on `perUser: null` (`null`, `undefined`, `''`, `'   '`, `42`, `{ a: 1 }`) | **Commit 2** | `test('allows missing and non-string userId (null, undefined, empty string, whitespace-only, number, object) when perUser is null, increments uses, and leaves userUses unchanged (R4)')` | Yes (`kv.get`) |
| **FR-005 / R4** | Usable user ID trimming (`' u1 '` $\to$ `'u1'`) | **Commit 2** | `test('trims usable userId and records under userUses[userId.trim()]')` | Yes (`kv.get`) |
| **FR-006 / R1 / R7** | Precedence order & `invalid_percent_off` | **Commit 2** | `test('evaluates rejection reasons in strict R1/R7/R8 precedence order')`, `test('rejects non-finite or invalid percentOff...')`, `test('allows percentOff: 0...')` | Yes (`kv.get`) |
| **FR-007 / R2 / R5 / R6 / R8** | Atomic commit, proto safety, retry purity, non-idempotency, expand-on-write (`null` & absent) | **Commit 2** | `test('redeems valid coupon successfully...')`, `test('prevents prototype pollution on userId...')`, `test('remains safe and consistent when kv.update closure is executed multiple times...')`, `test('consumes coupon non-idempotently across sequential calls, asserting uses increments by 1 on perUser: 1 (R5)')`, `test('handles legacy coupons with positive uses and absent or null userUses (expand-on-write R6, R8)')` | Yes (`kv.get`) |
| **FR-008** | Shared expiration in `previewCoupon` | **Commit 1** | `test('previews discount and rejects expired ISO string coupons (FR-008, Repro 2)')` | N/A |
| **FR-009 / R9** | Caller clock validation (`now`) throwing `TypeError` before I/O | **Commit 1 & 2** | `test('rejects non-finite now with TypeError before any I/O in previewCoupon (FR-009, R9, Repro 3)')` (Commit 1) & `test('rejects non-finite now with TypeError before any I/O in redeemCoupon (FR-009, R9)')` (Commit 2) | Yes (`kv.get` & counting wrapper) |
| **FR-010** | Schema declaration comment maintained across commits | **Commit 1 & 2** | Verified by code inspection across Commit 1 and Commit 2 diffs | N/A |
| **FR-011** | Physical ADR files created in `docs/adrs/` in sequence | **Commit 1 & 2** | Verified by existence of `docs/adrs/ADR-001-shared-expiry-helper.md`, `ADR-002-staged-delivery.md` (Commit 1), and `ADR-003-coupon-counters-on-document.md` (Commit 2) | N/A |
| **NFR-001** | I/O budget (1 update, 0 gets on redeem; 0/0 on invalid `now`) | **Commit 1 & 2** | `previewCoupon`: verified in Commit 1; `redeemCoupon`: verified in Commit 2 via counting wrapper | N/A |
| **NFR-002** | Concurrency isolation (20-way races) | **Commit 2** | `test('races 20 concurrent redemptions for 1 remaining maxUses slot (exactly 1 succeeds, NFR-002)')` & `test('races 20 concurrent redemptions for same user on perUser: 1 coupon (exactly 1 succeeds, NFR-002)')` | Yes (`kv.get`) |

## Observability & Operability
- **Telemetric Reality (Constitution §4)**: `src/coupons.js` exports pure library functions and ships zero internal telemetry, logging, or metric instrumentation.
- **Caller Observability**: Downstream callers observe operation outcomes via `{ ok: true, percentOff }` or `{ ok: false, reason }`, and catch programmer clock errors via `TypeError`.
- **Operational Runbook**:
  - *Post-Deployment Capacity Audit (Out-of-Repo Operator Procedure)*:
    > [!NOTE]
    > The repository KV abstraction ([src/kv.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js)) supports only single-key operations and does not provide key enumeration. Any production audit scanning all `coupon:*` keys is an out-of-repo operational procedure executed on production Redis, not a deliverable of this repository, and carries no verified measurement claim here (Constitution §4, Ruling 3). When executed externally, it verifies `Number.isFinite(c.maxUses) ? c.uses <= c.maxUses : true` across all coupon keys.
  - *Investigating Exhausted Promotions*: To verify whether a campaign was legitimately exhausted, inspect the KV document using `await kv.get('coupon:<CODE>')` to view `uses`, `maxUses`, and distribution across `userUses`.
  - *Inspecting Corrupt Dates*: If coupons fail with `'expired'`, inspect `expiresAt`. If formatted as an invalid string, update the document via admin tooling to a valid ISO-8601 string or numeric millisecond timestamp.
  - *Inspecting Corrupt Ledgers*: If coupons fail with `'invalid_user_uses'`, inspect `userUses`. If formatted as a string, number, boolean, or array, repair the record to a plain object dictionary via admin tooling.

## Rollout, Flagging & Rollback
- **Progressive Delivery & Staged Commits**:
  - **Commit 1**: `fix(coupons): normalize expiration evaluation and validate caller clock in previewCoupon`
    - Contains internal `isExpired` helper, updates `previewCoupon` to use `isExpired` and validate `now` (R9), updates schema comment (FR-010), introduces `test/kvStubs.js` with `createCountingKv` and `createRetryingKv`, adds `docs/adrs/ADR-001-shared-expiry-helper.md` and `docs/adrs/ADR-002-staged-delivery.md` (FR-011).
    - Contains Commit 1 tests in `test/coupons.test.js`: retains the 2 existing baseline tests, adds Repro 2 (ISO expiration preview), Repro 3 (preview non-finite clock validation), and preview clock 0-I/O test using `createCountingKv`.
    - Deployed first to fix the cart preview bug safely and pass `npm test` completely independently (5 passing tests, Constitution §5, §8).
  - **Commit 2**: `feat(coupons): add atomic redeemCoupon with quota, identity, and ledger validation`
    - Execution protocol: Repro 1 is executed red against `src/coupons.js` at `6ab10ff` immediately before applying Commit 2 code modifications, and output is retained in the execution log (Ruling 4).
    - Contains `couponKey`, exports `redeemCoupon` with `now` validation (R9), updates schema comment (FR-010), adds `docs/adrs/ADR-003-coupon-counters-on-document.md` (FR-011).
    - Adds Repro 1 (export and arity test), the `redeemCoupon` clock test (asserting 0 gets and 0 updates on invalid `now`), and the full redemption test matrix.
    - Deployed second to enable checkout order burning, passing all 30 tests cleanly.
- **Schema Management**: Schema modifications are purely additive on JSON documents (`userUses: { [userId]: integer }`). No schema pre-migration or backfill is required.
- **Staged Rollback Plan**:
  - In the event of an operational regression in checkout redemption:
    1. The upstream order-placement caller (outside this repo) must stop invoking `redeemCoupon`.
    2. Once caller traffic ceases, revert only Commit 2's `src/` and `test/` changes. This removes `redeemCoupon` without triggering `TypeError: redeemCoupon is not a function` on active checkouts.
    3. `ADR-003-coupon-counters-on-document.md` is preserved in `docs/adrs/` and superseded by adding a new record (`ADR-004`) documenting the rollback, guaranteeing ADR immutability under 03 Documentation §4.
    4. Commit 1 remains deployed in production, ensuring that the ISO-8601 expiration fix, clock validation in `previewCoupon`, and `test/kvStubs.js` remain active and tested.
  - **State Durability (Ruling R5)**: Any increments made to `uses` and `userUses` prior to reverting Commit 2 are permanent and are not undone.

## Dependencies & Supply Chain
- **New Dependencies**: Zero (0) new dependencies added.
- **Runtime & Toolchain**: Node.js built-in runtime and test harness (`node:test`, `node:assert/strict`).

---

# Executive Summary

### Why This Feature, Why Now
The shop checkout platform is currently unable to record coupon redemptions upon order placement. Customers can preview promotional discounts in carts, but coupons are never decremented or burned when purchases complete. This exposes the business to unbounded promotional spend liabilities during sales events and allows customers to farm single-use acquisition codes across multiple orders. Furthermore, a latent bug in `previewCoupon` causes ISO-8601 string dates to evaluate as `NaN`, silently disabling expiration checks for coupons whose `expiresAt` is an ISO string (e.g. fixture `HALLOWEEN15`, [test/fixtures.js:8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L8)). In addition, passing non-finite caller clocks (`null`, `NaN`) allows expired coupons to fail open. Adding `redeemCoupon`, unifying expiration logic, and strictly validating caller clocks closes these financial vulnerabilities immediately and unblocks production order placement.

### Proposed Architecture & Core Invariants
In accordance with Project Constitution Invariants 1 (Single Source of Truth) and 2 (Guards Wrap Outcomes), all coupon rules, global usage counters (`uses`), and per-customer redemptions (`userUses`) are persisted exclusively on the primary coupon document `coupon:<CODE>`. All state evaluations and mutations execute inside a single atomic closure via `kv.update` ([src/kv.js:21-32](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js#L21-L32)), eliminating distributed transaction overhead, race conditions, and split-brain failures. Date expiration evaluation is unified under an internal helper `isExpired` implementing Chief Architect Ruling R3, ensuring cart preview and order redemption behave identically and fail closed against malformed timestamps. Caller clocks (`now`) are validated before executing any I/O under Ruling R9, rejecting non-finite values with a `TypeError` to prevent fail-open bypasses. Ledger shapes are strictly validated under Ruling R8, returning `'invalid_user_uses'` for corrupt non-plain-object payloads while cleanly supporting expand-on-write under Ruling R6 for absent and null ledgers. Schema documentation comments are maintained across commits (Constitution §1, 03 Documentation §6) and formal sequentially numbered ADR documents are persisted in `docs/adrs/` (`ADR-001`, `ADR-002`, `ADR-003`).

### Quality, Testing & Blast Radius
- **Zero Supply Chain Footprint**: 0 runtime or development dependencies added; fully verified using Node.js built-in test runners.
- **Rigorous Concurrency & Security Gates**: 20-way concurrency race tests guarantee zero double-spends under high-contention flash sales (`uses <= maxUses` asserted via `kv.get` read-backs). Prototype pollution mitigations (`Object.hasOwn` and computed property spreading) guarantee that special object keys (`'__proto__'`, `'constructor'`, `'toString'`) cannot bypass per-user quotas.
- **Verifiable I/O Budget**: Asserts exactly 1 `kv.update` call and 0 `kv.get` calls per successful invocation, and 0 gets / 0 updates on invalid caller clocks (`previewCoupon`: verified in Commit 1; `redeemCoupon`: verified in Commit 2), eliminating pre-flight race windows. Verified independently using `test/kvStubs.js`.
- **Decoupled Two-Commit Delivery**: Work is split into two commits:
  - Commit 1: `previewCoupon` expiration and clock fix, `test/kvStubs.js`, `ADR-001-shared-expiry-helper.md`, `ADR-002-staged-delivery.md`, Repro 2, Repro 3, and preview clock tests. Passes `npm test` completely independently with 5/5 passing tests.
  - Commit 2: `redeemCoupon` introduction, `ADR-003-coupon-counters-on-document.md`, Repro 1 (run red prior to editing `src/coupons.js`), redeem clock test, and full redemption test matrix (all 30 tests pass).
- **Immutable ADR Rollback Plan**: Rollback is staged so that callers stop calling `redeemCoupon` before Commit 2's code is reverted. Rollback reverts only Commit 2's `src/` and `test/` changes, keeping `ADR-003` in `docs/adrs/` and superseding it with `ADR-004` under 03 Documentation §4, preserving the cart preview fix intact and avoiding caller runtime exceptions under Constitution §7 and §8. Increments committed to KV prior to rollback remain permanent under Ruling R5.


## Council Lead's Rationale
# Response to Objections

### Objection 1: Commit 1 Test Isolation & Staged Suite Partitioning (Resolved)
- **Chief Engineer's Finding**: In Draft v6, the rollout stated that Commit 1 "adds reproduction and clock tests in `test/coupons.test.js`", but Repro 1 asserts `typeof redeemCoupon === 'function'`, FR-001 asserts exported keys match `['getCoupon', 'previewCoupon', 'redeemCoupon']`, and NFR-001 stated that clock checks are verified independently in both commits. If Repro 1 or `redeemCoupon` tests were included in Commit 1, Commit 1 would fail `npm test` on its own, violating the independent passing invariant required by Constitution §5 and §8 and Ruling 1. Furthermore, the draft did not specify the exact partition of tests across commits.
- **Council Lead Response & Resolution**: The Chief Engineer's objection is empirically sound and adopted in full without rebuttal:
  1. **Explicit Commit-Level Test Partitioning**: Both the Automated Test Matrix and the Traceability Matrix in the PRD now feature an explicit **Commit** column defining the exact allocation of test cases across commits:
     - **Commit 1 (`test/coupons.test.js` + `test/kvStubs.js`)**: Contains the two existing baseline tests (`'previews a discount'`, `'rejects unknown and expired codes'`), Repro 2 (`'previews discount and rejects expired ISO string coupons (FR-008, Repro 2)'`), Repro 3 (`'rejects non-finite now with TypeError before any I/O in previewCoupon (FR-009, R9, Repro 3)'`), and the `previewCoupon` 0-I/O counting test. This suite executes and passes cleanly (5 of 5 tests passing, 0 failing) independently in Commit 1.
     - **Commit 2 (`test/coupons.test.js`)**: Adds Repro 1 / FR-001 (`'exports exactly getCoupon, previewCoupon, redeemCoupon with arity 3 and no releaseCoupon (FR-001, R5, Repro 1)'`), the `redeemCoupon` clock validation test (`'rejects non-finite now with TypeError before any I/O in redeemCoupon (FR-009, R9)'`), and the complete 24-case redemption and concurrency test matrix.
  2. **NFR-001 Specification**: Updated to explicitly state: "`previewCoupon`: verified in Commit 1; `redeemCoupon`: verified in Commit 2, using `createCountingKv` from `test/kvStubs.js`."
  3. **Repro 1 Red Run Timing (Ruling 4)**: The Reproduction & Defect Tests section and Rollout section explicitly specify that the executor executes Repro 1 red against the unmodified `6ab10ff` codebase immediately before applying Commit 2's modifications to `src/coupons.js`, retaining the failing test output in the execution log. Repros 2 and 3 are executed red against `6ab10ff` before applying Commit 1.
  4. **Rollout and Executive Summary Synchronization**: Both sections now explicitly describe this two-phase test suite delivery, guaranteeing that Commit 1 passes `npm test` completely independently prior to Commit 2.

## Chief Engineer's Open Objections
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 1

**Verified at `6ab10ff`.** These are things I checked directly:
- `npm test` (`node --test test/*.test.js`) passes 3 of 3, with 0 failing. Two tests are in `test/coupons.test.js` and one is in `test/wallet.test.js:7`.
- **Repro 2 holds.** `previewCoupon(kv,'HALLOWEEN15',5000,NOW)` returns `{ ok: true, discountCents: 750 }`. The check at `src/coupons.js:17` compares a number with an ISO string, and that comparison is always false.
- **Repro 3 holds.** `previewCoupon(kv,'SUMMER25',5000,null)` returns `{ ok: true, discountCents: 1250 }`. Passing `null` skips the default at `src/coupons.js:14`, and `null >= epoch` is false, so expiry is never applied.
- **Repro 1 holds.** `typeof redeemCoupon === 'undefined'` and the module exports only `['getCoupon','previewCoupon']` (`src/coupons.js:21`).
- **`kv.update` behaves as the draft relies on.** It runs one call at a time per key, deep-copies the value with `structuredClone`, writes nothing when the closure returns `undefined`, and resolves to the closure's return value (`src/kv.js:21-32`). That matches the closure and outcome-variable design in FR-006/FR-007 and the pattern at `src/wallet.js:10-18`.
- **`redeemCoupon.length === 3` is correct.** A parameter with a default does not count toward a function's arity.
- **`docs/` does not exist today** (`ls docs` returns "No such file or directory"). So FR-011 really does create `docs/adrs/`, and `ADR-001` is the right first number.
- **The v6 objection is resolved.** Each test now has an explicit Commit column. Commit 1 includes no test that needs `redeemCoupon`, and `test/kvStubs.js` lands in Commit 1, so Commit 1's tests can pass without Commit 2.

1. **The test counts in the pass criteria disagree with the test matrix and with what `npm test` will actually report, so they can't be checked as written.** (Constitution §5 Fixed Means Tested; advisory contract verification rule 4.) The draft says Commit 1 passes "5/5 tests passing: 2 existing + Repro 2 + Repro 3 + preview clock 0-I/O test" and Commit 2 passes "all 30 tests". It says this in Success Metrics, in the Test Plan's Reproduction section, in Rollout, and in the Executive Summary. The actual numbers are different:
   - **`npm test` also runs the wallet test.** The script in `package.json:5` runs `node --test test/*.test.js`, which picks up `test/wallet.test.js`. At baseline that already makes 3 tests, not 2.
   - **Commit 1 rows:** the Automated Test Matrix lists 5 tests in `test/coupons.test.js`:
     - the 2 existing tests
     - Repro 2
     - Repro 3, which is itself the 0-I/O counting test
     - `allows omitted or undefined now in previewCoupon...`

     The prose instead describes the 0-I/O test as a separate test and leaves out the "omitted/undefined" test. With the wallet test, `npm test` will report **6**, not 5.
   - **Commit 2 rows:** the matrix lists **27** new tests. The Lead's response also counts 3 named tests plus a "24-case" matrix, which is 27. That gives 5 + 27 = **32** tests in `test/coupons.test.js`, and **33** under `npm test`, not 30.

   An executor checking "5/5" or "30 pass" would see a mismatch even with a correct implementation. Either a matrix test gets dropped to hit the number, or the stated pass criterion is quietly broken.

   A smaller ambiguity is in the same area. The Constitution §5 compliance text and the Repro 1 protocol say to run Repro 1 red "against unmodified `src/coupons.js` at `6ab10ff`". Elsewhere the draft says to run it "against `src/coupons.js` before applying Commit 2's modification", and at that point the file is in its Commit 1 state, not `6ab10ff`. Both states lack `redeemCoupon`, so Repro 1 fails either way, but the executor needs one defined procedure.

   **Required change:**
   - Replace each count with the numbers the matrix produces:
     - Commit 1: `test/coupons.test.js` has 5 tests and `npm test` reports 6 pass, 0 fail.
     - Commit 2: `test/coupons.test.js` has 32 tests and `npm test` reports 33 pass, 0 fail.
   - Or drop the counts and require "every matrix row for that commit is present and `npm test` reports 0 failing".
   - Make the Commit 1 prose list the same 5 tests as the matrix.
   - State one Repro 1 red-run state. The Commit 1 tree before `src/coupons.js` is edited is the accurate one.

Not checked:
- The production Redis/Lua implementation of `update` behind the claim at `src/kv.js:17`. It cannot be verified from this repository, and the draft correctly lists it under Unverified Claims, protected by the retry-stub test.
- The admin tool behind the ISO-date claim at `test/fixtures.js:7`, which is not in this repository.
- Any upstream order-placement caller, which is needed for the staged rollback's "callers stop calling `redeemCoupon` first" step. It is not in this repository.
- The contents of the three ADRs. The draft only summarises them, so whether each one follows the 03 Documentation §4 template and stays under 150 lines can only be checked once they are written.
- The Node.js version in use (needed for `Object.hasOwn` and `structuredClone`). There is no `engines` field or `.nvmrc`. The local toolchain ran the suite successfully.
- No linter or formatter is configured in `package.json`, so none was run.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by lead_pm, draft v1): What is the binding return structure for redeemCoupon on success, and what is the exact taxonomy of failure reason strings when rejecting redemption?
  RULING: On a committed redemption redeemCoupon MUST return exactly { ok: true, percentOff } where percentOff is the finite number on the coupon document at commit time; every rejection MUST return exactly { ok: false, reason } with reason one of unknowncode, expired, usagelimitreached, userlimitreached, missinguserid, decided inside the kv.update closure in that order, and missinguserid applies only when perUser is a finite number and userId is null, undefined, or ''; a rejection leaves the stored document unchanged, which node --test test/coupons.test.js asserts per reason plus a kv.get read-back. — This follows the { ok, reason } outcome convention in src/wallet.js, Constitution §2 (the guard wraps the write and fails closed), and §4 (the reason is the check that actually fired).
- R2 (asked by lead_pm, draft v1): Under the single-key atomic kv.update contract, should per-user redemption tracking be stored inside the coupon object at coupon:<CODE (e.g., userUses: { [userId]: number }) to satisfy Constitution Invariants 1 (Single Source of Truth) and 2 (Guards Wrap Outcomes)?
  RULING: Redemption counters MUST exist only on the same coupon:<CODE record getCoupon already reads, after that module's existing code normalization, as uses plus userUses: { [userId]: integer }; one kv.update closure MUST apply both limit checks and then increment both counters by 1 from a base of Number.isFinite(n) ? n : 0, and a finite maxUses or perUser is the only form that caps redemption (null means uncapped). — kv.update in src/kv.js is single-key, so Constitution §1 (one source of truth) and §2 (the guard wraps the only write) require both quotas on that document; compliance is one successful redeem whose kv.get shows both counters increased by 1, and the 20-way race tests in which exactly one call returns ok: true.
- R3 (asked by lead_pm, draft v1): Must date expiration evaluation normalize both numeric epoch millisecond timestamps and ISO-8601 strings to structurally resolve the NaN comparison defect exhibited in test/fixtures.js:8?
  RULING: src/coupons.js MUST expose one expiry helper used by both redeemCoupon and previewCoupon: null or undefined expiresAt means not expired, a finite number is epoch milliseconds, a string is converted with Date.parse, and any other value or a non-finite parse is expired; the coupon is expired exactly when now = expiryMs. — JavaScript evaluates number = isoString as false because the string becomes NaN, which is the defect class on the ISO expiresAt in test/fixtures.js, so Constitution §3 requires one normalizer and §1 requires preview and redeem to agree; compliance is the numeric and ISO expiry tests plus a single conversion site in src/coupons.js.
- R4 (asked by chief_engineer, round 1): When perUser is not a finite number and userId is null/undefined/'', or not a string (e.g. an object turned into "[object Object]"), should redeemCoupon still increment userUses[String(userId)] as R2's "increment both counters" suggests, skip the per-user increment, or reject? Should whitespace-only and non-string userIds be treated as missing?
  RULING: A usable userId is only a string whose trim() is non-empty; null, undefined, '', whitespace-only, and every non-string are missing, and the only userUses key allowed is that trimmed string (never String(userId)). When perUser is a finite number and the id is missing, the kv.update closure MUST write nothing and redeemCoupon MUST return { ok: false, reason: 'missinguserid' }; when perUser is not finite and the id is missing, the closure MUST increment uses by 1, leave userUses unchanged, and return { ok: true, percentOff } only if the other commit checks pass; when the id is present, userUses[id] MUST increment by 1 from Number.isFinite(n) ? n : 0 whether or not perUser caps. This narrows R2 only for a missing id. Compliance is node --test test/coupons.test.js: missinguserid plus an unchanged kv.get for null, undefined, '', '   ', and {a:1}; a perUser: null call with userId null increments uses by 1 and adds no userUses key; ' u1 ' is stored as userUses.u1. — Untrusted identity is data (Constitution §9) and a per-user cap must fail closed without a real id (Constitution §2). Writing keys such as "null" or "[object Object]" would collapse distinct callers onto one counter and break the single userUses map R2 keeps on coupon:<CODE (Constitution §1).
- R5 (asked by chief_engineer, round 1): With the Operator-fixed signature (kv, code, userId, now) and no order or idempotency key, is a retried call after a commit allowed to use the coupon twice? And is a matching releaseCoupon (compensation for failed or cancelled orders) in scope, or must the PRD record that a failed order permanently uses up the coupon?
  RULING: redeemCoupon stays (kv, code, userId, now) and is not idempotent: each committed call consumes one use, a later call with the same arguments is a new redemption that succeeds only when maxUses and perUser still allow it, and the caller MUST treat { ok: true } as consumed even if the order then fails. releaseCoupon, an order id, and an idempotency key MUST NOT be added, and the PRD MUST state that this change permanently consumes the coupon and that compensation for a failed or cancelled order is a later task. Compliance is that src/coupons.js exports no releaseCoupon, and two sequential redeems of one perUser: 1 coupon yield exactly one { ok: true } and one { ok: false, reason: 'userlimitreached' } with uses increased by 1, asserted by node --test test/coupons.test.js. — The Operator fixed the signature and the draft places un-redeem outside this task, so an idempotency or compensation API would expand scope. Constitution §8 is met by reverting this additive field, which needs no release path in this change.
- R6 (asked by chief_engineer, round 1): Coupons that already have uses  0 have no userUses history (e.g. WELCOME10, uses: 1412, perUser: 1). Is a backfill required before launch, or is letting earlier redeemers redeem once more an accepted risk under Constitution §8?
  RULING: No backfill runs and none is required: uses already stored on coupon:<CODE remains the global counter, userUses is created only by new redemptions, and a customer with no userUses entry MAY redeem up to perUser once more. The PRD MUST record that one-time under-enforcement as accepted, MUST keep the stored uses value, and MUST add no migration. Compliance is node --test test/coupons.test.js loading a coupon with a positive uses, perUser: 1, no userUses, and maxUses above uses, redeeming once, and kv.get showing uses increased by 1 and userUses[userId] === 1. — Constitution §8's expand-contract plan here is expand-on-write, because the coupon document has no per-user ledger a backfill could read. Inventing prior user ids, or treating a missing userUses as exhausted, would fabricate state (Constitution §1, §4) or lock out every customer, a larger blast radius than one extra redemption.
- R7 (asked by chief_engineer, round 1): R1 requires percentOff to be "the finite number on the coupon document". If the stored percentOff is missing or not finite, should redeemCoupon reject, and with which reason (the taxonomy has none), or commit and return it as is?
  RULING: After the closure decides unknowncode, expired, usagelimitreached, userlimitreached, and missinguserid in that order, and before it increments any counter, it MUST reject a percentOff for which typeof c.percentOff !== 'number' or Number.isFinite(c.percentOff) is false: write nothing and return { ok: false, reason: 'invalidpercentoff' }. This adds exactly one reason to the R1 taxonomy. A finite number, including 0, MUST be committed and returned unchanged, with no coercion and no default; other range checks are out of scope. Compliance is node --test test/coupons.test.js: missing, NaN, Infinity, and '10' return invalidpercentoff with uses and userUses unchanged, and percentOff: 0 commits and returns { ok: true, percentOff: 0 }. — R1 allows success only when percentOff is the finite number on the document at commit time, so a non-finite value has no legal success payload and must fail closed (Constitution §2). Reusing an existing reason would report a check that did not fire (Constitution §4).
- R8 (asked by chief_engineer, round 2): When a coupon:<CODE document has a userUses that is present but not a plain object (e.g. a string, array, number or boolean), should redeemCoupon reject without writing, and with which reason (none of the current reasons fits), or treat it as {} and overwrite it on the next write? Treating it as {} erases every customer's per-user history for that coupon.
  RULING: If userUses is null or undefined, treat it as an empty map under R6; if it is present and is not a plain object (a non-array object whose prototype is Object.prototype or null), the kv.update closure MUST write nothing and redeemCoupon MUST return { ok: false, reason: 'invaliduseruses' }, checked after usagelimitreached and before userlimitreached, missinguserid, invalidpercentoff, and any counter increment (including when perUser is not finite), leaving the stored userUses value unchanged. Non-finite counts on a plain object stay on R2 (Number.isFinite(n) ? n : 0) and MUST NOT use this reason. Compliance is node --test test/coupons.test.js: a string, number, boolean, or array userUses returns invaliduseruses with kv.get unchanged; null or absent userUses still follows R6; maxUses already exhausted with a corrupt userUses returns usagelimitreached and writes nothing. — A non-map cannot be read as the per-user ledger, so the guard must fail closed and leave the stored document unchanged (Constitution §1, §2, §8). A new reason is required so the result names the check that fired (Constitution §4), and null stays absent so R6 expand-on-write is unchanged.
- R9 (asked by chief_engineer, round 4): When the caller passes a now that is not a finite number (for example null, NaN, or a string), what should redeemCoupon and previewCoupon do? Today null skips the default parameter and NaN = x is false, so expiry is never enforced. R3 decides how expiresAt is normalized but says nothing about now, and the R1/R7/R8 reason list has no reason for this case. The options are: (a) treat it as expired and return { ok: false, reason: 'expired' }; (b) add a new reason such as invalidnow; or (c) throw a TypeError as a programmer error, since src/wallet.js:3 limits { ok, reason } to "expected failures".
  RULING: A usable now is only typeof now === 'number' && Number.isFinite(now); an omitted argument or undefined is the only value that selects the default Date.now() on both redeemCoupon and previewCoupon, and every other value (null, NaN, ±Infinity, a string, a boolean, or an object) MUST reject the returned promise with a TypeError whose message contains now, thrown before any kv.get or kv.update, with no write and no new reason string (expired MUST NOT be reused and now MUST NOT be passed through Date.parse). Compliance is node --test test/coupons.test.js: for null, NaN, and '2026-11-01T00:00:00.000Z', both functions reject with that TypeError, the counting wrapper records 0 gets and 0 updates, and kv.get of the coupon is unchanged; a call that omits now or passes undefined does not reject with TypeError. — now is a caller clock, not coupon state, so it is a programmer error outside the { ok, reason } taxonomy reserved for expected coupon failures, and reporting expired would name a check that did not fire (Constitution §4). The throw happens before the write so a non-finite now cannot make now = expiry false and skip expiry (Constitution §2).

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | MINOR | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
MINOR means the objection is right but should not block shipping: naming, style, wording, a nice-to-have test. Use STANDS only for a defect that should block: wrong behaviour, a broken caller, a security or data-loss risk, a missing test for a changed behaviour.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.