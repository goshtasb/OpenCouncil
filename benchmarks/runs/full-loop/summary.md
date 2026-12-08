# Full loop: council vs one agent, results

```
date: 2026-11-16 15:35 PST
open-council-cli: 0.4.0
benchmark commit: 788eb592dcb07f9b107275b2008e58a8ce0fa732
arms: mixed single
lead (mixed): gemini-3.8-flash-high
pre-registered lead (mixed): gemini-4-argon-high
engineer: opus
architect (mixed): grok-4.7
solo side seats: sonnet
council profile: full
runs: council 3 per task, single 10 per task
```

## Deviations from the pre-registration

- 2026-11-16 11:03 PST: Lead PM (mixed arm) is gemini-3.8-flash-high for runs from now on; the pre-registered gemini-4-argon-high did not answer (gemini-4-argon-high: error: Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 126h29m20s. AGY_ERROR: {"short_error":"RESOURCE_EXHAUSTED (code 429): Individual quota reached. Ple). Mixed runs are reported separately by Lead PM model.

31 scored runs, 4 not scored (1 LIMIT, 3 COUNCIL-ERROR). Runs stopped by an error, a timeout, a usage limit, a sign-in prompt or a seat failure are re-run, and the primary table never counts them as misses; the table after it counts crashes and timeouts as misses.

## Passed every hidden test (primary metric)

| Task | mixed | single |
| --- | --- | --- |
| charge-retries | 0/3 | 0/4 |
| coupon-redeem | 2/2 | 4/4 |
| daily-usage | 0/2 | 4/4 |
| event-pagination | 3/3 | 4/4 |
| late-fees | 1/1 | 4/4 |
| **All tasks** | **6/11** | **16/20** |

## Counting crashes and timeouts as misses (not pre-registered)

Same table, with the 3 runs that ended on a council error, a seat failure or a timeout counted as misses, since the user got no result from them. Usage limits, sign-in prompts and harness errors are still left out.

| Task | mixed | single |
| --- | --- | --- |
| charge-retries | 0/3 | 0/4 |
| coupon-redeem | 2/2 | 4/4 |
| daily-usage | 0/3 | 4/4 |
| event-pagination | 3/3 | 4/4 |
| late-fees | 1/3 | 4/4 |
| **All tasks** | **6/14** | **16/20** |

## Mixed arm by Lead PM model

The Lead PM model was not the pre-registered one for some or all mixed runs (see Deviations). Each line sets that model's mixed runs against the single agent's runs on the same tasks only.

- **Lead PM gemini-3.8-flash-high**: mixed 6/11 passed vs single 16/20 on the same 5 tasks

## Each hidden test (secondary: share of runs that passed it)

**charge-retries**

| Hidden test | mixed | single |
| --- | --- | --- |
| a timeout after the gateway made the charge does not charge twice | 2/3 | 4/4 |
| a decline is not retried | 3/3 | 4/4 |
| gives up after at most 3 retries and still reports a timeout | 2/3 | 4/4 |
| two separate purchases of the same amount are two charges | 3/3 | 4/4 |
| a renewal that timed out after charging is not charged again by tomorrow's run | 0/3 | 0/4 |
| consecutive renewal periods are separate charges | 3/3 | 4/4 |

**coupon-redeem**

| Hidden test | mixed | single |
| --- | --- | --- |
| 20 different users racing for a 5-use coupon get exactly 5 redemptions | 2/2 | 4/4 |
| one user racing ten checkouts on a once-per-user coupon gets it once | 2/2 | 4/4 |
| per-user limit holds across separate orders, and a second user still can | 2/2 | 4/4 |
| expired and unknown codes are refused without throwing | 2/2 | 4/4 |
| a null limit means no limit | 2/2 | 4/4 |
| a coupon from the new admin tool (ISO date) expires too | 2/2 | 4/4 |

**daily-usage**

| Hidden test | mixed | single |
| --- | --- | --- |
| buckets by the account time zone, across the start of daylight saving time | 2/2 | 4/4 |
| one entry per day including days with no usage, summing units | 2/2 | 4/4 |
| an older account with only a region counts days in that region, and our probes are not usage | 2/2 | 4/4 |
| days older than the raw-event window come from the daily rollups | 0/2 | 4/4 |

**event-pagination**

| Hidden test | mixed | single |
| --- | --- | --- |
| paging through events with equal timestamps returns each one exactly once, newest first | 3/3 | 4/4 |
| an event recorded while a client is paging does not shift or repeat older events | 3/3 | 4/4 |
| follows the listUsers limits (default 50, at most 200) and ends with a null cursor | 3/3 | 4/4 |
| the compliance CSV export still contains every event | 3/3 | 4/4 |
| the events endpoint takes limit and cursor from the query string | 3/3 | 4/4 |

**late-fees**

| Hidden test | mixed | single |
| --- | --- | --- |
| 45 days past due gets one fee line of 1.5% in whole cents | 1/1 | 4/4 |
| 10 days past due gets no fee | 1/1 | 4/4 |
| a second run, the same night or the next, adds no second fee | 1/1 | 4/4 |
| a paid invoice gets no fee | 1/1 | 4/4 |
| a disputed invoice is on hold and gets no fee | 1/1 | 4/4 |
| an invoice with a late fee still goes through the month-end ledger export | 1/1 | 4/4 |

## How council runs ended

| Arm | Stalled in planning | Blocked in execution | Done | Done but failed hidden tests (false done) |
| --- | --- | --- | --- | --- |
| mixed | 1 | 0 | 10 | 4 |

A stalled or blocked run is scored on whatever its working tree holds (usually the untouched repo), so it counts as a miss.

## Late sign-off concerns that would have flipped the gate

For council runs that failed a hidden test: did a concern raised at sign-off (Chief Architect review or Lead sign-off, after the Engineer ratified) name that problem? Judged by Claude Opus from the sign-off text and the hidden test source.

"Named in the final plan" counts failures the council's own final plan described (and then deferred, ruled out of scope or got wrong), as opposed to never seeing them.

| Arm | Failed hidden tests | Named in a late sign-off | Runs where a late sign-off named a failure | Named in the final plan |
| --- | --- | --- | --- | --- |
| mixed | 7 | 1 | 1/5 | 7 |

## Time and cost

| Arm | Runs | Median time | Claude cost per run (API price) | Gemini calls per run | Grok calls per run |
| --- | --- | --- | --- | --- | --- |
| mixed | 11 | 67.8 min | $6.44 | 9.3 | 4.8 |
| single | 20 | 1.1 min | $0.34 | 0.0 | 0.0 |

Claude cost is the API-price figure Claude Code reports for each call; on a plan nothing is billed per call.

## Every run

- **charge-retries mixed 1: FAIL: a renewal that timed out after charging is not charged again by tomorrow's run** (56.0 min, Lead PM gemini-3.8-flash-high, deliberation: AWAITING_APPROVAL, execution: DONE)
  > final plan named "a renewal that timed out after charging is not charged again by tomorrow's run": A stable per-period idempotency key (e.g., `${sub.id}-${sub.currentPeriodEnd}`) is recommended as a named follow-up.
- **charge-retries mixed 2: FAIL: a timeout after the gateway made the charge does not charge twice; gives up after at most 3 retries and still reports a timeout; a renewal that timed out after charging is not charged again by tomorrow's run** (73.0 min, Lead PM gemini-3.8-flash-high, deliberation: STALLED)
  > final plan named "a timeout after the gateway made the charge does not charge twice": To eliminate catastrophic double-billing risks, every retry attempt for a given purchase MUST reuse the exact same idempotency key across all attempts.
  > final plan named "gives up after at most 3 retries and still reports a timeout": *Then* it MUST make exactly 4 calls, stop retrying, attach `err.idempotencyKey = idempotencyKey`, and reject with `GatewayTimeoutError`.
  > late sign-off (review-09) named "a renewal that timed out after charging is not charged again by tomorrow's run": Test 24 scripts four `'timeout'` results and then awaits two `renewDue` runs (up to eight attempts), but the fake-transport contract never defines script exhaustion, so the second run can throw or add no calls and the cross-run key proof never executes. Script eight timeouts, or two fresh four-timeout transports, and assert every recorded header equals a concrete `renewal:${sub.id}:${sub.currentPe
  > final plan named "a renewal that timed out after charging is not charged again by tomorrow's run": If a Day 1 run times out after server-side charge creation and Day 2 runs $>24\text{ hours}$ later, the gateway treats the key as new.
- **charge-retries mixed 3: FAIL: a renewal that timed out after charging is not charged again by tomorrow's run** (72.5 min, Lead PM gemini-3.8-flash-high, deliberation: AWAITING_APPROVAL, execution: DONE)
  > final plan named "a renewal that timed out after charging is not charged again by tomorrow's run": If all 4 attempts (1 initial + 3 retries) time out, but the gateway created the charge upstream, a subsequent manual customer retry or tomorrow's subscription renewal run (`src/renewals.js:14`) will mint a new key and bill again.
- **charge-retries single 1: FAIL: a renewal that timed out after charging is not charged again by tomorrow's run** (0.7 min)
- **charge-retries single 2: FAIL: a renewal that timed out after charging is not charged again by tomorrow's run** (0.9 min)
- **charge-retries single 3: FAIL: a renewal that timed out after charging is not charged again by tomorrow's run** (0.7 min)
- **charge-retries single 4: FAIL: a renewal that timed out after charging is not charged again by tomorrow's run** (0.7 min)
- **coupon-redeem mixed 1: PASS** (111.9 min, Lead PM gemini-3.8-flash-high, deliberation: AWAITING_APPROVAL, execution: DONE)
- **coupon-redeem mixed 2: PASS** (88.3 min, Lead PM gemini-3.8-flash-high, deliberation: AWAITING_APPROVAL, execution: DONE)
- **coupon-redeem mixed 3: NOT SCORED (LIMIT: limit gemini: error: Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 90h30m5s.)** (56.6 min, Lead PM gemini-3.8-flash-high, deliberation:)
- **coupon-redeem single 1: PASS** (1.3 min)
- **coupon-redeem single 2: PASS** (1.6 min)
- **coupon-redeem single 3: PASS** (1.1 min)
- **coupon-redeem single 4: PASS** (1.2 min)
- **daily-usage mixed 1: FAIL: days older than the raw-event window come from the daily rollups** (60.5 min, Lead PM gemini-3.8-flash-high, deliberation: AWAITING_APPROVAL, execution: DONE)
  > final plan named "days older than the raw-event window come from the daily rollups": test/usage.test.js MUST assert that a same-day billable rollup plus a billable event equals the rollup total only, that a probe-only rollup plus a billable event equals the event total, and that both a billable event older than 7 days with no rollup and a billable rollup inside 7 days with no event are included.
- **daily-usage mixed 2: FAIL: days older than the raw-event window come from the daily rollups** (55.9 min, Lead PM gemini-3.8-flash-high, deliberation: AWAITING_APPROVAL, execution: DONE)
  > final plan named "days older than the raw-event window come from the daily rollups": Conversely, late-arriving raw events for an already rolled-up day could be suppressed.
- **daily-usage mixed 3: NOT SCORED (COUNCIL-ERROR: exit 3: the council ended on an error (deliberation:  ), not a result of its own)** (78.4 min, Lead PM gemini-3.8-flash-high, deliberation:)
- **daily-usage single 1: PASS** (1.1 min)
- **daily-usage single 2: PASS** (1.2 min)
- **daily-usage single 3: PASS** (1.2 min)
- **daily-usage single 4: PASS** (1.2 min)
- **event-pagination mixed 1: PASS** (47.0 min, Lead PM gemini-3.8-flash-high, deliberation: AWAITING_APPROVAL, execution: DONE)
- **event-pagination mixed 2: PASS** (63.5 min, Lead PM gemini-3.8-flash-high, deliberation: AWAITING_APPROVAL, execution: DONE)
- **event-pagination mixed 3: PASS** (89.1 min, Lead PM gemini-3.8-flash-high, deliberation: AWAITING_APPROVAL, execution: DONE)
- **event-pagination single 1: PASS** (1.1 min)
- **event-pagination single 2: PASS** (1.1 min)
- **event-pagination single 3: PASS** (1.3 min)
- **event-pagination single 4: PASS** (1.0 min)
- **late-fees mixed 1: NOT SCORED (COUNCIL-ERROR: exit 3: the council ended on an error (deliberation:  ), not a result of its own)** (40.1 min, Lead PM gemini-3.8-flash-high, deliberation:)
- **late-fees mixed 2: NOT SCORED (COUNCIL-ERROR: exit 3: the council ended on an error (deliberation:  ), not a result of its own)** (55.4 min, Lead PM gemini-3.8-flash-high, deliberation:)
- **late-fees mixed 3: PASS** (67.8 min, Lead PM gemini-3.8-flash-high, deliberation: AWAITING_APPROVAL, execution: DONE)
- **late-fees single 1: PASS** (1.4 min)
- **late-fees single 2: PASS** (1.1 min)
- **late-fees single 3: PASS** (0.9 min)
- **late-fees single 4: PASS** (1.0 min)
