# Response to Objections

### Item 1: Concern 1 (Chief Architect, REQUIRED — Checklist Point 4 & Point 6)
- **Concern**: The rollover predicate `dt.getUTCFullYear() === y && dt.getUTCDate() === d` strictly compares UTC numbers with regex capture groups, which are strings. Consequently, `2026 === "2026"` and `1 === "01"` evaluate to `false`, causing every well-formed ISO instant (including unexpired `Z` and `+02:00` timestamps) to fail calendar validation and be rejected as expired before `targetEpoch` can be computed.
- **Resolution**: Adopted in full. In Solution & Scope, FR-03, NFR-02, and the Test Plan, regex captured groups (`y`, `mon`, `d`, `h`, `min`, `s`, `frac`, `offsetHour`, `offsetMinute`) are explicitly coerced to integers via `parseInt(..., 10)` before invocation of `Date.UTC` and before running strict equality checks against `dt.getUTCFullYear() === year`, `dt.getUTCMonth() === month - 1`, and `dt.getUTCDate() === day`. Range boundaries (`month >= 1 && month <= 12`, `hour <= 23`, `minute <= 59`, `second <= 59`, `Math.abs(offHour) <= 23`, `offMinute <= 59`) are strictly enforced on the parsed numeric components.

### Item 2: Concern 2 (Chief Architect, REQUIRED — Checklist Point 5: Retention & Deletion vs Expiration)
- **Concern**: The retention policy claimed that expiring a coupon permanently purges `userUses`, but the Immediate Campaign Expiration runbook only sets `expiresAt: 0` on the coupon record, preserving the document and its customer identifiers intact.
- **Resolution**: Adopted in full. Clarified across Solution & Scope, Risks & Mitigations, Standards & Compliance (Point 5), and Observability & Operability that setting `expiresAt: 0` (via the Immediate Campaign Expiration runbook) halts future redemptions while intentionally preserving historical tallies and customer identifiers in `userUses` for promotional auditing. Deleting the `coupon:<CODE>` record via `kv.del` permanently purges the coupon and its entire redemption map. Selective erasure of an individual customer's identifiers without purging the coupon is performed exclusively through the dedicated GDPR/CCPA user erasure runbook, which atomically rebuilds `userUses` omitting that user.

### Item 3: Chief Engineer Note 1 (Cross-Realm `Date` Clock Instances)
- **Observation**: Callers passing a `Date` object instantiated inside a separate `vm` context fail `now instanceof Date` due to prototype realm isolation, whereas current codebase coercion `now >= c.expiresAt` permits it.
- **Resolution**: Adopted. Step 1 of `isExpired` evaluates `(now instanceof Date || Object.prototype.toString.call(now) === '[object Date]')`, extracting `.getTime()` and asserting `Number.isFinite(now)` before expiration checks. This provides complete cross-realm interoperability at zero performance overhead while continuing to fail closed on `new Date(NaN)` and non-date types.

### Item 4: Chief Engineer Note 2 (`test/kv.test.js` and `test/kvContract.js` Link Formatting)
- **Observation**: `test/kv.test.js` and `test/kvContract.js` were referenced with file links as if they existed in the clean baseline worktree, whereas they are new files to be added by the implementation.
- **Resolution**: Adopted. Removed pre-emptive hyperlink formatting on new files (`test/kv.test.js` and `test/kvContract.js`), retaining explicit file links only for existing files in the repository baseline.

### Item 5: Chief Engineer Note 3 (Test File Line Budget S-02 §3)
- **Observation**: With 19 test cases, `test/coupons.test.js` will likely approach or exceed 250 lines.
- **Resolution**: Reaffirmed. NFR-05 and Test Plan explicitly document that if the implemented suite exceeds 250 lines, the team must either include the mandatory S-02 §3 top-of-file justification comment or split the suite along its natural boundary into `test/couponsRedeem.test.js` and `test/couponsExpiry.test.js`.

### Item 6: Chief Architect Ruling R1 Compliance
- **Ruling**: `redeemCoupon` remains strictly four parameters `(kv, code, userId, now = Date.now())` without an `orderId` or deduplication token, and without release/refund functions. Non-idempotent sequential consumption is accepted and verified by test.
- **Resolution**: Fully upheld across all requirements and test specifications (FR-01, FR-09, Test 18).