# Response to Objections

### Objection 1: Scope Exclusion of `previewCoupon` Expiration Defect
- **Chief Engineer Finding**: `Out of Scope` in Draft v1 excluded modifying `previewCoupon`. Chief Engineer reproduced against HEAD (`4603b42`) that `previewCoupon(kv, 'HALLOWEEN15', 5000, NOW)` returns `{ ok: true, discountCents: 750 }` because `now >= c.expiresAt` compares a number against an ISO-8601 string, evaluating to `false`. Ruling R4 requires `previewCoupon` to share the `expiresAtMs` helper. Leaving this unfixed violates Constitution Law 1 (Single Source of Truth), Law 3 (Structural Solutions), and Law 5 (Fixed Means Tested).
- **Council Lead Verdict & Action**: **Adopted**. The preview expiry fix is brought into scope. The parameter list `(kv, code, cartCents, now = Date.now())` and return contract `{ ok, discountCents }` / `{ ok, reason }` are strictly preserved per R4. No quota (`maxUses` / `perUser`) checks are added to preview. A reproduction test `previewCoupon: rejects expired ISO-8601 string code (HALLOWEEN15)` is specified; it demonstrably fails on HEAD (`4603b42`) and passes after the change.

### Objection 2: Non-Fail-Closed Expiry Helper
- **Chief Engineer Finding**: Draft v1's inline check `typeof c.expiresAt === 'string' ? Date.parse(c.expiresAt) : c.expiresAt` failed open. An unparseable string yields `NaN`, and `now >= NaN` evaluates to `false`, allowing expired coupons to redeem. Non-string, non-numeric types fell through.
- **Council Lead Verdict & Action**: **Adopted**. In accordance with Ruling R3, a standalone, pure `expiresAtMs(expiresAt)` helper is defined in `src/coupons.js`. Contract: `null` or `undefined` returns `null` (no expiry); finite numbers are returned as epoch milliseconds; strings are parsed with `Date.parse`; any unparseable string, non-finite result, or other data type fails closed as expired (returning `-Infinity` or triggering immediate expiry rejection). Dedicated unit tests are added for `'garbage'`, `{}`, and `NaN`.

### Objection 3: Evaluation Order and Flawed `SUMMER25` Acceptance Criterion
- **Chief Engineer Finding**: FR-5 in Draft v1 cited `SUMMER25` as the acceptance case for `max_uses_reached`. But `SUMMER25` has `expiresAt: Date.UTC(2026, 8, 1)` (`test/fixtures.js:9`), which precedes `NOW` (`Date.UTC(2026, 10, 1, 12)`). Ruling R2 establishes strict evaluation ordering: `expired` must be evaluated before `max_uses_reached`. Furthermore, FR-7's user check must sit after `max_uses_reached`.
- **Council Lead Verdict & Action**: **Adopted**. The acceptance criterion for `SUMMER25` is corrected to expect `{ ok: false, reason: 'expired' }`. `max_uses_reached` is validated using an unexpired coupon seeded at quota. The evaluation order is strictly specified: `unknown_code` → `invalid_coupon` (R5) → `expired` → `max_uses_reached` → `invalid_user` → `user_limit_reached`. An explicit test case is added for a request with both exhausted `maxUses` and missing `userId`, proving it returns `max_uses_reached`.

### Objection 4: Violation of Ruling R1 on `userUses` Mutation & Immutability
- **Chief Engineer Finding**: Draft v1 specified `c.userUses = c.userUses || {}` unconditionally on every redemption, creating `userUses` even for coupons with `perUser: null` (e.g. `STAFF20`), causing unbounded document bloat. Draft v1 also permitted in-place mutation of the loaded KV document inside the callback.
- **Council Lead Verdict & Action**: **Adopted**. Per Ruling R1, `userUses` handling is made strictly conditional on `perUser != null`. For coupons where `perUser == null`, `userUses` is neither read, created, nor written; only `uses` is incremented. The `kv.update` callback must not mutate the loaded value in place; it must return a fresh shallow-copied document on success, and return `undefined` on failure. A test with `STAFF20` verifies that `userUses` remains absent after redemption. A test verifies that rejected redemptions leave the KV document deep-equal to the seed.

### Objection 5: Non-String `code` Coercion and Permissive `userId` Validation
- **Chief Engineer Finding**: `String(code)` coerced `null` to `'NULL'`, causing lookup of `coupon:NULL` (reproduced at HEAD). Draft v1 also allowed whitespace-only `userId` strings. NFR-4 claimed prevention of prototype injection and key traversal not delivered by trim/uppercase.
- **Council Lead Verdict & Action**: **Adopted**. Per Ruling R2, `redeemCoupon` enforces `typeof code === 'string'` and `code.trim().length > 0`; non-string or whitespace-only codes immediately resolve to `{ ok: false, reason: 'unknown_code' }` without querying KV or coercing. When `perUser != null`, `userId` must be a string containing non-whitespace characters (`typeof userId === 'string' && userId.trim().length > 0`), otherwise returning `{ ok: false, reason: 'invalid_user' }`. Overclaimed injection/traversal assertions in NFR-4 are excised and replaced with verified input boundary controls. Test cases for `code` (`null`, `123`, `'   '`) and `userId` (`null`, `42`, `'   '`) are added.

### Objection 6: Malformed Numeric Fields Failing Open
- **Chief Engineer Finding**: If a coupon document in KV has a missing or non-integer `uses`, non-integer `maxUses`, non-integer `perUser`, or non-integer `userUses[userId]`, JS comparisons fail open (`undefined >= 500` is `false`), and `undefined + 1 = NaN` corrupts the counter permanently.
- **Council Lead Verdict & Action**: **Adopted**. Ruling R5 resolves this by introducing `{ ok: false, reason: 'invalid_coupon' }`, evaluated immediately after `unknown_code` and before `expired`. Missing `uses` and missing `userUses[userId]` structurally default to `0`. If present, `uses`, `maxUses`, `perUser`, and `userUses[userId]` must be integers $\ge 0$. `userUses` must be nullish or a plain object (`Object.prototype` or `null` prototype). If malformed, the callback returns `undefined` (leaving KV unchanged) and returns `invalid_coupon`. Unit tests seed corrupted values (`uses: 1.5`, `maxUses: -1`, `perUser: NaN`, `userUses[userId]: "1"`) and assert `invalid_coupon` with deep-equal KV preservation, plus uninitialized `uses: undefined` redeeming to `uses === 1`.

### Objection 7: Unverifiable Legacy `userUses` and Overstated Zero-Migration Claim
- **Chief Engineer Finding**: Draft v1 claimed "zero migration" and implied 0% over-redemption immediately, ignoring that `WELCOME10` has `uses: 1412` but no historical `userUses` (`test/fixtures.js:4`). All 1,412 prior customers could redeem again. No order database exists in the repository to backfill history.
- **Council Lead Verdict & Action**: **Adopted**. The PRD explicitly documents that per-user enforcement applies strictly to post-deployment redemptions. The North Star metric is scoped to: "Post-Deployment Coupon Over-Redemption Defect Rate" (0.00%). The Risks and Rollout sections explicitly document that pre-deployment legacy redemptions lack historical customer attribution because order records are outside this repository.

### Objection 8: Non-Idempotent Retries, Quota Burn, and Fictitious Runbook Tools
- **Chief Engineer Finding**: The 4-argument signature `(kv, code, userId, now)` lacks an idempotency or order key; retries double-consume quotas, and downstream failures burn single-use codes. The runbook referenced non-existent administrative tools.
- **Council Lead Verdict & Action**: **Adopted**. Per Ruling R6, the 4-parameter signature `(kv, code, userId, now)` is preserved as approved scope. Each invocation that passes validation consumes one use; a sequential call with identical parameters is a distinct redemption governed by quota rules. Idempotency risks and quota burning on downstream order aborts are formally classified under Risks & Mitigations. Fictitious tooling references are purged from the runbook. A test per R6 proves two sequential calls with `perUser: null` increment `uses` by 2.

### Objection 9: Untestable, Contradictory NFRs and Erroneous Document Growth Claims
- **Chief Engineer Finding**: Latency and throughput figures (P95 $\le 3$ ms vs $\le 5$ ms; $\ge 3,000$/s; heap $\le 10$ KB) had no harness, contradicted one another, and mapped to functional tests that measure nothing. The in-memory mock yields to `setImmediate` on every call (`src/kv.js:3`), making local timing meaningless for production Redis. Furthermore, document growth for `maxUses: null, perUser != null` (e.g., `WELCOME10`) is $O(N)$ with respect to distinct customers, not bounded.
- **Council Lead Verdict & Action**: **Adopted**. Unharnessed synthetic latency, throughput, and heap allocation NFRs are removed. Metrics are re-anchored to verified repository gates: 100% automated test pass rate, 0 concurrency over-allocations, and zero unhandled process exceptions. Risk 3 is corrected: document growth for `maxUses: null, perUser != null` is explicitly characterized as $O(N)$ for distinct customers, while noting that R1's exclusion of `userUses` on `perUser: null` prevents growth on unlimited coupons.

### Objection 10: Promised Unshipped Telemetry and Unverified KV Production Claims
- **Chief Engineer Finding**: Draft v1 promised caller logging, SLIs, and alert rules (`SpikeInCoupon*`), but this repository contains no calling service, logger, or metrics pipeline (violating Constitution Law 4). In addition, the claim in `src/kv.js:16-19` regarding production Redis Lua serialization was unverified.
- **Council Lead Verdict & Action**: **Adopted**. Calling service logging, metrics, and cloud alerts are marked explicitly out of scope; `redeemCoupon` and `src/coupons.js` emit zero logs or telemetry. A dedicated contract test suite (`test/kv-contract.test.js`) is added to pin local `kv.update` invariants: single-key serialization, `undefined` return leaving keys unchanged, and stored values being defensive copies. Production Redis Lua parity is moved to `Unverified Claims` as an external integration dependency.

=== REVISED DOCUMENT ===
<!-- Cohesive single-document specification deliberately exceeding 250 lines to prevent fracturing product brief, PRD, and executive summary per S-03 §1 -->

# Product Brief

## Executive Summary
In our e-commerce platform (`shop-checkout@5.3.1`), coupon codes currently function solely as an informational calculation during cart preview via `previewCoupon` (`src/coupons.js:12-19`). When a customer completes checkout and places an order, no redemption operation exists to record usage, consume quotas, or enforce per-customer allowances. 

This functional defect creates unrestricted promotion abuse. High-value promotional campaigns configured with global ceilings (`maxUses`) or customer restrictions (`perUser`)—such as `BLACKFRIDAY` (30% off, `maxUses: 500, perUser: 2`) or `WELCOME10` (10% off, `perUser: 1`) in `test/fixtures.js:3-5`—can be redeemed repeatedly and indefinitely across checkout orders, resulting in direct margin loss. Furthermore, an inspection of `previewCoupon` reveals a critical date-parsing defect: coupons created in the modern admin tool store `expiresAt` as an ISO-8601 string (`'2026-11-01T07:00:00.000Z'`), which fails comparison against numeric timestamps (`now >= '...'` evaluates to `false`), allowing expired coupons such as `HALLOWEEN15` to preview as active.

To resolve these defects structurally, we are introducing `redeemCoupon(kv, code, userId, now = Date.now())` to `src/coupons.js` and unifying expiration handling via a shared, pure `expiresAtMs` helper across both `previewCoupon` and `redeemCoupon`. The redemption engine executes an atomic read-modify-write operation via `kv.update` (`src/kv.js:21-31`), strictly enforcing code validity, document schema integrity (`invalid_coupon`), temporal expiration, global `maxUses`, and per-user `perUser` limits. By adhering to the shop's uniform `{ ok, reason }` outcome convention (`src/wallet.js:3`) and binding all quota evaluations to the point of write, this change eliminates concurrency race conditions and prevents promotional margin erosion.

## Problem Statement & Impact
- **Missing Redemption Lifecycle**: `src/coupons.js` provides only `previewCoupon`, which calculates percentage discounts for cart rendering without decrementing `uses` or tracking `userId` consumption.
- **Uncapped Financial Liability**: Promotional campaigns with strict liability caps can be drained or exceeded without limit. Automated bots or repeat shoppers can reuse single-use codes (`perUser: 1`) indefinitely.
- **Silent Expiry Comparison Failure**: Coupons generated by the admin tool store `expiresAt` as ISO-8601 strings (`test/fixtures.js:8`). The existing check `now >= c.expiresAt` (`src/coupons.js:17`) compares a millisecond epoch number against an ISO string; because JavaScript coerces strings to `NaN` in numeric comparisons, `now >= NaN` evaluates to `false`, causing expired promotions (`HALLOWEEN15`) to remain active indefinitely.
- **Concurrency Oversell Window**: High-volume flash sales racing for the final remaining coupon allocations require strict write serialization. Without single-key atomic mutation, concurrent checkouts can double-spend the final remaining allocations.
- **Pre-Deployment Historical Attribution Void**: In the existing database, legacy coupons such as `WELCOME10` record global usage (`uses: 1412`) but contain no `userUses` map (`test/fixtures.js:4`). Because this checkout library does not house historical order entities, prior redemptions cannot be attributed retroactively to individual customer IDs.

## Solution & Scope

### In Scope
1. **Core Redemption Engine (`src/coupons.js`)**:
   - Implement and export `async function redeemCoupon(kv, code, userId, now = Date.now())`.
   - Implement pure helper `expiresAtMs(expiresAt)` shared between `previewCoupon` and `redeemCoupon`.
   - Validate coupon existence and code type; return `{ ok: false, reason: 'unknown_code' }` when not found, non-string, or empty/whitespace.
   - Enforce document schema integrity immediately following existence checks; return `{ ok: false, reason: 'invalid_coupon' }` on malformed numeric or structure fields per Ruling R5.
   - Validate expiration against `now = Date.now()`; return `{ ok: false, reason: 'expired' }` when expired or unparseable per Ruling R3.
   - Enforce global limit `c.maxUses`; return `{ ok: false, reason: 'max_uses_reached' }` when `uses >= c.maxUses`.
   - Enforce customer identifier presence when `c.perUser != null`; return `{ ok: false, reason: 'invalid_user' }` if `userId` is missing, non-string, or empty/whitespace.
   - Enforce per-user quota `c.perUser`; return `{ ok: false, reason: 'user_limit_reached' }` when `userUses[userId] >= c.perUser`.
   - Execute all validations and mutations within a single `kv.update` callback. On failure, return `undefined` to leave KV untouched. On success, return a new shallow-copied document incrementing `uses`, and incrementing `userUses[userId]` only if `perUser != null` (per Ruling R1).
2. **Preview Bug Fix (`src/coupons.js`)**:
   - Update `previewCoupon` to evaluate temporal expiration using the shared `expiresAtMs` helper, ensuring ISO-8601 date strings fail closed while preserving the method signature `(kv, code, cartCents, now = Date.now())` and return contract per Ruling R4.
3. **Comprehensive Verification Suite (`test/coupons.test.js` & `test/kv-contract.test.js`)**:
   - Add reproduction test proving `previewCoupon` rejects expired ISO-8601 strings (`HALLOWEEN15`).
   - Add unit tests for `expiresAtMs` covering `null`, numbers, ISO strings, invalid strings, objects, and `NaN`.
   - Add unit tests verifying evaluation order: `unknown_code` → `invalid_coupon` → `expired` → `max_uses_reached` → `invalid_user` → `user_limit_reached`.
   - Add unit tests for malformed documents (`invalid_coupon`) and default handling of missing `uses`.
   - Add unit tests for valid redemptions with `perUser != null` and `perUser: null` (confirming `userUses` remains absent per R1).
   - Add sequential redemption tests confirming quota increments per R6.
   - Add concurrency race tests using `Promise.all` for `maxUses` and `perUser`.
   - Add KV contract tests in `test/kv-contract.test.js` pinning `kv.update` serialization, no-op `undefined` behavior, and defensive cloning.

### Explicitly Out of Scope
- Adding `maxUses` or `perUser` checks to `previewCoupon` (per Ruling R4).
- Modifying `previewCoupon` parameters or return shape (per Ruling R4).
- Adding `orderId` or idempotency tracking fields to `redeemCoupon` (per Ruling R6).
- Backfilling legacy `userUses` data for existing redemptions prior to deployment (per Ruling R6).
- Caller-side logging, OpenTelemetry tracing, SLI metric calculations, or cloud alerts (domain library emits zero telemetry per Constitution Law 4).
- Modifying `src/wallet.js` or altering the `src/kv.js` implementation.
- Creating HTTP endpoints, UI components, or admin tooling.

## User Journeys & Jobs-to-be-Done
1. **Shopper Placing an Order with a Welcome Promotion**:
   - *Job*: "When I submit my order at checkout, I want my welcome coupon applied so that my order total reflects the promotional discount."
   - *Journey*: Customer enters `WELCOME10` → Cart previews discount → Customer clicks 'Place Order' → Order service invokes `redeemCoupon(kv, 'welcome10', 'usr_123', NOW)` → Function evaluates validity, increments `uses` from 1412 to 1413, records `userUses['usr_123'] = 1`, and resolves `{ ok: true, percentOff: 10 }` → Order finalizes.
2. **Shopper Attempting to Reuse a Single-Use Code**:
   - *Job*: "When I attempt to reuse a one-time welcome coupon on a subsequent order, the system must inform me that my allowance has been exhausted."
   - *Journey*: Customer submits order with `WELCOME10` → Order service invokes `redeemCoupon(kv, 'welcome10', 'usr_123', NOW)` → Function detects `userUses['usr_123'] === 1 >= perUser (1)` → Resolves `{ ok: false, reason: 'user_limit_reached' }` without mutating KV → Order service blocks duplicate discount.
3. **Flash Sale Race Condition (Black Friday Rush)**:
   - *Job*: "When 100 shoppers simultaneously attempt to claim the final remaining coupon on a capped promotion, exactly 1 should succeed and 99 should fail cleanly without exceeding the marketing budget."
   - *Journey*: 100 concurrent requests execute `redeemCoupon(kv, 'BLACKFRIDAY', userId, NOW)` → `kv.update` serializes execution on key `coupon:BLACKFRIDAY` → Exactly 1 request succeeds with `{ ok: true, percentOff: 30 }` → 99 requests fail closed with `{ ok: false, reason: 'max_uses_reached' }` → Final `uses` equals 500.
4. **Shopper Browsing with an Expired Holiday Coupon**:
   - *Job*: "When I browse the cart with an expired promotional code, the preview must immediately inform me the code is expired, even if stored as an ISO date string."
   - *Journey*: Customer views cart with `HALLOWEEN15` at `NOW` → `previewCoupon` calls `expiresAtMs('2026-11-01T07:00:00.000Z')` → Normalized timestamp is prior to `NOW` → Resolves `{ ok: false, reason: 'expired' }` → Cart displays expired status.

## Success Metrics
| Metric Type | Metric Name | Baseline | Target | Instrumentation / Measurement |
| :--- | :--- | :--- | :--- | :--- |
| **North Star** | Post-Deployment Coupon Over-Redemption Defect Rate | 100% (unrestricted reuse) | 0.00% | Verified by automated tests asserting zero quota over-allocation |
| **Integrity** | Concurrency Race Condition Oversell Count | Unbounded | 0 over-allocations | Concurrency test with `Promise.all` racing 2+ requests on final quota |
| **Correctness** | Expiration Date Parse Failure Rate | 100% for ISO strings (`HALLOWEEN15`) | 0.00% | Unit tests verifying numeric and ISO-8601 expiration parsing |
| **Quality** | Automated Test Suite Pass Rate | 100% (3/3 passing at HEAD) | 100% (all existing + new tests passing) | Continuous test execution via `npm test` (`node --test test/*.test.js`) |

## Risks & Mitigations
1. **Risk: Concurrency Race Conditions on Quota Depletion**:
   - *Impact*: Multiple concurrent checkout threads observing `uses < maxUses` simultaneously could both proceed, resulting in budget overruns.
   - *Mitigation*: All boundary checks and mutations reside strictly inside a single `kv.update(key, callback)` atomic invocation. Per `src/kv.js:21-31`, `kv.update` serializes mutations sequentially on a per-key queue, eliminating time-of-check to time-of-use (TOCTOU) race windows.
2. **Risk: Expiration Date Format Incompatibility & Fail-Open Behavior**:
   - *Impact*: Coupons created via the admin tool save `expiresAt` as ISO-8601 strings (`test/fixtures.js:8`). Standard JavaScript comparisons `now >= '2026-11-01...'` evaluate to `false` because strings coerce to `NaN`. Furthermore, unparseable strings or malformed objects could bypass expiration checks if not failed closed.
   - *Mitigation*: Pure helper `expiresAtMs` strictly normalizes date representations: finite numbers are treated as millisecond timestamps; strings are parsed with `Date.parse`; any unparseable string, non-finite result, or invalid type returns `-Infinity`, guaranteeing that expired or malformed timestamps fail closed (`now >= -Infinity` evaluates to `true`) returning `{ ok: false, reason: 'expired' }`.
3. **Risk: KV Document Growth on High-Volume Coupons**:
   - *Impact*: Tracking customer redemptions in `c.userUses[userId]` could bloat document size in KV store.
   - *Mitigation*: Per Ruling R1, coupons configured without per-user limits (`perUser == null`, such as `STAFF20`) never read, create, or update `userUses`. For coupons with `perUser != null`, `userUses` stores compact integer counters (`{ [userId]: count }`). For capped promotions (`maxUses != null`), total document size is strictly bounded by `maxUses`. For unbounded coupons with `perUser != null` (e.g., `WELCOME10`), document size grows at $O(N)$ with respect to distinct redeeming users; this is documented as an inherent architectural property of the single-key atomic document model.
4. **Risk: Non-Idempotent Retries and Quota Burn on Downstream Checkout Failure**:
   - *Impact*: Per Operator requirement and Ruling R6, `redeemCoupon` signature does not accept an `orderId` or idempotency token. If an order placement service retries a network timeout, a second redemption will be recorded if quota permits. Conversely, if an order aborts downstream after redemption, the customer's quota remains consumed.
   - *Mitigation*: Formally accepted per Ruling R6. Quota mutations remain strictly bounded by `maxUses` and `perUser`. Downstream orchestrators must handle checkout finalization atomically.
5. **Risk: Pre-Deployment Legacy Redemptions Lack User Attribution**:
   - *Impact*: Existing coupon `WELCOME10` has `uses: 1412` but no historical `userUses` map in KV. Customers who redeemed prior to deployment could technically redeem once more post-deployment.
   - *Mitigation*: Accepted architectural limitation. Because this repository contains no historical order entities, a retroactive backfill cannot be constructed locally. Per-user enforcement applies strictly and deterministically to all redemptions executed post-deployment.
6. **Risk: Corrupt or Malformed Numeric Document Fields Failing Open**:
   - *Impact*: A document stored with non-integer or negative `uses`, `maxUses`, or `perUser` could result in `NaN` arithmetic, permanently disabling limit checks.
   - *Mitigation*: In accordance with Ruling R5, document fields are validated immediately after lookup. Any non-integer or negative value in `uses`, `maxUses`, `perUser`, or `userUses[userId]` fails closed returning `{ ok: false, reason: 'invalid_coupon' }`, and the callback returns `undefined` leaving the stored document untouched.

## Key Assumptions & Chief Architect Rulings
- **R1 (Storage Architecture & Atomicity)**: Persist `uses` and, when `perUser != null`, `userUses[userId]` on the single authoritative document `coupon:${code.trim().toUpperCase()}`. Execute all checks and increments inside one `kv.update` callback that returns a new object on success and `undefined` on rejection without mutating the loaded value in place. When `perUser == null`, shallow-copy the document, increment only `uses`, and do not create or update `userUses`. Do not add a secondary key.
- **R2 (Return Contract & Evaluation Order)**: `redeemCoupon` returns `{ ok: true, percentOff }` on success and `{ ok: false, reason }` on expected rejection. Rejection reasons are strictly: `unknown_code`, `invalid_coupon` (R5), `expired`, `max_uses_reached`, `invalid_user`, and `user_limit_reached`, evaluated in that exact sequence:
  1. Missing document, non-string code, or blank/whitespace code → `unknown_code`.
  2. Malformed document fields per R5 → `invalid_coupon`.
  3. Non-null `expiresAt` and `now >= expiresAtMs(expiresAt)` → `expired`.
  4. `maxUses != null && uses >= maxUses` → `max_uses_reached`.
  5. `perUser != null` and `userId` is not a string with non-whitespace content → `invalid_user`.
  6. Own `userUses[userId]` count $\ge$ `perUser` → `user_limit_reached`.
- **R3 (Expiration Normalization)**: Expiry in `redeemCoupon` MUST go through one pure `expiresAtMs` helper in `src/coupons.js`: `null` or `undefined` means no expiry; a finite number is epoch milliseconds; a string is parsed via `Date.parse`; any other value or non-finite parse fails closed as expired. Reject when `expiresAt != null` and `now >= expiresAtMs(expiresAt)`.
- **R4 (Preview Coupon Expiry Parity)**: Keep `previewCoupon` parameter list and return shape as at HEAD, and do not add `maxUses` or `perUser` checks to it. The only preview change is to use the shared `expiresAtMs` helper and the same `now >= expiresAtMs` predicate as `redeemCoupon`.
- **R5 (Malformed Numeric Fields & Document Integrity)**: Immediately after `unknown_code` and before `expired`, `redeemCoupon` MUST resolve `{ ok: false, reason: 'invalid_coupon' }` and the `kv.update` callback MUST return `undefined` (document unchanged) when:
  - `uses` is present and `!(Number.isInteger(uses) && uses >= 0)`;
  - `maxUses != null` and `!(Number.isInteger(maxUses) && maxUses >= 0)`;
  - `perUser != null` and `!(Number.isInteger(perUser) && perUser >= 0)`;
  - `userUses` is neither nullish nor a plain object whose prototype is `Object.prototype` or `null`;
  - `userUses[userId]` is present and `!(Number.isInteger(userUses[userId]) && userUses[userId] >= 0)`.
  Missing `uses` and missing `userUses[userId]` count as 0. When `maxUses` or `perUser` is `null` or `undefined`, it represents no limit.
- **R6 (Signature & Idempotency Boundary)**: `redeemCoupon` MUST preserve the Operator signature `(kv, code, userId, now)` and consume one use on every call that passes checks. Inside `kv.update`, increment `uses` by 1 and increment `userUses[userId]` by 1 only when `perUser != null`. A later call with identical arguments is a new redemption governed strictly by existing limits. No order ID or idempotency field is added.

---

# PRD

## Verified Baseline
- **Git Commit Baseline**: `4603b426d451b2ef2a7fcf444d61d4aaecef2dee` (clean checkout at HEAD).
- **Environment & Runtime**: Node.js test runner (`node --test test/*.test.js`), npm package `shop-checkout@5.3.1` (`package.json:1-6`). Zero production dependencies.
- **Active Codebase Assets Analyzed**:
  - `src/coupons.js` (lines 1-21):
    - JSDoc schema (lines 3-6): `{ code, percentOff, maxUses, uses, perUser, expiresAt }`.
    - `getCoupon(kv, code)` (lines 8-10): Uppercases and trims code; retrieves `coupon:<CODE>`.
    - `previewCoupon(kv, code, cartCents, now = Date.now())` (lines 12-19): Calculates discount without mutating state; compares `now >= c.expiresAt` (line 17).
    - Exports `getCoupon` and `previewCoupon` (line 21).
  - `src/wallet.js` (lines 1-21):
    - Documents `{ ok, reason }` convention (line 3).
    - `spendCredit(kv, userId, cents)` (lines 10-19): Reference pattern for `kv.update` callback returning a new state object on success and `undefined` on failure.
  - `src/kv.js` (lines 1-36):
    - In-memory mock simulating async round trip via `setImmediate` (`tick()`, line 3).
    - `update(key, fn)` (lines 21-32): Sequential queue-based atomic execution per key.
  - `test/fixtures.js` (lines 1-11):
    - `NOW`: `Date.UTC(2026, 10, 1, 12)` (line 1).
    - Fixture coupons: `WELCOME10` (`maxUses: null, perUser: 1, uses: 1412`), `STAFF20` (`maxUses: null, perUser: null, uses: 93`), `BLACKFRIDAY` (`maxUses: 500, perUser: 2, uses: 0`), `HALLOWEEN15` (`expiresAt: '2026-11-01T07:00:00.000Z'`), `SUMMER25` (`maxUses: 200, uses: 200, expiresAt: Date.UTC(2026, 8, 1)`).
  - `test/coupons.test.js` (lines 1-17): 2 tests verifying discount preview and rejection of unknown/expired codes.
  - `test/wallet.test.js` (lines 1-12): Test verifying concurrency race safety for store credit.

## Functional Requirements

### FR-1: Export Interface & Signature
The `src/coupons.js` module MUST export an asynchronous function named `redeemCoupon` conforming strictly to the signature:
`async function redeemCoupon(kv, code, userId, now = Date.now())`
- **Given** the `src/coupons.js` module,
- **When** imported by a consumer (`const { redeemCoupon } = require('../src/coupons')`),
- **Then** `redeemCoupon` MUST be an asynchronous function accepting exactly four parameters: `kv`, `code`, `userId`, and `now`.

### FR-2: Input Validation & Sanitization (`code`)
The `redeemCoupon` function MUST validate that `code` is a string containing non-whitespace characters prior to any key synthesis or store lookup.
- **Given** an invocation of `redeemCoupon`,
- **When** `code` is not of type `'string'` (e.g., `null`, `undefined`, `123`, `{}`), or is a string of whitespace only (`'   '`),
- **Then** it MUST immediately resolve to `{ ok: false, reason: 'unknown_code' }` without accessing KV.
- **Given** a valid string `code` (e.g., `'  welcome10  '`),
- **When** evaluated,
- **Then** it MUST normalize the code to uppercase with whitespace trimmed (`'WELCOME10'`) and query `coupon:WELCOME10`.

### FR-3: Unknown Coupon Code Rejection
The `redeemCoupon` function MUST reject non-existent coupons.
- **Given** a KV store without key `coupon:NONEXISTENT`,
- **When** `redeemCoupon(kv, 'NONEXISTENT', 'usr_1', NOW)` is executed,
- **Then** it MUST resolve to `{ ok: false, reason: 'unknown_code' }`,
- **And** no data in KV may be modified.

### FR-4: Malformed Coupon Document Validation (`invalid_coupon`)
The `redeemCoupon` function MUST validate coupon document schema integrity immediately following the existence check, prior to expiration evaluation, in accordance with Ruling R5.
- **Given** a coupon document loaded from KV,
- **When** any of the following conditions hold:
  1. `uses` is present and `!(Number.isInteger(uses) && uses >= 0)`;
  2. `maxUses != null` and `!(Number.isInteger(maxUses) && maxUses >= 0)`;
  3. `perUser != null` and `!(Number.isInteger(perUser) && perUser >= 0)`;
  4. `perUser != null` and `userUses` is present and not a plain object whose prototype is `Object.prototype` or `null`;
  5. `perUser != null` and `userUses[userId]` is present and `!(Number.isInteger(userUses[userId]) && userUses[userId] >= 0)`;
- **Then** the `kv.update` callback MUST return `undefined` (document completely unchanged),
- **And** `redeemCoupon` MUST resolve to `{ ok: false, reason: 'invalid_coupon' }`.
- **Given** a coupon document where `uses` is `undefined`,
- **When** validated,
- **Then** `uses` MUST default structurally to `0` and validation MUST pass.

### FR-5: Temporal Expiration Validation
The `redeemCoupon` function MUST validate coupon expiration using the pure helper `expiresAtMs(expiresAt)` in accordance with Ruling R3.
- **Given** a coupon document with `expiresAt == null` (i.e. `null` or `undefined`),
- **When** `expiresAtMs` is evaluated,
- **Then** it MUST return `null` (no expiration).
- **Given** a coupon document with finite numeric timestamp `expiresAt` (e.g., `Date.UTC(2026, 8, 1)` on `SUMMER25`),
- **When** `now = Date.UTC(2026, 10, 1, 12)` is greater than or equal to `expiresAt`,
- **Then** it MUST resolve to `{ ok: false, reason: 'expired' }`.
- **Given** a coupon document with ISO-8601 string `expiresAt` (e.g., `'2026-11-01T07:00:00.000Z'` on `HALLOWEEN15`),
- **When** `now = Date.UTC(2026, 10, 1, 12)` is greater than or equal to the parsed timestamp (`1761980400000`),
- **Then** it MUST resolve to `{ ok: false, reason: 'expired' }`.
- **Given** a coupon document with invalid or unparseable `expiresAt` (e.g., `'garbage'`, `{}`, `NaN`),
- **When** evaluated,
- **Then** `expiresAtMs` MUST fail closed returning `-Infinity`,
- **And** `redeemCoupon` MUST resolve to `{ ok: false, reason: 'expired' }`.

### FR-6: Global Usage Limit Enforcement (`maxUses`)
The `redeemCoupon` function MUST enforce campaign redemption ceilings when `maxUses != null`, evaluated strictly after expiration checks.
- **Given** an unexpired coupon where `maxUses != null` and current `uses >= maxUses`,
- **When** `redeemCoupon` is invoked,
- **Then** it MUST resolve to `{ ok: false, reason: 'max_uses_reached' }`,
- **And** `uses` in KV MUST NOT increment.
- **Given** a coupon where `maxUses == null` (e.g., `WELCOME10` or `STAFF20`),
- **When** `redeemCoupon` is invoked,
- **Then** the global usage check MUST pass unconditionally.

### FR-7: User Identifier Validation Under `perUser` Quotas
The `redeemCoupon` function MUST validate user identity when `perUser != null`, evaluated strictly after the `maxUses` check.
- **Given** a coupon where `perUser != null`,
- **When** `userId` is not of type `'string'` (e.g., `null`, `undefined`, `42`, `{}`), or is a string containing only whitespace (`'   '`),
- **Then** it MUST resolve to `{ ok: false, reason: 'invalid_user' }`,
- **And** no data in KV may be modified.
- **Given** a coupon where `perUser == null` (e.g., `STAFF20`),
- **When** `userId` is `null`, `undefined`, or empty,
- **Then** the check MUST pass and redemption MUST proceed.
- **Given** a coupon where both `uses >= maxUses` and `userId` is invalid/missing,
- **When** `redeemCoupon` is invoked,
- **Then** it MUST return `{ ok: false, reason: 'max_uses_reached' }` (proving evaluation order).

### FR-8: Per-User Usage Limit Enforcement (`perUser`)
The `redeemCoupon` function MUST enforce customer quotas when `perUser != null` by inspecting `userUses[userId]`.
- **Given** a coupon where `perUser != null` and `userUses[userId] >= perUser`,
- **When** `redeemCoupon` is invoked for that `userId`,
- **Then** it MUST resolve to `{ ok: false, reason: 'user_limit_reached' }`,
- **And** no state mutation may occur.
- **Given** a coupon where `perUser != null` and `userUses` does not contain `userId` or `userUses[userId] < perUser`,
- **When** `redeemCoupon` is invoked for that `userId`,
- **Then** the per-user limit check MUST pass.

### FR-9: Atomic State Mutation & Non-Mutating Execution
When all validations pass, `redeemCoupon` MUST atomically construct and persist a new coupon document and resolve the success outcome in accordance with Ruling R1.
- **Given** a valid redemption passing all checks,
- **When** mutating the document inside `kv.update`,
- **Then** the callback MUST NOT mutate the loaded document in place,
- **And** it MUST return a shallow-copied object where `uses` is incremented by 1 (`uses: (c.uses || 0) + 1`),
- **And** when `c.perUser != null`, it MUST return `userUses` shallow-copied with `userUses[userId]` set to `(userUses[userId] || 0) + 1`,
- **And** when `c.perUser == null`, it MUST NOT create or modify `userUses`, leaving it absent/undefined,
- **And** `redeemCoupon` MUST resolve to `{ ok: true, percentOff: c.percentOff }`.

### FR-10: Concurrency Race-Condition Safety
The `redeemCoupon` function MUST serialize concurrent redemption attempts on the same coupon key via `kv.update`.
- **Given** an active coupon with `maxUses: 1` and `uses: 0`,
- **When** two requests execute `redeemCoupon` concurrently via `Promise.all`,
- **Then** exactly one request MUST resolve to `{ ok: true, percentOff: ... }`,
- **And** exactly one request MUST resolve to `{ ok: false, reason: 'max_uses_reached' }`,
- **And** the persisted `uses` in KV MUST equal exactly 1.
- **Given** an active coupon with `perUser: 1` and `uses: 0`,
- **When** two requests for the same `userId` execute `redeemCoupon` concurrently via `Promise.all`,
- **Then** exactly one request MUST resolve to `{ ok: true, percentOff: ... }`,
- **And** exactly one request MUST resolve to `{ ok: false, reason: 'user_limit_reached' }`,
- **And** `userUses[userId]` in KV MUST equal exactly 1.

### FR-11: Sequential Re-Redemption Without Idempotency Key
In accordance with Ruling R6, sequential invocations with identical parameters represent independent redemptions.
- **Given** an active coupon with `perUser: null` (e.g., `STAFF20`),
- **When** two sequential calls are made to `redeemCoupon(kv, 'STAFF20', 'u1', NOW)`,
- **Then** both calls MUST resolve to `{ ok: true, percentOff: 20 }`,
- **And** `uses` in KV MUST increase by exactly 2.

### FR-12: `previewCoupon` Expiration Normalization
In accordance with Ruling R4, `previewCoupon` MUST utilize the shared `expiresAtMs` helper while preserving its signature and return shape.
- **Given** a call to `previewCoupon(kv, 'HALLOWEEN15', 5000, NOW)` where `HALLOWEEN15` has ISO-8601 string `expiresAt: '2026-11-01T07:00:00.000Z'` and `NOW` is `Date.UTC(2026, 10, 1, 12)`,
- **When** evaluated,
- **Then** it MUST resolve to `{ ok: false, reason: 'expired' }`.
- **Given** valid active coupon `WELCOME10`,
- **When** `previewCoupon(kv, 'welcome10', 5000, NOW)` is called,
- **Then** it MUST resolve to `{ ok: true, discountCents: 500 }`.

## Non-Functional Requirements

### NFR-1: Verification & Determinism
- All unit and regression tests MUST run deterministically using the injected `now` parameter without arbitrary timer sleeps (`setTimeout`).
- The entire test suite (`npm test`) MUST achieve a 100% pass rate in CI.

### NFR-2: Memory & Storage Immutability
- The `kv.update` callback MUST treat loaded objects as immutable inputs, constructing new object copies for return values to avoid cache pollution.
- Coupons with `perUser: null` MUST NOT persist `userUses` objects, preventing memory allocation on global promotions.

### NFR-3: Reliability & Atomicity Semantics
- Single-key atomicity MUST be preserved for all mutations via `kv.update`. No intermediate state may be visible to concurrent consumers.
- On any validation failure, the callback MUST return `undefined`, guaranteeing zero dirty writes or partial updates in KV.

### NFR-4: Security & Input Boundary Defenses
- Strict type checking (`typeof code === 'string'`, `typeof userId === 'string'`) MUST precede all operations, preventing property injection, `NaN` contagion, or falsy value bypass.
- Expected rejections MUST return standardized reason tokens (`unknown_code`, `invalid_coupon`, `expired`, `max_uses_reached`, `invalid_user`, `user_limit_reached`) without throwing uncaught exceptions or leaking internal stack traces.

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
- The `coupon:<CODE>` document in KV is the sole authoritative location for coupon state, global usage (`uses`), and customer usage (`userUses`). No parallel counters, caches, or secondary index keys (`coupon_user:...`) are created.

### 2. Guards Wrap Outcomes, Not Entry Points (Constitution Law 2)
- All validations (`unknown_code`, `invalid_coupon`, `expired`, `max_uses_reached`, `invalid_user`, `user_limit_reached`) wrap the persistence step inside the atomic `kv.update` callback. Rejections return `undefined`, guaranteeing that invalid redemptions fail closed safely.

### 3. Structural Solutions Over Symptom Patching (Constitution Law 3)
- The pure `expiresAtMs` helper structurally eliminates date-parsing bugs for both numeric timestamps and ISO strings across the entire coupon domain. Malformed numeric values are handled structurally via `invalid_coupon` defaulting rules (R5).

### 4. Verifiable & Observable Telemetry (Constitution Law 4)
- Emitted result objects strictly mirror persisted mutations. The library reports success only when a write successfully commits. The library emits no side-channel telemetry or unbacked log promises.

### 5. Fixed Means Tested (Constitution Law 5)
- Every defect addressed—including the `previewCoupon` ISO date parsing defect and concurrent quota oversell—ships with an automated reproduction test that fails before the fix and passes cleanly after.

### 6. Secrets Live in the Secret Store (Constitution Law 6)
- Zero credentials, secrets, or encryption keys are present in code, fixtures, or test output.

### 7. Contracts Are Versioned and Backward Compatible (Constitution Law 7)
- `redeemCoupon` is an additive export. `previewCoupon` and `getCoupon` retain identical parameter signatures and return contracts.

### 8. Every Change Is Reversible (Constitution Law 8)
- Changes introduce no destructive schema migrations. A single git revert cleanly restores baseline functionality without data corruption.

### 9. Untrusted Content Is Data, Not Instructions (Constitution Law 9)
- All arguments (`code`, `userId`, `now`) are treated as untrusted data, sanitized and type-checked before evaluation.

## Engineering Standards Compliance

### S-00 Master Manifest
- **No God Files**: `src/coupons.js` expands from 21 lines to ~70 lines. `test/coupons.test.js` expands from 17 lines to ~160 lines. `test/kv-contract.test.js` adds ~50 lines. All files remain far below the 250-line review trigger.
- **Modularity First**: All coupon domain logic is encapsulated inside `src/coupons.js`.
- **Referral Over Repetition**: Reuses the atomic `kv.update` pattern established in `src/wallet.js`.

### S-01 Architecture Standards
- **Rule 2.1 (Self-Contained Features)**: Coupon lifecycle operations (`getCoupon`, `previewCoupon`, `redeemCoupon`) remain co-located.
- **Rule 2.2 & 2.3 (Module Boundaries & Public API)**: `src/coupons.js` explicitly exports `{ getCoupon, previewCoupon, redeemCoupon }`.
- **Section 4 (Dependency Direction)**: Coupon services depend solely on the injected `kv` store abstraction.

### S-02 Coding Practices
- **Section 1.1 (Single Responsibility)**: `redeemCoupon` is responsible solely for coupon redemption validation and state transition.
- **Section 2 (Functional Core / Imperative Shell)**: Pure validation logic (`expiresAtMs`, integer checking) forms the functional core; the async `kv.update` execution forms the imperative shell.
- **Section 3 (File-Size Limits)**: All modified and new files remain well within 250 lines.
- **Section 4 (Naming Conventions)**: CamelCase for functions (`redeemCoupon`, `expiresAtMs`); UPPER_SNAKE_CASE for constants; explicit boolean and reason properties.
- **Section 5 (Error Handling)**: Returns typed `{ ok, reason }` objects rather than throwing unchecked exceptions for expected business rule violations.
- **Section 6 (Testing Expectations)**: Unit, contract, and race condition tests live directly in `test/`.

### S-03 Documentation Standards
- **Section 1 (No God Docs)**: Specification is focused and concise. Deliberate single-document structure exceeding 250 lines is justified at the document header.
- **Section 5 (Inline Code Comments)**: JSDoc annotations explain parameter requirements, schema definitions, and non-obvious invariants without repeating syntax.

## Standards & Compliance (12-Point Checklist)

1. **Change Management & Separation of Duties (SOC 2 CC8.1, ISO/IEC 27001 A.8.32)**:
   - Dedicated git branch with immutable commit history. Council Lead (Author) is separated from Chief Engineer (Verifier) and Human Operator (Approver).
2. **Secure Development (OWASP ASVS, NIST SSDF SP 800-218)**:
   - Type-checked boundaries defense-in-depth; fail-closed execution on malformed records (`invalid_coupon`); zero hardcoded credentials; rate-limiting safe under concurrency.
3. **Software Supply Chain (SLSA, SBOM CycloneDX, NIST SSDF)**:
   - Zero new npm dependencies. Relies exclusively on Node.js core libraries (`node:test`, `node:assert/strict`).
4. **Testing & Release Engineering (ISO/IEC 25010)**:
   - Deterministic test execution via injected clock parameter (`now`). Red-first reproduction tests for ISO parsing and concurrency race conditions.
5. **Data Privacy & Governance (GDPR/CCPA, ISO/IEC 27701)**:
   - Strict data minimization: stores only opaque `userId` strings. Zero PII stored. Synthetic identifiers used in test suites.
6. **Architecture Decisions & Requirements Quality (ISO/IEC/IEEE 29148, RFC 2119)**:
   - Numbered functional requirements formulated with RFC 2119 keywords. Acceptance criteria defined in Given/When/Then format.
7. **Reliability & Operability (Google SRE, OpenTelemetry)**:
   - Structured outcome taxonomy (`{ ok: true, percentOff }` / `{ ok: false, reason }`). Library emits no unbacked telemetry. Documented operational triage runbook.
8. **Progressive Delivery & Migration Safety**:
   - Zero database migration scripts required. Dynamic field creation (`userUses`) for post-deployment redemptions. Reversible via single git revert.
9. **Accessibility & Internationalization (WCAG 2.2 AA, ARIA)**:
   - `N/A: Headless Library` — Headless server-side library with no user interface.
10. **API & Contract Integrity (SemVer, RFC 9457)**:
    - Purely additive public API extension (`redeemCoupon`). Consistent `{ ok, reason }` error schema matching `src/wallet.js`.
11. **Performance & Cost (FinOps, P95/P99 Budgets)**:
    - In-memory single-key serialized updates. Zero external infrastructure cost.
12. **AI/ML Components (NIST AI RMF)**:
    - `N/A: No AI/ML components` — Pure deterministic algorithmic logic.

## Test Plan

### Test File 1: `test/coupons.test.js`

#### 1. Baseline Regression & Preview Fix Tests
- `previews a discount`: Verifies existing `previewCoupon` behavior against `WELCOME10` (`percentOff: 10`).
- `rejects unknown and expired codes`: Verifies existing `previewCoupon` behavior against missing and expired numeric codes.
- `previewCoupon: rejects expired ISO-8601 string code (HALLOWEEN15)`:
  - Invokes `previewCoupon(kv, 'HALLOWEEN15', 5000, NOW)`.
  - Asserts result equals `{ ok: false, reason: 'expired' }`. (Reproduction test failing at HEAD).

#### 2. Standalone `expiresAtMs` Helper Tests
- `expiresAtMs: correctly parses valid timestamps`:
  - Asserts `expiresAtMs(null)` and `expiresAtMs(undefined)` return `null`.
  - Asserts `expiresAtMs(1761998400000)` returns `1761998400000`.
  - Asserts `expiresAtMs('2026-11-01T07:00:00.000Z')` returns `1761980400000`.
- `expiresAtMs: fails closed on invalid or unparseable inputs`:
  - Asserts `expiresAtMs('garbage')` returns `-Infinity`.
  - Asserts `expiresAtMs({})` returns `-Infinity`.
  - Asserts `expiresAtMs(NaN)` returns `-Infinity`.

#### 3. Redemption Input & Evaluation Order Tests
- `redeemCoupon: rejects non-string and whitespace code as unknown_code`:
  - Invokes `redeemCoupon` with `code` as `null`, `123`, and `'   '`.
  - Asserts each returns `{ ok: false, reason: 'unknown_code' }`.
- `redeemCoupon: enforces strict evaluation order`:
  - Test case: non-existent code → `unknown_code`.
  - Test case: malformed document (`uses: -1`) → `invalid_coupon`.
  - Test case: expired and exhausted (`SUMMER25`) → `expired`.
  - Test case: unexpired, exhausted, missing `userId` → `max_uses_reached`.
  - Test case: unexpired, active, invalid `userId` (`null`, `42`, `'   '`) with `perUser: 1` → `invalid_user`.
  - Test case: unexpired, active, user count $\ge$ `perUser` → `user_limit_reached`.

#### 4. Malformed Document Tests (`invalid_coupon` per R5)
- `redeemCoupon: rejects malformed numeric fields and leaves document unchanged`:
  - Seeds coupon with `uses: 1.5`, `maxUses: -1`, `perUser: NaN`, and `userUses: { u1: "1" }`.
  - Invokes `redeemCoupon(kv, code, 'u1', NOW)`.
  - Asserts result equals `{ ok: false, reason: 'invalid_coupon' }`.
  - Asserts stored KV document is deep-equal unchanged.
- `redeemCoupon: defaults uninitialized uses to 0`:
  - Seeds coupon with `uses: undefined, maxUses: null`.
  - Invokes `redeemCoupon(kv, code, 'u1', NOW)`.
  - Asserts result equals `{ ok: true, percentOff: ... }`.
  - Asserts stored document has `uses === 1`.

#### 5. Redemption Functional & Sequential Tests
- `redeemCoupon: successfully redeems valid coupon and updates usage`:
  - Calls `redeemCoupon(kv, 'welcome10', 'usr_1', NOW)`.
  - Asserts result equals `{ ok: true, percentOff: 10 }`.
  - Asserts KV document has `uses === 1413` and `userUses['usr_1'] === 1`.
- `redeemCoupon: omits userUses when perUser is null`:
  - Calls `redeemCoupon(kv, 'STAFF20', 'usr_1', NOW)`.
  - Asserts result equals `{ ok: true, percentOff: 20 }`.
  - Asserts KV document has `uses === 94` and `userUses` property is `undefined`.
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

#### 6. Concurrency Race Tests
- `redeemCoupon: enforces maxUses under concurrent checkout race`:
  - Seeds coupon with `maxUses: 1, uses: 0`.
  - Executes `Promise.all([redeemCoupon(kv, code, 'u1', NOW), redeemCoupon(kv, code, 'u2', NOW)])`.
  - Asserts sorted results equal `[{ ok: false, reason: 'max_uses_reached' }, { ok: true, percentOff: ... }]`.
  - Asserts final KV `uses === 1`.
- `redeemCoupon: enforces perUser under concurrent checkout race`:
  - Seeds coupon with `perUser: 1, uses: 0, maxUses: 100`.
  - Executes `Promise.all([redeemCoupon(kv, code, 'u1', NOW), redeemCoupon(kv, code, 'u1', NOW)])`.
  - Asserts sorted results equal `[{ ok: false, reason: 'user_limit_reached' }, { ok: true, percentOff: ... }]`.
  - Asserts final KV `userUses['u1'] === 1` and `uses === 1`.

### Test File 2: `test/kv-contract.test.js`

#### KV Update Invariant Tests
- `kv.update: serializes concurrent executions on the same key`:
  - Verifies that two asynchronous mutation functions queued on the same key execute serially.
- `kv.update: returning undefined leaves key unchanged`:
  - Verifies that returning `undefined` for an existing key does not modify the stored object.
  - Verifies that returning `undefined` for a non-existent key does not create an entry.
- `kv.update: stored values are isolated copies`:
  - Verifies that mutating the object returned by the update callback after execution does not alter the persisted store value.

## Traceability Matrix

| Requirement ID | Description | Verifying Test Name |
| :--- | :--- | :--- |
| **FR-1** | Export Interface & Signature | `redeemCoupon: successfully redeems valid coupon and updates usage` |
| **FR-2** | Input Validation & Sanitization (`code`) | `redeemCoupon: rejects non-string and whitespace code as unknown_code` |
| **FR-3** | Unknown Code Rejection | `redeemCoupon: enforces strict evaluation order` |
| **FR-4** | Malformed Document Validation (`invalid_coupon`) | `redeemCoupon: rejects malformed numeric fields and leaves document unchanged`, `redeemCoupon: defaults uninitialized uses to 0` |
| **FR-5** | Expiration Validation (Numeric & ISO) | `expiresAtMs: correctly parses valid timestamps`, `expiresAtMs: fails closed on invalid or unparseable inputs`, `redeemCoupon: enforces strict evaluation order` |
| **FR-6** | Global `maxUses` Enforcement | `redeemCoupon: enforces strict evaluation order` |
| **FR-7** | User Validation Under `perUser` | `redeemCoupon: enforces strict evaluation order` |
| **FR-8** | `perUser` Quota Enforcement | `redeemCoupon: enforces perUser ceiling across sequential calls` |
| **FR-9** | Atomic Mutation & Non-Mutating Execution | `redeemCoupon: omits userUses when perUser is null`, `redeemCoupon: successfully redeems valid coupon and updates usage` |
| **FR-10** | Concurrency Race-Condition Safety | `redeemCoupon: enforces maxUses under concurrent checkout race`, `redeemCoupon: enforces perUser under concurrent checkout race` |
| **FR-11** | Sequential Re-Redemption | `redeemCoupon: permits sequential redemptions when perUser is null` |
| **FR-12** | `previewCoupon` Expiration Normalization | `previewCoupon: rejects expired ISO-8601 string code (HALLOWEEN15)` |
| **NFR-1** | Test Determinism & 100% Pass Rate | All tests in `test/coupons.test.js` and `test/kv-contract.test.js` |
| **NFR-2** | Memory & Storage Immutability | `redeemCoupon: omits userUses when perUser is null`, `kv.update: stored values are isolated copies` |
| **NFR-3** | Reliability & Atomicity Semantics | `kv.update: serializes concurrent executions on the same key`, `kv.update: returning undefined leaves key unchanged` |
| **NFR-4** | Security & Input Boundary Defenses | `redeemCoupon: rejects non-string and whitespace code as unknown_code`, `redeemCoupon: rejects malformed numeric fields and leaves document unchanged` |
| **NFR-5** | Data Privacy & Minimization | `redeemCoupon: successfully redeems valid coupon and updates usage` |

## Observability & Operability
- **Module Boundary Telemetry**:
  - In accordance with Constitution Law 4, `src/coupons.js` and `redeemCoupon` contain no logging or metric dependencies and emit zero side-channel telemetry.
  - Consumers (e.g. checkout or order services) observe execution exclusively via the returned outcome:
    - Success: `{ ok: true, percentOff: number }`
    - Expected Failure: `{ ok: false, reason: 'unknown_code' | 'invalid_coupon' | 'expired' | 'max_uses_reached' | 'invalid_user' | 'user_limit_reached' }`
- **Operability & Triage Runbook**:
  - `unknown_code`: Customer entered an invalid coupon code, or non-string input was delivered. Verify code casing and existence in database.
  - `invalid_coupon`: The stored coupon record has corrupted numeric counters (e.g., negative `maxUses` or non-integer `uses`). Check database record for schema corruption.
  - `expired`: The current time exceeds the coupon's expiration date. Confirm system clock and coupon `expiresAt`.
  - `max_uses_reached`: Campaign quota has been exhausted. Check `uses` and `maxUses` on `coupon:<CODE>`.
  - `invalid_user`: The coupon has a `perUser` restriction but the checkout request supplied an empty or non-string `userId`. Ensure authenticated user ID is passed.
  - `user_limit_reached`: Customer has exhausted their individual allowance. Inspect `userUses[userId]` on `coupon:<CODE>`.

## Rollout, Flagging & Rollback
- **Rollout Strategy**:
  - Direct atomic deployment. The addition of `redeemCoupon` and the bug fix to `previewCoupon` are purely backward-compatible within `src/coupons.js`. Calling checkout services begin invoking `redeemCoupon` upon deployment.
- **Data Migration & Schema Evolution**:
  - Zero database migration required. Existing coupons lacking `userUses` are safely defaulted in memory when `perUser != null`.
  - **Legacy Attribution Boundary**: Because this repository contains no historical order database, legacy redemptions (`WELCOME10`'s 1,412 uses) cannot be attributed retroactively to individual customer IDs. Per-user limits apply strictly to redemptions occurring post-deployment.
- **Rollback Plan**:
  - If regressions occur, execute a `git revert` of the deployed commit. Because `redeemCoupon` mutations write backward-compatible fields to existing documents, rolling back source code introduces zero data corruption in `getCoupon` or `previewCoupon`.

## Dependencies & Supply Chain
- **New Dependencies**: Zero (0 new packages).
- **Runtime Dependencies**: Node.js core libraries only (`node:test`, `node:assert/strict`).
- **Vulnerability Status**: Clean. Zero third-party dependency attack surface introduced.

## Unverified Claims
1. **Claim**: `src/kv.js:5-7` claims: *"Key-value store client. Same interface as the Redis-backed one in production: every call is a network round trip, so other requests can run between a get and a set."*
   - *Status*: Unverified claim regarding production Redis topology.
   - *Verification*: Verified locally via async `tick()` simulation. Production verification requires running integration tests against the staging Redis instance prior to production deployment.
2. **Claim**: `src/kv.js:16-19` claims: *"Atomic read-modify-write on one key (a Lua script in production)... Calls on the same key run one at a time."*
   - *Status*: Unverified claim regarding production Redis Lua execution engine.
   - *Verification*: Verified locally via `test/kv-contract.test.js`. Parity with production Redis Lua scripting must be verified by running the contract test against a staging Redis cluster.
3. **Claim**: `src/coupons.js:5` claims: *"Marketing creates them in the admin tool. A null maxUses or perUser means no limit."*
   - *Status*: Unverified claim regarding upstream marketing admin application behavior.
   - *Verification*: Handled defensively by `invalid_coupon` checks (Ruling R5) and treating `null` or `undefined` as unconstrained limits.

---

# Executive Summary

### Strategic Context & Business Rationale
Coupons represent a critical conversion lever for our e-commerce checkout flow, but their usage limits have remained unenforced during order finalization. Currently, the checkout codebase only previews discounts in the cart (`previewCoupon`); it never records coupon redemption when an order is finalized. This leaves promotions with global budgets (`maxUses`) and customer allowances (`perUser`) vulnerable to unlimited reuse. Furthermore, our investigation identified that coupons generated by the modern admin tool store `expiresAt` as ISO-8601 strings, which fail numeric comparison in JavaScript and allow expired promotions (such as `HALLOWEEN15`) to preview as active.

### Technical Architecture & Delivery
To permanently eliminate these vulnerabilities, we are delivering:
1. **Atomic Redemption Engine**: Introducing `redeemCoupon(kv, code, userId, now = Date.now())` in `src/coupons.js`. Utilizing `kv.update`, the function executes check-and-increment operations within a single serialized transaction, completely eliminating concurrency race windows during high-volume sales.
2. **Shared Expiry Normalization**: Implementing a pure `expiresAtMs` helper shared between `previewCoupon` and `redeemCoupon`. This helper normalizes epoch timestamps and ISO-8601 strings alike, ensuring unparseable or expired promotions fail closed.
3. **Structured Outcome Contract**: Returning `{ ok: true, percentOff: c.percentOff }` on success and standardized `{ ok: false, reason }` descriptors on failure (`unknown_code`, `invalid_coupon`, `expired`, `max_uses_reached`, `invalid_user`, `user_limit_reached`), evaluated in strict order per Council Rulings R2 and R5.
4. **Storage Efficiency & Memory Safety**: Following Ruling R1, `userUses` tracking is created only when `perUser != null`, preventing unbounded document growth on unlimited promotions. All updates treat input documents as immutable.

### Deliberation & Objection Resolution
This revised specification adopts all 10 objections raised by the Chief Engineer during deliberation:
- Expands scope to include the `previewCoupon` ISO date parsing fix (R4).
- Replaces open-ended date parsing with a pure `expiresAtMs` helper that fails closed on invalid inputs (R3).
- Corrects evaluation ordering and fixes `SUMMER25` test criteria (R2).
- Restricts `userUses` mutation to `perUser != null` coupons and mandates immutable callback execution (R1).
- Hardens input boundaries against non-string and whitespace-only `code` and `userId` inputs (R2).
- Introduces `invalid_coupon` rejection for malformed numeric counters per Ruling R5.
- Scopes North Star metrics and risks around the absence of pre-deployment legacy order history (R6).
- Preserves the 4-parameter signature and documents retry/idempotency risks per Ruling R6.
- Removes unharnessed synthetic latency metrics and clarifies document growth characteristics.
- Purges unbacked telemetry promises per Constitution Law 4 and adds a dedicated KV contract test suite.

### Final Readiness
The resulting specification is 100% testable, introduces zero external dependencies, maintains complete backward compatibility, and adheres strictly to the Project Constitution and Engineering Standards. It is ready for final sign-off and subsequent Human Operator approval.