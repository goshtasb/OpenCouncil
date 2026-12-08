# Response to Objections

## Objection 1: Incorrect Epoch Constants in FR-5 and Test Plan §2
- **Verdict**: ADOPTED.
- **Evidence & Action**: Verified via Node.js runtime against `test/fixtures.js:2`:
  - `NOW` is `Date.UTC(2026, 10, 1, 12) === 1793534400000`.
  - `Date.parse('2026-11-01T07:00:00.000Z') === 1793516400000` (`Date.UTC(2026, 10, 1, 7)`).
  The draft v2 literals `1761980400000` and `1761998400000` were 2025 timestamps. Replaced all occurrences with `1793516400000` and `1793534400000` (or `Date.UTC(2026, 10, 1, 7)` and `NOW`) across FR-5, FR-12, and Test Plan §2.

## Objection 2: Unexported `expiresAtMs` Helper
- **Verdict**: ADOPTED.
- **Evidence & Action**: Per Engineering Standards S-01 §2.3 and Constitution Law 7 (Contracts Are Versioned and Backward Compatible), exposing the pure helper `expiresAtMs` directly in `module.exports = { getCoupon, previewCoupon, redeemCoupon, expiresAtMs };` is a purely additive, non-breaking enhancement. It allows direct, deterministic unit testing of the pure functional core (S-02 §2). Updated FR-1, FR-5, and S-01 compliance sections to list `expiresAtMs` as an exported member.

## Objection 3: Prototype Pollution and Inherited Property Exposure on `userUses[userId]`
- **Verdict**: ADOPTED.
- **Evidence & Action**: Verified in Node.js runtime:
  - `({})['constructor']` returns `Function`, which in draft v2 caused FR-4 condition 5 to fail with `invalid_coupon` for legitimate users named `'constructor'` or `'toString'`.
  - Direct assignment `copy['__proto__'] = 1` fails to define an own property (`Object.hasOwn(copy, '__proto__') === false`), breaking per-user tracking on subsequent calls.
  - Using an object literal with computed property name `{ ...userUses, [userId]: count }` creates a genuine own property (`Object.hasOwn(n, '__proto__') === true`), preserved across `structuredClone` (`src/kv.js:27`).
  Updated FR-4, FR-8, and FR-9 to read via `Object.hasOwn(userUses, userId) ? userUses[userId] : 0` and write via `{ ...userUses, [userId]: nextCount }`. Added test cases for `userId` values `'constructor'` and `'__proto__'` with `perUser: 1` proving call 1 succeeds and call 2 returns `user_limit_reached`.

## Objection 4: Non-Deterministic Object Array Sorting in Concurrency Race Tests
- **Verdict**: ADOPTED.
- **Evidence & Action**: Verified in Node.js runtime: `[{ ok: true }, { ok: false }].sort()` without a comparator performs string conversion (`[object Object]`), leaving array order untouched. In `src/kv.js:22-23`, queued invocations run in insertion order, causing the first call to succeed and the second to fail, making the draft's assertion fail. Adopted the exact pattern from `test/wallet.test.js:10`: `assert.deepEqual([a.ok, b.ok].sort(), [false, true])`, checking the failing call's `reason` property separately.

## Objection 5: R5 Inconsistency & NFR-2 Contradiction with R1
- **Verdict**: ADOPTED.
- **Evidence & Action**: Realigned Key Assumptions R5 to match Chief Architect Ruling R5 word-for-word, restricting `userUses` validation strictly to coupons where `perUser != null`. Corrected NFR-2 to state that coupons with `perUser: null` "MUST NOT create or modify `userUses`". Added a unit test verifying that an existing `userUses` map on a legacy `perUser: null` coupon is carried over unchanged through shallow copy without mutation.

## Objection 6: Coarse-Grained Malformed-Document Verification
- **Verdict**: ADOPTED.
- **Evidence & Action**: Retained the combined seed test case mandated by Ruling R5, but added granular, independent test cases in Test Plan §4 covering each defect condition in isolation while all other fields remain valid:
  - `uses`: `1.5`, `-1`, `'3'`
  - `maxUses`: `-1`, `1.5`
  - `perUser`: `NaN`, `-1`
  - `userUses`: Array `[]`, string `'not-an-object'`, object with foreign prototype
  - `userUses[userId]`: `"1"`
  - `percentOff` (per Ruling R8): `NaN`, `-1`, `101`, `'10'` (and valid bounds `0`, `100`).
  Each case asserts `{ ok: false, reason: 'invalid_coupon' }` and verifies via `kv.get` that the stored document remains deep-equal to the seed.

## Objection 7: Missing Tests and Traceability Gaps
- **Verdict**: ADOPTED.
- **Evidence & Action**: Added the four missing test specifications:
  - `redeemCoupon(kv, 'HALLOWEEN15', 'u1', NOW)` asserts `{ ok: false, reason: 'expired' }`.
  - `redeemCoupon` and `previewCoupon` with `expiresAt: 'not-a-date'` assert `{ ok: false, reason: 'expired' }` (even when `now` is `NaN`, per Ruling R7).
  - FR-2 tested with a spy `kv` object whose `get` and `update` methods throw, verifying `{ ok: false, reason: 'unknown_code' }` returns without accessing KV.
  - FR-3 tested by asserting `kv.get('coupon:NONEXISTENT') === null` after lookup, proving no key was created.
  Updated the Traceability Matrix to map each requirement to these specific tests.

## Objection 8: Argument `now` Validation & Chief Architect Ruling R7
- **Verdict**: ADOPTED.
- **Evidence & Action**: Verified that `null >= 1793516400000` evaluates to `false`, allowing expired coupons to pass if `now = null`. Adopted binding Chief Architect Ruling R7:
  - Both `previewCoupon` and `redeemCoupon` share the unified expiry gate:
    1. If `expiresAt != null` and `expiresAtMs(expiresAt)` is not finite, return `{ ok: false, reason: 'expired' }` without using `>=`.
    2. If `expiresAt != null` and `!(typeof now === 'number' && Number.isFinite(now))`, return `{ ok: false, reason: 'invalid_now' }` and `kv.update` callback returns `undefined` (document unchanged).
    3. If `expiresAt != null` and `now >= expiresAtMs(expiresAt)`, return `{ ok: false, reason: 'expired' }`.
    4. If `expiresAt == null`, ignore `now` and proceed.
  Specified FR-13 (`invalid_now` handling) and updated FR-5 and FR-12. Added test coverage matching R7 compliance criteria.

## Objection 9: Unvalidated `percentOff` & Chief Architect Ruling R8
- **Verdict**: ADOPTED.
- **Evidence & Action**: Adopted binding Chief Architect Ruling R8:
  - Inside the `invalid_coupon` gate (after `unknown_code`, before expiry), `redeemCoupon` validates `!(Number.isFinite(percentOff) && percentOff >= 0 && percentOff <= 100)`.
  - On failure, returns `{ ok: false, reason: 'invalid_coupon' }` and `kv.update` returns `undefined` (document unchanged).
  - Passing values are returned unchanged as `{ ok: true, percentOff }` without `Number()` coercion.
  - Per R8 and R4, `previewCoupon` does NOT gain this check, preserving backward compatibility.
  Updated FR-4, Test Plan §4, and Traceability Matrix.

## Objection 10: FR-1 Signature Verification & `Function.prototype.length`
- **Verdict**: ADOPTED.
- **Evidence & Action**: Verified in Node.js: `async function f(kv, code, userId, now = Date.now()) {}` has `f.length === 3` because parameters with default initializers do not increment `length`. Updated FR-1 and Test Plan §1 to define signature verification as:
  1. Source code inspection of `src/coupons.js` confirming declaration `async function redeemCoupon(kv, code, userId, now = Date.now())`.
  2. Programmatic unit test verifying `typeof redeemCoupon === 'function'` and `redeemCoupon.length === 3`.

## Objection 11: Metric Realism & External Preconditions
- **Verdict**: ADOPTED.
- **Evidence & Action**:
  - Retitled North Star metric to: "Pre-Release Concurrency Race Gate: 0 over-allocations in `test/coupons.test.js` race tests".
  - Scoped `test/kv-contract.test.js` as the sole in-repo verification of the `kv.update` contract.
  - Explicitly classified parity with production Redis Lua scripting as an external pre-deployment condition that cannot be proven in this repository.
  - Deleted all "Verified locally" wording from claims regarding production Redis/Lua topology under `Unverified Claims`.