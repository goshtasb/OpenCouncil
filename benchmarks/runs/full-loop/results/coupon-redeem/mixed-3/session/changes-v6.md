# Response to Objections

### Objection 1 (Commit 1 KV Stubs & Counting Wrapper) — Adopted
- **Resolution**: In accordance with Chief Architect Ruling 1, Constitution §5 (Fixed Means Tested), and Constitution §8 (independent commit verifiability), the test helper module `test/kvStubs.js` (containing `createCountingKv` and `createRetryingKv`) has been moved from Commit 2 into Commit 1.
- **Draft Updates**:
  - Updated the Scope, Rollout, and ADR sections to deliver `test/kvStubs.js` in Commit 1.
  - Enabled Commit 1 to run its own clock-validation reproduction and regression suite independently, asserting 0 `kv.get` and 0 `kv.update` calls under `npm test` without depending on Commit 2 assets.

### Objection 2 (ADR Numbering & Immutable Rollback Protocol) — Adopted
- **Resolution**: In accordance with Chief Architect Ruling 2 and 03 Documentation §4 (sequential numbering, immutable accepted records, superseding records for changes), the ADRs have been renumbered into strict commit landing order:
  - Commit 1 lands `ADR-001-shared-expiry-helper.md` and `ADR-002-staged-delivery.md`.
  - Commit 2 lands `ADR-003-coupon-counters-on-document.md`.
- **Draft Updates**:
  - Renumbered all ADR references across the Product Brief, Executable PRD, Traceability Matrix, and Executive Summary.
  - Updated the Staged Rollback Plan: a rollback reverts only Commit 2's `src/` and `test/` changes, retains `ADR-003-coupon-counters-on-document.md` in `docs/adrs/`, and adds a new record (`ADR-004`) with status "Supersedes ADR-003" detailing the deprecation. `git revert` is prohibited from deleting accepted ADR files.
  - Updated FR-011 and S-03 §4 compliance sections to reflect the renumbered ADR sequence and rollback immutability.

### Objection 3 (North Star Metric Scope & In-Repo Measurement) — Adopted
- **Resolution**: In accordance with Chief Architect Ruling 3 and Constitution §4 (Verifiable Telemetry), the North Star metric is now measured strictly within this repository via the NFR-002 20-way concurrency race suite and `kv.get` read-backs.
- **Draft Updates**:
  - Removed all claims from the North Star metric that cite an in-repo verification via scanning production keys.
  - Labeled the post-deployment Redis scan in the Operational Runbook as an out-of-repo Operator procedure outside this codebase, explicitly stating that it is not delivered by this task and carries no verification or measurement claim in this repository.

### Objection 4 (Constitution §5 Reproduction Failure Recording) — Adopted
- **Resolution**: In accordance with Chief Architect Ruling 4 and Constitution §5 (Fixed Means Tested), the compliance documentation now explicitly mandates that the reproduction tests (Repro 1 for missing export, Repro 2 for cart preview ISO expiration, and Repro 3 for non-finite caller clock) demonstrably fail against unmodified `src/coupons.js` at baseline commit `6ab10ffaa5d0105e0e57d0110e666b5fc43fc0fd`.
- **Draft Updates**:
  - Updated the Constitution §5 compliance statement, Test Plan, and Traceability Matrix to mandate that the executor run Repro 1, 2, and 3 against unmodified `src/coupons.js` before writing the fix, retain the failing red run in the execution log, and prove they pass cleanly after the fix.