# Response to Objections

### Objection 1: Per-user limit bypass with prototype keys (`__proto__`, `constructor`, `toString`)
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: The Chief Engineer's empirical testing demonstrated that accessing `c.userUses[userId]` directly allows prototype traversal: `toString` coerces to `[Function: toString]` which appends a string `"1"` yielding `NaN >= perUser` (`false`), while `__proto__` is dropped during `structuredClone` inside [src/kv.js#L25-L27](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L25-L27). Furthermore, `Object.create(null)` is not preserved across `structuredClone`.
- **Draft Updates**:
  1. Updated FR-04 and FR-06 to enforce that `userId` MUST be a non-empty string (`typeof userId === 'string' && userId.trim().length > 0`). Non-string or empty inputs fail closed immediately with `{ ok: false, reason: 'user_required' }`.
  2. Implemented count retrieval strictly via `Object.hasOwn(c.userUses, userId) ? c.userUses[userId] : 0`.
  3. Added integrity validation: if the retrieved count is not a non-negative safe integer (`!Number.isSafeInteger(count) || count < 0`), execution fails closed with `{ ok: false, reason: 'invalid_coupon' }`.
  4. Removed the `{}` vs `Object.create(null)` alternative from NFR-02.
  5. Added explicit test case `test('enforces perUser limit and handles special userId keys (__proto__, constructor, toString)')` asserting that each special key succeeds exactly once and is blocked on subsequent calls with `{ ok: false, reason: 'per_user_limit_reached' }`.

### Objection 2: Timestamp parser failure modes on malformed inputs (`isExpired`)
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: In JavaScript, `Date.parse('not a date')` and `Date.parse(1793534400000)` both return `NaN`. Evaluating `now >= NaN` yields `false`, which would cause coupons with malformed or unparseable `expiresAt` values to be treated as immortal, violating Constitution Invariant #2 ("Guards Wrap Outcomes, Not Entry Points").
- **Draft Updates**:
  1. Formalized `isExpired(expiresAt, now)` in FR-03:
     - If `expiresAt == null`, return `false`.
     - If `typeof expiresAt === 'number'`: if `Number.isFinite(expiresAt)`, return `now >= expiresAt`; otherwise return `true` (unusable/malformed).
     - If `typeof expiresAt === 'string'`: parse via `Date.parse(expiresAt)`. If `Number.isFinite(parsed)`, return `now >= parsed`; otherwise return `true` (unusable/malformed).
     - If `expiresAt` is any other type (boolean, object, array), return `true` (unusable/malformed).
  2. Defined error reason: malformed dates evaluate as expired and return `{ ok: false, reason: 'expired' }`, preserving existing error taxonomy.
  3. Mandated `isExpired` in both `previewCoupon` and `redeemCoupon`.
  4. Added test cases verifying numeric timestamps, valid ISO strings, malformed strings, and non-date types.

### Objection 3: Undefined check order and User Journey 3 contradiction
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: In [test/fixtures.js#L9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js#L9), `SUMMER25` has both `expiresAt: Date.UTC(2026, 8, 1)` (expired at `NOW`) and `uses: 200, maxUses: 200` (exhausted). Stating that it returns `max_uses_reached` directly contradicted FR-03 and test #5.
- **Draft Updates**:
  1. Introduced FR-04 specifying the deterministic evaluation order:
     `unknown_code` → `expired` → `max_uses_reached` → `user_required` → `per_user_limit_reached`.
  2. Corrected User Journey 3 to reference an active, unexpired coupon at capacity (`EXHAUSTED100` with `maxUses: 100, uses: 100, expiresAt: null`).
  3. Added an explicit test verifying check precedence on multi-failure fixtures like `SUMMER25` (asserting `expired` takes precedence over `max_uses_reached`).

### Objection 4: Acknowledging `previewCoupon` behavioral change
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: Correcting the ISO 8601 date parsing bug in `previewCoupon` alters the return value for `HALLOWEEN15` from `{ ok: true, discountCents: 750 }` to `{ ok: false, reason: 'expired' }`. Claiming "Zero breaking changes to `previewCoupon`" was inaccurate.
- **Draft Updates**:
  1. Revised Guardrail Metric 3 and Constitution Compliance §7 to state: "The exported signature of `previewCoupon(kv, code, cartCents, now)` is strictly preserved; runtime behavior is corrected for ISO 8601 string timestamps (bug fix under FR-03 and Constitution Invariant #3)".
  2. Updated test #2 to explicitly assert that `previewCoupon(kv, 'HALLOWEEN15', 5000, NOW)` returns `{ ok: false, reason: 'expired' }`.

### Objection 5: Unverified production KV/Redis claims and contract test
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: The comments in [src/kv.js#L6-L8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L6-L8) ("Same interface as the Redis-backed one in production") and [src/kv.js#L17-L20](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L17-L20) ("Atomic read-modify-write on one key (a Lua script in production)") describe external infrastructure not present in this repository.
- **Draft Updates**:
  1. Added both Redis claims to `## Unverified Claims` in the PRD, detailing the pipeline verification required prior to production deployment.
  2. Explicitly scoped FR-08 to the queue-mutex contract implemented by `kv.update` in [src/kv.js#L21-L32](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L21-L32).
  3. Added requirement for a new contract test file [test/kv.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/kv.test.js) executing N concurrent updates to prove that `kv.update` guarantees single-key serialization.

### Objection 6: Removal of fictional telemetry names
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: The checkout service does not provide an internal metrics framework or logging pipeline. Documenting Prometheus-style metrics (`coupon_redemption_total`, `coupon_redemption_duration_ms`) violated Constitution Invariant #4 ("Verifiable & Observable Telemetry: Never report simulated success when an operation was bypassed or failed silently").
- **Draft Updates**:
  1. Removed fictional metric names from the PRD.
  2. Specified that the structured return object `{ ok: true, percentOff: c.percentOff }` or `{ ok: false, reason: string }` is the sole direct observable telemetry emitted by `redeemCoupon`, adhering to the pattern established in [src/wallet.js#L3](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/wallet.js#L3). External logging/sinks remain the responsibility of the checkout placement caller.

### Objection 7: Testable operation budget replacing flaky latency targets
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: Latency assertions (<2ms, <5ms) in `node --test` are inherently non-deterministic due to process scheduling and CPU throttling, violating the project standard for deterministic testing.
- **Draft Updates**:
  1. Dropped arbitrary latency numbers from Guardrail Metric 1 and NFR-01.
  2. Redefined NFR-01 as a strict, testable operation budget: `redeemCoupon` MUST execute exactly 1 `kv.update` call and 0 `kv.get`, `kv.set`, or `kv.del` calls per invocation.
  3. Added an automated test in [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/coupons.test.js) wrapping `createKv` in a counting proxy to assert invocation counts deterministically.
  4. Added explicit traceability rows for NFR-01, NFR-02, and NFR-06.

### Objection 8: Selective `userUses` mutation and single-key growth risk
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: Writing `userUses[userId]` for coupons with `perUser == null` (e.g. `STAFF20` in [test/fixtures.js#L5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js#L5)) unnecessarily inflates key size, compounding serialization cost in `structuredClone`.
- **Draft Updates**:
  1. Updated FR-07 so that `c.userUses` is initialized and mutated if and only if `c.perUser != null`. For coupons where `c.perUser == null`, `userUses` remains untouched.
  2. Documented the payload growth risk and serialization trade-off (memory and clone overhead vs single-key atomicity) in Risks & Mitigations.
  3. Corrected Standards Checklist Point 5 to explicitly declare that pseudonymous customer-to-coupon redemption associations are stored on the key.

### Objection 9: Baseline factual corrections
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: Verified against repository files: [package.json#L1-L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/package.json#L1-L6) contains `"private": true`, no `license` field, and no `engines` field. The environment was verified on Node.js v26.10.0.
- **Draft Updates**: Corrected Verified Baseline to cite exact file contents and runtime verification facts.

### Chief Architect Ruling R1: Signature and caller-side idempotency
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: Ruling R1 confirmed that the signature MUST remain `redeemCoupon(kv, code, userId, now)` with no `orderId`, no deduplication records, and no refund/release methods in `src/coupons.js`. SRE idempotency applies only when an idempotency key is supplied by the contract; retries and compensation are the caller's responsibility.
- **Draft Updates**:
  1. Recorded R1 under "Key Assumptions & Chief Architect Rulings".
  2. Confirmed that repeated calls with identical parameters consume multiple uses (or trip limits), and added a test verifying this non-idempotent consumption behavior.