VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 5

**What I checked (read-only, at `bafe2c9`):**
- `npm test`: 7 tests, 7 pass, 0 fail.
- No `.github/` directory, so there is no CI.
- I ran these through `node`:
  - `100*0.015=1.5` gives a fee of 2 cents.
  - `300*0.015=4.5` gives a fee of 5 cents.
  - `450000*0.015=6750` and `105000*0.015=1575`.
  - For every basis from 1 to 2×10⁷, `roundMoney(b*0.015)` matches exact integer half-away-from-zero rounding with 0 mismatches.
- FR-5 strings are correct. The late-fee row has exactly 18 spaces before `$67.50`, the Total row has 28 spaces before `$4,567.50`, and `formatInvoice` gives a total of `$4,567.50`.
- FR-8 subject is correct: `remindersDue` returns `"Invoice inv_1: $4,567.50 is 45 days overdue"`. The fixture needs `remindersSent: 2` to produce it.
- FR-6 seconds-date case is correct: `daysPastDue({dueDate:1769817600}, NOW) = 20506`, so the invoice is marked overdue and `changed: 1`.
- All objections from v2 are resolved in the text, except one gap in v2 objection 2, which is objection 1 below.

1. **The skipped-fee counter can still go unseen, and it doesn't say which invoices were skipped (Constitution §4 "Never report simulated success when an operation was bypassed or failed silently"; Operability standard).**
   - The only signal for skipped fees is the return value of `runNightly`.
   - Nothing in this repository calls `runNightly` or logs its result. `grep` finds no entrypoint script, and `src/jobs/nightly.js:5-16` is only called from tests.
   - The claim "runs once a day at 02:00 from cron" (`README.md:23`) cannot be verified here. Treating it as false, an outside harness that ignores the return value makes the bypass silent again.
   - The runbook's `console.log` is a suggestion in the doc, not shipped code.
   - The counter also doesn't say which invoices failed, yet the runbook says "alert the data engineering team to remediate", which needs the IDs.
   - **Change:** add an optional injected reporter, `runNightly(store, now = Date.now(), report = () => {})` (S-02 §1.5 Dependency Inversion).
     - It emits one summary event `{ changed, lateFeesAssessed, lateFeesSkippedInvalidDueDate }`.
     - It adds `skippedInvalidDueDateIds: string[]` to the return value.
     - Add a test in `test/nightly.test.js` that passes a stub reporter and asserts the ID `inv_1` is reported when `dueDate: 1769817600`.
     - This adds no dependencies.

2. **The due-date check is written twice, and one acceptance criterion treats bad data as correct behaviour (Constitution §1 Single Source of Truth, §2 Guards Wrap Outcomes).**
   - FR-2 and FR-4 each write out `typeof … !== 'number' || !Number.isInteger(…) || dueDate < 1e12` separately. These are two copies of one rule that can drift apart.
   - FR-6's acceptance criterion requires a seconds-based invoice to come back with "status marked overdue" and `changed: 1`. I confirmed it would: `daysPastDue` is 20506. That turns a wrong result from invalid data into a required test outcome.
   - **Change:**
     - Define one pure predicate, `hasValidDueDate(invoice)`, in `src/invoices.js` and use it in both `lateFeeLine` and `assessLateFee`.
     - In the FR-6 invalid-date criterion, assert only `lateFeesAssessed: 0` and `lateFeesSkippedInvalidDueDate: 1` (and the skipped ID). Remove `status: 'overdue'` and `changed: 1` from the expected values.
     - Whether the overdue status and reminders should also check due-date validity is a separate follow-up and must not be locked in by this spec.

3. **The product metric uses the wrong time window (Review Contract rule 4: each metric must say how it is measured).**
   - "Paid within [dueDate + 30, dueDate + 44]" assumes the fee is charged on day 30.
   - Under R3, invoices that were already overdue at launch (e.g. `NOW - 90*DAY_MS`) get their fee at launch, not on day 30. For them the window measures nothing.
   - Ruling R2 forbids adding an assessment timestamp to the line, and the counters carry no IDs, so the real assessment date can't be recovered.
   - The DSO target "≤ 42 days" is set against a baseline marked "Unknown", from accounting data outside this repo.
   - **Change:**
     - Limit the product-metric cohort to invoices with `dueDate + 30*DAY_MS ≥ launch date`, measured from the store's `dueDate` and `paidAt` fields.
     - Either measure the DSO baseline before launch and set the target from it, or label DSO as informational and not a gate.

4. **Three non-functional requirements can't be tested as written (Review Contract rule 4).**
   - NFR-2 says the line is an "immutable line object", but nothing freezes it, and `src/store.js:7-9` hands back mutable copies via `structuredClone`. The statement is false.
   - NFR-6 says the layout guarantees "predictable tabular reading order for screen readers (NVDA, JAWS)", with no way to measure it. Also, `padEnd` doesn't truncate, so descriptions over 32 characters already break the column.
   - NFR-1 is checked only by "code review".
   - **Change:**
     - NFR-2: say "allocates one new 3-property object; input invoice deep-equals its pre-call snapshot", and test it with `assert.deepEqual` against a `structuredClone` taken before the call.
     - NFR-6: reduce it to the exact-string checks already in FR-5, or drop it.
     - NFR-1: mark it informational, or drop it.

5. **The council status line claims my objections are resolved before I've reviewed v3 (Constitution §4).**
   - The Executive Summary says "All 7 objections resolved in v3" about the Chief Engineer's review, which hadn't happened yet.
   - **Change:** report the actual round-3 verdict (this reply) and leave the Engineer's status as pending until a reply says otherwise.

**Not checked:**
- How the outside cron harness and the Postgres store behave (neither is in this repo).
- The real timestamp unit and timezone of production data.
- The contents of `.council/` other than the standards in my prompt.
- License or vulnerability scanning: there are no dependencies or lockfile to scan.
- Whether the line counts estimated in the draft hold (no code exists yet).