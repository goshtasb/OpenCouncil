VERDICT: SHIP IT
OPEN OBJECTIONS: 0

**Objections resolved since round 6 (checked against Draft v7 and the code at commit `abc83b1`)**

1. **Former Objection 1 (tests depend on the environment): resolved.** Every acceptance criterion and test that expects a fee, a Tier 2 skip reason, or `storeUnversioned` now passes `{ lateFeesEnabled: true }`. Only Test 16 touches `process.env.ENABLE_LATE_FEES`, and it restores the value in `t.after`. I checked that the 7 existing tests still pass with the flag unset, because the overdue marking at `src/jobs/nightly.js:9-12` runs whether or not fees are on. Their fixtures use `NOW = Date.UTC(2026, 2, 15, …)` (`test/helpers.js:3`). If `ENABLE_LATE_FEES=true` leaks in, those invoices are 10 days past due, so they skip as `notDue` and the status assertions are unchanged.
2. **Former Objection 2 (new records saved with a version): resolved.** FR-8.3 now says `current = existing ? (existing.version ?? 1) : 1`, and `inv.version != null && inv.version !== current` throws. That covers new records saved with `version: 5`. Test 23 pins both the `version: 5` rejection and the `version: 1` → 2 case. Today `src/store.js:9` overwrites with no check at all, so the guard sits where the write happens.
3. **Logger safety note: resolved.** `err?.name ?? 'Error'` now appears in FR-10.4, NFR-6, the ADR and Test 21. Test 21 includes a `throw undefined` case.

**What I checked before giving SHIP IT**
- **Existing tests:** `npm test` on Node v26.10.0 passes 7 of 7.
- **Linting and formatting:** none is enforced. `.council/config.yml:8` has `lint_command: ""` and `package.json` defines only a `test` script.
- **The problem is real:** `grep -rn late src test` finds only a comment at `src/reminders.js:12`. No late-fee logic exists. `src/ledger.js:18` throws on any line kind that has no account, so adding the `late_fee` mapping to the ledger first (FR-9, Phase 1) is required.
- **The numbers in the acceptance criteria hold:**
  - Fees (computed with node, then `roundMoney`): `12999*0.015 = 194.985 → 195`, `108000*0.015 → 1620` (Ruling R1), `1000000*0.015 = 15000`, `10*0.015 = 0.15 → 0` and `-5000*0.015 = -75`, both caught as `zero_fee`.
  - Ruling R2 boundary: an invoice due `LATE_FEE_EFFECTIVE_AT - 30d` is 64 days past due at `POST_EFFECTIVE_NOW` and is charged. One due `-31d` reaches check 7 and is skipped as `pre_effective_date`.
  - The fixture due at `POST_EFFECTIVE_NOW - 35d` is 35 days past due, and 30 days after its due date falls on 2026-12-15, after the effective date.
  - In the FR-10 four-invoice fixture every invoice lands in exactly one category: 1 charged and 3 skipped, total 4, `changed: 1`.
- **Every requirement is testable:** each functional requirement maps to a named test. NFR-1 is measured by a spy on save calls and NFR-7 by `wc -l`. The tests each Chief Architect ruling demands are Test 12 (R1), Test 13 (R2) and Test 14 (R3).
- **Safe to land:** no new dependencies, no secrets, and the ledger mapping deploys before fee logic. If the production store lacks `supportsVersionedSave`, fees are skipped rather than written, and Test 17 pins that. The Postgres adapter claim at `src/store.js:3` cannot be verified from this repository. That does not block, because the code here refuses to charge fees unless the store opts in.

**Corrections for the Lead (not blocking, no objection raised)**
- **User Journey 1, step 3, is factually wrong.** It says the invoice's version goes "from 1 to 2". The 2026-11-21 run already saved the invoice when it marked it overdue, which takes it to version 2. The 2026-12-20 fee save therefore goes from 2 to 3.
- **The sunset wording contradicts FR-8.** The Rollout section says unversioned writes will be "rejected via `TypeError`" at v3.0.0, but FR-8 and the ADR use `VersionConflictError`. Pick one.
- **NFR-7 versus the test plan.** NFR-7 caps every file at 250 lines, and the test plan puts Tests 12–22 plus the 2 existing tests in `test/nightly.test.js`. That file may go over 250 lines; I cannot prove it will. Allowing the late-fee tests to be split into a second file (for example `test/nightly-latefees.test.js`) in the traceability matrix would avoid a `BLOCKED.md` stop during implementation.
- **Test 18 setup.** Its spy store must declare `supportsVersionedSave: true`. Otherwise every invoice is skipped as `storeUnversioned` and the expected `lateFeesAssessed: 1` cannot happen.

**Not checked:**
- **Outside this repository:** the production Postgres adapter, the payment worker, the database constraints on line kinds, the cron wrapper and log shipping, and the downstream accounting import. All of these are Unverified Claims 3–6; they are gated before deployment, and the in-repo code fails closed without them.
- **The race in the other direction:** an unversioned payment-worker save that lands after the nightly fee save, under last-write-wins, would drop the fee line. That is accepted behaviour during the deprecation window, and I did not reopen it.
- **Not runnable yet:** the draft's code does not exist, so line counts and runtime behaviour of the new files are untested.
- **Contents of `.council/`:** I listed `.council/standards`, which contains the same four standard files given in this round, and read `.council/config.yml`. I did not read the other `.council/` files: `CONSTITUTION.md`, `DELEGATION.md`, `personas`, `references`.