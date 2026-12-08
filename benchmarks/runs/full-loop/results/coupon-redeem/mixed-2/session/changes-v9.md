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