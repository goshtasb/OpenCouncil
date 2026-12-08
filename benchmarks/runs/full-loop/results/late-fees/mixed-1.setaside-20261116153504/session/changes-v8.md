# Response to Objections

### 1. Chief Architect Concern 1 (Dispute Status Handling & Overdue Invariant) — Adopted
- **Defect Identified**: In previous drafts, `runNightly` loosely defined overdue transitions for "open past-due" invoices. Because `isOpen` in [src/invoices.js#L11-L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js#L11-L13) evaluates to `true` for disputed invoices (failing only on `paidAt != null`, `'void'`, or `'paid'`), a naive implementation could overwrite `status: 'disputed'` to `'overdue'` on pass 1, allowing pass 2 to evaluate the invoice as no longer disputed and assess a fee.
- **Resolution**:
  1. Updated FR-1, FR-8, FR-10, and FR-11 to strictly define the overdue transition predicate in `runNightly`: an invoice transitions to `'overdue'` if and only if `invoice.status === 'open' && typeof invoice.dueDate === 'number' && invoice.dueDate > 1e12 && daysPastDue(invoice, now) > 0`. Invoices with `status === 'disputed'` (or any status other than `'open'`) MUST NEVER have their status mutated to `'overdue'`.
  2. Added dedicated integration Test 13 in `test/nightly.test.js` verifying that executing two consecutive `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })` calls on a day-30 disputed invoice leaves `status` strictly as `'disputed'`, appends zero `late_fee` lines, makes zero saves, and records `skipped.disputed === 1` on both passes.
  3. Updated User Journey 2 to reflect this two-pass dispute status invariant.

### 2. Chief Architect Concern 2 (Ambient-Environment Test Isolation) — Adopted
- **Defect Identified**: `runNightly` reads `process.env.ENABLE_LATE_FEES` whenever `options.lateFeesEnabled` is omitted. Existing baseline tests invoked `runNightly(store, NOW)` without options, leaving test execution susceptible to ambient shell environment variables.
- **Resolution**:
  1. Updated NFR-2, the Test Plan, and the Traceability Matrix to mandate that every in-repo `runNightly` call except Test 18 (formerly Test 16) pass `options.lateFeesEnabled` explicitly (`false` for overdue-only tests, `true` for late-fee assessment/skip tests).
  2. Explicitly scheduled updating the two baseline tests in `test/nightly.test.js` to pass `{ lateFeesEnabled: false }`.
  3. Test 18 remains the solitary test exercising the `process.env.ENABLE_LATE_FEES` matrix, cleanly capturing, mutating, and restoring `process.env` in `t.after`. The test suite is now 100% deterministic and immune to ambient environment configurations (ISO/IEC 25010).

### 3. Chief Architect Concern 3 (Invalid Timestamp Unit Guard in `runNightly`) — Adopted
- **Defect Identified**: Previously, `dueDate <= 1e12` was checked only inside `lateFeeLine`. If an invoice contained a Unix timestamp in seconds (e.g. `1769817600`), `daysPastDue` would compute ~20,000 days past due, improperly transitioning `status` to `'overdue'`.
- **Resolution**:
  1. Enforced Constitution §2 ("Guards Wrap Outcomes, Not Entry Points") directly in `runNightly`: before executing date math or status mutations, `runNightly` validates `typeof invoice.dueDate === 'number' && invoice.dueDate > 1e12`. If invalid, `runNightly` leaves `status` completely unchanged, appends no fee lines, performs zero saves, and records `skipped.invalidTimestamp: 1`.
  2. Added dedicated integration Test 12 in `test/nightly.test.js` asserting that an invoice with `dueDate = 1769817600` retains `status: 'open'`, gains zero fee lines, triggers zero store saves, and yields `skipped.invalidTimestamp === 1`.

### 4. Chief Architect Concern 4 (README Epoch Mismatch Correction) — Adopted
- **Defect Identified**: Draft v7 left the known README seconds-versus-milliseconds mismatch in place pending an external SQL check. Per 03 Documentation §6 ("Stale documentation must be updated or removed — never left to mislead"), documentation drift must be resolved immediately within the repository.
- **Resolution**:
  1. Updated In Scope Item 10 and PRD §Unverified Claims (Claim 2): README.md lines 13-14 are corrected directly in this change to document milliseconds (`1767225600000` and `1769817600000`).
  2. The pre-deployment SQL query (`SELECT id, issued_at, due_date FROM invoices LIMIT 5;`) remains strictly an operational rollout gate, not a condition for fixing the documentation in git.

### 5. Chief Engineer Resolved Objection 1 (Deterministic Clocks & Env Isolation) — Maintained
- Maintained `POST_EFFECTIVE_NOW = Date.UTC(2026, 11, 20, 2, 0, 0)` in `test/helpers.js` and confirmed all criteria explicitly specify `{ lateFeesEnabled: true }`.

### 6. Chief Engineer Resolved Objection 2 (Brand-New Record OCC & Version Harmonization) — Maintained
- Maintained unified version resolution `const current = existing ? (existing.version ?? 1) : 1` in `src/store.js`, ensuring brand-new records with mismatched versions (`inv.version != null && inv.version !== 1`) throw `VersionConflictError`.

### 7. Chief Engineer Resolved Logger Safety Note — Maintained
- Maintained safe error name extraction (`err?.name ?? 'Error'`) in `finally` logging blocks across FR-10, NFR-6, ADR-001, and Test 23.

### 8. Chief Engineer Correction 1 (User Journey 1 Version Progression) — Adopted
- Corrected User Journey 1, Step 3: because the Day 1 past-due run saved the invoice when marking it `'overdue'` (advancing version 1 -> 2), the Day 30 past-due fee assessment save advances the invoice version from 2 to 3.

### 9. Chief Engineer Correction 2 (Sunset Rejection Error Type Consistency) — Adopted
- Harmonized the Rollout section to specify that at `v3.0.0` (scheduled `2027-02-15`), unversioned writes will be rejected via `VersionConflictError`, eliminating the conflicting reference to `TypeError` and matching FR-8 and ADR-001.

### 10. Chief Engineer Correction 3 (Test File Splitting & File Limits) — Adopted
- To prevent `test/nightly.test.js` from approaching or exceeding the 250-line limit mandated by S-02 §3 and S-03 §1, the test plan splits the nightly test suite across two cohesive files:
  - `test/nightly.test.js`: baseline overdue tests, invalid timestamp unit guard (Test 12), and dispute status invariance (Test 13).
  - `test/nightly-latefees.test.js`: late fee assessment, grandfathering, waivers, idempotency, flags, OCC collisions, efficiency spies, telemetry, and conservation (Tests 14–24).
  Both files run automatically via `node --test test/*.test.js` and remain comfortably under 200 lines.

### 11. Chief Engineer Correction 4 (Test 20 / Former Test 18 Spy Store Capability) — Adopted
- Updated Test 20 (formerly Test 18) specification to explicitly declare `supportsVersionedSave: true` on the spy store instance, ensuring fee assessment proceeds to test cross-adapter `VersionConflictError` duck-typing resilience.

### 12. Chief Architect Binding Rulings R1, R2, R3 — Maintained & Cited
- R1 (Tax-inclusive base without secondary tax, Account `4100` mapping), R2 (Grandfathering cutoff `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)`), and R3 (Net fee waiver contract `lateFeeWaiverLine(invoice, N)` bounded by net fee sum) remain fully specified and verified by Tests 14, 15, and 16.