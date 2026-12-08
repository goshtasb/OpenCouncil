# Response to Objections

### Objection 1: Fail-Open Expiry When `now` Is Not Finite (Constitution §2, §3)
- **Status**: Adopted with Chief Architect Ruling R9.
- **Resolution**:
  - Adopted Chief Architect Binding Ruling R9: A usable `now` is strictly `typeof now === 'number' && Number.isFinite(now)`. An omitted argument or `undefined` selects the default `Date.now()` on both `previewCoupon` and `redeemCoupon`. Any other value (`null`, `NaN`, `±Infinity`, string, boolean, or object) MUST reject the returned promise with a `TypeError` whose message contains `'now'`.
  - In accordance with Constitution §2 (Guards Wrap Outcomes) and §4 (Verifiable Telemetry), this validation executes before any store interaction (`kv.get` or `kv.update`), guaranteeing zero I/O operations and zero state mutations.
  - Added dedicated Functional Requirement **FR-009: Caller Clock Validation (`now`, R9)** to the PRD.
  - Added automated test cases in `test/coupons.test.js` validating that `now = null`, `NaN`, and `'2026-11-01T00:00:00.000Z'` reject with `TypeError` in both `previewCoupon` and `redeemCoupon` against fixtures `SUMMER25` and `BLACKFRIDAY`. Asserted that the counting KV stub records 0 gets and 0 updates, followed by `kv.get` read-backs verifying the underlying coupon document remains completely unchanged. Asserted that omitting `now` or passing `undefined` does not reject with `TypeError`.

### Objection 2: Schema Comment Staleness at `src/coupons.js:3-7` (Constitution §1, 03 Documentation §6)
- **Status**: Adopted.
- **Resolution**:
  - Added **FR-010: Schema Declaration Comment Maintenance** to the PRD:
    - **Commit 1**: Updates the schema declaration comment at [src/coupons.js:3-7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L3-L7) to document that `expiresAt` is epoch milliseconds (number) or an ISO-8601 string, and that non-string/non-number or unparseable values fail closed as expired.
    - **Commit 2**: Updates the schema declaration comment to document `userUses: { [trimmedUserId]: integer }` (created on first write per R6) and updates the uncapped limit wording from "A null maxUses or perUser means no limit" to "a non-finite maxUses or perUser means no limit" per R2.

### Objection 3: ADR Compliance Claim and Physical File Placement (03 Documentation §4)
- **Status**: Adopted.
- **Resolution**:
  - Added **FR-011: Physical Architecture Decision Records** to the PRD.
  - Specified the physical file creation under directory `docs/adrs/` adhering strictly to the 03 Documentation §4 template (Status, Context, Decision, Consequences, Alternatives Considered) and keeping each file under 150 lines:
    - **Commit 1**: Creates `docs/adrs/ADR-002-shared-expiry-helper.md`.
    - **Commit 2**: Creates `docs/adrs/ADR-001-coupon-counters-on-document.md` and `docs/adrs/ADR-003-staged-delivery.md`.
  - Updated the Engineering Standards Compliance section in the PRD to cite these physical file paths rather than claiming in-PRD co-location.

### Minor Wording Fix (a): Weak Assertion in FR-005 Step 6
- **Status**: Adopted.
- **Resolution**: Replaced the disjunctive assertion (`'userUses' in after, false` or `after.userUses === undefined`) with strict deep equality: `assert.deepEqual(after, { ...before, uses: before.uses + 1 })`. In accordance with Ruling R4, this is verified once on a coupon where `userUses` is absent (verifying no property is created) and once where `userUses` is pre-populated (e.g. `userUses: { x: 1 }`, verifying existing ledgers are not deleted or corrupted).

### Minor Wording Fix (b): Test File Over-250 Line Justification Comment (S-02 §3)
- **Status**: Adopted.
- **Resolution**: Explicitly specified in the Test Plan that [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/coupons.test.js) MUST begin with a one-line comment at the top of the file justifying exceeding 250 lines in accordance with 02 Coding Practices §3:
  `// Justification: Exceeds 250 lines to maintain cohesive regression, edge case, and concurrency coverage without fracturing test suites (S-02 §3).`

### Minor Wording Fix (c): NFR-002 Per-User Concurrency Race Fixture
- **Status**: Adopted.
- **Resolution**: Named the exact fixture configuration for the 20-way per-user race in NFR-002: an unexpired coupon with uncapped global uses (`maxUses: null` or `maxUses >= 20`), `expiresAt: null`, and `perUser: 1`. This guarantees that exactly 1 call succeeds with `{ ok: true, percentOff }` and exactly 19 calls fail with `{ ok: false, reason: 'user_limit_reached' }`, with zero calls failing with `'usage_limit_reached'`.

### Minor Wording Fix (d): Problem Statement 3 Wording Correction
- **Status**: Adopted.
- **Resolution**: Corrected Problem Statement 3 wording from "applied indefinitely" to "previewed", accurately reflecting that only the cart preview path exists prior to this change.