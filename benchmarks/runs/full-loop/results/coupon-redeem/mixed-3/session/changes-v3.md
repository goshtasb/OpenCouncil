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