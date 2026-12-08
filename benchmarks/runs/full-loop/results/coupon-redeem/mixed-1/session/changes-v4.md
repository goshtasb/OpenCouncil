# Response to Objections

The Council Lead has reviewed the Chief Engineer's technical audit of Draft v3 at commit `13bb8fe`. All seven objections are empirically grounded in JavaScript runtime semantics and codebase facts. Each objection is adopted in full in Draft v4 as detailed below:

### 1. Adoption of Objection 1: Function Signature Length and Dedicated Test
- **Evidence & Analysis**: The Chief Engineer correctly observes that in JavaScript, `Function.prototype.length` reflects the number of formal parameters before the first default parameter (`(async (a,b,c,now=Date.now()) => {}).length === 3`). Asserting `redeemCoupon.length === 4` would fail at runtime. Furthermore, FR-01 compliance with Chief Architect Ruling R1 was only indirectly tested via a legacy redemption test.
- **Draft v4 Updates**:
  * Rewrote FR-01 acceptance criteria to explicitly require: `redeemCoupon.constructor.name === 'AsyncFunction'` and `redeemCoupon.length === 3` (three positional parameters prior to the default `now`).
  * Added dedicated test case 3 (`test('adheres to FR-01 module export and signature contract, including default now')`) covering signature properties and verifying that omitting `now` functions deterministically: invoking on a coupon with `expiresAt: 0` returns `{ ok: false, reason: 'expired' }`, and invoking on a coupon with `expiresAt: Number.MAX_SAFE_INTEGER` returns `{ ok: true, percentOff: ... }` without requiring clock stubs.
  * Mapped FR-01 directly to this dedicated test in the Traceability Matrix.

### 2. Adoption of Objection 2: ISO Calendar Date Rollover Validation
- **Evidence & Analysis**: As proven by the Chief Engineer, `Date.parse('2026-02-30T00:00:00Z')` returns `1772409600000` (evaluating to March 2, 2026). Under Draft v3's regex, impossible calendar dates rolled over silently rather than failing closed.
- **Draft v4 Updates**:
  * Updated FR-03.3 and helper `isExpired`: regex captures `YYYY`, `MM`, `DD`, `hh`, `mm`, `ss`, and timezone offset. Added UTC calendar round-trip validation: `const dt = new Date(Date.UTC(y, mon - 1, d));` requiring `dt.getUTCFullYear() === y && dt.getUTCMonth() === mon - 1 && dt.getUTCDate() === d`. Added range checks on time components (`h <= 23`, `min <= 59`, `s <= 59`, and offset hour/min bounds). Any violation fails closed and treats the coupon as expired.
  * Added impossible calendar date `'2026-02-30T00:00:00Z'` to test cases 2 (preview) and 6 (redemption) in the Test Plan, asserting `{ ok: false, reason: 'expired' }`.
  * Updated Risk 4 and NFR-02 text accordingly.

### 3. Adoption of Objection 3: Strict Schema Typing for `maxUses` and `perUser`
- **Evidence & Analysis**: Draft v3 was ambiguous regarding whether absent (`undefined`) counter fields were treated as `invalid_coupon` or unlimited (`null`), creating an inconsistency with [src/coupons.js#L5-L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js#L5-L6) where only `null` denotes "no limit".
- **Draft v4 Updates**:
  * Explicitly codified strict schema invariants in FR-04.3: `c.maxUses` MUST be strictly `=== null` or a non-negative safe integer; `c.perUser` MUST be strictly `=== null` or a non-negative safe integer. Missing fields (`undefined`) fail closed with `{ ok: false, reason: 'invalid_coupon' }` per Constitution Invariant #2.
  * Updated FR-04.4, 04.5, 04.6, and FR-07 to replace loose `!= null` checks with strict `!== null` checks.
  * Added a test case in test case 7 with `delete coupon.maxUses` verifying that KV state is untouched and `{ ok: false, reason: 'invalid_coupon' }` is returned.

### 4. Adoption of Objection 4: `percentOff` Schema Validation
- **Evidence & Analysis**: Draft v3 validated counters (`uses`, `maxUses`, `perUser`) but omitted validating `c.percentOff`. If `percentOff` were corrupted (`'10'`, `undefined`, `150`, or `-5`), a redemption would consume usage while returning an invalid or unspendable discount percentage.
- **Draft v4 Updates**:
  * Added explicit validation to FR-04.3: `c.percentOff` MUST be a finite number between 0 and 100 inclusive (`typeof c.percentOff === 'number' && Number.isFinite(c.percentOff) && c.percentOff >= 0 && c.percentOff <= 100`); otherwise return `{ ok: false, reason: 'invalid_coupon' }`.
  * Added test cases to test case 7 for `percentOff: '10'`, `percentOff: 150`, `percentOff: -5`, and missing `percentOff`, verifying that KV mutation is aborted and `{ ok: false, reason: 'invalid_coupon' }` is returned.

### 5. Adoption of Objection 5: Known Limitation on Pre-Deploy Redemptions & North Star Precision
- **Evidence & Analysis**: The Chief Engineer correctly highlights that legacy coupons (e.g. `WELCOME10` with `uses: 1412` in [test/fixtures.js#L4](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js#L4)) have no historical user breakdown in this repository. Claiming a 0% production over-redemption rate overstates what the checkout service can enforce without historical data.
- **Draft v4 Updates**:
  * Added an explicit "Known Limitation: Historical Redemptions Prior to Deployment" under Problem Statement, Risks & Mitigations, and Rollout.
  * Refined the North Star Metric: "0% over-redemption error rate among redemptions processed post-deployment, verified deterministically across automated concurrency and limit test gates (FR-05, FR-06, FR-08)". Clarified that production telemetry is uninstrumented in this domain module and owned by upstream checkout order placement services.

### 6. Adoption of Objection 6: Atomic Operability & Runbook Procedures
- **Evidence & Analysis**: Draft v3's runbook described manual read-then-write updates (`set maxUses = uses` and `set c.userUses[userId] = ...`), which under concurrency creates race conditions where concurrent `kv.update` operations get overwritten, and which fails silently for `userId === '__proto__'`.
- **Draft v4 Updates**:
  * Rewrote the Operability & Runbook section to explicitly forbid `kv.get` followed by `kv.set`.
  * Documented exact atomic code snippets using `kv.update` for emergency campaign termination, immediate expiration, and individual user limit revocation.
  * Mandated using `Object.defineProperty` within `kv.update` callbacks when writing to `userUses`, preventing prototype setter traps even on special keys.

### 7. Adoption of Objection 7: Comprehensive Reusable KV Contract Suite & External Claims
- **Evidence & Analysis**: Draft v3 only tested update serialization in `test/kv.test.js`, omitting verification of the zero-mutation abort on `undefined`, return value resolution, and exception non-blocking. Additionally, Claims 1 and 2 implied that internal tests verified external Redis/Lua behaviors.
- **Draft v4 Updates**:
  * Rewrote `test/kv.test.js` to export and execute a consumer-driven contract suite `runKvContract(name, makeKv)` covering: (a) concurrency serialization, (b) abort on `undefined` leaving existing and missing keys unchanged, (c) resolution to `fn`'s return value, and (d) exception isolation ensuring throwing callbacks do not block subsequent updates.
  * Executed `runKvContract('in-memory createKv', () => createKv())` locally and exported it for consumption by the production Redis adapter repository.
  * Reworded Unverified Claims 1 & 2 to explicitly identify the production Redis adapter and Lua script as open external dependencies rather than claiming they are verified by checks in this repository.