# Response to Objections

### Response to Chief Architect Concern 1 (REQUIRED — Checklist Points 4 & 6, Constitution Invariants #3 & #5)
- **Defect in FR-03 ISO 8601 Timezone Range Check**: Adopted in full. In Draft v5, the rule stating *"If timezone offset is present, check the range. Otherwise return `true`"* inadvertently caused timestamps ending with `Z` to return `true` (fail closed as expired) because capture groups for numeric offsets were undefined. FR-03 is revised to explicitly state that `Z` represents valid UTC (zero offset). Non-`Z` strings with numeric offsets `([+-]\d{2}):?(\d{2})` are checked against range bounds (`Math.abs(+offsetHour) <= 23 && +offsetMinute <= 59`), and out-of-range offsets or time components (`h > 23 || min > 59 || s > 59`) return `true`.
- **Fail-Closed Numeric `expiresAt`**: Added explicit guard `if (typeof expiresAt === 'number') return Number.isFinite(expiresAt) ? now >= expiresAt : true;`. Numeric `NaN`, `+Infinity`, and `-Infinity` now fail closed immediately to `true` (expired) rather than failing open via `now >= NaN` evaluating to `false`.
- **Test Matrix Expansion**:
  * Added Test Case 3 in `test/coupons.test.js` verifying preview of unexpired `Z` timestamps (`expiresAt: '2026-11-01T15:00:00.000Z'`) and verifying `±hh:mm` timezone boundaries at the exact UTC millisecond transition (`now = 11:59:59.999 UTC` succeeds, `now = 12:00:00.000 UTC` expires).
  * Added Test Case 7 in `test/coupons.test.js` verifying redemption of unexpired `Z` timestamps and `±hh:mm` boundaries, verifying KV state updates on success and zero mutations on expiration.
  * Added non-finite numeric `expiresAt` (`NaN`, `Infinity`, `-Infinity`) test assertions to Test Case 2 (`previewCoupon`) and Test Case 8 (`redeemCoupon`), verifying rejection with `{ ok: false, reason: 'expired' }` and verifying that KV state remains untouched via `assert.deepEqual`.

### Response to Chief Architect Concern 2 (ADVISORY — Checklist Point 4, 02 Coding Practices §6)
- **Disaggregation of FR-02 Code Normalization and Unknown Code Verification**: Adopted in full.
  * Added Test Case 5 in `test/coupons.test.js` (`test('normalizes coupon code (trimming and uppercase) in redemption and updates correct KV key')`), calling `redeemCoupon(kv, ' welcome10 ', 'u1', NOW)` with leading/trailing whitespace and lowercase characters, asserting success `{ ok: true, percentOff: 10 }`, and verifying that `coupon:WELCOME10` is mutated in KV (`uses: 1413`, `userUses['u1'] = 1`).
  * Test Case 6 (`test('rejects unknown coupon code in redemption and does not mutate KV')`) is isolated strictly to nonexistent keys (`'DOESNOTEXIST'`), proving missing-key rejection and post-rejection KV immutability.
  * Updated the Traceability Matrix to map FR-02 to both Test Case 5 and Test Case 6.

### Response to Chief Architect Concern 3 (ADVISORY — Checklist Point 5, GDPR/CCPA / ISO/IEC 27701)
- **Data Retention Boundary**: Adopted in full. Checklist Point 5 explicitly defines that user identifiers stored in `userUses` are retained exclusively for the operational lifetime of the parent `coupon:<CODE>` record in KV. When a promotional campaign concludes and the coupon key is deleted, all co-located user usage tallies are permanently purged.
- **Atomic Right to be Forgotten (Erasure) Runbook**: Added an atomic `kv.update` runbook operation under *Observability & Operability* that removes a specific user's own property from `userUses` while preserving all other users' records and coupon counters on the existing key:
  ```js
  await kv.update('coupon:' + normalizedCode, c => {
    if (!c || !c.userUses || !Object.hasOwn(c.userUses, userId)) return undefined;
    const nextUserUses = {};
    for (const key of Object.keys(c.userUses)) {
      if (key !== userId) {
        Object.defineProperty(nextUserUses, key, {
          value: c.userUses[key],
          enumerable: true,
          writable: true,
          configurable: true
        });
      }
    }
    return { ...c, userUses: nextUserUses };
  });
  ```

### Response to Chief Engineer Non-Blocking Notes
- **Precedence Verification Gap**: Adopted in full. In Test Case 11 (formerly Test Case 8), added a specific test setup with `perUser: 0`, `maxUses: null`, `uses: 0`, and `userId: null`, asserting `{ ok: false, reason: 'user_required' }`. This pins the precedence order, proving that `user_required` (Step 5) is evaluated before `per_user_limit_reached` (Step 6).
- **Concrete Prototype Safety Assertions**: Adopted in full. Test Case 13 (formerly Test Case 10) explicitly documents concrete assertions: `assert.equal(Object.getPrototypeOf(c.userUses), Object.prototype)`, `assert.equal(({}).polluted, undefined)`, and confirms own-property creation via `assert.equal(Object.hasOwn(c.userUses, specialKey), true)` with value `1`.
- **Memory Footprint and Scaling of `userUses`**: Noted in Risk 2 and added as an explicit backlog item: storing `userUses` on `coupon:<CODE>` is accepted to guarantee single-key atomicity without distributed locking, but campaigns exceeding tens of thousands of individual customer redemptions should be tracked via partitioned sets in future iterations.
- **Engine-Independent ISO Date Parsing**: Clarified in FR-03 that date validation parses calendar and time components strictly, ensuring identical epoch calculation across JavaScript runtimes.