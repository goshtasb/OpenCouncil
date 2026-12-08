VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

**What I checked:** I'm at commit `abc83b1` on Node v26.10.0, and `npm test` passes all 7 tests. The draft's baseline description is accurate. I ran the draft's numbers in node and they hold:
- `12999*0.015` = `194.98499999999999`, which rounds to 195.
- `108000*0.015` = `1620`, and `1000000*0.015` = `15000`.
- `POST_EFFECTIVE_NOW` is `2026-12-20T02:00:00.000Z`.
- User Journey 1's `daysPastDue` is exactly 30.

Concerns 1–4 and my earlier Corrections 1–4 are resolved as written. The fixture dates in FR-3 and FR-10 give the stated skip reasons when worked through against `src/invoices.js:15-17`.

1. **The skip-reason rules contradict each other when fees are off or the store is unversioned (ISO/IEC/IEEE 29148 unambiguity; Constitution §4).**
   - FR-2 item 4 says any invoice failing the timestamp guard "MUST record `skipped.invalidTimestamp`", with no exceptions.
   - FR-10 Tier 1 and FR-8.4/FR-11.3 say *every* invoice is counted as `skipped.disabled` or `skipped.storeUnversioned` in those cases.
   - Example: an open invoice with `dueDate = 1769817600`, run with `{ lateFeesEnabled: false }`, has to land in two buckets. Conservation (exactly one bucket per invoice) means one of the two MUSTs is broken, and no test settles which. Tests 12, 18 and 19 never combine the two conditions.
   - **Change required:** add an explicit precedence rule in FR-10. Either Tier 1 wins over the invalid-timestamp bucket (and FR-2 item 4 says "when fees are enabled on a versioned store"), or invalid timestamp is its own Tier 0. Then add a case to Test 18 and Test 19 with one seconds-epoch invoice that asserts which counter goes up and that its status is unchanged.

2. **The counters are not tied to persisted outcomes when the batch aborts (Constitution §4 "never report simulated success"; NFR-6).**
   - FR-10.3 ties `changed` to successful saves. Nothing says the same for `lateFeesAssessed` or the `skipped.*` counters. Tier 3 only overrides on `VersionConflictError`.
   - Example: an implementation that increments `lateFeesAssessed` after `lateFeeLine` returns a line, but before `await store.save`, would log `lateFeesAssessed: 2, changed: 1` when save #2 throws `Error('Disk failure')`. That reports a fee that was never written.
   - FR-10.4 and Test 23 assert only `changed`, `aborted` and `error` in the abort log, so this would pass.
   - **Change required:**
     - FR-10 must state that `lateFeesAssessed` and every counter are incremented only after the invoice's save outcome is known.
     - The abort log must carry the full counter object, and conservation applies to completed runs only.
     - Test 23 must make invoice 2 fee-eligible (so the throw happens on its save) and assert the abort payload has `lateFeesAssessed: 1` and `changed: 1`.

3. **The README and the job's own docstring will describe the old job (03 Documentation §6: "Stale documentation must be updated or removed").**
   - `README.md:23-24` says the job "marks invoices overdue".
   - `src/jobs/nightly.js:4` says "Marks open invoices past their due date as overdue".
   - After this change the job also adds late fees, is controlled by `ENABLE_LATE_FEES` / `options.lateFeesEnabled`, skips disputed, pre-effective and invalid-timestamp invoices, and returns or logs telemetry. In Scope items 10 and 11 fix only `README.md:13-14` and `src/invoices.js:6`.
   - The README's "a day can see more than one run" (`README.md:23-24`) is exactly what makes the idempotency guard (FR-4) necessary. The doc should say the job is safe to re-run.
   - **Change required:** add In Scope items to update the README Jobs section and the `nightly.js:4` docstring to describe late-fee assessment, the flag, its fail-closed default, the effective date (`LATE_FEE_EFFECTIVE_AT`), and that re-runs are safe. Add both files to the S-03 §6 row in the compliance table.

Not checked:
- Production Postgres store, payment worker, cron harness, log shipping and the downstream accounting import. None exist in this checkout; they remain the draft's Unverified Claims 3–6, with their pre-deployment gates.
- `.council/` contents beyond listing the directory.
- No linter, typecheck or format tool is configured in `package.json`, so none was run.
- Line counts for the new test files can't be measured until they exist. The draft's ≤250-line plan is plausible but unverified.