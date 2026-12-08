VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 9

**What I checked (verified):** The baseline is commit `c348caf`. `npm test` passes 3 of 3 tests in 48 ms. Every line count and `file:line` reference in the draft's Verified Baseline matches the checkout. `package.json:1-6` has no dependencies. I also ran a script in this checkout that builds the day list the naive way (`now - i*DAY_MS` passed through `localDay`) and printed the days it returns for 3 values of `now`:
- `now=2026-11-03T12:00Z`, NY, 5 days → `['2026-10-30','2026-10-31','2026-11-01','2026-11-02','2026-11-03']`. These are all distinct. The naive method passes the draft's Test 4.
- `now=2026-11-02T04:30Z` (23:30 EST on Nov 1), 3 days → `['2026-10-31','2026-11-01','2026-11-01']`. Nov 1 appears twice.
- `now=2026-03-09T04:30Z` (00:30 EDT), 3 days → `['2026-03-06','2026-03-07','2026-03-09']`. Mar 8 is missing.

---

1. **Adding the two storage tiers together relies on a claim this repo cannot prove (it could double-count or drop data).**
   - The draft's "Storage Tier Disjointness" rests on the comment at `src/store.js:4-5`: *"The nightly rollup job then folds each account's events into one rollup per day … and deletes the raw events."* `src/jobs/rollup.js:6-7` says the same: *"Production runs this nightly and then deletes the folded events."*
   - Neither the deletion nor its atomicity is in this checkout. `rollupEvents` (`src/jobs/rollup.js:9-20`) is pure and deletes nothing. The in-memory store (`src/store.js:13-26`) enforces no retention. I treat the claim as false.
   - If the job crashes between writing rollups and deleting events, or is re-run, `units` for that day are counted twice.
   - Retention is a rolling 7×24 h, while rollups are per local day. So one local day can be partly in rollups and partly in raw events. The draft's Test 3 uses cleanly separated days (rollups for 1–5, raw for 6–8). It never tests a day split across both tiers.
   - The draft's "Unverified Claims" §1 says Test 3 "verifies" the claim. It cannot: that test seeds both tiers by hand.
   - **Required:** add a rule to the design that rules out double counting by construction. One option: rollups are authoritative only for days that lie entirely before the oldest raw event the query returns; raw events cover the rest. Other options need a store-level guarantee pinned by a test. Add tests for (a) one day split across both tiers and (b) the same event present in both tiers, with the expected outcome stated. → See the QUESTION FOR ARCHITECT at the end.

2. **Excluding only `synthetic_probe` creates a second definition of usage, which breaks the draft's own reconciliation metric.**
   - Billing uses an allowlist: `BILLABLE_METRICS` (`src/billing.js:7`), exported at `src/billing.js:30`. FR-6.1 uses a denylist (`metric === 'synthetic_probe'`). That is a second definition (Constitution §1, Single Source of Truth).
   - Any new or unknown metric would show on the chart but not be billed. That breaks the North Star "100% reconciliation between the sum of `dailyUsage` units and billable event units".
   - **Required:** filter with `BILLABLE_METRICS` imported from `./billing` (its public export), in both tiers. Add a test with an unknown metric such as `debug_ping` that must be excluded.
   - The PRD should also state explicitly that it sums `units` across different metrics (for example `storage_gb` plus `api_calls`). This follows `src/billing.js:11`.

3. **FR-5.2 is not testable as written because `from` and `to` are never defined.**
   - Working out local midnight in an IANA zone with no library is the hard part, and the draft leaves it out. Note that `to` is exclusive (`src/store.js:18`).
   - **Required:** pick one and specify it.
     - (a) Call `usageEvents(accountId, {})` (no bounds) and rely on FR-6.3's day-membership filter.
     - (b) Use a deliberately wide bound, e.g. `from = Date.UTC(fromDay) - 14h`, `to = Date.UTC(today) + 1 day + 14h`, and keep the filter as the real guard.
   - Either way, add a test with events just outside both ends of the window in a non-UTC zone (for example `Asia/Kolkata`, UTC+5:30) to show the edges are excluded.

4. **Test 4 (DST) passes against the buggy implementation, so it does not satisfy "Fixed Means Tested" (Constitution §5).**
   - The draft's own `now` (`2026-11-03T12:00Z`) gives 5 distinct days with naive subtraction (see the evidence above).
   - **Required:**
     - Fall-back case: `now = Date.UTC(2026,10,2,4,30)`, 3 days, expect `['2026-10-31','2026-11-01','2026-11-02']`.
     - Spring-forward case: `now = Date.UTC(2026,2,9,4,30)`, 3 days, expect `['2026-03-07','2026-03-08','2026-03-09']`.
     - Both must be shown to fail against naive subtraction.
   - Also, FR-4.4 should state that the decremented UTC dates are formatted with `localDay(ts, 'UTC')`. Formatting them in the account's zone would shift the day.

5. **The unknown-account behaviour (FR-3.3) hides an error instead of failing safely (Constitution §2 and §4).**
   - Returning a zero-filled UTC series for an `accountId` that `getAccount` cannot find (`src/store.js:15` returns `null`) shows a believable "no usage" chart. That reports success that never happened.
   - **Required:** reject with a typed error, for example `AccountNotFoundError` (S-02 §5, "use typed error objects"). Alternatively, give a written reason why an empty chart is correct for a non-existent tenant. Update Test 7 to match.
   - Separately, FR-2.2 says `null` means use the default, but the signature `now = Date.now()` only replaces `undefined`. Either use `now ?? Date.now()` or drop `null` from FR-2.2.

6. **`days` has no upper bound, and bad input fails silently.**
   - FR-2 accepts any positive integer. `days = 1e9` would build a billion-entry `Map`, so one request can exhaust memory. NFR-1 only budgets for `days ≤ 30`.
   - FR-2.1 resolves `[]` for `days = 'abc'`, which hides caller bugs (S-02 §5).
   - **Required:** set a maximum (for example 366, as a named constant such as `MAX_DAILY_USAGE_DAYS`). Reject anything that is not an integer or is outside `1..MAX` with a `RangeError`, or keep `[]` with a stated reason. Test both bounds.

7. **The promised telemetry needs a dependency the plan says it does not add (Constitution §4; Supply Chain Hygiene).**
   - "OpenTelemetry trace span `usage.daily_usage`" contradicts "New Dependencies: Zero" (`package.json` has no dependencies). Nothing in the repo provides a tracer to inject.
   - The 99.99% availability and p99 < 50 ms SLOs have no measurement source in this service.
   - **Required:** either name the dependency or tracer interface and add a test that asserts the span's attributes, or remove the span and SLO claims from this PRD.

8. **Several NFRs have no way to measure them.**
   - NFR-1 sets p95 < 15 ms, p99 < 25 ms and ≤ 100 KB memory. The traceability matrix "measures" this by total suite time (< 100 ms), which is not a percentile and says nothing about memory.
   - NFR-3 lists a "multi-tenant isolation test" that does not appear in the Test Plan. "Prevent prototype pollution" has no test.
   - NFR-4 cites WCAG 2.2 AA, which does not apply to a backend function.
   - **Required:**
     - Name a deterministic benchmark (for example a fixed seeded dataset of 10,000 events and N runs, reporting p95 from `performance.now()`), or downgrade NFR-1 to the stated O(D+R+E) bound.
     - Add an isolation test where another account (`a2`) has usage on the same days and must be excluded. Note that the existing `test/usage.test.js:10` already uses an `a2` fixture.
     - Drop the WCAG and prototype-pollution items or make them testable.

9. **The test plan leaves out the inputs that decide the results, and ADR-001 does not exist as a file.**
   - Tests 2, 3, 5, 6 and 7 give no `now`. For example, Test 5's event at `2026-01-05T02:00Z` only lands in the window for some values of `now`.
   - Tests 1 and 3 say `units: ...` instead of giving exact expected values.
   - S-03 §4 says ADRs live in `/docs/adrs/`. The draft says ADR-001 is "formally documented", but it exists only inside the PRD.
   - **Required:** give an exact `now` and exact expected arrays for every test. Add `docs/adrs/ADR-001-daily-usage.md` to the file list, or stop claiming that §4 is met.

QUESTION FOR ARCHITECT: The production store's rollup/delete atomicity is not in this repository (`src/store.js:4-5`, `src/jobs/rollup.js:6-7` are comments only). When a local day has data in both `usageRollups` and `usageEvents`, which tier is authoritative? Or may `dailyUsage` assume the tiers never overlap at the event level, and if so, which test or source in this repo is to pin that guarantee?

Not checked:
- The production store implementation and the production scheduling and deletion of the rollup job. These are not in this checkout.
- Any dashboard or frontend consumer, or any feature-flag system (`dashboard.daily_usage_chart`).
- Lint and typecheck: `.council/config.yml` sets `lint_command: ""` and no linter is configured, so nothing could be run.
- How the Node version behaves on Intl/ICU time zones beyond the 3 DST probes above. I did not check the Node version pin; there is no `engines` field in `package.json`.
- The `.council/references/*` and `DELEGATION.md` contracts, beyond the instructions given in this round.