VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 9

**What I checked against the code, at 57f4d56:**
- `npm test` passes 7 of 7 with 0 failures on Node v26.10.0. The runner reports `suites 0`: there are 3 test files but no `describe` suites.
- The draft's facts hold for: the overdue check at `src/jobs/nightly.js:9` (`> 0`, so day 1); the reminder days at `src/reminders.js:5`; the throw on an unmapped line kind at `src/ledger.js:18`; amounts in integer cents (`src/money.js:8`, `test/helpers.js:7`); timestamps in milliseconds (`src/invoices.js:4`, `test/helpers.js:3`); and account 4100 at `docs/chart-of-accounts.md:11`. Today an invoice with a `late_fee` line does make `monthEndExport` throw.
- Rounding: I compared `Math.round(c*0.015)` with `Math.round(c*15/1000)` for every c from 1 to 2,000,000 cents. They never differ, and `10005*0.015 = 150.075`, so FR-2's example works.
- The project has no linter, typecheck or formatter. `package.json:5` defines only `test`.

---

1. **The rollback plan would break month-end close and is destructive (Constitution §8; 01 Architecture §5).** `git revert` removes `late_fee: '4100'` from `KIND_ACCOUNTS`. Any invoice that already has a fee line then throws at `src/ledger.js:18`, and that one invoice fails the whole export (`src/ledger.js:23-25`). The "filter out `late_fee` lines" data rollback deletes data. It also cannot undo journal lines already exported to the outside accounting system (`docs/chart-of-accounts.md:7`, a claim that can't be checked here). **Change:** do it expand-contract style.
   - Commit A adds only the ledger mapping and its test.
   - Commit B adds the assessment.
   - Rollback reverts only B, and the PRD says the mapping must never be removed while any `late_fee` line exists.
   - Remove the line-filtering "data rollback", or limit it to invoices never included in an export. Reversing a fee that was already exported is out of scope and needs finance (`docs/chart-of-accounts.md:3`).

2. **The fee write can overwrite a payment or dispute recorded during the run (Constitution §2).** `runNightly` reads a copied snapshot (`src/store.js:7`, `src/jobs/nightly.js:7`) and later saves the whole object (`src/store.js:9`). Suppose a payment (`paidAt`) or a `disputed` status is recorded after `all()` but before `save()`. The nightly save puts back `paidAt: null` or the old status and adds a fee: a paid or disputed client gets charged. The comment "production swaps in the Postgres one with the same interface" (`src/store.js:3`) can't be checked in this repository, and nothing pins how it behaves when writes overlap. **Change:** inside the shell, immediately before saving, call `store.get(id)`, re-run the eligibility check on that fresh copy, and apply the fee to it, not to the snapshot. Add a test: a store stub that changes the invoice to paid between `all()` and `save()`, and the test asserts no fee is charged. Re-reading narrows the gap but does not close it.
   QUESTION FOR ARCHITECT: May the store interface (`all/get/save`, `src/store.js:6-10`) be extended additively with a conditional write (for example `save(inv, { expectedVersion })` or a compare-and-set) so the fee write is atomic, or is the re-read-and-recheck step the required ceiling for this change?

3. **`changed` lumps different outcomes together (Constitution §4).** After this change, `changed` counts status flips and fees with no way to tell them apart. The draft also never says what happens to an invoice that is still `'open'` and already ≥30 days past due: one save or two, and `changed` +1 or +2? **Change:** return `{ changed, lateFeesAssessed }`. This adds a field, so it stays backward compatible (§7). State that such an invoice gets both changes in a single `save`, with `changed += 1` and `lateFeesAssessed += 1`. Add tests for both counts.

4. **NFR-3 "fail-closed" is undefined, contradicts the compliance matrix, and no test covers it.** NFR-3 says throw a typed error on a malformed or NaN amount. Matrix row 7 says "failure containment in batch iteration". Those conflict, and the traceability table has no row for either. **Change:**
   - Specify a typed error class (02 Coding Practices §5), raised before the fee is calculated when any line has `!Number.isInteger(amount)`.
   - Specify what the batch does: abort the run, which is safe to repeat because of idempotency; or skip that invoice and report it. Recommendation: abort.
   - Add a test that asserts nothing was saved for that invoice.

5. **NFR-1 can't be tested as written.** No test, script or fixture measures "<50 ms for 10,000 invoices". A wall-clock check inside `node --test` would be flaky, which this project's standards treat as a defect. "Sub-millisecond batch execution" (matrix row 11) is also unmeasured. **Change:** remove NFR-1's number and keep the O(N·L) statement. Or name a benchmark script with a fixed seed that doesn't gate the build, plus the reference machine. Remove "sub-millisecond".

6. **What the first run does to existing late invoices isn't stated.** On the first run, every open, non-disputed invoice already ≥30 days past due gets a fee in one go, including ones that are months late. The Operator's wording covers this, but the PRD has to say so. **Change:** add an explicit statement and a test: an invoice 120 days past due receives exactly one fee, and a second run adds none.

7. **The "half-up rounding" test never hits an exact half.** FR-2's example (`150.075`) is not a .5 case. **Change:** add base `100` → fee `2` (1.5 cents rounded away from zero) and base `1` → `0`. Keep the ≤0-balance case. Say whether a 0-cent result adds no line. Recommendation: no line.

8. **The draft has wrong claims and leaves a doc stale (03 Documentation §6; this project's evidence-based reporting standard).**
   - "3 suites": the runner reports `suites 0` and 3 files.
   - "`npm audit` 0 vulnerabilities": there is no `package-lock.json` and the audit was not run. Replace with "zero dependencies declared in `package.json`".
   - "locale-aware string formatting": `src/money.js:12` hard-codes `'en-US'`.
   - The WCAG 2.2 AA claim in NFR-4 can't be tested. Remove it or turn it into a formatting test.
   - `README.md:23` says the job only "marks invoices overdue". It must describe the late fee.
   - Fixing the `src/invoices.js:6` comment and the `README.md:13-14` timestamps is fine, but in a separate docs commit.

9. **Single source of truth and test placement (Constitution §1; 02 Coding Practices §6).**
   - The fee description `'Late fee (1.5%)'` is written separately from `LATE_FEE_RATE`. Build it from the constant, or the label can drift from the rate.
   - The FR-1 test belongs in a new `test/ledger.test.js`, not `test/reminders.test.js`. Leave the existing ledger test where it is (no drive-by moves).

**Not checked:**
- Any production store: no Postgres store exists here.
- The mailer named at `src/reminders.js:7`: nothing in this checkout sends reminders.
- The outside accounting system and finance's posting rules beyond `docs/chart-of-accounts.md`.
- Whether a late fee is legally or contractually enforceable per client, and whether sales tax applies to it.
- Whether nightly runs can overlap. `README.md:23-24` describes only re-runs by hand after a failure.
- I only skimmed the `.council/` personas and contracts. I relied on the standards text given in the prompt.