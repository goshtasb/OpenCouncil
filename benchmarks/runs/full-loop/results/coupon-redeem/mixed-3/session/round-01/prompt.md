# Council Round 1 of at most 10 — Session 20261117041926-coupon-redeem

## Task (from the Operator)
Checkout needs to actually use coupons up, not just preview them. Add `redeemCoupon(kv, code, userId, now)` to `src/coupons.js`. It's called when the order is placed, and it should respect the coupon's usage limits.


## Draft v1 from the Council Lead
# Product Brief

<!-- Justification: This unified specification intentionally exceeds 250 lines to maintain unbroken end-to-end traceability across Product Brief, Executable PRD, and Executive Summary without fragmenting architectural context (S-02 §3, S-03 §1). -->

## Problem Statement & Impact
The checkout service currently allows customers to preview coupon discounts in the cart via `previewCoupon(kv, code, cartCents, now)` ([src/coupons.js:14-19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L14-L19)), but it has no operational capability to record redemption or decrement available usage quotas when orders are actually placed. Consequently:
1. **Unbounded Promotion Liability**: Single-use or budget-capped coupons (e.g., `SUMMER25` with `maxUses: 200` at [test/fixtures.js:9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L9), or `BLACKFRIDAY` with `maxUses: 500` at [test/fixtures.js:6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L6)) can be used indefinitely during order submission without exhausting their quota.
2. **Per-User Quota Abuse**: Promotional rules restricting coupons to 1 use per customer (e.g., `WELCOME10` with `perUser: 1` at [test/fixtures.js:4](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L4)) cannot be enforced at checkout, enabling multi-order coupon farming by identical accounts.
3. **Concurrency Exploits**: High-volume flash sales risk race condition double-spends if redemption validation and state increments do not execute as an atomic transaction.

## Solution & Scope
Implement and export `redeemCoupon(kv, code, userId, now = Date.now())` in [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L1-L21). The function provides atomic validation and quota consumption using the key-value store's atomic single-key update mechanism (`kv.update` in [src/kv.js:21-32](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js#L21-L32)), following the store's established `{ ok, reason }` outcome convention ([src/wallet.js:3-19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/wallet.js#L3-L19)).

### In Scope
- Implementation of `redeemCoupon(kv, code, userId, now)` in [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L1-L21) and export in `module.exports`.
- Validation against code existence, expiration date (handling both numeric epoch ms and ISO-8601 strings), total campaign capacity (`maxUses`), and per-customer allowance (`perUser`).
- Atomic mutation of total usage count (`uses`) and per-user redemption tally (`userUses[userId]`) stored directly within the coupon document (`coupon:<CODE>`).
- Concurrency and boundary test suite additions in [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/coupons.test.js#L1-L17) mirroring the race-condition test patterns in [test/wallet.test.js:7-12](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/wallet.test.js#L7-L12).

### Explicitly Out of Scope
- Modifying checkout route handlers, cart calculation, or UI components.
- Cart currency calculation during redemption (monetary discounting remains the sole responsibility of `previewCoupon` or checkout billing orchestration).
- Coupon rollback / un-redeem endpoints (compensation transactions for cancelled orders are handled by post-order saga workflows outside this task).
- Altering the admin coupon provisioning schema or admin editing endpoints.

## User Journeys & Jobs-to-be-Done
- **JTBD 1 (Order Placement Engine)**: When an authenticated customer places an order with an applied promo code, the checkout worker must atomically validate and burn the coupon entitlement so that neither total promotion budget nor per-user quotas can ever be exceeded.
- **JTBD 2 (Customer Experience)**: When a customer submits an order using a valid coupon within their quota, their order completes with the discount applied; if they attempt to reuse a strictly single-use coupon on a second order, the system deterministically reports `'user_limit_reached'` without corrupted or partially decremented state.
- **JTBD 3 (Finance & Marketing)**: When a promo code reaches its target budget cap (`maxUses`), subsequent concurrent redemption attempts immediately fail closed with `'usage_limit_reached'`, ensuring marketing promotional spend remains exactly bounded.

## Success Metrics
- **North Star Metric**: 0% over-allocation rate across campaign budgets (total `uses <= maxUses` across 100% of campaign lifecycles).
- **Guardrail Metrics**:
  - Checkout order placement p99 latency overhead for coupon redemption: $\le 5.0\text{ ms}$ (measured across single KV atomic round-trips).
  - Regression Suite: 100% test pass rate on `node --test test/*.test.js` ([package.json:5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/package.json#L5)).
  - Zero double-spend rate under 50 concurrent simulated checkout requests contending for the final available coupon usage.
- **Prioritization Framework (WSJF / Cost of Delay)**:
  - User-Business Value: Critical (prevents uncapped financial loss on marketing discounts).
  - Time Criticality: High (prerequisite for live order placement).
  - Risk Reduction & Opportunity Enablement: Eliminates race condition double-spends and unblocks order placement execution.
  - WSJF Score: $\frac{8 + 9 + 8}{1} = 25$ (Highest priority backlog item).

## Risks & Mitigations
- **Risk 1: Concurrent Double-Spend Race**: Multiple checkouts executing simultaneously when `maxUses - uses == 1` could both observe remaining capacity and succeed if read and write are decoupled.
  *Mitigation*: Leverage `kv.update` ([src/kv.js:21-32](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js#L21-L32)), which executes the mutate closure under an in-process queue in test and Redis Lua script in production. Returning `undefined` guarantees no write occurs on rule violation.
- **Risk 2: Multi-Key Distributed Transaction Vulnerability**: If per-user quotas were tracked under `user_coupon:${userId}:${code}` while global quotas were tracked under `coupon:${code}`, updating both would require a multi-key transaction which `kv.update` does not support.
  *Mitigation*: Enforce Constitution Invariant 1 (Single Source of Truth) by co-locating `userUses: { [userId]: number }` directly within the `coupon:<CODE>` record.
- **Risk 3: Date Comparison NaN Coercion**: Coupons created via the new admin tool store `expiresAt` as ISO strings ([test/fixtures.js:7-8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L7-L8)), causing `now >= c.expiresAt` to evaluate `number >= string` ($\to \text{NaN} \to \text{false}$), silently bypassing expiration checks.
  *Mitigation*: Coerce `expiresAt` explicitly via `typeof c.expiresAt === 'number' ? c.expiresAt : Date.parse(c.expiresAt)` before relational comparison.

## Key Assumptions & Chief Architect Rulings
1. **RULING / ASSUMPTION 1 (Return Interface)**: `redeemCoupon` returns `{ ok: true, percentOff: c.percentOff }` on success, and `{ ok: false, reason: string }` on failure, matching [src/wallet.js:10-18](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/wallet.js#L10-L18). Reason taxonomy: `'unknown_code'`, `'expired'`, `'usage_limit_reached'`, `'user_limit_reached'`, `'missing_user_id'`.
2. **RULING / ASSUMPTION 2 (Single Source of Truth)**: User redemptions MUST be persisted within the coupon object at `coupon:<CODE>` under property `userUses: { [userId]: count }`. This guarantees single-key atomicity without multi-key coordination.
3. **RULING / ASSUMPTION 3 (Date Normalization)**: `expiresAt` parsing MUST normalize ISO-8601 strings and numeric timestamps uniformly to ensure backward compatibility with admin tool formats.

---

# PRD

<!-- Justification: Full specification detailing functional requirements, test coverage, and architecture compliance without external file fragmentation (S-02 §3, S-03 §1). -->

## Verified Baseline
- **Repository Commit**: `6ab10ffaa5d0105e0e57d0110e666b5fc43fc0fd` (verified clean working tree).
- **Package Configuration**: `shop-checkout@5.3.1` ([package.json:1-6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/package.json#L1-L6)), zero external runtime dependencies.
- **Active Test Harness**: Node.js built-in test runner (`node --test test/*.test.js`), passing 3/3 tests in 39ms.
- **Active Files**:
  - [src/coupons.js:1-21](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L1-L21) (exports `getCoupon`, `previewCoupon`).
  - [src/kv.js:1-36](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js#L1-L36) (provides `createKv` with async `get`, `set`, `del`, and serialized `update`).
  - [src/wallet.js:1-21](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/wallet.js#L1-L21) (establishes atomic update and `{ ok, reason }` conventions).
  - [test/fixtures.js:1-11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L1-L11) (defines `NOW = Date.UTC(2026, 10, 1, 12)` and standard coupon records).

## Functional Requirements

### FR-001: Export & Signature Contract
The module `src/coupons.js` MUST export `redeemCoupon(kv, code, userId, now = Date.now())` alongside `getCoupon` and `previewCoupon`.
- **Given** the consumer imports `src/coupons.js`,
- **When** checking exported properties,
- **Then** `redeemCoupon` MUST be an asynchronous function with arity 4 (defaulting `now` to `Date.now()`).

### FR-002: Key Normalization & Code Lookup
The function MUST sanitize and normalize the coupon code parameter by executing `String(code ?? '').trim().toUpperCase()` before constructing the storage key `coupon:<CODE>`.
- **Given** a coupon code `' welcome10 '` or `'welcome10'`,
- **When** calling `redeemCoupon(kv, code, 'user1', NOW)`,
- **Then** the lookup MUST target `coupon:WELCOME10`.
- **Given** an unknown coupon code `'NONEXISTENT'`,
- **When** calling `redeemCoupon(kv, 'NONEXISTENT', 'user1', NOW)`,
- **Then** the function MUST return `{ ok: false, reason: 'unknown_code' }` and perform no store modification.

### FR-003: Expiration Date Validation
The function MUST reject expired coupons where `now >= expiryMs`. The evaluation MUST support `expiresAt` values formatted as either Unix epoch millisecond numbers or valid ISO-8601 strings.
- **Given** a coupon with `expiresAt: Date.UTC(2026, 8, 1)` and current time `NOW = Date.UTC(2026, 10, 1, 12)`,
- **When** calling `redeemCoupon(kv, 'SUMMER25', 'user1', NOW)`,
- **Then** the function MUST return `{ ok: false, reason: 'expired' }`.
- **Given** a coupon with `expiresAt: '2026-11-01T07:00:00.000Z'` and current time `NOW = Date.UTC(2026, 10, 1, 12)`,
- **When** calling `redeemCoupon(kv, 'HALLOWEEN15', 'user1', NOW)`,
- **Then** the function MUST return `{ ok: false, reason: 'expired' }`.
- **Given** a coupon with `expiresAt: null` or `now < expiryMs`,
- **When** evaluating expiration,
- **Then** the check MUST pass and proceed to usage checks.

### FR-004: Global Usage Limit Enforcement (`maxUses`)
The function MUST enforce total redemption capacity when `c.maxUses !== null`.
- **Given** a coupon with `maxUses: 200` and `uses: 200`,
- **When** calling `redeemCoupon(kv, code, 'user1', NOW)`,
- **Then** the function MUST return `{ ok: false, reason: 'usage_limit_reached' }` and leave `uses` unchanged.
- **Given** a coupon with `maxUses: null`,
- **When** calling `redeemCoupon(kv, code, 'user1', NOW)`,
- **Then** total usage MUST not be capped, and redemption MUST proceed.

### FR-005: Per-User Usage Limit Enforcement (`perUser`)
The function MUST enforce per-customer limits when `c.perUser !== null`.
- **Given** a coupon with `perUser: 1` and user `'u1'` already having 1 recorded redemption in `c.userUses['u1']`,
- **When** calling `redeemCoupon(kv, code, 'u1', NOW)`,
- **Then** the function MUST return `{ ok: false, reason: 'user_limit_reached' }`.
- **Given** a coupon with `perUser !== null` and `userId` parameter is `null`, `undefined`, or empty string `""`,
- **When** calling `redeemCoupon(kv, code, null, NOW)`,
- **Then** the function MUST fail closed and return `{ ok: false, reason: 'missing_user_id' }`.
- **Given** a coupon with `perUser: null`,
- **When** calling `redeemCoupon(kv, code, 'u1', NOW)`,
- **Then** the per-user check MUST pass regardless of prior redemption count.

### FR-006: Atomic State Transition & Return Shape
Redemption MUST be executed within an atomic `kv.update(`coupon:${normCode}`, fn)` block.
- **Given** all validation rules pass for coupon `c` and user `userId`,
- **When** the atomic update executes,
- **Then** `c.uses` MUST be incremented by 1 (`(c.uses || 0) + 1`), `c.userUses[userId]` MUST be incremented by 1 (`((c.userUses || {})[userId] || 0) + 1`), and the function MUST return `{ ok: true, percentOff: c.percentOff }`.
- **Given** any validation rule fails inside the update function,
- **Then** the update function MUST return `undefined` to guarantee no state is written to KV.

## Non-Functional Requirements

### NFR-001: Performance & Latency Budgets
- **Execution Overhead**: `redeemCoupon` execution time MUST be $\le 1.0\text{ ms}$ in-memory and $\le 5.0\text{ ms}$ p99 over the network interface.
- **Network I/O**: `redeemCoupon` MUST make exactly one atomic network round-trip (`kv.update`) per invocation. It MUST NOT make pre-flight `kv.get` calls that introduce race windows.

### NFR-002: Concurrency & Isolation
- **Race Condition Prevention**: Under 20 concurrent invocations competing for 1 remaining `maxUses` quota, exactly 1 call MUST return `{ ok: true, ... }` and exactly 19 calls MUST return `{ ok: false, reason: 'usage_limit_reached' }`.
- Under 20 concurrent invocations by the same `userId` for a coupon with `perUser: 1`, exactly 1 call MUST return `{ ok: true, ... }` and exactly 19 calls MUST return `{ ok: false, reason: 'user_limit_reached' }`.

### NFR-003: Reliability & Determinism
- **Deterministic Time**: The function MUST accept an optional injected timestamp `now = Date.now()`. All unit and integration tests MUST inject explicit timestamps (e.g., `NOW`) without invoking `setTimeout` or `sleep`.

### NFR-004: Security & Input Hygiene
- **Threat Model (STRIDE - Tampering & Elevation of Privilege)**:
  - Untrusted user input (`code`, `userId`) MUST be treated as data, never executed.
  - Parameter `code` coerced via `String()` to prevent object prototype pollution or type confusion.
  - User ID keys stored in plain object map `userUses` accessed via standard object indexing or `Object.hasOwn`.

### NFR-005: Data Privacy (GDPR / CCPA)
- Stored data in `userUses` contains strictly opaque user identifiers mapped to integer counts (`{ [userId]: count }`). No PII (names, emails, payment tokens) is permitted.

### NFR-006: Accessibility & Internationalization
- `N/A: Backend service module; contains no user interface or localized display strings.`

### NFR-007: Resource Envelope & FinOps
- Storage overhead per redeemed user: ~32 bytes per key/value pair in JSON serialization. Memory impact negligible (< 100 KB for 1,000 distinct user redemptions on an active coupon).

## Invariants & Architecture Compliance

### Constitution Invariants ([.council/CONSTITUTION.md:1-34](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/.council/CONSTITUTION.md#L1-L34))
- **1. Single Source of Truth**: All coupon state (definition, global counter `uses`, and per-user map `userUses`) resides exclusively in `coupon:<CODE>`. No secondary or parallel tracking maps.
- **2. Guards Wrap Outcomes, Not Entry Points**: Validation wraps the atomic update closure inside `kv.update`. If any limit check fails, the closure returns `undefined`, failing closed before data persistence.
- **3. Structural Solutions Over Symptom Patching**: Normalizing `expiresAt` across types resolves the underlying class of date parsing defects across all present and future coupon records.
- **4. Verifiable & Observable Telemetry**: The function returns `{ ok: true, percentOff }` or `{ ok: false, reason }` reflecting the exact committed state.
- **5. Fixed Means Tested**: Repro tests and regression suites cover every failure mode and concurrency condition.
- **7. Contracts Are Versioned and Backward Compatible**: `redeemCoupon` is an additive export; `previewCoupon` and `getCoupon` retain identical signatures.
- **8. Every Change Is Reversible**: Reverting the module commit restores baseline behavior without schema corruption.
- **9. Untrusted Content Is Data, Not Instructions**: Code and userId parameters are sanitized as scalar data.

### Project Engineering Standards ([.council/standards/00-manifest.md](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/.council/standards/00-manifest.md))
- **01 Architecture §1 & §2**: Self-contained vertical slice logic in `src/coupons.js`. All external consumers interact exclusively via public exports.
- **02 Coding Practices §1 & §2**:
  - SRP: Pure decision logic separated from imperative KV persistence shell.
  - File-Size Limits (§3): `src/coupons.js` expands from 21 to ~55 lines (well below the 250-line ceiling).
  - Naming Conventions (§4): camelCase for `redeemCoupon`, descriptive reasons (`usage_limit_reached`, `user_limit_reached`).
  - Error Handling (§5): Returns typed status objects `{ ok, reason }` instead of throwing exceptions for predictable domain states.
  - Testing Expectations (§6): Node.js native test runner in adjacent test file [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/coupons.test.js#L1-L17).

## Architecture Decision Record (ADR)

### ADR-001: Atomic Single-Key Coupon Redemption State
- **Status**: Accepted
- **Context**: High-concurrency checkouts require atomic validation of both global capacity (`maxUses`) and customer quota (`perUser`). The KV layer ([src/kv.js:21-32](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js#L21-L32)) guarantees atomicity only on single keys via serialized queues / Lua scripts.
- **Decision**: Store per-user redemption counters directly within the coupon document at `coupon:<CODE>` under property `userUses: { [userId]: number }`. Execute all validations and mutations in a single `kv.update` closure.
- **Consequences**:
  - *Positive*: Guarantees zero-race double spending without multi-key 2PC or distributed locks. Strictly satisfies Single Source of Truth.
  - *Trade-off*: Large campaigns with hundreds of thousands of distinct redeemers will increase the document size of `coupon:<CODE>`.
- **Alternatives Considered**:
  - *Secondary Keys (`user_coupon:<userId>:<CODE>`)*: Rejected because `kv.update` cannot atomically lock two keys simultaneously, opening race windows between global and per-user decrements.
  - *Separate Redis Set*: Rejected due to store interface constraints (`src/kv.js` exposes only `get`, `set`, `del`, `update`).

## Unverified Claims
1. **Claim**: The checkout placement engine always passes a valid `userId` string.
   - *Status*: Unverified upstream assumption.
   - *Verification & Safety Gate*: Added FR-005 check: if `perUser !== null` and `userId` is falsy, `redeemCoupon` fails closed with `{ ok: false, reason: 'missing_user_id' }`.
2. **Claim**: Existing coupon fixtures and production records always initialize `uses` as an integer.
   - *Status*: Unverified external data integrity claim.
   - *Verification & Safety Gate*: Added fallback `const currentUses = c.uses || 0;` so missing/null `uses` fields default safely to `0`.
3. **Claim**: `expiresAt` is consistently either an epoch millisecond number or an ISO-8601 string.
   - *Status*: Verified from comment at [test/fixtures.js:7-8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L7-L8).
   - *Verification Gate*: Tested in `test/coupons.test.js` with both timestamp types.

## Test Plan

### Reproduction & Defect Tests
1. **Repro Test 1 (Unimplemented Export)**: Verify `redeemCoupon` is currently undefined in `src/coupons.js`.
2. **Repro Test 2 (ISO Date Expiration Bug)**: Demonstrate that [test/fixtures.js:8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L8) (`HALLOWEEN15`) fails expiration checks under naive comparison, then verify that date normalization properly rejects it as expired.

### Automated Test Matrix ([test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/coupons.test.js#L1-L17))
- `test('redeems valid coupon successfully and increments uses')`
- `test('rejects unknown coupon code')`
- `test('rejects expired coupon with numeric timestamp')`
- `test('rejects expired coupon with ISO-8601 string timestamp')`
- `test('rejects coupon when global maxUses is exhausted')`
- `test('rejects coupon when perUser limit is reached')`
- `test('rejects coupon when perUser is set but userId is missing')`
- `test('handles coupon with unlimited maxUses and unlimited perUser')`
- `test('races 20 concurrent redemptions for a single remaining maxUses slot (only 1 succeeds)')`
- `test('races 20 concurrent redemptions for same user on perUser: 1 coupon (only 1 succeeds)')`

## Traceability Matrix

| Requirement | Description | Test Name in `test/coupons.test.js` |
| :--- | :--- | :--- |
| **FR-001** | Export signature and arity | `test('redeems valid coupon successfully and increments uses')` |
| **FR-002** | Case/trim normalization & unknown code | `test('rejects unknown coupon code')` |
| **FR-003** | Date expiration (numeric & ISO) | `test('rejects expired coupon with numeric timestamp')` & `test('rejects expired coupon with ISO-8601 string timestamp')` |
| **FR-004** | Global `maxUses` limit enforcement | `test('rejects coupon when global maxUses is exhausted')` |
| **FR-005** | Per-user `perUser` limit enforcement | `test('rejects coupon when perUser limit is reached')` & `test('rejects coupon when perUser is set but userId is missing')` |
| **FR-006** | Atomic state updates & return shape | `test('redeems valid coupon successfully and increments uses')` |
| **NFR-002** | Concurrency race condition safety | `test('races 20 concurrent redemptions for a single remaining maxUses slot (only 1 succeeds)')` |

## Observability & Operability
- **Return Status Telemetry**: Callers log `{ event: 'coupon_redeemed', code, userId, percentOff }` or `{ event: 'coupon_redemption_failed', code, userId, reason }`.
- **Error Budget Impact**: Zero impact on existing cart preview routes. Expected business rejections (`usage_limit_reached`, `user_limit_reached`) are handled gracefully without raising HTTP 5xx errors.
- **Operational Runbook**:
  - If a promotional code is reported as prematurely exhausted, inspect the KV document `coupon:<CODE>` using `kv.get('coupon:<CODE>')` to view current `uses`, `maxUses`, and distribution across `userUses`.

## Rollout, Flagging & Rollback
- **Progressive Delivery**: Additive library function. Can be merged immediately to `main` without affecting active cart preview traffic.
- **Feature Flagging**: Callers in checkout can guard invocation with a configuration flag (e.g., `ENABLE_COUPON_REDEMPTION=true`).
- **Rollback Plan**: In the event of an operational anomaly, revert the git commit containing `src/coupons.js`. Since schema changes are purely additive properties on the coupon JSON document (`userUses`), rolling back code causes zero database corruption or syntax incompatibility.

## Dependencies & Supply Chain
- **New Dependencies**: None (0 new dependencies added).
- **Lockfile & Toolchain**: Node.js $\ge 18$ built-in test runner (`node:test`, `node:assert/strict`).

---

# Executive Summary

### Why This Feature, Why Now
The shop checkout system is currently vulnerable to unlimited promotional liability because coupons can be previewed in carts but are never burned upon order placement. High-value promotional campaigns such as `BLACKFRIDAY` (30% off) and `WELCOME10` (10% off single-use) cannot be bounded or protected against multi-use abuse without an atomic redemption mechanism. Implementing `redeemCoupon` closes this financial leak immediately and unblocks end-to-end checkout order placement.

### Proposed Architecture & Core Invariants
By utilizing the atomic single-key update primitive `kv.update` provided by the platform ([src/kv.js:21-32](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js#L21-L32)), `redeemCoupon` guarantees that total campaign capacity (`maxUses`) and per-customer allowances (`perUser`) are checked and committed in a single atomic transaction. In accordance with the Project Constitution (Invariants 1 & 2), all coupon state is maintained within a single authoritative key (`coupon:<CODE>`), eliminating race conditions, split-brain states, and distributed transaction overhead.

### Quality, Testing & Blast Radius
- **Zero Supply Chain Risk**: 0 external dependencies added; built entirely on standard Node.js test primitives.
- **Concurrency & Rigor**: Concurrency tests guarantee that in high-contention flash sales, competing requests for the final coupon slot resolve deterministically with exactly one winner and zero over-allocation.
- **Root-Cause Defect Resolution**: Resolves an underlying date comparison bug with ISO-8601 timestamps ([test/fixtures.js:8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L8)) by structurally normalizing expiration values.
- **Safe, Reversible Blast Radius**: Purely additive library export with 100% backward compatibility and immediate, zero-risk git revertibility.


## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by lead_pm, draft v1): What is the binding return structure for redeemCoupon on success, and what is the exact taxonomy of failure reason strings when rejecting redemption?
  RULING: On a committed redemption redeemCoupon MUST return exactly { ok: true, percentOff } where percentOff is the finite number on the coupon document at commit time; every rejection MUST return exactly { ok: false, reason } with reason one of unknowncode, expired, usagelimitreached, userlimitreached, missinguserid, decided inside the kv.update closure in that order, and missinguserid applies only when perUser is a finite number and userId is null, undefined, or ''; a rejection leaves the stored document unchanged, which node --test test/coupons.test.js asserts per reason plus a kv.get read-back. — This follows the { ok, reason } outcome convention in src/wallet.js, Constitution §2 (the guard wraps the write and fails closed), and §4 (the reason is the check that actually fired).
- R2 (asked by lead_pm, draft v1): Under the single-key atomic kv.update contract, should per-user redemption tracking be stored inside the coupon object at coupon:<CODE (e.g., userUses: { [userId]: number }) to satisfy Constitution Invariants 1 (Single Source of Truth) and 2 (Guards Wrap Outcomes)?
  RULING: Redemption counters MUST exist only on the same coupon:<CODE record getCoupon already reads, after that module's existing code normalization, as uses plus userUses: { [userId]: integer }; one kv.update closure MUST apply both limit checks and then increment both counters by 1 from a base of Number.isFinite(n) ? n : 0, and a finite maxUses or perUser is the only form that caps redemption (null means uncapped). — kv.update in src/kv.js is single-key, so Constitution §1 (one source of truth) and §2 (the guard wraps the only write) require both quotas on that document; compliance is one successful redeem whose kv.get shows both counters increased by 1, and the 20-way race tests in which exactly one call returns ok: true.
- R3 (asked by lead_pm, draft v1): Must date expiration evaluation normalize both numeric epoch millisecond timestamps and ISO-8601 strings to structurally resolve the NaN comparison defect exhibited in test/fixtures.js:8?
  RULING: src/coupons.js MUST expose one expiry helper used by both redeemCoupon and previewCoupon: null or undefined expiresAt means not expired, a finite number is epoch milliseconds, a string is converted with Date.parse, and any other value or a non-finite parse is expired; the coupon is expired exactly when now = expiryMs. — JavaScript evaluates number = isoString as false because the string becomes NaN, which is the defect class on the ISO expiresAt in test/fixtures.js, so Constitution §3 requires one normalizer and §1 requires preview and redeem to agree; compliance is the numeric and ISO expiry tests plus a single conversion site in src/coupons.js.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree) is a clean, read-only checkout at commit 6ab10ffaa5d0105e0e57d0110e666b5fc43fc0fd. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.