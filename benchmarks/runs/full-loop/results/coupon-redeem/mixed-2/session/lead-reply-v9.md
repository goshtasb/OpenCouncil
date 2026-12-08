# Response to Objections

### Objection 1: Chief Architect Review Concern 1 (REQUIRED — Constitution Law 1 / ISO/IEC/IEEE 29148 §6) — Harmonization of Ruling Text, Comparisons, and snake_case Tokens
- **Council Lead Verdict**: Adopted.
- **Evidence & Resolution**: The Chief Architect noted that the prompt's historical rulings appendix contained transcription artifacts where comparison operators were flattened (e.g. `percentOff = 0`, `now = expiresAtMs`, `uses = 0`) and reason tokens lacked snake_case formatting (e.g. `invalidcoupon`, `unknowncode`), creating a discrepancy with the PRD specification (`percentOff >= 0`, `now >= expiresAtMs`, `uses >= 0`, `invalid_coupon`, `unknown_code`).
- **Draft Modifications**: In Part A, under `## Key Assumptions & Chief Architect Rulings`, the rulings summary text for R1 through R8 has been fully unified with the PRD specification. All reason tokens are strictly formatted in canonical snake_case (`'unknown_code'`, `'invalid_coupon'`, `'expired'`, `'invalid_now'`, `'max_uses_reached'`, `'invalid_user'`, `'user_limit_reached'`), and all relational conditions explicitly define relational operators (`percentOff >= 0 && percentOff <= 100`, `now >= expiresAtMs(expiresAt)`, `uses >= 0`, `uses >= maxUses`, `userUses[userId] >= 0`, and `count >= perUser`). A single, unambiguous, checkable rule source now governs the entire specification.

### Objection 2: Chief Architect Review Concern 2 (REQUIRED — ISO/IEC/IEEE 29148 §6) — Reconciling NFR-4 and Invariant 2 with FR-2 and FR-7
- **Council Lead Verdict**: Adopted.
- **Evidence & Resolution**: The Chief Architect observed two contradictions in Draft v8:
  1. NFR-4 stated that `typeof userId === 'string'` must precede all operations, which contradicted FR-7 (which permits guest checkouts where `userId` is `null` or missing when `perUser == null`, e.g. for `STAFF20`).
  2. Invariant 2 asserted that *all* validations wrap outcome persistence inside `kv.update`, which contradicted FR-2 (which specifies that invalid or non-string `code` values reject immediately as `unknown_code` *before* accessing KV, verified via a throwing spy KV).
- **Draft Modifications**:
  - **NFR-4 (Security & Input Boundary Defenses)** has been rewritten to explicitly state that validation of `code` occurs prior to store access, whereas validation of `userId` (`typeof userId === 'string'` and non-empty) is evaluated only when `perUser != null` prior to reading `userUses[userId]` or enforcing user limits. When `perUser == null`, `userId` is ignored and guest checkouts proceed unhindered. Untrusted `userId` inputs bypass `ToPropertyKey` coercion by enforcing `typeof userId === 'string'` prior to property inspection.
  - **Invariant 2 (Guards Wrap Outcomes, Not Entry Points)** has been rewritten to clearly delineate between entry-point parameter validation and state mutation guards: input validation on `code` executes immediately, returning `{ ok: false, reason: 'unknown_code' }` before any KV call; for valid code strings, all subsequent outcome validations (`unknown_code` for non-existent store records, `invalid_coupon`, `expired`, `invalid_now`, `max_uses_reached`, `invalid_user`, and `user_limit_reached`) wrap the execution and persistence step inside the synchronous `kv.update` callback, failing closed by returning `undefined` to leave KV untouched.

### Objection 3: Chief Architect Review Concern 3 (REQUIRED — ★4 Testing & Release Engineering / Constitution Law 5) — Adding Missing Test Assertions & Retargeting Traceability Matrix
- **Council Lead Verdict**: Adopted.
- **Evidence & Resolution**: The Chief Architect identified three missing test assertions in Draft v8:
  1. FR-7 success path for guest redemption (`STAFF20`, `userId: null`).
  2. FR-13 preview path where `expiresAt == null` and clock parameter `now` is `null`.
  3. Strict evaluation order proving that clock validation (`invalid_now`) precedes global quota evaluation (`max_uses_reached`) when a coupon with `expiresAt != null` is both exhausted and invoked with non-finite `now`.
- **Draft Modifications**:
  - In `test/coupons.test.js` Section 4/5/8 of the Test Plan, three explicit unit tests have been added:
    1. `redeemCoupon: permits guest redemption when perUser is null (STAFF20, userId null)`: Calls `redeemCoupon(kv, 'STAFF20', null, NOW)` and asserts `{ ok: true, percentOff: 20 }` and `uses === 94`.
    2. `previewCoupon: ignores non-finite now when expiresAt is null`: Calls `previewCoupon(kv, 'WELCOME10', 5000, null)` and asserts `{ ok: true, discountCents: 500 }`.
    3. `redeemCoupon: rejects non-finite now with invalid_now before max_uses_reached on exhausted coupon`: Seeds a coupon with `maxUses: 5, uses: 5, expiresAt: Date.UTC(2026, 11, 31)`, invokes `redeemCoupon(kv, code, 'u1', null)`, and asserts `{ ok: false, reason: 'invalid_now' }` with unchanged store document.
  - The Traceability Matrix has been retargeted so that FR-7 and FR-13 explicitly map to these new tests, ensuring any implementation regression fails prior to merge.

### Chief Engineer Wording Note: Executive Summary Status Alignment
- **Council Lead Verdict**: Adopted.
- **Evidence & Resolution**: The Chief Engineer noted that Draft v8's Executive Summary claimed "unanimous evidence-compelled agreement" before the round was closed.
- **Draft Modifications**: In `# Executive Summary`, the "Current Status & Council Pathway" subsection has been revised to state that Draft v9 resolves all three required concerns from the Chief Architect's Review of v8 and is submitted for final Chief Architect audit and Operator approval.

=== REVISED DOCUMENT ===

# Product Brief

> Deliberate single-document deliverable over 250 lines to maintain end-to-end cohesion across Product Brief, PRD, and Executive Summary per S-03 §1.

## Executive Summary
In our e-commerce platform (`shop-checkout@5.3.1`), coupon codes currently function solely as an informational calculation during cart preview via `previewCoupon` (`src/coupons.js:14-19`). When a customer completes checkout and places an order, no redemption operation exists to record usage, consume quotas, or enforce per-customer allowances.

This functional defect creates unrestricted promotion abuse. High-value promotional campaigns configured with global ceilings (`maxUses`) or customer restrictions (`perUser`)—such as `BLACKFRIDAY` (30% off, `maxUses: 500, perUser: 2`) or `WELCOME10` (10% off, `perUser: 1`) in `test/fixtures.js:4-6`—can be redeemed repeatedly and indefinitely across checkout orders, resulting in direct promotional margin erosion. Furthermore, an inspection of `previewCoupon` reveals a critical date-parsing defect: coupons created in the modern admin tool store `expiresAt` as an ISO-8601 string (`'2026-11-01T07:00:00.000Z'`), which fails comparison against numeric timestamps (`now >= '...'` evaluates to `false`), allowing expired coupons such as `HALLOWEEN15` to preview as active.

To resolve these defects structurally, we are introducing `redeemCoupon(kv, code, userId, now = Date.now())` to `src/coupons.js`, unifying storage key derivation across `getCoupon` and `redeemCoupon` via an unexported pure helper `couponKey(code)`, and unifying expiration handling via a shared, exported, pure `expiresAtMs` helper across both `previewCoupon` and `redeemCoupon`. The redemption engine executes an atomic read-modify-write operation via `kv.update` (`src/kv.js:21-32`), strictly enforcing code validity, document schema integrity (`invalid_coupon` per Rulings R5 and R8), clock sanity (`invalid_now` per Ruling R7), temporal expiration (`expired`), global `maxUses`, user identity presence (`invalid_user`), and per-user `perUser` limits (`user_limit_reached`). By adhering to the shop's uniform `{ ok, reason }` outcome convention (`src/wallet.js:3`), binding all quota evaluations to the point of write inside a synchronous `kv.update` callback, evaluating per-user counts safely via `const own = c.userUses ?? {}; (Object.hasOwn(own, userId) ? own[userId] : 0) >= perUser`, and guarding property lookups against type-coercion side effects and prototype pollution, this change eliminates concurrency race conditions and prevents promotional over-allocation.

## Problem Statement & Impact
- **Missing Redemption Lifecycle**: `src/coupons.js` provides only `previewCoupon`, which calculates percentage discounts for cart rendering without decrementing `uses` or tracking `userId` consumption.
- **Uncapped Financial Liability**: Promotional campaigns with strict liability caps can be drained or exceeded without limit. Automated bots or repeat shoppers can reuse single-use codes (`perUser: 1`) indefinitely.
- **Silent Expiry Comparison Failure**: Coupons generated by the admin tool store `expiresAt` as ISO-8601 strings (`test/fixtures.js:8`). The existing check `now >= c.expiresAt` (`src/coupons.js:17`) compares a millisecond epoch number against an ISO string; because JavaScript coerces strings to `NaN` in numeric comparisons, `now >= NaN` evaluates to `false`, causing expired promotions (`HALLOWEEN15`) to remain active indefinitely.
- **Non-Finite Clock Vulnerability**: If a caller passes non-numeric or non-finite `now` values (e.g. `null`, `NaN`, or strings), JavaScript comparisons against timestamps evaluate to `false` (`null >= 1793516400000` is `false`), bypassing expiration checks entirely.
- **Concurrency Oversell Window**: High-volume flash sales racing for the final remaining coupon allocations require strict write serialization. Without single-key atomic mutation, concurrent checkouts can double-spend the final remaining allocations.
- **Prototype Property Injection**: Standard JavaScript object property lookups on untrusted `userId` strings (e.g., `'constructor'`, `'__proto__'`) resolve to built-in prototype objects, causing false schema validation failures or broken per-user quotas if not guarded via `Object.hasOwn`.
- **Non-String `userId` Coercion & Throwing in Property Lookups**: Standard JavaScript `Object.hasOwn(obj, key)` converts `key` to a property key via `ToPropertyKey(key)`. If a caller passes an untrusted non-string `userId` such as an object with a throwing `toString()` implementation, `Object.hasOwn` throws an uncaught exception, breaking the non-throwing `{ ok, reason }` contract. If a caller passes `null`, `ToPropertyKey(null)` evaluates to `'null'`, which can match a stored `'null'` key in `userUses` and trigger a false `invalid_coupon` outcome instead of `invalid_user`.
- **Nullish `userUses` Exception on Uninitialized Coupons**: Standard JavaScript `Object.hasOwn(undefined, key)` throws a runtime `TypeError`. Existing coupons in the store (including all fixtures in `test/fixtures.js`) lack a `userUses` map; attempting to read per-user quotas without nullish coalescing throws an uncaught exception on valid checkouts.
- **Duplicate Key Derivation & Normalization Drift**: Deriving `coupon:<CODE>` independently in `getCoupon` (`src/coupons.js:10`) and `redeemCoupon` creates two separate sources of truth for storage keys. Any future modification to key formatting (such as Unicode normalization or whitespace handling) could cause `previewCoupon` to query one key while `redeemCoupon` updates another, leading to silent desynchronization where preview succeeds but redemption reports `unknown_code`.
- **Pre-Deployment Historical Attribution Void**: In the existing database, legacy coupons such as `WELCOME10` record global usage (`uses: 1412`) but contain no `userUses` map (`test/fixtures.js:4`). Because this checkout library does not house historical order entities, prior redemptions cannot be attributed retroactively to individual customer IDs; per-user limits will apply only to post-deployment redemptions.

## Solution & Scope

### In Scope
1. **Core Redemption Engine (`src/coupons.js`)**:
   - Implement unexported pure helper `couponKey(code)` returning `` `coupon:${String(code).trim().toUpperCase()}` ``, utilized by both `getCoupon` and `redeemCoupon` as the single source of truth for key derivation per Constitution Law 1.
   - Implement and export `async function redeemCoupon(kv, code, userId, now = Date.now())`.
   - Implement and export pure helper `expiresAtMs(expiresAt)` shared between `previewCoupon` and `redeemCoupon`.
   - Validate coupon existence and code type; return `{ ok: false, reason: 'unknown_code' }` before any store access when `code` is non-string or whitespace-only.
   - For valid `code` inputs, execute `kv.update` and return `{ ok: false, reason: 'unknown_code' }` if the document is absent in KV.
   - Enforce document schema integrity immediately following existence checks; return `{ ok: false, reason: 'invalid_coupon' }` on malformed numeric or structure fields (`percentOff`, `uses`, `maxUses`, `perUser`, `userUses`, `userUses[userId]`) per Rulings R5 and R8.
   - Precondition the `userUses[userId]` schema check on `typeof userId === 'string'` to prevent `ToPropertyKey` coercion exceptions and false key matches.
   - Enforce clock sanity and temporal expiration via shared logic per Rulings R3 and R7; return `{ ok: false, reason: 'invalid_now' }` when `now` is non-finite, and `{ ok: false, reason: 'expired' }` when expired or unparseable.
   - Enforce global limit `c.maxUses`; return `{ ok: false, reason: 'max_uses_reached' }` when `uses >= c.maxUses`.
   - Enforce customer identifier presence when `c.perUser != null`; return `{ ok: false, reason: 'invalid_user' }` if `userId` is missing, non-string, or empty/whitespace. When `c.perUser == null`, ignore `userId` and permit guest redemptions.
   - Enforce per-user quota `c.perUser`; return `{ ok: false, reason: 'user_limit_reached' }` when `(Object.hasOwn(own, userId) ? own[userId] : 0) >= c.perUser` where `own = c.userUses ?? {}`, protected against prototype pollution using `Object.hasOwn` with string-only key checking and safely handling nullish `userUses`.
   - Execute all outcome validations and mutations within a single synchronous `kv.update` callback. On failure, return `undefined` to leave KV untouched. On success, return a new shallow-copied document incrementing `uses`, and incrementing `userUses[userId]` via an object literal with computed property name based on `own = c.userUses ?? {}` only if `perUser != null` (per Ruling R1).
2. **Preview Bug Fix (`src/coupons.js`)**:
   - Update `previewCoupon` to evaluate temporal expiration and clock sanity using the shared `expiresAtMs` helper and R7 rules, ensuring ISO-8601 date strings fail closed while preserving the method signature `(kv, code, cartCents, now = Date.now())` and return contract per Rulings R4 and R7. When `expiresAt == null`, `now` is ignored and preview succeeds.
3. **Comprehensive Verification Suite (`test/coupons.test.js`, `test/kvContract.js`, `test/kv-contract.test.js`)**:
   - Add unit test verifying `redeemCoupon` normalizes padded lowercase code to the authoritative `getCoupon` key (`redeemCoupon(kv, '  welcome10  ', 'usr_1', NOW)` updates `(await getCoupon(kv, 'WELCOME10')).uses`).
   - Add reproduction test proving `previewCoupon` rejects expired ISO-8601 strings (`HALLOWEEN15`).
   - Add direct unit tests for `expiresAtMs` covering `null`, numbers, ISO strings, invalid strings, objects, and `NaN`.
   - Add unit tests verifying evaluation order: `unknown_code` → `invalid_coupon` → `expired` / `invalid_now` → `max_uses_reached` → `invalid_user` → `user_limit_reached`.
   - Add unit tests verifying that `invalid_now` precedes `max_uses_reached` on exhausted coupons with non-finite clock parameters.
   - Add unit tests verifying R7 clock sanity across `null`, `NaN`, and `-Infinity` for both `previewCoupon` and `redeemCoupon`, asserting `{ ok: false, reason: 'invalid_now' }` and deep-equal unchanged document after each call.
   - Add unit test verifying that `previewCoupon` ignores non-finite `now` when `expiresAt == null`.
   - Add unit tests verifying malformed documents (`invalid_coupon`), including the exact seed specified by Ruling R5 (`{ percentOff: 10, uses: 1.5, maxUses: -1, perUser: NaN, userUses: { u1: '1' } }`), the `perUser: 1` variant, independent field failures, and the non-plain prototype branch using a stub KV.
   - Add input boundary tests verifying that non-string `userId` objects with throwing `toString()` implementations evaluated against a coupon seeded with `userUses: { u1: 1 }` fulfill cleanly with `{ ok: false, reason: 'invalid_user' }` without throwing.
   - Add prototype injection tests verifying safe handling of `userId` values `'constructor'` and `'__proto__'`.
   - Add unit tests for valid redemptions with `perUser != null` and `perUser: null` (confirming `userUses` is not created or modified per R1, existing `userUses` maps are carried over untouched, and guest redemption with `userId: null` succeeds).
   - Add sequential redemption tests confirming quota increments per R6.
   - Add concurrency race tests using `Promise.all` for `maxUses` and `perUser`, evaluated via `[a.ok, b.ok].sort()` matching `test/wallet.test.js:10`.
   - Implement `test/kvContract.js` as an exportable, side-effect-free, factory-parameterized suite `runKvContract(makeKv)` pinning synchronous `kv.update` serialization, no-op `undefined` behavior, and defensive cloning.
   - Implement `test/kv-contract.test.js` as a lightweight two-line runner executing `runKvContract(() => createKv())` under `npm test`.

### Explicitly Out of Scope
- Exporting `couponKey(code)` (internal implementation detail of `src/coupons.js`).
- Adding `maxUses`, `perUser`, or `percentOff` checks to `previewCoupon` (per Rulings R4 and R8).
- Modifying `previewCoupon` parameters or return shape (per Ruling R4).
- Adding `orderId` or idempotency tracking fields to `redeemCoupon` (per Ruling R6).
- Backfilling legacy `userUses` data for existing redemptions prior to deployment (Not ruled on; this repository contains no historical order data from which to attribute prior uses, so per-user limits apply only to post-deployment redemptions).
- Caller-side logging, OpenTelemetry tracing, SLI metric calculations, or cloud alerts (domain library emits zero telemetry per Constitution Law 4).
- Modifying `src/wallet.js` or altering the `src/kv.js` implementation.
- Creating HTTP endpoints, UI components, or admin tooling.

## User Journeys & Jobs-to-be-Done
1. **Shopper Placing an Order with a Welcome Promotion**:
   - *Job*: "When I submit my order at checkout, I want my welcome coupon applied so that my order total reflects the promotional discount."
   - *Journey*: Customer enters `WELCOME10` → Cart previews discount → Customer clicks 'Place Order' → Order service invokes `redeemCoupon(kv, 'welcome10', 'usr_123', NOW)` → Function derives key `coupon:WELCOME10` via `couponKey`, evaluates validity, safely defaults absent `userUses` via `const own = c.userUses ?? {}`, increments `uses` from 1412 to 1413, records `userUses['usr_123'] = 1`, and resolves `{ ok: true, percentOff: 10 }` → Order finalizes.
2. **Shopper Attempting to Reuse a Single-Use Code**:
   - *Job*: "When I attempt to reuse a one-time welcome coupon on a subsequent order, the system must inform me that my allowance has been exhausted."
   - *Journey*: Customer submits order with `WELCOME10` → Order service invokes `redeemCoupon(kv, 'welcome10', 'usr_123', NOW)` → Function evaluates `own = c.userUses ?? {}` and detects `(Object.hasOwn(own, 'usr_123') ? own['usr_123'] : 0) === 1 >= perUser (1)` → Resolves `{ ok: false, reason: 'user_limit_reached' }` without mutating KV → Order service blocks duplicate discount.
3. **Guest Shopper Redeeming an Unrestricted Promotion**:
   - *Job*: "When I check out as a guest without an account, I want unrestricted promotional codes to apply successfully without requiring a customer identifier."
   - *Journey*: Guest submits order with `STAFF20` → Order service invokes `redeemCoupon(kv, 'STAFF20', null, NOW)` → Function detects `perUser == null`, bypasses user identification check, increments `uses` from 93 to 94, leaves `userUses` undefined, and resolves `{ ok: true, percentOff: 20 }` → Order finalizes.
4. **Flash Sale Race Condition (Black Friday Rush)**:
   - *Job*: "When 100 shoppers simultaneously attempt to claim the final remaining coupon on a capped promotion, exactly 1 should succeed and 99 should fail cleanly without exceeding the marketing budget."
   - *Journey*: 100 concurrent requests execute `redeemCoupon(kv, 'BLACKFRIDAY', userId, NOW)` → `kv.update` serializes execution on key `coupon:BLACKFRIDAY` → Exactly 1 request succeeds with `{ ok: true, percentOff: 30 }` → 99 requests fail closed with `{ ok: false, reason: 'max_uses_reached' }` → Final `uses` equals 500.
5. **Shopper Browsing with an Expired Holiday Coupon**:
   - *Job*: "When I browse the cart with an expired promotional code, the preview must immediately inform me the code is expired, even if stored as an ISO date string."
   - *Journey*: Customer views cart with `HALLOWEEN15` at `NOW` → `previewCoupon` calls `expiresAtMs('2026-11-01T07:00:00.000Z')` → Normalized timestamp is prior to `NOW` → Resolves `{ ok: false, reason: 'expired' }` → Cart displays expired status.

## Success Metrics
| Metric Type | Metric Name | Baseline | Target | Instrumentation / Measurement |
| :--- | :--- | :--- | :--- | :--- |
| **North Star** | Pre-Release Concurrency Race Gate | Fail-open / Unbounded | 0 over-allocations | Verified by `test/coupons.test.js` concurrent `Promise.all` race tests asserting exact quota adherence |
| **Integrity** | Key Derivation Parity Rate | N/A — no redemption path at HEAD (single derivation at `src/coupons.js:10`; at risk of duplication once `redeemCoupon` is added) | 100% unified via `couponKey` | Verified by `redeemCoupon: normalizes padded lowercase code to the getCoupon key` asserting shared key updates |
| **Integrity** | Prototype Injection Protection Rate | N/A — no redemption path at HEAD | 100% protected | Unit tests asserting safe handling of reserved property names under `perUser: 1` |
| **Robustness** | Non-String Input Error Defense Rate | N/A — no redemption path at HEAD | 100% protected | Unit test asserting non-string `userId` with throwing `toString()` against seeded `userUses: { u1: 1 }` fulfills `{ ok: false, reason: 'invalid_user' }` without throwing |
| **Robustness** | Nullish Map Error Defense Rate | N/A — no redemption path at HEAD | 0% exceptions | Unit tests asserting redemption of fixture coupons lacking `userUses` succeeds without `TypeError` |
| **Correctness** | Expiration Date Parse Failure Rate | 100% for ISO strings (`HALLOWEEN15`) | 0.00% | Unit tests verifying numeric and ISO-8601 expiration parsing across preview and redeem |
| **Quality** | Automated Test Suite Pass Rate | 100% (3/3 passing at HEAD) | 100% (all existing + new tests passing) | Continuous test execution via `npm test` (`node --test test/*.test.js`) |

## Risks & Mitigations
1. **Risk: Concurrency Race Conditions on Quota Depletion**:
   - *Impact*: Multiple concurrent checkout threads observing `uses < maxUses` simultaneously could both proceed, resulting in budget overruns.
   - *Mitigation*: All boundary checks and mutations reside strictly inside a single `kv.update(key, fn)` atomic invocation with a synchronous callback. Per `src/kv.js:21-32`, `kv.update` serializes mutations sequentially on a per-key queue, eliminating time-of-check to time-of-use (TOCTOU) race windows. Production parity remains unverified locally until `runKvContract` is executed against the production Redis client in an external environment.
2. **Risk: Key Derivation Drift & Inconsistent Normalization**:
   - *Impact*: Independent key synthesis in `getCoupon` and `redeemCoupon` risks divergent behavior on padded, mixed-case, or special strings.
   - *Mitigation*: Pure helper `couponKey(code)` encapsulates key derivation in one authoritative place. `getCoupon` and `redeemCoupon` both route all key synthesis through `couponKey(code)`, backed by an automated verification test asserting normalization parity.
3. **Risk: Expiration Date Format Incompatibility & Fail-Open Behavior**:
   - *Impact*: Coupons created via the admin tool save `expiresAt` as ISO-8601 strings (`test/fixtures.js:8`). Standard JavaScript comparisons `now >= '2026-11-01...'` evaluate to `false` because strings coerce to `NaN`. Furthermore, unparseable strings or malformed objects could bypass expiration checks if not failed closed.
   - *Mitigation*: Pure helper `expiresAtMs` strictly normalizes date representations: finite numbers are treated as millisecond timestamps; strings are parsed with `Date.parse`; any unparseable string, non-finite result, or invalid type returns `-Infinity`. Expiration logic checks if `expiresAtMs` is non-finite and fails closed immediately as `{ ok: false, reason: 'expired' }` before inspecting `now`.
4. **Risk: Non-Finite Clock Argument (`now`) Bypassing Expiration**:
   - *Impact*: Passing non-numeric or non-finite values (e.g. `null`, `NaN`, `string`, `-Infinity`) for `now` evaluates `now >= expiresAt` to `false`, allowing expired coupons to be redeemed or previewed.
   - *Mitigation*: Per Ruling R7, if `expiresAt != null` and `now` is not a finite number (`!(typeof now === 'number' && Number.isFinite(now))`), both `previewCoupon` and `redeemCoupon` immediately return `{ ok: false, reason: 'invalid_now' }`, leaving KV untouched. Tested across `null`, `NaN`, and `-Infinity` for both functions.
5. **Risk: Prototype Property Collision on `userId`**:
   - *Impact*: An untrusted `userId` such as `'constructor'` or `'__proto__'` accesses prototype properties, resulting in false `invalid_coupon` rejections or bypassing per-user quota tracking.
   - *Mitigation*: All reads check `typeof userId === 'string'` and `Object.hasOwn(own, userId)` where `own = c.userUses ?? {}`. All writes use object literal syntax with computed keys `{ ...own, [userId]: count }`, ensuring an own property is created and safely preserved across `structuredClone`.
6. **Risk: Untrusted Non-String `userId` Coercion Exceptions**:
   - *Impact*: Passing non-string objects with throwing `toString()` methods causes `Object.hasOwn` to throw uncaught exceptions inside `kv.update`, violating the non-throwing contract. Passing `null` can falsely match `'null'` keys in `userUses`.
   - *Mitigation*: Condition 6 strictly requires `typeof userId === 'string'` before checking `Object.hasOwn(userUses, userId)`. Non-string inputs bypass property key coercion and fall through cleanly to `invalid_user`.
7. **Risk: Unhandled `TypeError` on Uninitialized `userUses` Maps**:
   - *Impact*: Legacy coupons in KV lack `userUses` fields (`test/fixtures.js:4-9`). Executing `Object.hasOwn(userUses, userId)` directly on undefined throws a fatal `TypeError`.
   - *Mitigation*: Per-user evaluation defines `const own = c.userUses ?? {}` prior to quota checking and state cloning, guaranteeing `Object.hasOwn` receives a valid object reference.
8. **Risk: KV Document Growth on High-Volume Coupons**:
   - *Impact*: Tracking customer redemptions in `c.userUses[userId]` could bloat document size in KV store.
   - *Mitigation*: Per Ruling R1, coupons configured without per-user limits (`perUser == null`, such as `STAFF20`) never create or modify `userUses`. For coupons with `perUser != null`, `userUses` stores compact integer counters (`{ [userId]: count }`). For capped promotions (`maxUses != null`), total document size is strictly bounded by `maxUses`. For unbounded coupons with `perUser != null` (e.g., `WELCOME10`), document size grows at $O(N)$ with respect to distinct redeeming users; this is documented as an inherent architectural property of the single-key atomic document model.
9. **Risk: Non-Idempotent Retries and Quota Burn on Downstream Checkout Failure**:
   - *Impact*: Per Operator requirement and Ruling R6, `redeemCoupon` signature does not accept an `orderId` or idempotency token. If an order placement service retries a network timeout, a second redemption will be recorded if quota permits. Conversely, if an order aborts downstream after redemption, the customer's quota remains consumed.
   - *Mitigation*: Formally accepted per Ruling R6. Quota mutations remain strictly bounded by `maxUses` and `perUser`. Downstream orchestrators must handle checkout finalization atomically.
10. **Risk: Pre-Deployment Legacy Redemptions Lack User Attribution**:
    - *Impact*: Existing coupon `WELCOME10` has `uses: 1412` but no historical `userUses` map in KV. Customers who redeemed prior to deployment could technically redeem once more post-deployment.
    - *Mitigation*: Not ruled on; this repository contains no historical order database from which to attribute prior redemptions, so per-user limits apply only to post-deployment redemptions. Customers who redeemed prior to deployment can redeem once more post-deployment until their per-user quota is met under the new tracking mechanism.
11. **Risk: Corrupt or Malformed Numeric Document Fields Failing Open**:
    - *Impact*: A document stored with non-integer, out-of-range, or negative values in `percentOff`, `uses`, `maxUses`, or `perUser` could result in `NaN` arithmetic or excessive discounts.
    - *Mitigation*: In accordance with Rulings R5 and R8, document fields are validated immediately after lookup. Any non-finite, out-of-range, or non-integer counter fails closed returning `{ ok: false, reason: 'invalid_coupon' }`, and the callback returns `undefined` leaving the stored document untouched.

## Key Assumptions & Chief Architect Rulings
- **R1 (Storage Architecture & Atomicity)**: Persist `uses` and, when `perUser != null`, `userUses[userId]` on the single authoritative document derived via `couponKey(code)`. Execute all checks and increments inside one synchronous `kv.update` callback that returns a new object on success and `undefined` on rejection without mutating the loaded value in place. When `perUser == null`, shallow-copy the document, increment only `uses`, and do not create or update a `userUses` entry; do not add a second key.
- **R2 (Return Contract & Evaluation Order)**: `redeemCoupon` returns `{ ok: true, percentOff }` on success and `{ ok: false, reason }` on expected rejection. Rejection reasons are strictly: `'unknown_code'`, `'invalid_coupon'` (per R5 and R8), `'expired'` (per R3 and R7), `'invalid_now'` (per R7), `'max_uses_reached'`, `'invalid_user'`, and `'user_limit_reached'`, evaluated in that exact sequence:
  1. Missing document, non-string code, or blank/whitespace code → `'unknown_code'`.
  2. Malformed document fields per R5 and R8 → `'invalid_coupon'`.
  3. Non-null `expiresAt` and unparseable expiry date → `'expired'`.
  4. Non-null `expiresAt` and non-finite `now` parameter per R7 → `'invalid_now'`.
  5. Non-null `expiresAt` and `now >= expiresAtMs(expiresAt)` → `'expired'`.
  6. `maxUses != null && (uses || 0) >= maxUses` → `'max_uses_reached'`.
  7. `perUser != null` and `userId` is not a string with non-whitespace content → `'invalid_user'`.
  8. Own `userUses[userId]` count (evaluated via `const own = c.userUses ?? {}; (Object.hasOwn(own, userId) ? own[userId] : 0) >= perUser`) $\ge$ `perUser` → `'user_limit_reached'`.
- **R3 (Expiration Normalization)**: Expiry in `redeemCoupon` MUST go through one pure `expiresAtMs` helper in `src/coupons.js`: `null` or `undefined` means no expiry; a finite number is epoch milliseconds; a string is parsed via `Date.parse`; any other value or non-finite parse fails closed as expired. Reject when `expiresAt != null` and `now >= expiresAtMs(expiresAt)`.
- **R4 (Preview Coupon Expiry Parity)**: Keep `previewCoupon` parameter list and return shape as at HEAD, and do not add `maxUses` or `perUser` checks to it. The only preview change is to use the shared `expiresAtMs` helper and the same `now >= expiresAtMs(expiresAt)` predicate as `redeemCoupon`.
- **R5 (Malformed Numeric Fields & Document Integrity)**: Immediately after `'unknown_code'` and before `'expired'`, `redeemCoupon` MUST resolve `{ ok: false, reason: 'invalid_coupon' }` and the `kv.update` callback MUST return `undefined` (document unchanged) when:
  - `uses` is present and `!(Number.isInteger(uses) && uses >= 0)`;
  - `maxUses != null` and `!(Number.isInteger(maxUses) && maxUses >= 0)`;
  - `perUser != null` and `!(Number.isInteger(perUser) && perUser >= 0)`;
  - `perUser != null` and `userUses` is neither nullish nor a plain object whose prototype is `Object.prototype` or `null`;
  - `perUser != null` and `userUses` is present and `typeof userId === 'string'` and `Object.hasOwn(userUses, userId)` and `!(Number.isInteger(userUses[userId]) && userUses[userId] >= 0)`.
  Missing `uses` and missing `userUses[userId]` count as 0. When `maxUses` or `perUser` is `null` or `undefined`, it represents no limit.
- **R6 (Signature & Idempotency Boundary)**: `redeemCoupon` MUST preserve the Operator signature `(kv, code, userId, now)` and consume one use on every call that passes checks. Inside `kv.update`, increment `uses` by 1 and increment `userUses[userId]` by 1 only when `perUser != null`. A later call with identical arguments is a new redemption governed strictly by existing limits. No order ID or idempotency field is added.
- **R7 (Non-Finite Clock Handling & Shared Expiry)**: After the coupon is loaded, both `previewCoupon` and `redeemCoupon` MUST share one expiry decision: a missing, non-string, or blank code returns `{ ok: false, reason: 'unknown_code' }` with no write; `redeemCoupon` applies the R5/R8 `invalid_coupon` gate before any time check; if `expiresAt != null` and `expiresAtMs(expiresAt)` is not finite, return `{ ok: false, reason: 'expired' }` without using `>=`; if `expiresAt != null` and `!(typeof now === 'number' && Number.isFinite(now))` (`null`, `NaN`, `±Infinity`, or string), return `{ ok: false, reason: 'invalid_now' }` and `kv.update` callback returns `undefined` (document unchanged); if `expiresAt` is null or undefined, ignore `now` and continue under existing rules.
- **R8 (Discount Percentage Validation)**: In the same `invalid_coupon` gate as R5 (after `'unknown_code'`, before expiry), `redeemCoupon` MUST resolve `{ ok: false, reason: 'invalid_coupon' }` and `kv.update` callback MUST return `undefined` (document unchanged) when `!(Number.isFinite(percentOff) && percentOff >= 0 && percentOff <= 100)`; a value that passes MUST be returned unchanged as `{ ok: true, percentOff }` with no `Number()` coercion. `previewCoupon` MUST NOT gain this check per R4.

---

# PRD

## Verified Baseline
- **Git Commit Baseline**: `4603b426d451b2ef2a7fcf444d61d4aaecef2dee` (clean checkout at HEAD).
- **Environment & Runtime**: Node.js test runner (`node --test test/*.test.js`), npm package `shop-checkout@5.3.1` (`package.json:1-6`). Zero production dependencies.
- **Active Codebase Assets Analyzed**:
  - `src/coupons.js` (lines 1-21):
    - JSDoc schema (lines 3-6): `{ code, percentOff, maxUses, uses, perUser, expiresAt }`.
    - `getCoupon(kv, code)` (lines 9-11): Uppercases and trims code; retrieves `coupon:<CODE>`.
    - `previewCoupon(kv, code, cartCents, now = Date.now())` (lines 14-19): Calculates discount without mutating state; compares `now >= c.expiresAt` (line 17).
    - Exports `getCoupon` and `previewCoupon` (line 21).
  - `src/wallet.js` (lines 1-21):
    - Documents `{ ok, reason }` convention (line 3).
    - `spendCredit(kv, userId, cents)` (lines 10-19): Reference pattern for `kv.update` callback returning a new state object on success and `undefined` on failure.
  - `src/kv.js` (lines 1-36):
    - In-memory mock simulating async round trip via `setImmediate` (`tick()`, line 3).
    - `update(key, fn)` (lines 21-32): Sequential queue-based atomic execution per key. Invokes `const next = fn(cur)` synchronously and clones `next` with `structuredClone` (lines 26-27).
  - `test/fixtures.js` (lines 1-11):
    - `NOW`: `Date.UTC(2026, 10, 1, 12) === 1793534400000` (line 2).
    - Fixture coupons: `WELCOME10` (`maxUses: null, perUser: 1, uses: 1412`), `STAFF20` (`maxUses: null, perUser: null, uses: 93`), `BLACKFRIDAY` (`maxUses: 500, perUser: 2, uses: 0`), `HALLOWEEN15` (`expiresAt: '2026-11-01T07:00:00.000Z' === 1793516400000`), `SUMMER25` (`maxUses: 200, uses: 200, expiresAt: Date.UTC(2026, 8, 1)`).
  - `test/coupons.test.js` (lines 1-17): 2 tests verifying discount preview and rejection of unknown/expired codes.
  - `test/wallet.test.js` (lines 1-12): Test verifying concurrency race safety for store credit using `assert.deepEqual([a.ok, b.ok].sort(), [false, true])`.
- **Planned Architectural Additions**:
  - `test/kvContract.js`: Exportable, side-effect-free, factory-parameterized test suite `runKvContract(makeKv)`.
  - `test/kv-contract.test.js`: Minimal test runner invoking `runKvContract(() => createKv())`.

## Functional Requirements

### FR-1: Export Interface & Signature
The `src/coupons.js` module MUST export `redeemCoupon` and `expiresAtMs` alongside existing exports `{ getCoupon, previewCoupon }`. The `redeemCoupon` function MUST be an asynchronous function conforming to the signature:
`async function redeemCoupon(kv, code, userId, now = Date.now())`
- **Given** the `src/coupons.js` module,
- **When** inspected and imported by a consumer (`const { redeemCoupon, expiresAtMs } = require('../src/coupons')`),
- **Then** `redeemCoupon` MUST be an asynchronous function with `redeemCoupon.length === 3` (due to the defaulted fourth parameter `now = Date.now()`),
- **And** `expiresAtMs` MUST be exported as a pure function accepting one parameter.

### FR-2: Single Source of Truth Key Derivation & Input Validation (`code`)
The `src/coupons.js` module MUST define an unexported pure helper `couponKey(code)` that computes the canonical storage key (`` `coupon:${String(code).trim().toUpperCase()}` ``). Both `getCoupon` and `redeemCoupon` MUST invoke `couponKey(code)` as the single authoritative source of truth for KV key formatting per Constitution Law 1. The `redeemCoupon` function MUST validate that `code` is a string containing non-whitespace characters prior to any store lookup.
- **Given** an invocation of `redeemCoupon`,
- **When** `code` is not of type `'string'` (e.g., `null`, `undefined`, `123`, `{}`), or is a string of whitespace only (`'   '`),
- **Then** it MUST immediately resolve to `{ ok: false, reason: 'unknown_code' }` without accessing KV (verifiable using a spy `kv` that throws on `get` or `update`).
- **Given** a valid string `code` with leading/trailing whitespace or lowercase letters (e.g., `'  welcome10  '`),
- **When** evaluated,
- **Then** it MUST derive the key via `couponKey` as `'coupon:WELCOME10'` and query/update `coupon:WELCOME10`,
- **And** updates made via `redeemCoupon` MUST be directly observable via `getCoupon(kv, 'WELCOME10')`.

### FR-3: Unknown Coupon Code Rejection
The `redeemCoupon` function MUST reject non-existent coupons during the store update.
- **Given** a KV store without key `coupon:NONEXISTENT`,
- **When** `redeemCoupon(kv, 'NONEXISTENT', 'usr_1', NOW)` is executed,
- **Then** it MUST resolve to `{ ok: false, reason: 'unknown_code' }`,
- **And** no key may be created or modified in KV (`kv.get('coupon:NONEXISTENT') === null`).

### FR-4: Malformed Coupon Document Validation (`invalid_coupon`)
The `redeemCoupon` function MUST validate coupon document schema integrity immediately following existence checks, prior to temporal evaluation, in accordance with Rulings R5 and R8.
- **Given** a coupon document loaded from KV,
- **When** any of the following conditions hold:
  1. `percentOff`: `!(typeof percentOff === 'number' && Number.isFinite(percentOff) && percentOff >= 0 && percentOff <= 100)`;
  2. `uses`: `uses !== undefined && !(Number.isInteger(uses) && uses >= 0)`;
  3. `maxUses`: `maxUses != null && !(Number.isInteger(maxUses) && maxUses >= 0)`;
  4. `perUser`: `perUser != null && !(Number.isInteger(perUser) && perUser >= 0)`;
  5. `userUses`: `perUser != null && (userUses != null && (typeof userUses !== 'object' || Array.isArray(userUses) || (Object.getPrototypeOf(userUses) !== Object.prototype && Object.getPrototypeOf(userUses) !== null)))`;
  6. `userUses[userId]`: `perUser != null && userUses != null && typeof userId === 'string' && Object.hasOwn(userUses, userId) && !(Number.isInteger(userUses[userId]) && userUses[userId] >= 0)`;
- **Then** the `kv.update` callback MUST return `undefined` (document completely unchanged),
- **And** `redeemCoupon` MUST resolve to `{ ok: false, reason: 'invalid_coupon' }`.
*(Note: Condition 6 strictly requires `typeof userId === 'string'` before checking `Object.hasOwn` to prevent `ToPropertyKey` coercion exceptions from untrusted input objects and false matches against stringified `'null'` keys. Because `structuredClone` in `src/kv.js:10,25` normalizes object prototypes to `Object.prototype`, the prototype validation branch serves as defense in depth against non-mock KV clients that return non-cloned or custom-prototype objects.)*
- **Given** a coupon document where `uses` is `undefined`,
- **When** validated,
- **Then** `uses` MUST default structurally to `0` and validation MUST pass.

### FR-5: Standalone Expiration Normalization (`expiresAtMs`)
The pure helper `expiresAtMs(expiresAt)` MUST normalize expiration representations in accordance with Ruling R3.
- **Given** `expiresAt == null` (i.e. `null` or `undefined`),
- **When** `expiresAtMs(expiresAt)` is evaluated,
- **Then** it MUST return `null`.
- **Given** finite numeric timestamp `expiresAt` (e.g., `1793516400000`),
- **When** evaluated,
- **Then** it MUST return `1793516400000`.
- **Given** ISO-8601 string `expiresAt` (e.g., `'2026-11-01T07:00:00.000Z'`),
- **When** evaluated,
- **Then** it MUST return `1793516400000` (`Date.UTC(2026, 10, 1, 7)`).
- **Given** invalid or unparseable input (e.g., `'not-a-date'`, `{}`, `NaN`),
- **When** evaluated,
- **Then** it MUST return `-Infinity`.

### FR-6: Global Usage Limit Enforcement (`maxUses`)
The `redeemCoupon` function MUST enforce campaign redemption ceilings when `maxUses != null`, evaluated strictly after clock sanity and expiration checks.
- **Given** an unexpired coupon where `maxUses != null` and current `uses >= maxUses`,
- **When** `redeemCoupon` is invoked with a valid or uninspected clock,
- **Then** it MUST resolve to `{ ok: false, reason: 'max_uses_reached' }`,
- **And** `uses` in KV MUST NOT increment.
- **Given** a coupon where `maxUses == null` (e.g., `WELCOME10` or `STAFF20`),
- **When** `redeemCoupon` is invoked,
- **Then** the global usage check MUST pass unconditionally.

### FR-7: User Identifier Validation Under `perUser` Quotas (`invalid_user`)
The `redeemCoupon` function MUST validate user identity when `perUser != null`, evaluated strictly after the `maxUses` check.
- **Given** a coupon where `perUser != null`,
- **When** `userId` is not of type `'string'` (e.g., `null`, `undefined`, `42`, `{}`, or an object with throwing `toString()`), or is a string containing only whitespace (`'   '`),
- **Then** it MUST resolve to `{ ok: false, reason: 'invalid_user' }` without throwing uncaught exceptions,
- **And** no data in KV may be modified.
- **Given** a coupon where `perUser == null` (e.g., `STAFF20`),
- **When** `userId` is `null`, `undefined`, or empty,
- **Then** the check MUST pass and guest redemption MUST proceed successfully.
- **Given** a coupon where both `uses >= maxUses` and `userId` is invalid/missing,
- **When** `redeemCoupon` is invoked,
- **Then** it MUST return `{ ok: false, reason: 'max_uses_reached' }` (proving evaluation order).

### FR-8: Per-User Usage Limit Enforcement (`perUser`)
The `redeemCoupon` function MUST enforce customer quotas when `perUser != null` by inspecting `userUses[userId]` via `Object.hasOwn` on a nullish-coalesced object.
- **Given** a coupon where `perUser != null` and `typeof userId === 'string'`,
- **When** evaluated using the single authoritative per-user count expression: with `own` defined as `const own = c.userUses ?? {}`, `(Object.hasOwn(own, userId) ? own[userId] : 0) >= perUser`,
- **Then** `redeemCoupon` MUST resolve to `{ ok: false, reason: 'user_limit_reached' }`,
- **And** no state mutation may occur.
- **Given** special `userId` values `'constructor'` or `'__proto__'`,
- **When** evaluated against a clean coupon with `perUser: 1`,
- **Then** the first call MUST succeed (`{ ok: true, percentOff: ... }`),
- **And** the second call MUST resolve to `{ ok: false, reason: 'user_limit_reached' }`.

### FR-9: Atomic State Mutation, Immutability & Synchronous Callback
When all validations pass, `redeemCoupon` MUST atomically construct and persist a new coupon document and resolve the success outcome in accordance with Ruling R1.
- **The `kv.update` callback MUST be a synchronous function** that returns the next document or `undefined`. All `await` operations happen outside it.
- **Given** a valid redemption passing all checks,
- **When** mutating the document inside `kv.update`,
- **Then** the synchronous callback MUST NOT mutate the loaded document in place,
- **And** it MUST return a shallow-copied object where `uses` is incremented by 1 (`uses: (c.uses || 0) + 1`),
- **And** when `c.perUser != null`, it MUST set `userUses` to `{ ...own, [userId]: (Object.hasOwn(own, userId) ? own[userId] : 0) + 1 }` referring to the exact same per-user count expression where `const own = c.userUses ?? {}`,
- **And** when `c.perUser == null`, it MUST NOT create `userUses` if absent, and MUST NOT modify `c.userUses` if already present on a legacy document,
- **And** `redeemCoupon` MUST resolve to `{ ok: true, percentOff: c.percentOff }` with no `Number()` coercion.

### FR-10: Concurrency Race-Condition Safety
The `redeemCoupon` function MUST serialize concurrent redemption attempts on the same coupon key via `kv.update`.
- **Given** an active coupon with `maxUses: 1` and `uses: 0`,
- **When** two requests execute `redeemCoupon` concurrently via `Promise.all`,
- **Then** `assert.deepEqual([a.ok, b.ok].sort(), [false, true])` MUST pass,
- **And** the failing call MUST return `{ ok: false, reason: 'max_uses_reached' }`,
- **And** the persisted `uses` in KV MUST equal exactly 1.
- **Given** an active coupon with `perUser: 1` and `uses: 0`,
- **When** two requests for the same `userId` execute `redeemCoupon` concurrently via `Promise.all`,
- **Then** `assert.deepEqual([a.ok, b.ok].sort(), [false, true])` MUST pass,
- **And** the failing call MUST return `{ ok: false, reason: 'user_limit_reached' }`,
- **And** `userUses[userId]` in KV MUST equal exactly 1.

### FR-11: Sequential Re-Redemption Without Idempotency Key
In accordance with Ruling R6, sequential invocations with identical parameters represent independent redemptions.
- **Given** an active coupon with `perUser: null` (e.g., `STAFF20`),
- **When** two sequential calls are made to `redeemCoupon(kv, 'STAFF20', 'u1', NOW)`,
- **Then** both calls MUST resolve to `{ ok: true, percentOff: 20 }`,
- **And** `uses` in KV MUST increase by exactly 2.

### FR-12: `previewCoupon` Expiration Normalization & Contract Parity
In accordance with Rulings R4 and R7, `previewCoupon` MUST utilize the shared `expiresAtMs` helper and clock check while preserving its signature, discount calculation, and return shape.
- **Given** a call to `previewCoupon(kv, 'HALLOWEEN15', 5000, NOW)` where `HALLOWEEN15` has ISO-8601 string `expiresAt: '2026-11-01T07:00:00.000Z'` and `NOW` is `Date.UTC(2026, 10, 1, 12)`,
- **When** evaluated,
- **Then** it MUST resolve to `{ ok: false, reason: 'expired' }`.
- **Given** valid active coupon `WELCOME10`,
- **When** `previewCoupon(kv, 'welcome10', 5000, NOW)` is called,
- **Then** it MUST resolve to `{ ok: true, discountCents: 500 }`.

### FR-13: Clock Parameter Validation & Shared Expiry Decision (`invalid_now`)
In accordance with Ruling R7, both `previewCoupon` and `redeemCoupon` MUST share unified temporal validation rules:
- **Given** a coupon where `expiresAt != null`,
- **When** `expiresAtMs(expiresAt)` is not finite (e.g. `'not-a-date'`),
- **Then** both functions MUST resolve to `{ ok: false, reason: 'expired' }` even if `now` is `NaN`,
- **And** in `redeemCoupon`, the `kv.update` callback MUST return `undefined` leaving the document unchanged.
- **Given** a coupon where `expiresAt != null`,
- **When** `!(typeof now === 'number' && Number.isFinite(now))` (`null`, `NaN`, `-Infinity`, `+Infinity`, or string),
- **Then** both functions MUST resolve to `{ ok: false, reason: 'invalid_now' }`,
- **And** in `redeemCoupon`, the `kv.update` callback MUST return `undefined` leaving the document unchanged.
- **Given** a coupon where `expiresAt != null` and `uses >= maxUses`,
- **When** `redeemCoupon` is invoked with non-finite `now` (`null` or `NaN`),
- **Then** it MUST return `{ ok: false, reason: 'invalid_now' }` rather than `'max_uses_reached'`, confirming evaluation order.
- **Given** a coupon where `expiresAt == null`,
- **When** `now` is `null` or invalid,
- **Then** both `previewCoupon` and `redeemCoupon` MUST ignore `now` and proceed under standard rules.

## Non-Functional Requirements

### NFR-1: Verification & Determinism
- All unit, contract, and race tests MUST run deterministically using the injected `now` parameter without arbitrary timer sleeps (`setTimeout`).
- The entire test suite (`npm test`) MUST achieve a 100% pass rate in CI.

### NFR-2: Memory & Storage Immutability
- The `kv.update` callback MUST treat loaded objects as immutable inputs, constructing new object copies for return values to avoid cache pollution.
- Coupons with `perUser: null` MUST NOT create or modify `userUses`. Existing `userUses` maps on legacy records MUST be carried over untouched.

### NFR-3: Reliability, Atomicity & Synchronous Callback Semantics
- Single-key atomicity MUST be preserved for all mutations via `kv.update`. No intermediate state may be visible to concurrent consumers.
- The `kv.update` mutation callback MUST be strictly synchronous (`fn(cur)` is evaluated without `await` per `src/kv.js:26`); passing an asynchronous function would result in `structuredClone(next)` throwing a `DataCloneError`. All asynchronous operations MUST reside outside the update callback.
- On any validation failure, the callback MUST return `undefined`, guaranteeing zero dirty writes or partial updates in KV.

### NFR-4: Security & Input Boundary Defenses
- Input validation on `code` (`typeof code === 'string'` containing non-whitespace characters) MUST precede any store lookup or `kv.update` call.
- When `perUser != null`, `userId` is strictly validated (`typeof userId === 'string'` containing non-whitespace characters) before inspecting `userUses[userId]` or recording redemptions. When `perUser == null`, `userId` is ignored and guest redemptions are permitted.
- Untrusted `userId` inputs MUST NOT undergo `ToPropertyKey` coercion during schema inspection; Condition 6 (schema validation of `userUses[userId]`) and property reads/writes MUST precondition on `typeof userId === 'string'` to avoid uncaught exceptions from custom objects with throwing `toString()` methods and false key collisions.
- Per-user counting MUST safely handle nullish `userUses` on existing coupons (`const own = c.userUses ?? {}`), ensuring `Object.hasOwn` never receives `undefined`.
- Prototype pollution attacks via special keys (`'constructor'`, `'__proto__'`) MUST be neutralized using `Object.hasOwn` for reads and computed property syntax for writes.
- Expected rejections MUST return standardized reason tokens without throwing uncaught exceptions or leaking internal stack traces.

### NFR-5: Data Privacy & Minimization (GDPR / CCPA)
- The coupon entity MUST record only pseudonymous identifiers (`userId`). No customer PII (e.g., email, name, IP address, payment tokens) may be accepted or persisted.
- All test fixtures MUST utilize synthetic identifiers (`'usr_1'`, `'u1'`), adhering to privacy-by-design standards.

### NFR-6: Accessibility (WCAG 2.2 AA)
- `N/A: Headless Backend Module` — Server-side JavaScript domain library with no user interface, markup, or client presentation.

### NFR-7: Internationalization (i18n)
- `N/A: Machine-Readable Tokens` — Domain functions emit structured programmatic tokens (`{ ok: false, reason: 'expired' }`). Localization of user-facing error strings belongs exclusively to downstream presentation layers.

### NFR-8: Operational Cost & FinOps
- Implementation requires zero external network calls, zero new database instances, and zero third-party software dependencies. Computational overhead per checkout is negligible.

## Invariants & Architecture Compliance

### 1. Single Source of Truth (Constitution Law 1)
- The canonical storage key is derived exclusively through the unexported helper `couponKey(code)`. Both `getCoupon` and `redeemCoupon` call `couponKey(code)`, preventing duplicate template logic and normalization divergence.
- The `coupon:<CODE>` document in KV is the sole authoritative location for coupon state, global usage (`uses`), and customer usage (`userUses`). No parallel counters, caches, or secondary index keys (`coupon_user:...`) are created.

### 2. Guards Wrap Outcomes, Not Entry Points (Constitution Law 2)
- Input validation on `code` executes immediately: if `code` is not a string or contains only whitespace, `redeemCoupon` returns `{ ok: false, reason: 'unknown_code' }` before any store call.
- For valid code strings, all subsequent validations (`unknown_code` for missing store records, `invalid_coupon`, `expired`, `invalid_now`, `max_uses_reached`, `invalid_user`, and `user_limit_reached`) wrap outcome execution and persistence inside the synchronous `kv.update` callback, failing closed by returning `undefined` to ensure zero state corruption.

### 3. Structural Solutions Over Symptom Patching (Constitution Law 3)
- The pure `expiresAtMs` helper structurally eliminates date-parsing bugs for both numeric timestamps and ISO strings across the entire coupon domain. Malformed numeric counters are handled structurally via `invalid_coupon` defaulting rules (R5, R8). Nullish `userUses` maps are structurally normalized via `const own = c.userUses ?? {}`.

### 4. Verifiable & Observable Telemetry (Constitution Law 4)
- Emitted result objects strictly mirror persisted mutations. The library reports success only when a write successfully commits. The library emits no side-channel telemetry or unbacked log promises. Council documents state verified status without premature claims of agreement.

### 5. Fixed Means Tested (Constitution Law 5)
- Every defect addressed—including the `previewCoupon` ISO date parsing defect, concurrent quota oversell, prototype injection, throwing `toString` type coercion under populated `userUses`, guest redemptions under `perUser: null`, non-finite clock handling when `expiresAt == null`, evaluation ordering of clock checks before quota exhaustion, and key normalization—ships with an automated reproduction test that fails before the fix and passes cleanly after.

### 6. Secrets Live in the Secret Store (Constitution Law 6)
- Zero credentials, secrets, or encryption keys are present in code, fixtures, or test output.

### 7. Contracts Are Versioned and Backward Compatible (Constitution Law 7)
- `redeemCoupon` and `expiresAtMs` are additive exports. `previewCoupon` and `getCoupon` retain identical parameter signatures and return contracts.

### 8. Every Change Is Reversible (Constitution Law 8)
- Changes introduce no destructive schema migrations. A single git revert cleanly restores baseline functionality without data corruption.

### 9. Untrusted Content Is Data, Not Instructions (Constitution Law 9)
- All arguments (`code`, `userId`, `now`) are treated as untrusted data, sanitized and type-checked before evaluation. Special property names (`'__proto__'`, `'constructor'`) are treated strictly as data keys via `Object.hasOwn`. Non-string `userId` objects never undergo property coercion that could execute throwing code or access unintended keys.

## Engineering Standards Compliance

### S-00 Master Manifest
- **No God Files**: `src/coupons.js` expands from 21 lines to ~90 lines. `test/coupons.test.js` expands from 17 lines to ~225 lines. `test/kvContract.js` adds ~55 lines. `test/kv-contract.test.js` adds ~5 lines. All files remain below the 250-line review trigger. If `test/coupons.test.js` approaches 250 lines during implementation, it will be naturally split into focused test files (`test/coupons-expiry.test.js` and `test/coupons-redeem.test.js`) per S-02 §3.
- **Modularity First**: All coupon domain logic is encapsulated inside `src/coupons.js`.
- **Referral Over Repetition**: Reuses the atomic `kv.update` pattern established in `src/wallet.js`. Unifies key derivation in `couponKey(code)`.

### S-01 Architecture Standards
- **Rule 2.1 (Self-Contained Features)**: Coupon lifecycle operations (`couponKey`, `getCoupon`, `previewCoupon`, `redeemCoupon`, `expiresAtMs`) remain co-located.
- **Rule 2.2 & 2.3 (Module Boundaries & Public API)**: `src/coupons.js` explicitly exports `{ getCoupon, previewCoupon, redeemCoupon, expiresAtMs }`. `couponKey` remains an internal, unexported helper.
- **Section 4 (Dependency Direction)**: Coupon services depend solely on the injected `kv` store abstraction.

### S-02 Coding Practices
- **Section 1.1 (Single Responsibility)**: `redeemCoupon` is responsible solely for coupon redemption validation and state transition. `couponKey` owns key derivation. The reusable KV contract test suite (`test/kvContract.js`) is decoupled from the local test runner entry point (`test/kv-contract.test.js`), allowing external staging pipelines to import the suite without triggering local test runs.
- **Section 2 (Functional Core / Imperative Shell)**: Pure validation logic (`couponKey`, `expiresAtMs`, integer checking) forms the functional core; the async `kv.update` execution forms the imperative shell.
- **Section 3 (File-Size Limits)**: All modified and new files remain well within 250 lines.
- **Section 4 (Naming Conventions)**: CamelCase for functions (`redeemCoupon`, `expiresAtMs`, `couponKey`); UPPER_SNAKE_CASE for constants; explicit boolean and reason properties.
- **Section 5 (Error Handling)**: Returns typed `{ ok, reason }` objects rather than throwing unchecked exceptions for expected business rule violations.
- **Section 6 (Testing Expectations)**: Unit, contract, and race condition tests live directly in `test/`.

### S-03 Documentation Standards
- **Section 1 (No God Docs)**: Specification is focused and concise. Deliberate single-document structure exceeding 250 lines is justified at the document header.
- **Section 5 (Inline Code Comments)**: JSDoc annotations explain parameter requirements, schema definitions, and non-obvious invariants without repeating syntax.
- **Section 6 (Documentation Maintenance)**: Documentation is updated to accurately report verification status and avoid misleading historical assertions.

## Standards & Compliance (12-Point Checklist)

1. **Change Management & Separation of Duties (SOC 2 CC8.1, ISO/IEC 27001 A.8.32)**: Dedicated git branch with immutable commit history. Council Lead (Author) is separated from Chief Engineer (Verifier) and Human Operator (Approver).
2. **Secure Development (OWASP ASVS, NIST SSDF SP 800-218)**: Type-checked boundaries defense-in-depth; fail-closed execution on malformed records (`invalid_coupon`); prototype-pollution defense via `Object.hasOwn` with nullish safety; synchronous update callbacks preventing unhandled runtime rejections; unified key derivation via `couponKey`; zero hardcoded credentials; rate-limiting safe under concurrency.
3. **Software Supply Chain (SLSA, SBOM CycloneDX, NIST SSDF)**: Zero new npm dependencies. Relies exclusively on Node.js core libraries (`node:test`, `node:assert/strict`).
4. **Testing & Release Engineering (ISO/IEC 25010)**: Deterministic test execution via injected clock parameter (`now`). Red-first reproduction tests for ISO parsing, prototype injection, key normalization, throwing `toString` under populated maps, guest redemptions, non-finite clocks with null `expiresAt`, clock check precedence over quota limits, and concurrency race conditions. Parameterized contract suite `runKvContract(makeKv)` in `test/kvContract.js` exportable to staging.
5. **Data Privacy & Governance (GDPR/CCPA, ISO/IEC 27701)**: Strict data minimization: stores only opaque `userId` strings. Zero PII stored. Synthetic identifiers used in test suites.
6. **Architecture Decisions & Requirements Quality (ISO/IEC/IEEE 29148, RFC 2119)**: Numbered functional requirements formulated with RFC 2119 keywords. Acceptance criteria defined in Given/When/Then format.
7. **Reliability & Operability (Google SRE, OpenTelemetry)**: Structured outcome taxonomy (`{ ok: true, percentOff }` / `{ ok: false, reason }`). Library emits no unbacked telemetry. Documented operational triage runbook.
8. **Progressive Delivery & Migration Safety**: Zero database migration scripts required. Dynamic field creation (`userUses`) for post-deployment redemptions. Reversible via single git revert.
9. **Accessibility & Internationalization (WCAG 2.2 AA, ARIA)**: `N/A: Headless Library` — Headless server-side library with no user interface.
10. **API & Contract Integrity (SemVer, RFC 9457)**: Purely additive public API extensions (`redeemCoupon`, `expiresAtMs`). Consistent `{ ok, reason }` error schema matching `src/wallet.js`.
11. **Performance & Cost (FinOps, P95/P99 Budgets)**: In-memory single-key serialized updates. Zero external infrastructure cost.
12. **AI/ML Components (NIST AI RMF)**: `N/A: No AI/ML components` — Pure deterministic algorithmic logic.

## Test Plan

### Test File 1: `test/coupons.test.js`

#### 1. Baseline Regression & Signature Verification Tests
- `previews a discount`: Verifies existing `previewCoupon` behavior against `WELCOME10` (`percentOff: 10`).
- `rejects unknown and expired codes`: Verifies existing `previewCoupon` behavior against missing and expired numeric codes.
- `redeemCoupon: exports function matching 4-parameter declaration`:
  - Asserts `typeof redeemCoupon === 'function'`.
  - Asserts `redeemCoupon.length === 3` (reflecting default parameter `now = Date.now()`).
  - Asserts `typeof expiresAtMs === 'function'`.

#### 2. Standalone `expiresAtMs` Helper Tests
- `expiresAtMs: correctly parses valid timestamps`:
  - Asserts `expiresAtMs(null)` and `expiresAtMs(undefined)` return `null`.
  - Asserts `expiresAtMs(1793516400000)` returns `1793516400000`.
  - Asserts `expiresAtMs('2026-11-01T07:00:00.000Z')` returns `1793516400000` (`Date.UTC(2026, 10, 1, 7)`).
- `expiresAtMs: fails closed on invalid or unparseable inputs`:
  - Asserts `expiresAtMs('not-a-date')` returns `-Infinity`.
  - Asserts `expiresAtMs({})` returns `-Infinity`.
  - Asserts `expiresAtMs(NaN)` returns `-Infinity`.

#### 3. Preview Bug Fix & Expiry Reproduction Tests
- `previewCoupon: rejects expired ISO-8601 string code (HALLOWEEN15)`:
  - Invokes `previewCoupon(kv, 'HALLOWEEN15', 5000, NOW)`.
  - Asserts result equals `{ ok: false, reason: 'expired' }`. (Reproduction test failing at HEAD).
- `redeemCoupon: rejects expired ISO-8601 string code (HALLOWEEN15)`:
  - Invokes `redeemCoupon(kv, 'HALLOWEEN15', 'u1', NOW)`.
  - Asserts result equals `{ ok: false, reason: 'expired' }`.
- `previewCoupon and redeemCoupon: reject unparseable expiresAt as expired even when now is NaN`:
  - Seeds coupon with `expiresAt: 'not-a-date'`.
  - Asserts `previewCoupon(kv, code, 5000, NaN)` returns `{ ok: false, reason: 'expired' }`.
  - Asserts `redeemCoupon(kv, code, 'u1', NaN)` returns `{ ok: false, reason: 'expired' }`.

#### 4. Clock Validation Tests (`invalid_now` per R7)
- `previewCoupon and redeemCoupon: reject non-finite now when expiresAt is set`:
  - Invokes `previewCoupon(kv, 'HALLOWEEN15', 5000, null)` → `{ ok: false, reason: 'invalid_now' }`.
  - Invokes `previewCoupon(kv, 'HALLOWEEN15', 5000, NaN)` → `{ ok: false, reason: 'invalid_now' }`.
  - Invokes `previewCoupon(kv, 'HALLOWEEN15', 5000, -Infinity)` → `{ ok: false, reason: 'invalid_now' }`.
  - Invokes `redeemCoupon(kv, 'HALLOWEEN15', 'u1', null)` → `{ ok: false, reason: 'invalid_now' }`.
  - Invokes `redeemCoupon(kv, 'HALLOWEEN15', 'u1', NaN)` → `{ ok: false, reason: 'invalid_now' }`.
  - Invokes `redeemCoupon(kv, 'HALLOWEEN15', 'u1', -Infinity)` → `{ ok: false, reason: 'invalid_now' }`.
  - After each `redeemCoupon` call, asserts KV document for `coupon:HALLOWEEN15` remains deep-equal unchanged to the fixture.
- `previewCoupon: ignores non-finite now when expiresAt is null`:
  - Calls `previewCoupon(kv, 'WELCOME10', 5000, null)`.
  - Asserts result equals `{ ok: true, discountCents: 500 }`.
- `redeemCoupon: ignores non-finite now when expiresAt is null`:
  - Calls `redeemCoupon(kv, 'STAFF20', 'u1', null)`.
  - Asserts result equals `{ ok: true, percentOff: 20 }` and `uses === 94`.
- `redeemCoupon: rejects non-finite now with invalid_now before max_uses_reached on exhausted coupon`:
  - Seeds coupon with `maxUses: 5, uses: 5, expiresAt: Date.UTC(2026, 11, 31)`.
  - Invokes `redeemCoupon(kv, code, 'u1', null)`.
  - Asserts result equals `{ ok: false, reason: 'invalid_now' }` (proving `invalid_now` precedes `max_uses_reached`).
  - Asserts stored KV document is deep-equal unchanged.

#### 5. Input Validation, Evaluation Order & Key Normalization Tests
- `redeemCoupon: normalizes padded lowercase code to the getCoupon key`:
  - Calls `redeemCoupon(kv, '  welcome10  ', 'usr_1', NOW)`.
  - Asserts `(await getCoupon(kv, 'WELCOME10')).uses === 1413`.
- `redeemCoupon: rejects non-string and whitespace code without accessing KV`:
  - Creates a spy `kv` where `get` and `update` throw errors if invoked.
  - Invokes `redeemCoupon(spyKv, null, 'u1', NOW)`, `redeemCoupon(spyKv, 123, 'u1', NOW)`, and `redeemCoupon(spyKv, '   ', 'u1', NOW)`.
  - Asserts each returns `{ ok: false, reason: 'unknown_code' }` without throwing.
- `redeemCoupon: rejects non-existent code and creates no KV entry`:
  - Invokes `redeemCoupon(kv, 'NONEXISTENT', 'u1', NOW)`.
  - Asserts result equals `{ ok: false, reason: 'unknown_code' }`.
  - Asserts `await kv.get('coupon:NONEXISTENT') === null`.
- `redeemCoupon: non-string userId with throwing toString fulfills with invalid_user and leaves document unchanged`:
  - Seeds coupon with `perUser: 1, maxUses: 10, uses: 0, userUses: { u1: 1 }`.
  - Invokes `redeemCoupon(kv, code, { toString() { throw new Error('boom'); } }, NOW)`.
  - Asserts promise fulfills (does not reject) with `{ ok: false, reason: 'invalid_user' }`.
  - Asserts stored KV document is deep-equal unchanged.
- `redeemCoupon: userId null does not match stored string null key in userUses`:
  - Seeds coupon with `perUser: 1, maxUses: 10, uses: 0, userUses: { 'null': 'malformed' }`.
  - Invokes `redeemCoupon(kv, code, null, NOW)`.
  - Asserts result equals `{ ok: false, reason: 'invalid_user' }` (not `invalid_coupon`).
  - Asserts stored KV document is deep-equal unchanged.
- `redeemCoupon: permits guest redemption when perUser is null (STAFF20, userId null)`:
  - Calls `redeemCoupon(kv, 'STAFF20', null, NOW)`.
  - Asserts result equals `{ ok: true, percentOff: 20 }`.
  - Asserts stored document has `uses === 94` and `userUses` remains `undefined`.
- `redeemCoupon: enforces strict evaluation order`:
  - Test case: non-existent code → `unknown_code`.
  - Test case: malformed document (`uses: -1`) → `invalid_coupon`.
  - Test case: expired and exhausted (`SUMMER25`) → `expired`.
  - Test case: unexpired, exhausted, missing `userId` → `max_uses_reached`.
  - Test case: unexpired, active, invalid `userId` (`null`, `42`, `'   '`) with `perUser: 1` → `invalid_user`.
  - Test case: unexpired, active, user count $\ge$ `perUser` → `user_limit_reached`.

#### 6. Malformed Document Tests (`invalid_coupon` per R5 & R8)
- `redeemCoupon: rejects exact R5 combined malformed fields seed`:
  - Seeds coupon with `{ percentOff: 10, uses: 1.5, maxUses: -1, perUser: NaN, userUses: { u1: '1' } }`.
  - Invokes `redeemCoupon(kv, code, 'u1', NOW)`.
  - Asserts result equals `{ ok: false, reason: 'invalid_coupon' }`.
  - Asserts stored KV document is deep-equal unchanged.
- `redeemCoupon: rejects combined malformed fields with perUser: 1`:
  - Seeds coupon with `{ percentOff: 10, uses: 1.5, maxUses: -1, perUser: 1, userUses: { u1: '1' } }`.
  - Invokes `redeemCoupon(kv, code, 'u1', NOW)`.
  - Asserts result equals `{ ok: false, reason: 'invalid_coupon' }`.
  - Asserts stored KV document is deep-equal unchanged.
- `redeemCoupon: rejects independent malformed fields`:
  - Condition `uses`: test `1.5`, `-1`, `'3'`.
  - Condition `maxUses`: test `-1`, `1.5`.
  - Condition `perUser`: test `NaN`, `-1`.
  - Condition `userUses`: seed with `perUser: 1` and all other fields valid; test array `[]` and string `'not-an-object'`. For the custom prototype case (e.g. `Object.create({ x: 1 })`), because `structuredClone` in `createKv` normalizes prototypes, execute using a stub `kv` (`{ update: async (k, fn) => fn(doc) }`) that passes the raw document to the callback; assert that `redeemCoupon` resolves to `{ ok: false, reason: 'invalid_coupon' }` and that the callback returns `undefined`.
  - Condition `userUses[userId]`: seed with `perUser: 1`, valid `userUses: { u1: "1" }`, and all other fields valid; test non-integer string `"1"`.
  - Condition `percentOff` (per R8): test `NaN`, `-1`, `101`, `'10'`.
  - Asserts each returns `{ ok: false, reason: 'invalid_coupon' }` and document is deep-equal unchanged.
- `redeemCoupon: accepts valid percentOff boundaries`:
  - Seeds coupons with `percentOff: 0` and `percentOff: 100`.
  - Invokes `redeemCoupon(kv, code, 'u1', NOW)`.
  - Asserts results return `percentOff: 0` and `percentOff: 100` unchanged.
- `redeemCoupon: defaults uninitialized uses to 0`:
  - Seeds coupon with `uses: undefined, maxUses: null`.
  - Invokes `redeemCoupon(kv, code, 'u1', NOW)`.
  - Asserts result equals `{ ok: true, percentOff: ... }`.
  - Asserts stored document has `uses === 1`.

#### 7. Prototype Pollution & Identity Tests
- `redeemCoupon: safely handles prototype property names in userId`:
  - Seeds coupon with `perUser: 1, maxUses: null, uses: 0`.
  - Call 1 with `userId = 'constructor'` succeeds with `{ ok: true, percentOff: ... }`.
  - Call 2 with `userId = 'constructor'` returns `{ ok: false, reason: 'user_limit_reached' }`.
  - Call 3 with `userId = '__proto__'` succeeds with `{ ok: true, percentOff: ... }`.
  - Call 4 with `userId = '__proto__'` returns `{ ok: false, reason: 'user_limit_reached' }`.
  - Asserts `Object.hasOwn(doc.userUses, '__proto__') === true` and `Object.hasOwn(doc.userUses, 'constructor') === true`.

#### 8. Redemption Functional & Sequential Tests
- `redeemCoupon: successfully redeems valid coupon and updates usage`:
  - Calls `redeemCoupon(kv, 'welcome10', 'usr_1', NOW)`.
  - Asserts result equals `{ ok: true, percentOff: 10 }`.
  - Asserts KV document has `uses === 1413` and `userUses['usr_1'] === 1`.
- `redeemCoupon: omits userUses when perUser is null`:
  - Calls `redeemCoupon(kv, 'STAFF20', 'usr_1', NOW)`.
  - Asserts result equals `{ ok: true, percentOff: 20 }`.
  - Asserts KV document has `uses === 94` and `userUses` property remains `undefined`.
- `redeemCoupon: preserves existing userUses when perUser is null`:
  - Seeds coupon with `perUser: null, uses: 5, userUses: { legacy_u1: 1 }`.
  - Calls `redeemCoupon(kv, code, 'new_u2', NOW)`.
  - Asserts result equals `{ ok: true, percentOff: ... }`.
  - Asserts stored KV document has `uses === 6` and `userUses` remains `{ legacy_u1: 1 }` unchanged.
- `redeemCoupon: permits sequential redemptions when perUser is null`:
  - Calls `redeemCoupon(kv, 'STAFF20', 'u1', NOW)` twice sequentially.
  - Asserts both return `{ ok: true, percentOff: 20 }`.
  - Asserts KV document `uses` increases by 2.
- `redeemCoupon: enforces perUser ceiling across sequential calls`:
  - Seeds coupon with `perUser: 2, uses: 0, userUses: {}`.
  - Call 1 for `'usr_1'` succeeds (`{ ok: true, percentOff: ... }`).
  - Call 2 for `'usr_1'` succeeds (`{ ok: true, percentOff: ... }`).
  - Call 3 for `'usr_1'` fails with `{ ok: false, reason: 'user_limit_reached' }`.
  - Asserts KV `uses === 2` and `userUses['usr_1'] === 2`.

#### 9. Concurrency Race Tests
- `redeemCoupon: enforces maxUses under concurrent checkout race`:
  - Seeds coupon with `maxUses: 1, uses: 0`.
  - Executes `Promise.all([redeemCoupon(kv, code, 'u1', NOW), redeemCoupon(kv, code, 'u2', NOW)])`.
  - Asserts `assert.deepEqual([a.ok, b.ok].sort(), [false, true])`.
  - Asserts the failing result has `reason === 'max_uses_reached'`.
  - Asserts final KV `uses === 1`.
- `redeemCoupon: enforces perUser under concurrent checkout race`:
  - Seeds coupon with `perUser: 1, uses: 0, maxUses: 100`.
  - Executes `Promise.all([redeemCoupon(kv, code, 'u1', NOW), redeemCoupon(kv, code, 'u1', NOW)])`.
  - Asserts `assert.deepEqual([a.ok, b.ok].sort(), [false, true])`.
  - Asserts the failing result has `reason === 'user_limit_reached'`.
  - Asserts final KV `userUses['u1'] === 1` and `uses === 1`.

---

### Test File 2: `test/kvContract.js` (Exportable Reusable Contract Suite `runKvContract(makeKv)`)

`test/kvContract.js` is a standalone, side-effect-free helper that exports `runKvContract(makeKv)`. It registers tests via `node:test` only when called, and performs zero operations when imported without invocation.

#### KV Update Invariant Tests
- `kv.update: serializes concurrent executions on the same key`:
  - Issues two concurrent `kv.update` calls via `Promise.all` on the same key using synchronous callbacks that increment a counter (`doc => ({ count: (doc?.count || 0) + 1 })`).
  - Asserts that executions run serially, with the second callback observing the first's write (progressing from 0 to 1 to 2), and final stored `count === 2`.
- `kv.update: returning undefined leaves key unchanged`:
  - Verifies that returning `undefined` from a synchronous callback for an existing key does not modify the stored object.
  - Verifies that returning `undefined` for a non-existent key does not create an entry.
- `kv.update: stored values are isolated copies`:
  - Verifies that mutating the object returned by the synchronous update callback after execution does not alter the persisted store value.

---

### Test File 3: `test/kv-contract.test.js` (Local Test Runner Entry Point)

A two-line local test runner matched by `test/*.test.js` that imports `createKv` from `../src/kv` and `runKvContract` from `./kvContract`:
```javascript
const { createKv } = require('../src/kv');
const { runKvContract } = require('./kvContract');
runKvContract(() => createKv());
```

## Traceability Matrix

| Requirement ID | Description | Verifying Test Name |
| :--- | :--- | :--- |
| **FR-1** | Export Interface & Signature | `redeemCoupon: exports function matching 4-parameter declaration` |
| **FR-2** | Single Source of Truth Key Derivation & Input Validation (`code`) | `redeemCoupon: rejects non-string and whitespace code without accessing KV`, `redeemCoupon: normalizes padded lowercase code to the getCoupon key` |
| **FR-3** | Unknown Code Rejection | `redeemCoupon: rejects non-existent code and creates no KV entry` |
| **FR-4** | Malformed Document Validation (`invalid_coupon`) | `redeemCoupon: rejects exact R5 combined malformed fields seed`, `redeemCoupon: rejects combined malformed fields with perUser: 1`, `redeemCoupon: rejects independent malformed fields`, `redeemCoupon: accepts valid percentOff boundaries`, `redeemCoupon: defaults uninitialized uses to 0` |
| **FR-5** | Standalone `expiresAtMs` Normalization | `expiresAtMs: correctly parses valid timestamps`, `expiresAtMs: fails closed on invalid or unparseable inputs` |
| **FR-6** | Global `maxUses` Enforcement | `redeemCoupon: enforces strict evaluation order`, `redeemCoupon: enforces maxUses under concurrent checkout race` |
| **FR-7** | User Validation Under `perUser` (`invalid_user`) | `redeemCoupon: permits guest redemption when perUser is null (STAFF20, userId null)`, `redeemCoupon: non-string userId with throwing toString fulfills with invalid_user and leaves document unchanged`, `redeemCoupon: userId null does not match stored string null key in userUses`, `redeemCoupon: enforces strict evaluation order` |
| **FR-8** | `perUser` Quota Enforcement & Prototype Safety | `redeemCoupon: safely handles prototype property names in userId`, `redeemCoupon: enforces perUser ceiling across sequential calls` |
| **FR-9** | Atomic Mutation, Immutability & Synchronous Callback | `redeemCoupon: omits userUses when perUser is null`, `redeemCoupon: preserves existing userUses when perUser is null`, `redeemCoupon: successfully redeems valid coupon and updates usage` |
| **FR-10** | Concurrency Race-Condition Safety | `redeemCoupon: enforces maxUses under concurrent checkout race`, `redeemCoupon: enforces perUser under concurrent checkout race` |
| **FR-11** | Sequential Re-Redemption Without Idempotency Key | `redeemCoupon: permits sequential redemptions when perUser is null` |
| **FR-12** | `previewCoupon` Expiration Normalization | `previewCoupon: rejects expired ISO-8601 string code (HALLOWEEN15)` |
| **FR-13** | Clock Parameter Validation (`invalid_now`) | `previewCoupon: ignores non-finite now when expiresAt is null`, `redeemCoupon: ignores non-finite now when expiresAt is null`, `previewCoupon and redeemCoupon: reject unparseable expiresAt as expired even when now is NaN`, `previewCoupon and redeemCoupon: reject non-finite now when expiresAt is set`, `redeemCoupon: rejects non-finite now with invalid_now before max_uses_reached on exhausted coupon` |
| **NFR-1** | Test Determinism & 100% Pass Rate | All tests in `test/coupons.test.js` and `test/kv-contract.test.js` |
| **NFR-2** | Memory & Storage Immutability | `redeemCoupon: omits userUses when perUser is null`, `redeemCoupon: preserves existing userUses when perUser is null`, `kv.update: stored values are isolated copies` |
| **NFR-3** | Reliability, Atomicity & Synchronous Callback Semantics | `kv.update: serializes concurrent executions on the same key`, `kv.update: returning undefined leaves key unchanged` |
| **NFR-4** | Security & Input Boundary Defenses | `redeemCoupon: rejects non-string and whitespace code without accessing KV`, `redeemCoupon: safely handles prototype property names in userId`, `redeemCoupon: non-string userId with throwing toString fulfills with invalid_user and leaves document unchanged`, `redeemCoupon: normalizes padded lowercase code to the getCoupon key`, `redeemCoupon: permits guest redemption when perUser is null (STAFF20, userId null)` |
| **NFR-5** | Data Privacy & Minimization | `redeemCoupon: successfully redeems valid coupon and updates usage` |

## Observability & Operability
- **Module Boundary Telemetry**:
  - In accordance with Constitution Law 4, `src/coupons.js` and `redeemCoupon` contain no logging or metric dependencies and emit zero side-channel telemetry.
  - Consumers (e.g. checkout or order services) observe execution exclusively via the returned outcome:
    - Success: `{ ok: true, percentOff: number }`
    - Expected Failure: `{ ok: false, reason: 'unknown_code' | 'invalid_coupon' | 'expired' | 'invalid_now' | 'max_uses_reached' | 'invalid_user' | 'user_limit_reached' }`
- **Operability & Triage Runbook**:
  - `unknown_code`: Customer entered an invalid coupon code, or non-string input was delivered. Verify code casing and existence in database.
  - `invalid_coupon`: The stored coupon record has corrupted numeric counters (e.g., negative `maxUses`, non-integer `uses`, out-of-range `percentOff`, invalid prototype/structure). Check database record for schema corruption.
  - `expired`: The current time exceeds the coupon's expiration date, or the stored `expiresAt` is unparseable. Confirm coupon `expiresAt`.
  - `invalid_now`: The checkout service passed a non-finite or non-numeric clock value (`null`, `NaN`, `-Infinity`, `+Infinity`, string) for a coupon that defines `expiresAt`. Verify checkout service clock injection.
  - `max_uses_reached`: Campaign quota has been exhausted. Check `uses` and `maxUses` on `coupon:<CODE>`.
  - `invalid_user`: The coupon has a `perUser` restriction but the checkout request supplied an empty, non-string, or invalid `userId`. Ensure authenticated user ID is passed.
  - `user_limit_reached`: Customer has exhausted their individual allowance. Inspect `userUses[userId]` on `coupon:<CODE>`.

## Rollout, Flagging & Rollback
- **Rollout Strategy**:
  - Direct atomic deployment. The addition of `redeemCoupon` and `expiresAtMs`, and the bug fix to `previewCoupon` are purely backward-compatible within `src/coupons.js`. Calling checkout services begin invoking `redeemCoupon` upon deployment.
- **External Pre-Deployment Precondition**:
  - Before deploying this codebase to production, the production Redis client adapter must execute and pass the factory-parameterized contract suite `runKvContract(makeKv)` from `test/kvContract.js` in a staging environment. This is an external deployment gate not delivered by this repository.
- **Data Migration & Schema Evolution**:
  - Zero database migration required. Existing coupons lacking `userUses` are safely defaulted in memory via `const own = c.userUses ?? {}` when `perUser != null`.
  - **Legacy Attribution Boundary**: Not ruled on; this repository contains no historical order database from which to attribute prior uses. Consequently, legacy redemptions (such as `WELCOME10`'s 1,412 uses) cannot be attributed retroactively to individual customer IDs, and per-user limits apply only to post-deployment redemptions.
- **Rollback Plan**:
  - If regressions occur, execute a `git revert` of the deployed commit. Because `redeemCoupon` mutations write backward-compatible fields to existing documents, rolling back source code introduces zero data corruption in `getCoupon` or `previewCoupon`.

## Dependencies & Supply Chain
- **New Dependencies**: Zero (0 new packages).
- **Runtime Dependencies**: Node.js core libraries only (`node:test`, `node:assert/strict`).
- **Vulnerability Status**: Clean. Zero third-party dependency attack surface introduced.

## Unverified Claims
1. **Claim**: `src/kv.js:5-7` claims: *"Key-value store client. Same interface as the Redis-backed one in production: every call is a network round trip, so other requests can run between a get and a set."*
   - *Status*: Unverified claim regarding production Redis topology.
   - *Verification*: This repository contains no Redis client or staging harness. Production verification requires executing `runKvContract(makeRedisKv)` exported from `test/kvContract.js` against the actual Redis infrastructure prior to rollout.
2. **Claim**: `src/kv.js:16-19` claims: *"Atomic read-modify-write on one key (a Lua script in production)... Calls on the same key run one at a time."*
   - *Status*: Unverified claim regarding production Redis Lua execution engine.
   - *Verification*: Atomic serialization is verified locally in `test/kv-contract.test.js` against the in-memory mock. Parity with production Redis Lua scripts must be validated in the production staging environment via `runKvContract` in `test/kvContract.js`.
3. **Claim**: `src/coupons.js:5` claims: *"Marketing creates them in the admin tool. A null maxUses or perUser means no limit."*
   - *Status*: Unverified claim regarding upstream marketing admin application behavior.
   - *Verification*: Handled defensively by `invalid_coupon` checks (Rulings R5 and R8) and treating `null` or `undefined` as unconstrained limits.

---

# Executive Summary

### Strategic Context & Business Rationale
Coupons represent a critical conversion lever for our e-commerce checkout flow, but their usage limits have remained unenforced during order finalization. Currently, the checkout codebase only previews discounts in the cart (`previewCoupon`); it never records coupon redemption when an order is placed. This leaves promotions with global budgets (`maxUses`) and customer allowances (`perUser`) vulnerable to unlimited reuse. Furthermore, our investigation identified that coupons generated by the modern admin tool store `expiresAt` as ISO-8601 strings, which fail numeric comparison in JavaScript and allow expired promotions (such as `HALLOWEEN15`) to preview as active.

### Technical Architecture & Delivery
To permanently eliminate these vulnerabilities, we are delivering:
1. **Atomic Redemption Engine**: Introducing `redeemCoupon(kv, code, userId, now = Date.now())` in `src/coupons.js`. Utilizing `kv.update`, the function executes check-and-increment operations within a single serialized transaction, completely eliminating concurrency race windows during high-volume sales.
2. **Single Source of Truth for Key Derivation**: Encapsulating key generation inside an unexported pure helper `couponKey(code)`, shared by `getCoupon` and `redeemCoupon`, backed by an automated verification test asserting normalization parity.
3. **Synchronous Update Semantics**: Ensuring the `kv.update` callback is strictly synchronous (`fn(cur)`), eliminating unhandled `DataCloneError` rejections from Promises inside `structuredClone`.
4. **Shared Expiry Normalization**: Implementing and exporting a pure `expiresAtMs` helper shared between `previewCoupon` and `redeemCoupon`. This helper normalizes epoch timestamps and ISO-8601 strings alike, ensuring unparseable or expired promotions fail closed.
5. **Shared Clock Validation**: Enforcing per Ruling R7 that both functions reject non-finite clock parameters (`null`, `NaN`, `-Infinity`, strings) with `{ ok: false, reason: 'invalid_now' }` when `expiresAt != null`, eliminating silent expiration bypasses, while safely ignoring `now` when `expiresAt == null`.
6. **Structured Outcome Contract**: Returning `{ ok: true, percentOff: c.percentOff }` on success and standardized `{ ok: false, reason }` descriptors on failure (`unknown_code`, `invalid_coupon`, `expired`, `invalid_now`, `max_uses_reached`, `invalid_user`, `user_limit_reached`), evaluated in strict order per Council Rulings R2, R5, R7, and R8.
7. **Storage Efficiency & Memory Safety**: Following Ruling R1, `userUses` tracking is created only when `perUser != null`, preventing unbounded document growth on unlimited promotions. All updates treat input documents as immutable.
8. **Type-Coercion Defense, Nullish Safety & Prototype Pollution Immunity**: Nullish-safe per-user count evaluation `const own = c.userUses ?? {}; (Object.hasOwn(own, userId) ? own[userId] : 0) >= perUser` guarantees that coupons lacking initial `userUses` maps (such as `WELCOME10`) never throw `TypeError`. Enforcing `typeof userId === 'string'` before inspecting `userUses[userId]` prevents uncaught exceptions from custom objects with throwing `toString()` methods and false key collisions. Guarding all `userId` property lookups via `Object.hasOwn` and writes via object literal syntax guarantees that usernames such as `'constructor'` or `'__proto__'` are handled securely. Guest checkouts under `perUser: null` proceed unhindered.
9. **Decoupled Contract Harness**: Decomposing contract verification into a reusable, side-effect-free test suite `test/kvContract.js` (`runKvContract(makeKv)`) and a minimal local runner `test/kv-contract.test.js`, enabling external staging pipelines to test production Redis client parity without triggering in-memory tests or coupling to `src/kv.js`.

### Deliberation & Objection Resolution
This revised specification resolves all three required concerns raised during the Chief Architect's Review of v8:
- **Concern 1 (Harmonization of Ruling Text and snake_case Tokens)**: Resolved by aligning all ruling summaries and specifications in Part A with the PRD. Every reason token strictly matches canonical snake_case (`'unknown_code'`, `'invalid_coupon'`, `'expired'`, `'invalid_now'`, `'max_uses_reached'`, `'invalid_user'`, `'user_limit_reached'`), and all relational constraints explicitly specify checkable comparison operators (`>=`, `<=`), eliminating rule ambiguity per Constitution Law 1.
- **Concern 2 (Reconciling NFR-4 and Invariant 2 with FR-2 and FR-7)**: Resolved by explicitly separating pre-store parameter validation from outcome persistence guards: input validation on `code` evaluates immediately prior to KV store access (returning `{ ok: false, reason: 'unknown_code' }` before `kv.update`), and validation of `userId` applies strictly when `perUser != null`, allowing guest checkouts with `userId: null` to redeem unrestricted promotions (`STAFF20`) unhindered per FR-7.
- **Concern 3 (Adding Missing Test Assertions & Retargeting Matrix)**: Resolved by adding explicit test cases for FR-7 guest redemption (`STAFF20`, `userId: null`), FR-13 preview path without expiration (`WELCOME10`, `now: null`), and R2 evaluation ordering proving that non-finite clock parameters return `invalid_now` before quota exhaustion (`max_uses_reached`) on exhausted coupons with future expiration dates. All three tests are formally linked in the Traceability Matrix.

### Current Status & Council Pathway
Draft v9 resolves all three required concerns from the Chief Architect's Review of v8. The deliverable is submitted for final Chief Architect audit and Operator approval to begin implementation.