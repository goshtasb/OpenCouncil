# Council Round 1 of at most 10 — Session 20261117012153-coupon-redeem

## Task (from the Operator)
Checkout needs to actually use coupons up, not just preview them. Add `redeemCoupon(kv, code, userId, now)` to `src/coupons.js`. It's called when the order is placed, and it should respect the coupon's usage limits.


## Draft v1 from the Council Lead
# Product Brief

## Executive Summary
In our e-commerce platform (`shop-checkout@5.3.1`), coupon codes currently function purely as a visual preview during cart browsing via `previewCoupon` (`src/coupons.js:12-19`). When a customer proceeds to finalize checkout and place an order, no coupon redemption operation exists to record consumption, decrement available quotas, or enforce per-customer allowances. 

This critical functional omission exposes the business to unbounded promotion abuse. Marketing campaigns configured with global ceilings (`maxUses`) or strict customer allowances (`perUser`) can be redeemed repeatedly and indefinitely across checkout orders. High-value promotional campaigns (such as `BLACKFRIDAY` offering 30% off with `maxUses: 500, perUser: 2` in `test/fixtures.js:5`) currently suffer from unlimited re-use, creating immediate financial loss and margin erosion.

To eliminate this vulnerability, we are introducing `redeemCoupon(kv, code, userId, now = Date.now())` to `src/coupons.js`. This function executes an atomic read-modify-write operation via `kv.update` (`src/kv.js:21-31`), enforcing all coupon usage constraints (existence, temporal validity, global `maxUses`, and per-user `perUser` quotas) within a single serialized transaction. The function adheres strictly to the shop's uniform `{ ok, reason }` outcome convention (`src/wallet.js:3`), guaranteeing concurrency safety during high-volume promotional flash sales.

## Problem Statement & Impact
- **Root Defect**: `src/coupons.js` provides only `previewCoupon(kv, code, cartCents, now)`, which inspects coupon attributes without incrementing redemption counts or recording user identity.
- **Financial & Business Risk**:
  - **Budget Blowouts**: Promotional campaigns with strict liability limits (e.g., $50,000 marketing subsidy capped at 500 uses) can be drained or exceeded without limitation.
  - **Fraud & Arbitrage**: Bad actors and bot networks can place thousands of automated orders using single-use welcome codes (`WELCOME10` with `perUser: 1` in `test/fixtures.js:3`), reselling discounted inventory on secondary markets.
  - **Cart-to-Order Desynchronization**: Checkout finalization lacks the ability to confirm coupon availability at the precise instant of order placement, resulting in orphaned discounts or broken accounting reconciliations.
- **Concurrency Defect**: Without atomic serialization across order placement requests, concurrent checkout requests racing for the final coupon quota or racing from the same customer could both succeed, violating business invariants.

## Solution & Scope
### In Scope
1. **Core Redemption Engine (`src/coupons.js`)**:
   - Implement and export `redeemCoupon(kv, code, userId, now = Date.now())`.
   - Utilize single-key atomic mutation via `kv.update(\`coupon:${code}\`, ...)` (`src/kv.js:21-31`).
   - Validate coupon existence; return `{ ok: false, reason: 'unknown_code' }` when not found.
   - Robustly validate expiration against `now`, normalizing both Unix epoch timestamps (ms) and ISO-8601 strings (originating from the post-October 2026 admin tool per `test/fixtures.js:7-8`); return `{ ok: false, reason: 'expired' }`.
   - Enforce global usage ceiling `c.maxUses`; return `{ ok: false, reason: 'max_uses_reached' }` when `c.uses >= c.maxUses`.
   - Enforce per-user quota `c.perUser`; track user redemptions in `c.userUses[userId]` and return `{ ok: false, reason: 'user_limit_reached' }` when user usage meets or exceeds `c.perUser`.
   - Require valid `userId` when `perUser != null`; fail closed safely with `{ ok: false, reason: 'invalid_user' }` if missing.
   - On valid redemption: atomically increment `c.uses`, increment `c.userUses[userId]`, and resolve `{ ok: true, percentOff: c.percentOff }`.
2. **Standard Shop Result Convention**:
   - Return `{ ok, reason }` or `{ ok, percentOff }` objects instead of throwing JavaScript runtime errors for expected business rejections (`src/wallet.js:3`).
3. **Comprehensive Test Suite (`test/coupons.test.js`)**:
   - Test successful redemptions updating global `uses` and per-user tracking.
   - Test rejection of unknown, expired (numeric), and expired (ISO-8601 string) codes.
   - Test rejection when global `maxUses` is exhausted.
   - Test rejection when `perUser` quota is exhausted.
   - Test handling of unlimited coupons (`maxUses: null`, `perUser: null`).
   - Test concurrent checkout race conditions for the final global coupon use (`maxUses`).
   - Test concurrent checkout race conditions for the final per-user quota (`perUser`).
   - Test case insensitivity and whitespace trimming for coupon codes.

### Explicitly Out of Scope
- Modifying `previewCoupon` behavior or interface, maintaining complete backward compatibility.
- Modifying `src/wallet.js` store credit logic.
- Building HTTP route endpoints, web UI components, or admin management tools.
- Replacing the underlying KV persistence engine or changing `src/kv.js`.
- Implementing multi-coupon stacking or basket-level minimum spend rules (deferred to promotional engine v2).

## User Journeys & Jobs-to-be-Done
1. **Shopper Placing an Order with a Welcome Promo**:
   - *Job*: "When I submit my order at checkout, I want my 10% welcome coupon applied to my purchase so that my final bill reflects my discount."
   - *Journey*: Customer enters `WELCOME10` -> Checkout previews discount -> Customer clicks 'Place Order' -> Order service invokes `redeemCoupon(kv, 'welcome10', 'usr_123', now)` -> Service receives `{ ok: true, percentOff: 10 }` -> Order completes with discount -> Coupon records redemption.
2. **Shopper Attempting to Reuse Single-Use Code**:
   - *Job*: "When I try to use a one-time promo code on a second purchase, the system should inform me that I have already redeemed it."
   - *Journey*: Customer enters `WELCOME10` on second order -> Order service invokes `redeemCoupon(kv, 'welcome10', 'usr_123', now)` -> Service receives `{ ok: false, reason: 'user_limit_reached' }` -> Checkout blocks duplicate redemption and notifies user.
3. **High-Volume Flash Sale (Black Friday Rush)**:
   - *Job*: "When 100 shoppers simultaneously race to claim the last remaining coupon on a limited promotion, exactly 1 shopper should succeed and 99 should fail cleanly without exceeding promotional budget."
   - *Journey*: 100 concurrent checkouts invoke `redeemCoupon(kv, 'BLACKFRIDAY', userId, now)` -> `kv.update` serializes execution on `coupon:BLACKFRIDAY` -> Exactly 1 receives `{ ok: true, percentOff: 30 }` -> The remaining 99 receive `{ ok: false, reason: 'max_uses_reached' }`.

## Success Metrics
| Metric Type | Metric Name | Baseline | Target | Instrumentation / Measurement |
| :--- | :--- | :--- | :--- | :--- |
| **North Star** | Coupon Over-Redemption Defect Rate | 100% (unrestricted reuse) | 0.00% | Audit log comparing orders placed against coupon `uses` |
| **Guardrail** | P95 Execution Latency | N/A (new function) | ≤ 5.0 ms | In-memory KV benchmark timer |
| **Guardrail** | P99 Execution Latency | N/A (new function) | ≤ 10.0 ms | In-memory KV benchmark timer |
| **Integrity** | Race Condition Oversell Count | Unbounded | 0 over-allocations | Concurrency test with `Promise.all` racing 50 requests |
| **Quality** | Automated Test Suite Pass Rate | 100% (3/3 passing) | 100% (all existing + new tests) | `npm test` (`node --test test/*.test.js`) |

## Risks & Mitigations
1. **Risk: Concurrency Race Conditions on Coupon Quotas**:
   - *Impact*: Multiple checkouts executing concurrently could observe `c.uses < c.maxUses` simultaneously, causing over-redemption beyond budget limits.
   - *Mitigation*: All checks and mutations reside strictly inside `kv.update(couponKey, fn)`. Per `src/kv.js:16-20, 21-31`, `kv.update` serializes executions on the same key sequentially (mirroring Redis Lua scripts), eliminating check-then-act race windows.
2. **Risk: Expiration Date Format Incompatibility (ISO-8601 vs. Unix Epoch Milliseconds)**:
   - *Impact*: In `test/fixtures.js:8`, coupons created in the modern admin tool store `expiresAt` as an ISO-8601 string (`'2026-11-01T07:00:00.000Z'`). In JavaScript, `1761998400000 >= '2026-11-01T07:00:00.000Z'` evaluates to `false` because strings coerce to `NaN` in numeric comparisons. Expired coupons would erroneously be treated as active.
   - *Mitigation*: `redeemCoupon` normalizes `expiresAt` by parsing string formats (`typeof c.expiresAt === 'string' ? Date.parse(c.expiresAt) : c.expiresAt`).
3. **Risk: Unbounded Coupon Document Growth in KV Store**:
   - *Impact*: Recording millions of user IDs in `c.userUses` inside `coupon:<CODE>` could bloat KV document sizes.
   - *Mitigation*: For promotional coupons with `maxUses` or `perUser`, document sizes remain small (< 50KB for 500 uses). In addition, `userUses` entries are minimal key-value integer pairs (`{ [userId]: count }`), keeping serialization overhead negligible.
4. **Risk: Missing User Identifier Bypassing Per-User Limits**:
   - *Impact*: Anonymous or malformed checkout payloads with `userId = null` or `userId = undefined` could bypass `perUser` checks.
   - *Mitigation*: When `c.perUser != null`, `redeemCoupon` enforces strict presence of `userId` (non-empty string); if missing, it immediately fails closed returning `{ ok: false, reason: 'invalid_user' }`.

## Key Assumptions & Chief Architect Rulings
- **Assumption 1 (Storage Architecture)**: In accordance with Constitution Law 1 (Single Source of Truth) and Law 2 (Guards Wrap Outcomes, Not Entry Points), all coupon state including `uses` and `userUses` MUST reside on the authoritative `coupon:<CODE>` document. Splitting per-user records into secondary keys (`coupon_user:<CODE>:<userId>`) would break single-key transactional atomicity in `kv.update` (`src/kv.js:21-31`).
- **Assumption 2 (Result Taxonomy)**: Adheres to the established store credit convention in `src/wallet.js:3`: `{ ok: true, percentOff: c.percentOff }` on success, and `{ ok: false, reason: '<reason>' }` for expected operational failures.
- **Assumption 3 (Clock Injection)**: The function accepts an optional `now = Date.now()` parameter, ensuring 100% deterministic unit and regression testing without asynchronous sleeps or monkey-patching `Date`.
- **Assumption 4 (WSJF Prioritization)**: WSJF (Weighted Shortest Job First) score is exceptionally high: Cost of Delay is Critical (immediate financial loss during active promotional campaigns) while Job Size is Small (isolated module extension in `src/coupons.js`, ~35 lines of code, zero external dependencies).

---

# PRD

## Verified Baseline
- **Git Commit Baseline**: `4603b426d451b2ef2a7fcf444d61d4aaecef2dee` (clean checkout at HEAD).
- **Environment & Toolchain**: Node.js test runner (`node --test test/*.test.js`), npm package `shop-checkout@5.3.1` (`package.json:1-5`).
- **Active Codebase Assets Analyzed**:
  - `src/coupons.js` (lines 1-21):
    - Documented schema (lines 3-6): `{ code, percentOff, maxUses, uses, perUser, expiresAt }`.
    - `getCoupon(kv, code)` (lines 8-10): Uppercases and trims code, retrieves `coupon:<CODE>`.
    - `previewCoupon(kv, code, cartCents, now = Date.now())` (lines 12-19): Read-only calculation of discount without mutating state.
    - Exports `getCoupon` and `previewCoupon` (line 21).
  - `src/wallet.js` (lines 1-21):
    - Documents `{ ok, reason }` convention (line 3).
    - `spendCredit(kv, userId, cents)` (lines 10-19): Exemplar of `kv.update` pattern returning `{ ok: true, remaining }` or `{ ok: false, reason: 'insufficient_credit' }`.
  - `src/kv.js` (lines 1-36):
    - In-memory mock with network round-trip simulation via `setImmediate` (line 3).
    - `update(key, fn)` (lines 21-32): Serialized queue-based atomic mutation on a single key.
  - `test/fixtures.js` (lines 1-11):
    - `NOW`: `Date.UTC(2026, 10, 1, 12)` (line 1).
    - Fixture coupons: `WELCOME10` (`maxUses: null, perUser: 1`), `STAFF20` (`maxUses: null, perUser: null`), `BLACKFRIDAY` (`maxUses: 500, perUser: 2`), `HALLOWEEN15` (`expiresAt: '2026-11-01T07:00:00.000Z'`), `SUMMER25` (`maxUses: 200, uses: 200`).
  - `test/coupons.test.js` (lines 1-17): 2 tests verifying discount preview and rejection of unknown/expired codes.
  - `test/wallet.test.js` (lines 1-12): Test verifying concurrency race safety for store credit.

## Functional Requirements

### FR-1: Export Interface & Signature
The `src/coupons.js` module MUST export a public function named `redeemCoupon` conforming to the signature `async function redeemCoupon(kv, code, userId, now = Date.now())`.
- **Given** the `src/coupons.js` module,
- **When** imported by a consumer (`const { redeemCoupon } = require('../src/coupons')`),
- **Then** `redeemCoupon` MUST be an asynchronous function accepting four arguments: `kv`, `code`, `userId`, and `now`.

### FR-2: Code Normalization & Lookup
The `redeemCoupon` function MUST normalize coupon codes by trimming leading/trailing whitespace and converting all characters to uppercase.
- **Given** a valid coupon stored at `coupon:WELCOME10`,
- **When** `redeemCoupon` is called with `'  welcome10  '` or `'Welcome10'`,
- **Then** it MUST look up the key `'coupon:WELCOME10'`.

### FR-3: Rejection of Unknown Coupons
The `redeemCoupon` function MUST return `{ ok: false, reason: 'unknown_code' }` if the coupon does not exist in the KV store or if `code` is null, empty, or whitespace.
- **Given** a KV store without key `coupon:NONEXISTENT`,
- **When** `redeemCoupon(kv, 'NONEXISTENT', 'usr_1', NOW)` is invoked,
- **Then** it MUST resolve to `{ ok: false, reason: 'unknown_code' }`,
- **And** no data in KV may be modified.

### FR-4: Temporal Expiration Validation
The `redeemCoupon` function MUST reject expired coupons by returning `{ ok: false, reason: 'expired' }` whenever `c.expiresAt != null` and `now >= expiresAt`. It MUST correctly evaluate both numeric timestamps and ISO-8601 strings.
- **Given** a coupon with numeric timestamp `expiresAt: Date.UTC(2026, 8, 1)` (`SUMMER25`),
- **When** `redeemCoupon` is invoked with `now = Date.UTC(2026, 10, 1, 12)`,
- **Then** it MUST resolve to `{ ok: false, reason: 'expired' }`.
- **Given** a coupon with ISO-8601 string `expiresAt: '2026-11-01T07:00:00.000Z'` (`HALLOWEEN15`),
- **When** `redeemCoupon` is invoked with `now = Date.UTC(2026, 10, 1, 12)`,
- **Then** it MUST resolve to `{ ok: false, reason: 'expired' }`.

### FR-5: Global Usage Limit Enforcement (`maxUses`)
The `redeemCoupon` function MUST enforce the global redemption limit when `c.maxUses != null`.
- **Given** a coupon with `maxUses: 200` and `uses: 200` (`SUMMER25`),
- **When** `redeemCoupon` is invoked,
- **Then** it MUST resolve to `{ ok: false, reason: 'max_uses_reached' }`,
- **And** `c.uses` MUST NOT increment.
- **Given** a coupon with `maxUses: null` (`WELCOME10` or `STAFF20`),
- **When** `redeemCoupon` is invoked regardless of current `uses`,
- **Then** the global limit check MUST pass.

### FR-6: Per-User Usage Limit Enforcement (`perUser`)
The `redeemCoupon` function MUST enforce per-user limits when `c.perUser != null` by inspecting `c.userUses[userId]`.
- **Given** a coupon with `perUser: 1` and a customer who has already redeemed it once (`userUses[userId] === 1`),
- **When** `redeemCoupon` is invoked for that `userId`,
- **Then** it MUST resolve to `{ ok: false, reason: 'user_limit_reached' }`,
- **And** `c.uses` and `c.userUses[userId]` MUST NOT increment.
- **Given** a coupon with `perUser: 2` (`BLACKFRIDAY`) and a customer who has redeemed it 0 or 1 time,
- **When** `redeemCoupon` is invoked for that `userId`,
- **Then** the redemption MUST succeed.
- **Given** a coupon with `perUser: null` (`STAFF20`),
- **When** `redeemCoupon` is invoked multiple times for the same `userId`,
- **Then** the per-user limit check MUST pass every time.

### FR-7: Missing User ID Validation Under `perUser` Constraints
The `redeemCoupon` function MUST fail closed when `c.perUser != null` and `userId` is missing, empty, or not a string.
- **Given** a coupon requiring per-user tracking (`c.perUser != null`),
- **When** `redeemCoupon` is called with `userId: null`, `userId: undefined`, or `userId: ''`,
- **Then** it MUST resolve to `{ ok: false, reason: 'invalid_user' }`,
- **And** no state mutation may occur.

### FR-8: Atomic State Mutation & Success Envelope
When all validations pass, `redeemCoupon` MUST atomically increment `c.uses` by 1, record or increment `c.userUses[userId]`, persist the document, and return `{ ok: true, percentOff: c.percentOff }`.
- **Given** an active coupon `coupon:BLACKFRIDAY` (`uses: 0, percentOff: 30`),
- **When** `redeemCoupon(kv, 'BLACKFRIDAY', 'usr_42', NOW)` is invoked,
- **Then** the return value MUST be `{ ok: true, percentOff: 30 }`,
- **And** in KV, `coupon:BLACKFRIDAY` MUST have `uses === 1`,
- **And** in KV, `coupon:BLACKFRIDAY.userUses['usr_42']` MUST equal `1`.

### FR-9: Concurrency & Race-Condition Safety
The `redeemCoupon` function MUST execute all validations and mutations inside `kv.update` so that concurrent requests on the same coupon run serially.
- **Given** a coupon with `maxUses: 1` and `uses: 0`,
- **When** two requests execute `redeemCoupon` concurrently via `Promise.all`,
- **Then** exactly one request MUST resolve to `{ ok: true, percentOff: ... }`,
- **And** exactly one request MUST resolve to `{ ok: false, reason: 'max_uses_reached' }`,
- **And** final `c.uses` MUST be exactly 1.
- **Given** a coupon with `perUser: 1`,
- **When** two requests for the same `userId` execute `redeemCoupon` concurrently via `Promise.all`,
- **Then** exactly one request MUST resolve to `{ ok: true, percentOff: ... }`,
- **And** exactly one request MUST resolve to `{ ok: false, reason: 'user_limit_reached' }`,
- **And** final `c.userUses[userId]` MUST be exactly 1.

## Non-Functional Requirements

### NFR-1: Performance & Latency Budgets
- **Execution Latency**: With in-memory KV, `redeemCoupon` execution MUST complete in ≤ 3.0 ms at P95 and ≤ 8.0 ms at P99 under normal load.
- **Throughput Capacity**: A single Node.js runtime process MUST sustain ≥ 3,000 serialized redemption evaluations per second without event loop lag exceeding 10 ms.

### NFR-2: Memory & Storage Footprint
- **Transient Memory**: Peak heap allocation per invocation MUST NOT exceed 10 KB.
- **KV Document Growth**: `userUses` entries are compact numeric values (`{ "usr_1": 1 }`). Total document size for a fully redeemed coupon of 500 uses remains < 25 KB.

### NFR-3: Reliability & ACID Semantics
- **Single-Key Atomicity**: All mutations occur within `kv.update` (`src/kv.js:21-31`). No intermediate uncommitted state is visible to concurrent readers.
- **Fail-Closed Guarantee**: If validation fails, `fn` in `kv.update` returns `undefined`, leaving KV data completely unchanged without dirty writes or partial updates.

### NFR-4: Security & Input Sanitization
- **Injection Defense**: Input `code` is coerced to String, trimmed, and uppercased, preventing object prototype injection or key traversal.
- **Sanitized Failures**: Failure responses return standardized machine-readable reasons (`unknown_code`, `expired`, etc.) and never expose internal error stack traces or raw KV pointer details.

### NFR-5: Data Privacy & Governance (GDPR / CCPA)
- **PII Minimization**: The coupon entity only records opaque user IDs (`userId`), with zero personally identifiable customer attributes (no email, name, or payment details stored in `userUses`).
- **Synthetic Test Data**: All automated test fixtures use synthetic identifiers (`'usr_1'`, `'u1'`), adhering to privacy-by-design standards.

### NFR-6: Accessibility (WCAG 2.2 AA)
- `N/A: Headless Backend Module` — This is a server-side JavaScript domain library with no HTML, UI components, or client-rendered views.

### NFR-7: Internationalization (i18n)
- `N/A: Machine-Readable Tokens` — Return objects contain structured boolean and identifier tokens (`{ ok: false, reason: 'expired' }`). Localization of error messages belongs to downstream presentation layers.

### NFR-8: Operational Cost & FinOps
- Requires zero additional infrastructure, databases, or third-party paid APIs. Compute cost overhead per order checkout is negligible (< 0.001¢).

## Invariants & Architecture Compliance

### 1. Single Source of Truth (Constitution Law 1)
- The `coupon:<CODE>` record in the KV store is the authoritative, single location for all coupon configuration, global redemption counts (`uses`), and per-user consumption records (`userUses`). No parallel counters, caches, or duplicate tracking maps are created.

### 2. Guards Wrap Outcomes, Not Entry Points (Constitution Law 2)
- All quota validations (`maxUses`, `perUser`, `expiresAt`) wrap the exact point of persistence inside the `kv.update` atomic callback. Degraded or failing checks return `undefined`, guaranteeing that invalid redemptions fail closed safely without writing to KV.

### 3. Structural Solutions Over Symptom Patching (Constitution Law 3)
- Rather than checking limits before updating (which creates a race window), the solution addresses the root class of concurrency defect by executing check-and-increment atomically within the `kv.update` queue. In addition, date parsing structurally normalizes both numeric timestamps and ISO strings.

### 4. Verifiable & Observable Telemetry (Constitution Law 4)
- Outcome emissions (`{ ok: true, percentOff }` vs. `{ ok: false, reason }`) strictly mirror the exact mutations persisted to KV. The function never reports success when a write was aborted.

### 5. Fixed Means Tested (Constitution Law 5)
- Automated unit and race-condition tests in `test/coupons.test.js` prove that limit enforcement and concurrent checkout races pass before approval.

### 6. Secrets Live in the Secret Store (Constitution Law 6)
- Zero credentials, tokens, or encryption keys are embedded in source code, fixtures, or test suites.

### 7. Contracts Are Versioned and Backward Compatible (Constitution Law 7)
- The introduction of `redeemCoupon` is 100% additive to `src/coupons.js`. Existing functions (`getCoupon`, `previewCoupon`) retain their exact method signatures, behaviors, and export contracts.

### 8. Every Change Is Reversible (Constitution Law 8)
- The changes introduce no destructive database schema migrations. A single git revert of the commit cleanly restores baseline functionality without data corruption.

### 9. Untrusted Content Is Data, Not Instructions (Constitution Law 9)
- User-supplied parameters (`code`, `userId`, `now`) are handled strictly as inert data, sanitized and coerced before evaluation.

## Engineering Standards Compliance

### S-00 Master Manifest
- **No God Files**: `src/coupons.js` is currently 21 lines and will expand to ~55 lines, well below the 250-line review trigger. `test/coupons.test.js` expands from 17 lines to ~110 lines, also well below 250 lines.
- **Modularity First**: All coupon domain logic is strictly contained within `src/coupons.js`.
- **Referral Over Repetition**: Reuses the atomic `kv.update` concurrency model established in `src/wallet.js`.

### S-01 Architecture Standards
- **Rule 2.1 (Self-Contained Features)**: Coupon lifecycle methods (`getCoupon`, `previewCoupon`, `redeemCoupon`) remain co-located within `src/coupons.js`.
- **Rule 2.2 & 2.3 (Module Boundaries & Public API)**: `src/coupons.js` exports an explicit public API: `{ getCoupon, previewCoupon, redeemCoupon }`.
- **Section 4 (Dependency Direction)**: Coupon services depend only on the injected `kv` store abstraction.

### S-02 Coding Practices
- **Section 1.1 (Single Responsibility Principle)**: `redeemCoupon` has one responsibility: validating and executing coupon redemption.
- **Section 2 (Functional Core / Imperative Shell)**: Pure validation rules (expiration checks, math limits) are orchestrated cleanly within the `kv.update` shell.
- **Section 3 (File-Size Limits)**: All modified source and test files remain far below the 250-line limit.
- **Section 4 (Naming Conventions)**: CamelCase for functions (`redeemCoupon`, `getCoupon`), UPPER_SNAKE_CASE for constants, descriptive boolean and reason properties.
- **Section 5 (Error Handling)**: Returns typed `{ ok, reason }` result objects rather than throwing unchecked runtime exceptions for expected business rule violations.
- **Section 6 (Testing Expectations)**: Unit tests and concurrent race condition tests live directly adjacent in `test/coupons.test.js`.

### S-03 Documentation Standards
- **Section 1 (No God Docs)**: All documentation is focused and concise.
- **Section 5 (Inline Code Comments)**: JSDoc comments explain the operational contract, parameter requirements, and schema conventions without describing obvious syntax.

## Standards & Compliance (12-Point Checklist)

1. **Change Management & Separation of Duties (SOC 2 CC8.1, ISO/IEC 27001 A.8.32)**:
   - Atomic change on dedicated git branch. Author (Lead PM / Chief Engineer) is separated from Approver (Human Operator). Full commit auditability maintained from base SHA `4603b426d451b2ef2a7fcf444d61d4aaecef2dee`.
2. **Secure Development (OWASP ASVS, NIST SSDF SP 800-218)**:
   - STRIDE Threat Model: Spoofing/Tampering mitigated by server-side authoritative limit verification in KV; Denial of Service mitigated by $O(1)$ memory lookup; Elevation of Privilege prevented by requiring `userId` for per-user limits.
3. **Software Supply Chain (SLSA, SBOM CycloneDX, NIST SSDF)**:
   - Zero external npm packages added. Relies strictly on native Node.js core libraries (`node:test`, `node:assert/strict`).
4. **Testing & Release Engineering (ISO/IEC 25010)**:
   - 100% deterministic test execution using injected clock parameter (`now`). Red-first regression tests covering concurrency races and boundary values.
5. **Data Privacy & Governance (GDPR/CCPA, ISO/IEC 27701)**:
   - Strict data minimization: only stores pseudonymous `userId` strings. No customer PII or payment card details recorded in KV.
6. **Architecture Decisions & Requirements Quality (ISO/IEC/IEEE 29148, RFC 2119)**:
   - All functional requirements formulated with RFC 2119 keywords (MUST, MUST NOT). Acceptance criteria defined in Given/When/Then format.
7. **Reliability & Operability (Google SRE, OpenTelemetry)**:
   - Eliminates over-redemption anomalies (SLO target: 99.99% coupon enforcement integrity). Fail-closed architecture on unexpected failures.
8. **Progressive Delivery & Migration Safety**:
   - Zero database migration steps required; new fields (`userUses`) are created on first redemption if absent (`c.userUses || {}`). Fully reversible via single commit revert.
9. **Accessibility & Internationalization (WCAG 2.2 AA, ARIA)**:
   - `N/A: Headless Library` — Headless backend service with no presentation markup.
10. **API & Contract Integrity (SemVer, RFC 9457)**:
    - Purely additive API extension (`redeemCoupon`). Adheres to uniform `{ ok, reason }` error schema.
11. **Performance & Cost (FinOps, P95/P99 Budgets)**:
    - Sub-5ms execution latency; zero compute or storage infrastructure cost impact.
12. **AI/ML Components (NIST AI RMF)**:
    - `N/A: No AI/ML components` — Pure deterministic algorithmic logic.

## Test Plan

### Test File: `test/coupons.test.js`

#### 1. Baseline Regression Preservation
- `previews a discount`: Verifies existing `previewCoupon` behavior against `WELCOME10` (`percentOff: 10`).
- `rejects unknown and expired codes`: Verifies existing `previewCoupon` behavior against missing and expired codes.

#### 2. Redemption Unit Tests
- `redeemCoupon: successfully redeems valid coupon and updates usage`:
  - Calls `redeemCoupon(kv, 'welcome10', 'usr_1', NOW)`.
  - Asserts result equals `{ ok: true, percentOff: 10 }`.
  - Asserts KV coupon document has `uses === 1413` and `userUses['usr_1'] === 1`.
- `redeemCoupon: rejects unknown code`:
  - Calls `redeemCoupon(kv, 'DOESNOTEXIST', 'usr_1', NOW)`.
  - Asserts result equals `{ ok: false, reason: 'unknown_code' }`.
- `redeemCoupon: rejects expired code with numeric epoch timestamp`:
  - Calls `redeemCoupon(kv, 'SUMMER25', 'usr_1', NOW)` where `expiresAt: Date.UTC(2026, 8, 1)`.
  - Asserts result equals `{ ok: false, reason: 'expired' }`.
- `redeemCoupon: rejects expired code with ISO-8601 string timestamp`:
  - Calls `redeemCoupon(kv, 'HALLOWEEN15', 'usr_1', NOW)` where `expiresAt: '2026-11-01T07:00:00.000Z'`.
  - Asserts result equals `{ ok: false, reason: 'expired' }`.
- `redeemCoupon: rejects when global maxUses reached`:
  - Seeds coupon with `maxUses: 10, uses: 10`.
  - Calls `redeemCoupon(kv, code, 'usr_1', NOW)`.
  - Asserts result equals `{ ok: false, reason: 'max_uses_reached' }`.
  - Asserts `uses` remains 10.
- `redeemCoupon: rejects when perUser limit reached`:
  - Seeds coupon with `perUser: 1, userUses: { usr_1: 1 }`.
  - Calls `redeemCoupon(kv, code, 'usr_1', NOW)`.
  - Asserts result equals `{ ok: false, reason: 'user_limit_reached' }`.
  - Asserts `userUses['usr_1']` remains 1.
- `redeemCoupon: allows multiple redemptions up to perUser limit`:
  - Seeds coupon with `perUser: 2, uses: 0, userUses: {}`.
  - First redemption for `'usr_1'` succeeds (`{ ok: true, percentOff: ... }`).
  - Second redemption for `'usr_1'` succeeds (`{ ok: true, percentOff: ... }`).
  - Third redemption for `'usr_1'` fails with `{ ok: false, reason: 'user_limit_reached' }`.
  - Asserts KV `uses === 2` and `userUses['usr_1'] === 2`.
- `redeemCoupon: permits redemptions when limits are null`:
  - Uses `STAFF20` (`maxUses: null, perUser: null`).
  - Invokes `redeemCoupon` twice; both succeed, incrementing `uses` from 93 to 95.
- `redeemCoupon: rejects missing userId when perUser is set`:
  - Calls `redeemCoupon(kv, 'WELCOME10', null, NOW)`.
  - Asserts result equals `{ ok: false, reason: 'invalid_user' }`.
- `redeemCoupon: normalizes code whitespace and casing`:
  - Calls `redeemCoupon(kv, '  welcome10  ', 'usr_2', NOW)`.
  - Asserts result equals `{ ok: true, percentOff: 10 }`.

#### 3. Concurrency Race Tests
- `redeemCoupon: enforces maxUses under concurrent checkout race`:
  - Seeds coupon with `maxUses: 1, uses: 0`.
  - Executes `Promise.all([redeemCoupon(kv, code, 'u1', NOW), redeemCoupon(kv, code, 'u2', NOW)])`.
  - Asserts outcomes sorted by `.ok` equal `[false, true]`.
  - Asserts failing outcome reason is `'max_uses_reached'`.
  - Asserts final KV `uses` is exactly 1.
- `redeemCoupon: enforces perUser under concurrent checkout race`:
  - Seeds coupon with `perUser: 1, uses: 0, maxUses: 100`.
  - Executes `Promise.all([redeemCoupon(kv, code, 'u1', NOW), redeemCoupon(kv, code, 'u1', NOW)])`.
  - Asserts outcomes sorted by `.ok` equal `[false, true]`.
  - Asserts failing outcome reason is `'user_limit_reached'`.
  - Asserts final KV `userUses['u1']` is exactly 1 and `uses` is exactly 1.

## Traceability Matrix

| Requirement ID | Description | Verifying Test Name in `test/coupons.test.js` |
| :--- | :--- | :--- |
| **FR-1** | Function Export & Signature | `redeemCoupon: successfully redeems valid coupon and updates usage` |
| **FR-2** | Whitespace & Case Normalization | `redeemCoupon: normalizes code whitespace and casing` |
| **FR-3** | Unknown Code Rejection | `redeemCoupon: rejects unknown code` |
| **FR-4** | Expiration Validation (Numeric & ISO) | `redeemCoupon: rejects expired code with numeric epoch timestamp`, `redeemCoupon: rejects expired code with ISO-8601 string timestamp` |
| **FR-5** | Global `maxUses` Limit Enforcement | `redeemCoupon: rejects when global maxUses reached` |
| **FR-6** | `perUser` Quota Enforcement | `redeemCoupon: rejects when perUser limit reached`, `redeemCoupon: allows multiple redemptions up to perUser limit` |
| **FR-7** | Missing `userId` Validation | `redeemCoupon: rejects missing userId when perUser is set` |
| **FR-8** | Atomic Mutation & Success Return | `redeemCoupon: successfully redeems valid coupon and updates usage` |
| **FR-9** | Concurrency & Race Condition Safety | `redeemCoupon: enforces maxUses under concurrent checkout race`, `redeemCoupon: enforces perUser under concurrent checkout race` |
| **NFR-1** | Performance & Latency Budgets | `redeemCoupon: successfully redeems valid coupon and updates usage` |
| **NFR-3** | Reliability & Atomicity | `redeemCoupon: enforces maxUses under concurrent checkout race` |
| **NFR-4** | Security & Input Sanitization | `redeemCoupon: normalizes code whitespace and casing` |
| **NFR-5** | Privacy & Data Minimization | `redeemCoupon: successfully redeems valid coupon and updates usage` |

## Observability & Operability
- **Structured Outcome Logging**:
  - The calling checkout service logs the outcome of every redemption attempt:
    `{ "event": "coupon.redeemed", "code": "WELCOME10", "userId": "usr_123", "percentOff": 10, "ok": true }`
    `{ "event": "coupon.redemption_failed", "code": "WELCOME10", "userId": "usr_123", "reason": "user_limit_reached", "ok": false }`
- **Service Level Indicators (SLIs)**:
  - **Availability SLI**: Percentage of `redeemCoupon` invocations executing without unhandled process exceptions. Target: `99.999%`.
  - **Latency SLI**: Percentage of `redeemCoupon` invocations resolving in < 10 ms. Target: `99.9%`.
- **Alerting Thresholds**:
  - `SpikeInCouponUnknownCode`: Alert if `unknown_code` rate exceeds 15% of checkout attempts in 5 minutes (indicates coupon scrape attack).
  - `SpikeInCouponLimitReached`: Alert if `max_uses_reached` rate exceeds 50% for an active headline promotion (signals promotional inventory depletion).
- **Runbook / Operational Triage**:
  - *Symptom*: Customers reporting valid coupons failing with `user_limit_reached`.
  - *Investigation*: Inspect `coupon:<CODE>` in KV; check `userUses[userId]`.
  - *Resolution*: Confirm whether user placed a previous order with this coupon. If a previous checkout failed after coupon redemption, administrative credit or quota increment can be issued.

## Rollout, Flagging & Rollback
- **Rollout Strategy**:
  - Direct atomic deployment. The export of `redeemCoupon` is purely additive. Order placement services begin invoking `redeemCoupon` upon deployment.
- **Data Migration & Schema Evolution**:
  - Zero database migration required. Coupons in KV created prior to this change lack `userUses`; `redeemCoupon` initializes `c.userUses = c.userUses || {}` on the fly, safely defaulting existing objects without backfilling.
- **Rollback Plan**:
  - In the event of checkout regression, execute `git revert` of the deployed commit. Because `redeemCoupon` mutations only add/increment fields on existing coupon documents, the data remains 100% backward-compatible with `getCoupon` and `previewCoupon`.

## Dependencies & Supply Chain
- **New Dependencies**: None (0 new packages).
- **Runtime Dependencies**: Node.js standard libraries only (`node:test`, `node:assert/strict`).
- **Vulnerability Status**: Clean. Zero CVE attack surface introduced.

## Unverified Claims
1. **Claim**: `src/kv.js:5-7` claims `Key-value store client. Same interface as the Redis-backed one in production: every call is a network round trip, so other requests can run between a get and a set.`
   - *Status*: Unverified claim regarding production Redis topology.
   - *Verification*: Verified within local repository scope via in-memory mock `tick()` (`src/kv.js:3`). Production cluster Lua script parity must be verified by integration testing against the staging Redis instance prior to production deployment.
2. **Claim**: `src/kv.js:16-19` claims `Atomic read-modify-write on one key (a Lua script in production). fn gets the current value (or null) and returns the new one; return undefined to leave it unchanged. Resolves to what fn returned. Calls on the same key run one at a time.`
   - *Status*: Unverified claim regarding production Redis Lua engine.
   - *Verification*: Verified in local repository through promise queue serialization (`queues.set(key, run.catch(() => {}))` in `src/kv.js:30`). Concurrency race tests in `test/coupons.test.js` prove single-key serialization locally.
3. **Claim**: `src/coupons.js:5` claims `Marketing creates them in the admin tool. A null maxUses or perUser means no limit.`
   - *Status*: Unverified claim regarding upstream marketing admin application behavior.
   - *Verification*: Handled defensively in `redeemCoupon` by explicitly treating `null` or `undefined` as unconstrained limits (`c.maxUses != null`, `c.perUser != null`).

---

# Executive Summary

### Strategic Context & Business Rationale
Coupons are a core conversion driver for our e-commerce checkout experience, but their usage limits have remained unenforced during order placement. Today, the checkout system only previews discounts in the cart (`previewCoupon`); it never consumes or records coupon redemption when an order is finalized. This leaves promotions with global caps (`maxUses`) and customer restrictions (`perUser`) completely open to unrestricted reuse. During major promotional events (such as Black Friday), this defect creates severe margin erosion and uncapped financial exposure.

### Technical Architecture & Delivery
We are implementing `redeemCoupon(kv, code, userId, now = Date.now())` in `src/coupons.js`. Built on top of the repository's single-key atomic update primitive (`kv.update`), `redeemCoupon` evaluates and mutates coupon state within a single serialized transaction. The function enforces four layers of protection:
1. **Existence**: Rejects nonexistent or malformed coupon codes (`unknown_code`).
2. **Expiration**: Rejects expired promotions (`expired`), seamlessly supporting both legacy Unix millisecond timestamps and ISO-8601 strings from the newer admin tool.
3. **Global Ceilings**: Enforces campaign budget caps (`max_uses_reached`) by checking and incrementing `c.uses`.
4. **Per-Customer Allowances**: Enforces one-time or multi-use customer restrictions (`user_limit_reached`) by recording per-user consumption under `c.userUses[userId]`.

Following the shop's established result convention (`src/wallet.js:3`), `redeemCoupon` returns `{ ok: true, percentOff: c.percentOff }` on success and structured `{ ok: false, reason }` descriptors on failure.

### Quality, Verification & Risk Controls
- **Zero Race Conditions**: Atomic execution on `coupon:<CODE>` guarantees that concurrent checkouts racing for the final coupon or from the same customer cannot exceed limits.
- **Zero Supply Chain Risk**: 100% standard JavaScript with zero new third-party dependencies.
- **Full Backward Compatibility**: Purely additive function export; `previewCoupon` and `getCoupon` are unchanged.
- **Deterministic Testing**: Complete test coverage in `test/coupons.test.js`, including injected-clock unit tests and concurrent `Promise.all` race tests.
- **Reversibility**: No destructive migrations; reversible instantly via a single git revert.

This specification is fully compliant with the Project Constitution, Vertical Slice Architecture (S-01), Coding Practices (S-02), and Documentation Standards (S-03). It is submitted for council deliberation and subsequent Operator sign-off.


## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by lead_pm, draft v1): To enforce per-user coupon limits atomically without multi-key concurrency race conditions, should per-user redemption counts be persisted directly on the coupon document in KV at coupon:<CODE (e.g. c.userUses = { [userId]: count }), ensuring that both global uses and per-user limits are validated and mutated inside a single atomic kv.update call per src/kv.js:21-31 and Constitution Laws 1 & 2?
  RULING: Persist uses and, when perUser != null, userUses[userId] on the single document coupon:${code.trim().toUpperCase()} (the same key getCoupon uses), and do every check and increment inside one kv.update callback that returns a new object on success and undefined on rejection without mutating the loaded value; when perUser == null, shallow-copy the document, increment only uses, and do not create or update a userUses entry; do not add a second key. — kv.update serializes only one key, so a couponuser: sibling cannot be atomic with uses and would break Constitution Laws 1 and 2. Skipping userUses when there is no per-user quota avoids unbounded document growth on unlimited coupons.
- R2 (asked by lead_pm, draft v1): What is the exact return contract for redeemCoupon(kv, code, userId, now)? Specifically, on success should it return { ok: true, percentOff: c.percentOff } (mirroring previewCoupon and wallet.js), and on failure should it return { ok: false, reason } using exact error codes 'unknowncode', 'expired', 'maxusesreached', and 'userlimitreached'?
  RULING: redeemCoupon returns { ok: true, percentOff } (the coupon's numeric percentOff) on success and { ok: false, reason } on expected rejection, with reason exactly unknowncode, expired, maxusesreached, userlimitreached, or invaliduser, evaluated in that order: missing document, non-string code, or blank/whitespace code → unknowncode; non-null expiresAt and now = expiresAtMs(expiresAt) → expired; maxUses != null && uses = maxUses → maxusesreached; perUser != null and userId is not a string with non-whitespace content → invaliduser; own userUses count = perUser → userlimitreached; do not throw; close over that object and return it from redeemCoupon, while the callback returns only the next coupon document or undefined. — Those snakecase tokens match wallet.js insufficientcredit, and expired is before maxusesreached because SUMMER25 is both expired and exhausted. kv.update persists fn's return value, so a status object returned from the callback would overwrite the coupon.
- R3 (asked by lead_pm, draft v1): In test/fixtures.js:8, HALLOWEEN15 documents that the admin tool saves expiresAt as ISO-8601 strings, but comparing now = c.expiresAt in JS evaluates to false when now is numeric epoch milliseconds (1761998400000 = '2026-11-01T07:00:00.000Z' - false). Must redeemCoupon normalize expiresAt via Date.parse or new Date(expiresAt).getTime() so that both ISO date strings and millisecond numbers are handled correctly per Constitution Law 3?
  RULING: Expiry in redeemCoupon MUST go through one pure expiresAtMs helper in src/coupons.js: null or undefined means no expiry, a finite number is epoch milliseconds, a string is Date.parse, and any other value or non-finite parse fails closed as expired; reject when expiresAt != null and now = expiresAtMs(expiresAt). — A numeric now compared with = to an ISO-8601 string is always false in JavaScript because the string becomes NaN, so HALLOWEEN15 would redeem after expiry. One helper is the structural fix for that whole class (Constitution Law 3).
- R4 (asked by lead_pm, draft v1): Should this change keep previewCoupon unchanged in src/coupons.js to maintain strict backward compatibility, or should previewCoupon also be updated to normalize ISO string dates and check maxUses to maintain Single Source of Truth consistency across preview and checkout?
  RULING: Keep previewCoupon's parameter list and return shape as at HEAD and do not add maxUses or perUser checks to it; the only preview change is to use the same expiresAtMs helper and the same now = expiresAtMs predicate as redeemCoupon. Compliance is node --test test/coupons.test.js with the two existing preview tests still passing, and HALLOWEEN15 at Date.UTC(2026, 10, 1, 12) expired for both preview and redeem. — Quota authority stays on the write inside kv.update (Constitution Law 2); the Operator scope adds redemption, not a second preview policy. Shared expiry parsing is the single ISO/number rule (Laws 1 and 3) while the published preview contract stays intact (Law 7).

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.Aq7g0Q/h/projects/app-37935321/worktree) is a clean, read-only checkout at commit 4603b426d451b2ef2a7fcf444d61d4aaecef2dee. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.