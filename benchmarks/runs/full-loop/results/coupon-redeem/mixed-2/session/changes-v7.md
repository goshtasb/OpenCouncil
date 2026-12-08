# Response to Objections

### Objection 1: Nullish Guard Missing on `userUses` in FR-8 (Correctness / Testable as Written)
- **Verdict**: ADOPTED.
- **Evidence & Impact**: Verified against `test/fixtures.js:4-9`. At baseline, none of the fixture coupons (`WELCOME10`, `STAFF20`, `BLACKFRIDAY`, `HALLOWEEN15`, `SUMMER25`) define a `userUses` property; `c.userUses` is `undefined`. Under standard JavaScript, executing `Object.hasOwn(undefined, 'usr_1')` throws an unhandled `TypeError: Cannot convert undefined or null to object`. As the Chief Engineer correctly observed, an implementation written literally from Draft v6's FR-8 When clause (`(Object.hasOwn(userUses, userId) ? userUses[userId] : 0) >= perUser`) would throw a `TypeError` on User Journey 1 (`WELCOME10`), violating the non-throwing contract defined in Ruling R2 and NFR-4. Furthermore, FR-9 already contained a defensive fallback (`c.userUses || {}`), creating an internal contradiction in the specification.
- **Revisions Made**:
  1. Rewrote the When clause of **FR-8** to introduce the single authoritative per-user count evaluation expression:
     `const own = c.userUses ?? {}; (Object.hasOwn(own, userId) ? own[userId] : 0) >= perUser`
  2. Updated **FR-9** to explicitly reference the identical expression:
     `{ ...own, [userId]: (Object.hasOwn(own, userId) ? own[userId] : 0) + 1 } where const own = c.userUses ?? {}`
  3. Propagated this unified expression across the **Product Brief** (Executive Summary, Solution & Scope, User Journeys 1 and 2, Risks & Mitigations, and Key Assumptions R2) and **PRD** (NFR-4 and Rollout & Migration Safety) to guarantee complete specification consistency.

### Objection 2: Throwing-`toString` Test Lacked Seeded `userUses` (Constitution Law 5; FR-4; NFR-4)
- **Verdict**: ADOPTED.
- **Evidence & Impact**: Verified against the evaluation structure in FR-4 Condition 6:
  `perUser != null && userUses != null && typeof userId === 'string' && Object.hasOwn(userUses, userId) && !(Number.isInteger(userUses[userId]) && userUses[userId] >= 0)`
  In Draft v6, Test Plan §5 seeded the coupon with `perUser: 1, maxUses: 10, uses: 0` without a `userUses` map (`userUses: undefined`). Because `userUses != null` evaluated to `false`, Condition 6 short-circuited before reaching `typeof userId === 'string'`. If an engineer erroneously omitted the `typeof userId === 'string'` guard, the test would still pass because control would fall through to the step-7 `invalid_user` check without ever exercising `Object.hasOwn(userUses, throwingObject)`. Thus, per Constitution Law 5, the test failed to prove the defense it was traced to in NFR-4.
- **Revisions Made**:
  1. Updated the test specification in **Test Plan §5** (`redeemCoupon: non-string userId with throwing toString fulfills with invalid_user and leaves document unchanged`) to seed `userUses: { u1: 1 }` alongside `perUser: 1, maxUses: 10, uses: 0`.
  2. With `userUses: { u1: 1 }` present, `userUses != null` evaluates to `true`. If the `typeof userId === 'string'` precondition were omitted, `Object.hasOwn(userUses, throwingObject)` would be called during schema inspection, invoking `ToPropertyKey` and triggering the throwing `toString()` method. The test now conclusively proves that the `typeof` guard prevents uncaught exceptions during schema inspection.
  3. Updated corresponding citations in Solution & Scope, NFR-4, and the Traceability Matrix.

### Objection 3: Erroneous Attribution of Legacy Backfill Void to Ruling R6 (S-03 §6; Constitution Law 4)
- **Verdict**: ADOPTED.
- **Evidence & Impact**: Verified against the binding text of Ruling R6. R6 governs only the four-parameter Operator function signature `(kv, code, userId, now)` and enforces that sequential identical calls are independent redemptions without an `orderId` or idempotency token; R6 does not rule on data migration, historical order attribution, or database backfills. Citing R6 for the lack of a legacy backfill violated documentation accuracy standards (S-03 §6) and Constitution Law 4. Furthermore, label-drift existed in Risk 9, which termed the gap an "Accepted architectural limitation" without an architectural ruling.
- **Revisions Made**:
  1. Removed all citations to "(per Ruling R6)" regarding backfilling in **Explicitly Out of Scope**, **Risks & Mitigations (Risk 9)**, and **Rollout, Flagging & Rollback (Data Migration & Schema Evolution)**.
  2. Restated the factual reality neutrally across all relevant sections:
     *"Not ruled on; this repository contains no historical order data from which to attribute prior uses, so per-user limits apply only to post-deployment redemptions."*
  3. Explicitly documented the operational impact: existing customers who redeemed `WELCOME10` prior to deployment can redeem once more post-deployment until their per-user quota is registered under the newly initialized `userUses` map.