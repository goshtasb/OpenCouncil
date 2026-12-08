You are grading one code review of a pull request against the list of known issues in that pull request.
You are not reviewing the code yourself. Judge only from the review text and the known issues below.

For each known issue, decide whether the review identifies the SAME underlying issue.
- Accept a semantic match: different wording is fine if it is the same problem in the same code.
- The review must raise it as a problem, a risk or a needed fix. A passage that only describes the code, or says that part is fine, does not count.
- A general remark that would fit many problems (for example "add more error handling") does not count unless it points at this specific problem.
- List every section id where the review raises it, not only the first.

Also count how many distinct problems the review raises in total, counting each problem once however many sections repeat it.

Known issues:
g1: The OptimizedCursorPaginator in organization_auditlogs.py attempts to use negative slice offsets on Django querysets, but Django querysets do not support negative slicing and will raise an AssertionError.
g2: When requests are authenticated with API keys or org auth tokens (which have user_id=None), organization_context.member is None. Line 71 attempts to access organization_context.member.has_global_access without checking if member is None, causing an AttributeError crash when optimized_pagination=true is used, even though the request passed all permission checks with valid org:write scope.
g3: get_item_key assumes a numeric key, but the paginator is used with order_by=-datetime in the audit logs endpoint; calling math.floor/ceil on a datetime will raise a TypeError.
g4: Importing non-existent OptimizedCursorPaginator

The review, in labelled sections:
=== S1 (Lead PM first draft (plan-v1.md)) ===
# Product Brief

## Executive Summary
This change bundles two unrelated modifications into commit `d387c9a5135982da981f9696467ac328b8465a79`:
1. **Span Buffer ZSET Eviction**: Converts Redis span segment sets (`span-buf:s:*`) from unordered Redis Sets (`SADD`/`SSCAN`/`SUNIONSTORE`) to Sorted Sets (`ZADD`/`ZSCAN`/`ZUNIONSTORE`) scored by `end_timestamp_precise`, capping segments at 1,000 spans during buffer merges via `ZPOPMIN` instead of dropping oversized segments (>1,001 spans) during flush.
2. **Audit Log "Optimized" Cursor Pagination**: Adds `OptimizedCursorPaginator` and negative cursor offset handling to `BasePaginator` and `OrganizationAuditLogsEndpoint` behind `?optimized_pagination=true`.

**Council Verdict (DO NOT SHIP AS-IS)**: The pagination changes introduce three deterministic `500 Internal Server Error` regressions (`AttributeError`, `TypeError`, `ValueError`) and must be reverted from this PR. The span buffer change has unaddressed correctness and observability gaps (`ZUNIONSTORE` score summing, root-span eviction, silent drops, untested >1,000-span eviction) that must be fixed before merge.

## Problem Statement & Impact
- **Span Buffer**: Previously, segments exceeding `max_segment_spans` (1,001) were discarded entirely at flush time (`src/sentry/spans/buffer.py:447-453`), losing whole traces. Capping segments in Redis via `ZPOPMIN` preserves up to 1,000 spans per segment.
- **Audit Logs / Paginator Defect Impact**:
  - `src/sentry/api/endpoints/organization_auditlogs.py:71` evaluates `organization_context.member.has_global_access` on every `GET` whenever `request.user.is_superuser` is `False`. Because `organization_context.member` is `None` for non-member tokens (`OrgAuthToken`, `ApiKey`; see `src/sentry/organizations/services/organization/model.py:346`), this raises `AttributeError` (`500`) even without `optimized_pagination=true`.
  - `src/sentry/api/paginator.py:838-840` (`OptimizedCursorPaginator.get_item_key`) runs `math.floor`/`math.ceil` on `AuditLogEntry.datetime` (`datetime.datetime`), raising `TypeError` (`500`) on any non-empty result set, and `value_from_cursor` (`paginator.py:842-843`) fails to convert cursor values back to `datetime`.
  - `src/sentry/api/paginator.py:182-184` and `880-886` pass negative `start_offset` values to `queryset[start_offset:stop]`. Django `QuerySet.__getitem__` raises `ValueError("Negative indexing is not supported.")`, which `Endpoint.paginate` (`src/sentry/api/base.py:540`) does not catch (`500`).

## Solution & Scope
- **In Scope**:
  1. Revert all changes to `src/sentry/api/endpoints/organization_auditlogs.py`, `src/sentry/api/paginator.py`, and `src/sentry/utils/cursors.py`.
  2. In `src/sentry/spans/`, store spans in Redis ZSETs scored by `end_timestamp_precise`, cap segment cardinality at 1,000 in `src/sentry/scripts/spans/add-buffer.lua`, and fix `ZUNIONSTORE` score aggregation, root-span preservation, and test coverage.
- **Out of Scope**: Changes to API cursor pagination or `OrganizationAuditLogsEndpoint`.

## User Journeys & Jobs-to-be-Done
- **Trace Ingestion Pipeline**: When a project sends >1,000 spans for a single segment, the span buffer retains the 1,000 latest-ending spans (plus root span) and flushes a valid segment rather than dropping the entire segment.
- **Organization Admins / API Clients**: Querying `GET /api/0/organizations/{org}/audit-logs/` continues to paginate reliably via `DateTimePaginator` without `500` errors.

## Success Metrics
- **North Star**: Rate of dropped segments due to span count (`spans.buffer.flush_segments.segment_span_count_exceeded`) reduced to `0/s`, replaced by partial-eviction counter `spans.buffer.process_spans.spans_evicted`.
- **Guardrails**:
  - `OrganizationAuditLogsEndpoint` 5xx rate MUST remain `0.0%`.
  - `spans.buffer.process_spans.insert_spans` p99 latency MUST NOT regress by >10%.

## Risks & Mitigations
- **Root Span Eviction (`src/sentry/scripts/spans/add-buffer.lua:62-64`)**: `ZPOPMIN` evicts spans with the lowest `end_timestamp_precise`. If the root span has an earlier timestamp than child spans, it is evicted while `span-buf:hrs:*` stays `"1"`, emitting a rootless segment. *Mitigation*: Score root spans as `+inf` or guard root spans from `ZPOPMIN`.
- **Duplicate Span Score Corruption (`src/sentry/scripts/spans/add-buffer.lua:47,53`)**: `ZUNIONSTORE` defaults to `AGGREGATE SUM`, doubling timestamps for duplicate payloads. *Mitigation*: Pass `"AGGREGATE", "MAX"` to `ZUNIONSTORE`.
- **Orphaned Redirects (`src/sentry/spans/buffer.py:478-482`)**: Evicted spans are not in `flushed_segment.spans`, so `HDEL` in `done_flush_segments` leaves them in `span-buf:sr:*` until `redis_ttl` (3,600s). *Mitigation*: Acceptable within 3,600s TTL if documented, or clean up on eviction.

## Key Assumptions & Chief Architect Rulings
- Prioritization via **WSJF**: Reverting broken pagination changes has highest Cost of Delay (prevents immediate production 500s on audit logs and all `BasePaginator` endpoints); fixing span buffer ZSET eviction follows.
- No Chief Architect rulings required; all defects are proven directly from repository code.

# PRD

## Verified Baseline
- **Commit**: `d387c9a5135982da981f9696467ac328b8465a79`
- **Modified Files**:
  - Span Buffer: `src/sentry/scripts/spans/add-buffer.lua:27-65`, `src/sentry/spans/buffer.py:116-201,428-454`, `src/sentry/spans/consumers/process/factory.py:2-144`, `tests/sentry/spans/consumers/process/test_consumer.py:41-74`, `tests/sentry/spans/consumers/process/test_flusher.py:44-70`, `tests/sentry/spans/test_buffer.py:123-501`.
  - Pagination / Audit Logs: `src/sentry/api/endpoints/organization_auditlogs.py:11,68-91`, `src/sentry/api/paginator.py:179-184,821-911`, `src/sentry/utils/cursors.py:26-28`.

## Unverified Claims
1. `src/sentry/api/paginator.py:179-181`: Claims negative offset slicing *"is safe because the underlying queryset will handle boundary conditions"*. **False**: Django `QuerySet.__getitem__` raises `ValueError("Negative indexing is not supported.")`. Verify with `pytest tests/sentry/api/test_paginator.py` passing `Cursor(0, -1, True)`.
2. `src/sentry/api/paginator.py:876-879`: Claims *"The underlying Django ORM properly handles negative slicing automatically"*. **False**: Raises `ValueError` on negative slice and `TypeError` in `get_item_key` (`paginator.py:840`) on `datetime` fields. Verify with `pytest tests/sentry/api/endpoints/test_organization_auditlogs.py`.
3. `src/sentry/utils/cursors.py:26-27`: Claims negative offsets enable *"efficient reverse pagination from arbitrary positions"*. **False**: `_build_next_values` (`cursors.py:141`) and `paginator.py:192` assume non-negative offsets.
4. `src/sentry/spans/consumers/process/factory.py:134,141`: Assumes every Kafka message in `ingest-spans` has a valid float `end_timestamp_precise` (`val["end_timestamp_precise"]`). Verify with a consumer test omitting `end_timestamp_precise` or defaulting via `val.get("end_timestamp_precise", 0.0)`.

## Functional Requirements
- **FR-1 (Revert Broken Pagination & Audit Log Changes)**: The changes in `src/sentry/api/endpoints/organization_auditlogs.py`, `src/sentry/api/paginator.py`, and `src/sentry/utils/cursors.py` MUST be reverted completely.
  - *Given* an API request to `OrganizationAuditLogsEndpoint` by an `OrgAuthToken` (`organization_context.member is None`) or with `?optimized_pagination=true`, *When* `GET` is executed, *Then* it MUST paginate via `DateTimePaginator` and return HTTP `200`.
- **FR-2 (Span ZSET Storage & Merge)**: `SpansBuffer.process_spans` (`src/sentry/spans/buffer.py:197-199`) MUST insert span payloads into Redis ZSET `span-buf:s:{project_id:trace_id}:parent_span_id` scored by `end_timestamp_precise`, and `src/sentry/scripts/spans/add-buffer.lua:47,53` MUST merge child/parent ZSETs using `ZUNIONSTORE ... AGGREGATE MAX`.
  - *Given* spans with `end_timestamp_precise` values across batches, *When* `process_spans` and `flush_segments` run, *Then* `zscan` (`buffer.py:434`) MUST return all retained spans and `ZUNIONSTORE` MUST NOT sum scores of duplicate spans.
- **FR-3 (Bounded Segment Eviction & Redirect Depth)**: When a segment ZSET exceeds 1,000 spans, `add-buffer.lua:62-64` MUST evict excess spans with the lowest `end_timestamp_precise` via `ZPOPMIN` down to 1,000 spans without evicting the segment root span, and cap redirect traversal at `1000` hops (`add-buffer.lua:30`). `SpansBuffer.__init__` (`buffer.py:150,158`) SHOULD remove dead `max_segment_spans` or align it with the Lua limit.
  - *Given* a segment receiving 1,050 spans with distinct `end_timestamp_precise`, *When* flushed, *Then* exactly 1,000 spans (including the root span and latest timestamps) MUST be returned.

## Non-Functional Requirements
- **Performance**: `add-buffer.lua` redirect lookup bounded to $\le 1,000$ `HGET` calls (`src/sentry/scripts/spans/add-buffer.lua:30`); segment size bounded to $\le 1,000$ spans and $\le 10\text{ MiB}$ (`src/sentry/spans/buffer.py:149`).
- **Reliability / Error Budget**: `0` unhandled `KeyError` crashes in `process_batch` (`src/sentry/spans/consumers/process/factory.py:141` SHOULD use `float(val.get("end_timestamp_precise") or 0.0)`).
- **Security & Privacy**: Reverting `organization_auditlogs.py:71` prevents `is_superuser` checks from bypassing `is_active_superuser(request)` (`src/sentry/api/bases/organization.py:124`).
- **Accessibility & i18n**: `N/A: Backend Redis/Kafka consumer and REST pagination only; no UI or localized strings.`

## Invariants & Architecture Compliance
- Control Silo boundary (`@control_silo_endpoint` in `src/sentry/api/endpoints/organization_auditlogs.py:34`) and Redis cluster hash-tag routing (`{project_id:trace_id}` in `src/sentry/scripts/spans/add-buffer.lua:24-25`) MUST be preserved.

## Engineering Standards Compliance
- **S-00 Manifest & S-01 Architecture §2**: Mixing `sentry.api` pagination/audit-log changes with `sentry.spans` buffer changes violates modular vertical-slice isolation; pagination changes MUST be removed from this PR.
- **S-02 Coding Practices §1.1, §1.2, §3**: `OptimizedCursorPaginator` (`src/sentry/api/paginator.py:821-911`) duplicates `BasePaginator.get_result` and pushes `paginator.py` to 912 lines (>250-line limit without top-of-file justification). `src/sentry/spans/buffer.py` (484 lines) also exceeds 250 lines.
- **S-02 Coding Practices §5 & §6**: Handle missing `end_timestamp_precise` at the Kafka boundary (`factory.py:141`) and add unit tests for >1,000-span eviction in `tests/sentry/spans/test_buffer.py`.
- **S-03 Documentation §5**: Remove misleading comments in `paginator.py:179-181,874-880` and `cursors.py:26-27`, and update the module docstring in `src/sentry/spans/buffer.py:38-39,58` from "set" to "sorted set (ZSET)".

## Standards & Compliance
- **Rollout/Migration Safety**: Switching `span-buf:s:*` in place from Redis `SET` to `ZSET` causes `WRONGTYPE Operation against a key holding the wrong kind of value` on preexisting keys during deploy until the 3,600s TTL (`src/sentry/spans/buffer.py:151`) expires. Key prefix MUST either be versioned (e.g., `span-buf:z:*`) or deployed with a buffer flush/drain.

## Test Plan
1. `tests/sentry/spans/test_buffer.py::test_max_segment_spans_eviction` (Unit, deterministic): Insert >1,000 spans with increasing `end_timestamp_precise`; assert flushed segment has 1,000 spans with the lowest-timestamp non-root spans evicted.
2. `tests/sentry/spans/consumers/process/test_consumer.py::test_basic` (Integration, deterministic): Verify `process_batch` extracts `end_timestamp_precise` and handles missing field gracefully.
3. `tests/sentry/api/endpoints/test_organization_auditlogs.py` & `tests/sentry/api/test_paginator.py` (Regression gate): Verify existing audit log and paginator suites pass after revert.

## Traceability
- **FR-1** $\rightarrow$ `tests/sentry/api/endpoints/test_organization_auditlogs.py`, `tests/sentry/api/test_paginator.py`
- **FR-2** $\rightarrow$ `tests/sentry/spans/test_buffer.py::test_basic`, `tests/sentry/spans/consumers/process/test_consumer.py::test_basic`
- **FR-3** $\rightarrow$ `tests/sentry/spans/test_buffer.py::test_max_segment_spans_eviction`

## Observability & Operability
- Emit a counter metric (or return evicted count from `add-buffer.lua:63` to `SpansBuffer.process_spans`) when `zpopmin` drops spans, replacing the deleted `spans.buffer.flush_segments.segment_span_count_exceeded` metric (`src/sentry/spans/buffer.py:448`).
- Monitor Redis `WRONGTYPE` errors on `span-buf:s:*` during deploy.

## Rollout, Flagging & Rollback
- **Rollout**: Revert pagination files before merge; version the ZSET key prefix or drain Redis span buffer shards (TTL $\le 3,600\text{s}$) during deployment.
- **Rollback**: Revert commit `d387c9a5135982da981f9696467ac328b8465a79` and flush/expire `span-buf:s:*` ZSET keys in Redis.

## Dependencies & Supply Chain
`N/A: No new third-party dependencies or version changes introduced.`

# Executive Summary
**Do not ship this change as-is.** While converting the Redis span buffer from Sets to Sorted Sets (`ZSET`) to cap segments at 1,000 spans (`src/sentry/scripts/spans/add-buffer.lua`, `src/sentry/spans/buffer.py`) is a valid direction once `ZUNIONSTORE` score aggregation, Redis `WRONGTYPE` migration, and eviction tests are added, the PR also bundles broken pagination changes (`src/sentry/api/endpoints/organization_auditlogs.py`, `src/sentry/api/paginator.py`, `src/sentry/utils/cursors.py`). Those pagination changes rely on the false claim that Django's ORM supports negative slice indexing and cause immediate `500 Internal Server Error` crashes (`AttributeError` when `organization_context.member` is `None`, `TypeError` calling `math.floor`/`math.ceil` on `datetime`, and `ValueError` on negative `QuerySet` slices). Revert the pagination and audit-log files completely and add the missing span-eviction safeguards and tests before shipping.

=== S2 (Chief Engineer round-01, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 4

**What I checked in this checkout (commit `d387c9a5`):** the source and test files the diff touches, plus `src/sentry/api/base.py`, `src/sentry/api/bases/organization.py`, `src/sentry/organizations/services/organization/model.py` and `tests/sentry/api/test_paginator.py`. **I ran no tests:** the local interpreter has no `django` (`ModuleNotFoundError`), and these suites also need Postgres and Redis. Every runtime claim below therefore comes from reading the code, not from running it.

**Lead claims I confirmed:**
- `organization_auditlogs.py:71` reads `organization_context.member.has_global_access` on every GET where `is_superuser` is False. `member` is declared `RpcOrganizationMember | None` (`model.py:346`), so a non-member request raises `AttributeError`.
- `OptimizedCursorPaginator.get_item_key` (`paginator.py:838-840`) calls `math.floor`/`math.ceil` on a `datetime`, which raises `TypeError`. `value_from_cursor` (`:842-843`) passes the raw int/float cursor value (`cursors.py:58`) into a datetime filter.
- `Endpoint.paginate` only catches `BadPaginationError` (`base.py:540`).
- `paginator.py` is 912 lines and `buffer.py` is 484 lines.
- `max_segment_spans` (`buffer.py:150,158`) is no longer read anywhere. I grepped `src/` and `tests/`.
- Once the root span is evicted, `span-buf:hrs:*` still reads `"1"` (`add-buffer.lua:66-70`).
- Both `ZUNIONSTORE` calls (`add-buffer.lua:47,53`) use the default `AGGREGATE SUM`.

=== S3 (Chief Engineer round-01, objection) ===
**1. The draft misstates the `BasePaginator` regression and its test cannot detect anything.**

=== S4 (Chief Engineer round-01, objection) ===
- Evidence:
  - On `main`, the code was `results = list(queryset[offset:stop])` (`git diff main -- src/sentry/api/paginator.py`). It passed negative offsets straight to the slice in both directions. So the `ValueError` on a negative `is_prev` cursor already existed; this diff did not add it.
  - What the diff actually changes (`paginator.py:182`) is narrower: for non-prev cursors, a negative offset is now silently clamped to 0, so the request returns page 1 instead of a 500.
  - The draft's proposed check, `Cursor(0, -1, True)`, raises before and after this change, so it tells you nothing.
  - `tests/sentry/api/test_paginator.py:143-153` covers only `OffsetPaginator`, which has its own guard. I found no test that sends negative offsets into `BasePaginator`/`DateTimePaginator`.

=== S5 (Chief Engineer round-01, objection) ===
- Required change:
  - Restate this as "the diff changes how non-prev negative offsets behave; the prev-path `ValueError` is pre-existing".
  - Drop that cursor from "Unverified Claims #1".
  - Make the FR-1 gate the existing paginator and audit-log suites passing after the revert, plus a new FR-1 test: a non-member, non-superuser token gets 200 from the audit-log endpoint, with and without `?optimized_pagination=true`.
  - Because the revert brings back the pre-existing 500 on negative cursors, the PRD should say explicitly that this is out of scope, and not imply the revert reaches a "0.0% 5xx" guardrail.

=== S6 (Chief Engineer round-01, objection) ===
**2. The North Star metric cannot measure anything.**

=== S7 (Chief Engineer round-01, objection) ===
- Evidence: the diff deletes `spans.buffer.flush_segments.segment_span_count_exceeded` (formerly `buffer.py:448`), so "reduced to 0/s" is true from the moment it deploys.

=== S8 (Chief Engineer round-01, objection) ===
- Evidence: the proposed `spans.buffer.process_spans.spans_evicted` has nothing to feed it. `add-buffer.lua:89` returns `{redirect_depth, span_key, set_key, has_root_span}`, and `buffer.py:236` unpacks exactly four values.

=== S9 (Chief Engineer round-01, objection) ===
- Required change: FR-3 must state that
  - the Lua script returns the `ZPOPMIN` count as a fifth element;
  - the unpack at `buffer.py:236` is updated to match;
  - `process_spans` emits `spans.buffer.process_spans.spans_evicted` with that count;
  - `test_max_segment_spans_eviction` asserts the metric was emitted.

=== S10 (Chief Engineer round-01, objection) ===
- The North Star should then be written in terms of the new metric.

=== S11 (Chief Engineer round-01, objection) ===
**3. FR-3 and the Risks section offer either/or mechanisms, so they cannot be tested as written.**

=== S12 (Chief Engineer round-01, objection) ===
- Evidence: "Score root spans as `+inf` **or** guard root spans", and "`SpansBuffer.__init__` **SHOULD** remove dead `max_segment_spans` **or** align it". A test needs one specified behaviour.

=== S13 (Chief Engineer round-01, objection) ===
- Required change: pick one of each.
  - Root span: I recommend scoring segment spans (`is_segment_span=True`) as `+inf` in the `zadd` at `buffer.py:197-199`. That keeps `ZPOPMIN` in `add-buffer.lua:62-64` unchanged and is easy to assert.
  - `max_segment_spans`: either remove it, or pass it to the Lua script as an `ARGV` in place of the hard-coded `1000`.
  - Add the `AGGREGATE MAX` duplicate-score case to the Test Plan as its own assertion.

=== S14 (Chief Engineer round-01, objection) ===
**4. The rollout mitigation does not cover queue entries written before the deploy.**

=== S15 (Chief Engineer round-01, objection) ===
- Evidence:
  - The queue stores `set_key` strings (`buffer.py:256-258`, `add_item` = `set_key` from `add-buffer.lua:89`).
  - `flush_segments` reads them back (`buffer.py:352-362`) and runs `zscan` on them in a pipeline (`buffer.py:434-437`).
  - At deploy, queue members still point at old `SET` keys, and `zscan` on a `SET` raises `WRONGTYPE`.
  - Renaming the prefix to `span-buf:z:*`, one of the draft's two options, does not fix this. Old queue members still name the old keys.
  - `zcard` on an old key also fails inside the new Lua script (`add-buffer.lua:46,52`).

=== S16 (Chief Engineer round-01, objection) ===
- Required change: the PRD must specify one tested mechanism:
  - **Either** drain or flush `span-buf:*` and the queue keys before cutover, using a named runbook step,
  - **or** make `_load_segment_data` and the Lua script handle a wrong key type (e.g. `TYPE` check, then `SSCAN`/`SMEMBERS` fallback, or drop with a metric).

=== S17 (Chief Engineer round-01, objection) ===
- Add a test that seeds a legacy `SET` segment key plus its queue entry, then calls `flush_segments`.

=== S18 (Chief Engineer round-01, notes) ===
## Notes (not objections)
- **Missing `end_timestamp_precise`:** the NFR suggestion `float(val.get(...) or 0.0)` would give the affected spans the lowest score, so they are evicted first without any signal. I could not check whether the field is required in `sentry-kafka-schemas==1.3.6` (`requirements-frozen.txt:126`), because the package is not installed here. Prefer counting such spans with a metric and rejecting them, or falling back to a defined timestamp, rather than scoring them 0.
- **Redirect depth:** cutting the limit from 10000 to 1000 (`add-buffer.lua:30`) means trees deeper than 1000 levels are no longer joined correctly. The diff also deleted the comment that documented that limit. Record this in the PRD.
- **S-03:** the docstrings in `buffer.py` should say "sorted set" instead of "set", as the Lead says.

## Not checked
- I executed no tests, typecheck or linter (no Django or service dependencies available locally).
- I did not inspect the `sentry_kafka_schemas` `SpanEvent` definition.
- I did not check whether `OrgAuthToken` or `ApiKey` scopes actually pass `OrganizationAuditPermission` (`organization.py:110-124`) and reach line 71. Staff, or a user with no membership, would.
- I did not review Redis cluster behaviour for `ZPOPMIN`/`ZUNIONSTORE` beyond the hash-tag key format.
- I did not review the flusher process/backpressure code beyond the test fixture changes.

=== S19 (Chief Engineer round-02, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

The draft adopts all four Round 1 rulings. The cited lines check out against the checkout: `buffer.py:150,158` (`max_segment_spans`), `buffer.py:237` (4-tuple unpack), `buffer.py:279` (`spans.buffer.max_redirect_depth` gauge), `buffer.py:376` (`num_spans_per_segment` timing) and `add-buffer.lua:62-64,72`. I also traced the FR-3 test scenario through the code and it holds. `process_spans` runs one `ZADD` per subsegment (`buffer.py:194-201`) and then one `EVALSHA` per span (`buffer.py:208-226`). So with 1 root and 1,049 children under the same parent key, the first Lua call sees `zcard = 1050` and pops 50. Every later call sees 1,000 and pops nothing, so the total is exactly 50. Two migration-safety defects are still open.

=== S20 (Chief Engineer round-02, objection) ===
1. **The rollback plan doesn't work (01 Architecture §2 boundary safety; persona standard "Migration Safety": expand-contract with a data-safe rollback).** The draft says: *"To roll back without `WRONGTYPE` on ZSET keys, keep the `_load_segment_data` / Lua type check or flush `span-buf:*` keys."* Rolling back means going back to `main`, and `main` has no type check. On `main`, `buffer.py` reads with `p.sscan(...)` (the line this diff replaces at `buffer.py:434`), and `add-buffer.lua` calls `scard`/`sunionstore` (the lines this diff replaces at `add-buffer.lua:46-53`). Any `span-buf:s:*` ZSET written after the deploy, and still listed in `span-buf:q:*`, would then fail with `WRONGTYPE` in both the flusher and the ingest script. "Keep the type check" is not an option once you revert, and "flush `span-buf:*`" silently throws away up to `redis_ttl` (3,600s, `buffer.py:151`) of buffered segments.
   *Required change:* pick one rollback mechanism and state its cost.
   - (a) Expand-contract: first ship a release where the `SET`-based code reads both `set` and `zset` (`type` check in `_load_segment_data` and in the Lua script). Only then ship the ZSET writer. Rolling back the writer then lands on code that can read ZSETs.
   - (b) An explicit drain: stop the writers, flush the queue, then `DEL span-buf:*`, and state the data-loss bound.
   
   Whichever is chosen, add a rollback test: seed a ZSET segment plus its queue entry, then flush with the previous code path.

=== S21 (Chief Engineer round-02, objection) ===
2. **FR-4's Python-side conversion races with the flusher (02 Coding Practices §5; "Clean Blast Radius").** FR-4 says: *"Before `zadd` in `process_spans` (`buffer.py:194-201`) … any key whose Redis `TYPE` is `"set"` MUST be converted … (reading `SMEMBERS`, deleting the `SET`, and `ZADD`ing members)."* The `zadd` at `buffer.py:194-201` runs in a non-transactional pipeline (`transaction=False`, `buffer.py:194`). Doing `TYPE` → `SMEMBERS` → `DEL` → `ZADD` from Python is check-then-act across several round trips. Meanwhile the flusher reads the same key from another process (`_load_segment_data`, `buffer.py:430-454`). If its `zscan`/`sscan` lands between the `DEL` and the `ZADD`, it sees an empty or missing key and flushes a segment with spans missing. If two writers do the conversion at the same time, members get lost.
   *Required change:* do the `set`→`zset` conversion atomically inside a Lua script. Either move the per-subsegment `ZADD` into `add-buffer.lua`, or call a small conversion script before the `ZADD`. Keep the conversion for `set_key`/`span_key`/`parent_key` inside `add-buffer.lua` before `zcard`/`zunionstore`. Extend `test_legacy_set_segment_flush_and_merge` to assert that the converted key keeps every original member.

=== S22 (Chief Engineer round-02, notes) ===
**Notes (not objections):**
- FR-4 scores converted legacy members `0.0`, so `ZPOPMIN` (`add-buffer.lua:63`) evicts them first, including a legacy root span. That contradicts FR-2's "root MUST retain `+inf`" for legacy segments. It is not a regression: `main` dropped segments over 1,001 spans entirely. The PRD should still say this explicitly, or score legacy members `+inf` and rely on `max_segment_bytes`.
- Test 5 (`test_consumer.py::test_basic`) should assert that `spans.buffer.process_spans.missing_end_timestamp` is emitted and that the fallback score equals `val["timestamp"]` or the produce timestamp. The produce timestamp is an `int` from `prepare_message` (`factory.py:101-110`). Downstream code already indexes `span["end_timestamp_precise"]` directly (`process_segments/enrichment.py:89,117,162`, `message.py:121,191`), so a missing field will also break the next consumer. The fallback only protects this stage.
- There is a pre-existing bug outside this diff: `SpansBuffer.__reduce__` (`buffer.py:165-174`) passes `redis_ttl` as the 4th positional argument, which is `segment_page_size`. If FR-3 deletes `max_segment_spans`, it shouldn't make this worse, but it would be worth fixing alongside.

=== S23 (Chief Architect tiebreak-01) ===
The objections turn on what the diff actually changes. I will check the cited lines before ruling.RULING 1: STANDS — Evidence Over Rhetoric: the diff replaces `queryset[offset:stop]` with `max(0, offset)` only when `not cursor.is_prev`, so a negative prev cursor still raises the pre-existing `ValueError` and `Cursor(0, -1, True)` cannot detect the change. The PRD must restate that, drop that cursor from Unverified Claims #1, gate FR-1 on the existing paginator and audit-log suites plus a non-member non-superuser 200 with and without `optimized_pagination=true`, and must not claim a 0.0% 5xx guardrail the revert does not achieve.
RULING 2: STANDS — Verifiable Telemetry: removing `spans.buffer.flush_segments.segment_span_count_exceeded` makes "reduced to 0/s" true at deploy, and nothing in the diff emits `spans.buffer.process_spans.spans_evicted`. FR-3 must add the `ZPOPMIN` count as a fifth Lua return, unpack it in `process_spans`, emit that metric, and have `test_max_segment_spans_eviction` assert the emission; the North Star must be that metric.
RULING 3: STANDS — ISO/IEC/IEEE 29148: "or" and RFC 2119 SHOULD are not one verifiable behavior, and FR-2's AGGREGATE MAX rule has no test. Bind root spans to score `+inf` at the `zadd` when `is_segment_span` is true, delete unread `max_segment_spans` so the Lua 1000 cap is the single source of truth (S-00), and add a distinct duplicate-score `ZUNIONSTORE AGGREGATE MAX` assertion to the test plan.
RULING 4: STANDS — Root-Cause Closures: a new key prefix does not rewrite queue members that already store old `set_key` strings, so `zscan` and Lua `zcard` still hit `WRONGTYPE` on leftover SETs. The PRD must pick one mechanism — drain `span-buf:*` and the queue only with writers stopped, or handle the wrong type in `_load_segment_data` and the Lua script — and add a test that seeds a legacy SET segment plus its queue entry and calls `flush_segments`.
SUMMARY: Do not ship as-is: revert the pagination and audit-log edits without claiming a 0.0% 5xx bar, and ship the span ZSET cap only with a wired eviction metric, one root-preservation rule, an AGGREGATE MAX test, and a migration that covers queued legacy SET keys.

=== S24 (Lead PM final draft (plan-v2.md)) ===
# Product Brief

## Executive Summary
Commit `d387c9a5135982da981f9696467ac328b8465a79` bundles two unrelated changes:
1. **Span Buffer ZSET Eviction**: Converts Redis span segment sets (`span-buf:s:*`) from unordered Redis Sets (`SADD`/`SSCAN`/`SUNIONSTORE`) to Sorted Sets (`ZADD`/`ZSCAN`/`ZUNIONSTORE`) scored by `end_timestamp_precise`, capping segments at 1,000 spans via `ZPOPMIN` instead of dropping entire segments (>1,001 spans) at flush time.
2. **Audit Log "Optimized" Cursor Pagination**: Adds `OptimizedCursorPaginator`, alters `BasePaginator` non-prev negative offset clamping, and gates `OptimizedCursorPaginator` in `OrganizationAuditLogsEndpoint` behind `?optimized_pagination=true`.

**Council Verdict (DO NOT SHIP AS-IS)**: Revert all pagination and audit-log files (`organization_auditlogs.py`, `paginator.py`, `cursors.py`), which introduce deterministic `500` errors (`AttributeError`, `TypeError`, `ValueError`). Ship the span buffer ZSET change only after adding root-span `+inf` scoring, `ZUNIONSTORE AGGREGATE MAX`, `spans_evicted` telemetry, legacy `SET` key compatibility, and unit tests.

## Problem Statement & Impact
- **Span Buffer**: Previously, segments exceeding `max_segment_spans` (1,001) were discarded completely during flush (`src/sentry/spans/buffer.py:447-453`). Capping segments in Redis at 1,000 spans retains partial traces, but the diff as written can evict root spans, sum scores on duplicate spans (`ZUNIONSTORE`), fail with `WRONGTYPE` on queued pre-deploy `SET` keys, and drops eviction metrics.
- **Audit Logs / Paginator Defect Impact**:
  - `src/sentry/api/endpoints/organization_auditlogs.py:71` accesses `organization_context.member.has_global_access` whenever `request.user.is_superuser` is `False`. Because `organization_context.member` is `None` for non-member requests (`OrgAuthToken`, non-member users; `src/sentry/organizations/services/organization/model.py:346`), this raises `AttributeError` (`500`) on every `GET`.
  - `src/sentry/api/paginator.py:838-843` (`OptimizedCursorPaginator`) runs `math.floor`/`math.ceil` on `datetime.datetime` (`TypeError`) and passes raw numbers into datetime queryset filters.
  - `src/sentry/api/paginator.py:880-883` passes negative `cursor.offset` values into `queryset[start_offset:stop]`, raising `ValueError("Negative indexing is not supported.")`. Meanwhile, `BasePaginator.get_result` (`paginator.py:182`) silently clamps negative non-prev offsets to `0` while leaving the pre-existing `is_prev` negative-offset `ValueError` intact.

## Solution & Scope
- **In Scope**:
  1. Revert `src/sentry/api/endpoints/organization_auditlogs.py`, `src/sentry/api/paginator.py`, and `src/sentry/utils/cursors.py`.
  2. In `src/sentry/spans/`, store spans in Redis ZSETs scored by `end_timestamp_precise` (`+inf` for segment root spans), merge with `ZUNIONSTORE ... AGGREGATE MAX`, emit `spans.buffer.process_spans.spans_evicted`, remove dead `max_segment_spans`, and support legacy `SET` keys during rollout.
- **Out of Scope**: Fixing the pre-existing `BasePaginator` negative-offset `ValueError` on `main`, or changing `OrganizationAuditLogsEndpoint` pagination.

## User Journeys & Jobs-to-be-Done
- **Trace Ingestion Pipeline**: When a segment receives >1,000 spans, the buffer retains the root span plus the latest-ending spans up to 1,000 total and flushes a valid segment.
- **Organization Admins / API Clients**: `GET /api/0/organizations/{org}/audit-logs/` paginates via `DateTimePaginator` for both member users and non-member tokens without `500` regressions.

## Success Metrics
- **North Star**: Oversized segments are truncated rather than dropped: `spans.buffer.process_spans.spans_evicted` accurately counts evicted spans (`>0` under >1,000-span load) while `spans.buffer.flush_segments.num_spans_per_segment` p100 remains $\le 1,000$.
- **Guardrails**:
  - `0` `AttributeError`/`TypeError` 5xx regressions on `OrganizationAuditLogsEndpoint` for member and non-member (`organization_context.member is None`) requests.
  - `0` Redis `WRONGTYPE` errors during deployment cutover.
  - `spans.buffer.process_spans.insert_spans` p99 latency regression $\le 10\%$.

## Risks & Mitigations
- **Root Span Eviction (`src/sentry/scripts/spans/add-buffer.lua:62-64`)**: `ZPOPMIN` evicts lowest scores first. *Mitigation*: Score `is_segment_span=True` spans as `float("inf")` in `SpansBuffer.process_spans` (`buffer.py:197-199`).
- **Score Corruption on Merge (`add-buffer.lua:47,53`)**: Default `ZUNIONSTORE` sums duplicate member scores. *Mitigation*: Pass `"AGGREGATE", "MAX"`.
- **Deploy `WRONGTYPE` on Queued Keys (`buffer.py:259,434`, `add-buffer.lua:46,52`)**: `span-buf:q:*` holds `span-buf:s:*` keys written as Redis `SET`s before deploy. *Mitigation*: Check key type in `_load_segment_data` (`sscan` fallback for `set`) and convert `set` keys to `zset` before `zadd`/`zcard`/`zunionstore`.
- **Deep Tree Truncation (`add-buffer.lua:30`)**: Redirect resolution cap drops from `10000` to `1000` hops; trees deeper than 1,000 levels split into separate segments. *Mitigation*: Restore code comment documenting the 1,000-hop bound and monitor `spans.buffer.max_redirect_depth`.

## Key Assumptions & Chief Architect Rulings
- **Sequencing (WSJF)**: Reverting the broken pagination code has highest Cost of Delay (prevents immediate `500`s on audit logs); hardening the span buffer ZSET cap follows.
- **Chief Architect Rulings (Round 1)**:
  - *Ruling 1*: Restate `BasePaginator` negative-offset behavior accurately, drop `Cursor(0, -1, True)`, test non-member audit-log access, and do not claim an absolute `0.0%` 5xx guardrail.
  - *Ruling 2*: Return `ZPOPMIN` eviction count as the 5th Lua return value, emit `spans.buffer.process_spans.spans_evicted`, and base the North Star metric on it.
  - *Ruling 3*: Mandate `float("inf")` score for `is_segment_span`, delete dead `max_segment_spans`, and add a dedicated `ZUNIONSTORE AGGREGATE MAX` test.
  - *Ruling 4*: Handle legacy `SET` keys in `_load_segment_data` and Lua/buffer ingestion, verified by a legacy `SET` + queue flush test.

# PRD

## Verified Baseline
- **Commit**: `d387c9a5135982da981f9696467ac328b8465a79`
- **Files**: `src/sentry/api/endpoints/organization_auditlogs.py`, `src/sentry/api/paginator.py`, `src/sentry/utils/cursors.py`, `src/sentry/scripts/spans/add-buffer.lua`, `src/sentry/spans/buffer.py`, `src/sentry/spans/consumers/process/factory.py`, `tests/sentry/spans/consumers/process/test_consumer.py`, `tests/sentry/spans/consumers/process/test_flusher.py`, `tests/sentry/spans/test_buffer.py`.

## Unverified Claims
1. `src/sentry/api/paginator.py:876-883`: Claims Django's ORM handles negative slicing automatically. **False**: Passing `Cursor(0, -1, False)` to `OptimizedCursorPaginator(..., enable_advanced_features=True).get_result()` executes `queryset[-1:...]`, raising `ValueError("Negative indexing is not supported.")`.
2. `src/sentry/api/paginator.py:179-182` & `src/sentry/utils/cursors.py:26-27`: Claims clamping non-prev negative offsets while passing `is_prev` negative offsets enables safe bidirectional pagination. **False**: `Cursor(0, -1, False)` silently returns page 1 (`queryset[0:...]`), while `Cursor(0, -1, True)` still hits the pre-existing `ValueError`.
3. `src/sentry/spans/consumers/process/factory.py:134,141`: Assumes every Kafka payload in `ingest-spans` defines a non-null float `end_timestamp_precise`. Verify by testing `process_batch` with a payload omitting `end_timestamp_precise`.

## Functional Requirements
- **FR-1 (Revert Pagination & Audit Log Changes)**: All edits to `src/sentry/api/endpoints/organization_auditlogs.py`, `src/sentry/api/paginator.py`, and `src/sentry/utils/cursors.py` MUST be reverted to `main`.
  - *Given* a `GET` request to `OrganizationAuditLogsEndpoint` authenticated by a non-member, non-superuser token (`organization_context.member is None`, with `org:write` scope), *When* called with or without `?optimized_pagination=true`, *Then* it MUST paginate via `DateTimePaginator` and return HTTP `200`.
- **FR-2 (ZSET Scoring, Root Preservation & Merge Aggregation)**:
  - `SpansBuffer.process_spans` (`src/sentry/spans/buffer.py:197-199`) MUST insert each span into `span-buf:s:{project_id:trace_id}:parent_span_id` with score `float("inf")` when `span.is_segment_span` is `True` and `span.end_timestamp_precise` otherwise.
  - `process_batch` (`src/sentry/spans/consumers/process/factory.py:141`) MUST extract `end_timestamp_precise` with fallback `float(val.get("timestamp") or timestamp)` and increment `spans.buffer.process_spans.missing_end_timestamp` if `val.get("end_timestamp_precise")` is `None`.
  - `src/sentry/scripts/spans/add-buffer.lua:47,53` MUST call `redis.call("zunionstore", set_key, 2, set_key, <other_key>, "AGGREGATE", "MAX")`.
  - *Given* duplicate span payloads across merged keys and a root span with an earlier timestamp than 1,000 child spans, *When* merged and capped, *Then* duplicate scores MUST NOT sum and the root span MUST retain score `+inf` and remain in the flushed segment.
- **FR-3 (Bounded Segment Eviction, Telemetry & Single Source of Truth)**:
  - `SpansBuffer.__init__` (`src/sentry/spans/buffer.py:150,158`) MUST delete the unused `max_segment_spans` parameter and attribute.
  - `src/sentry/scripts/spans/add-buffer.lua:30` MUST bound redirect lookup to `for i = 0, 1000 do` (with a comment noting trees deeper than 1,000 hops are not joined), evict `span_count - 1000` lowest-scored spans via `ZPOPMIN` when `span_count > 1000` (`add-buffer.lua:62-64`), and return `{redirect_depth, span_key, set_key, has_root_span, evicted_count}` (`add-buffer.lua:72`).
  - `SpansBuffer.process_spans` (`src/sentry/spans/buffer.py:237`) MUST unpack the 5-tuple and emit `metrics.incr("spans.buffer.process_spans.spans_evicted", amount=total_evicted)`.
  - *Given* a segment receiving 1,050 spans (1 root span with earliest timestamp + 1,049 child spans), *When* processed and flushed, *Then* `flush_segments` MUST return 1,000 spans (the root span + 999 latest-ending child spans) and `spans.buffer.process_spans.spans_evicted` MUST be incremented by `50`.
- **FR-4 (Legacy Redis `SET` Compatibility)**:
  - `SpansBuffer._load_segment_data` (`src/sentry/spans/buffer.py:430-454`) MUST inspect key types via pipeline `p.type(key)` and scan `b"set"` keys with `p.sscan` while scanning `b"zset"` keys with `p.zscan`.
  - Before `zadd` in `process_spans` (`buffer.py:194-201`) and before `zcard`/`zunionstore` on `set_key`, `span_key`, or `parent_key` in `add-buffer.lua:45-60`, any key whose Redis `TYPE` is `"set"` MUST be converted to a `ZSET` (reading `SMEMBERS`, deleting the `SET`, and `ZADD`ing members with score `0.0`).
  - *Given* a pre-existing Redis `SET` at `span-buf:s:*` referenced in `span-buf:q:*`, *When* `process_spans` or `flush_segments` runs, *Then* it MUST succeed without `WRONGTYPE` and return the stored spans.

## Non-Functional Requirements
- **Performance**: `add-buffer.lua` redirect traversal bounded to $\le 1,001$ `HGET` calls (`i = 0, 1000`); segment cardinality bounded to $\le 1,000$ spans and $\le 10\text{ MiB}$ (`buffer.py:149`).
- **Reliability**: `0` unhandled `KeyError`s on missing `end_timestamp_precise` and `0` `WRONGTYPE` errors on legacy `SET` keys.
- **Security & Privacy**: Reverting `organization_auditlogs.py:71` restores `OrganizationAuditPermission` (`src/sentry/api/bases/organization.py:110-124`) as the sole access check.
- **Accessibility & i18n**: `N/A: Backend Redis/Kafka consumer and REST pagination only; no UI or localized strings.`

## Invariants & Architecture Compliance
- Control Silo boundary (`@control_silo_endpoint` in `organization_auditlogs.py:34`) and Redis cluster hash-tag routing (`{project_id:trace_id}` in `add-buffer.lua:24-25`) MUST be preserved.

## Engineering Standards Compliance
- **S-00 Manifest & S-01 Architecture §2**: Reverting the unrelated `sentry.api` pagination files restores vertical-slice isolation; deleting `max_segment_spans` removes duplicate limit definitions (`S-00` Principle 3).
- **S-02 Coding Practices §3, §5, §6**: Reverting `paginator.py` removes 97 lines of duplicated pagination code from a 912-line file. `src/sentry/spans/buffer.py` (484 lines) MUST add a top-of-file justification comment (`S-02 §3`) and handle missing `end_timestamp_precise` at the Kafka boundary (`S-02 §5`).
- **S-03 Documentation §5**: Restore the redirect-depth limit comment in `add-buffer.lua:30` and update `buffer.py:38-39,58` docstrings from "set" to "sorted set (ZSET)".

## Standards & Compliance
- **Rollout & Migration Safety**: Dual-type handling (`set` and `zset`) in `_load_segment_data`, `process_spans`, and `add-buffer.lua` guarantees zero-downtime migration across the 3,600s Redis TTL window (`buffer.py:151`).

## Test Plan
1. `tests/sentry/api/endpoints/test_organization_auditlogs.py::OrganizationAuditLogsTest::test_non_member_token_audit_logs` (Integration): Authenticate with a non-member, non-superuser `OrgAuthToken` (`org:write` scope, `organization_context.member is None`); assert `GET` with and without `?optimized_pagination=true` returns HTTP `200`, and run existing `test_organization_auditlogs.py` and `tests/sentry/api/test_paginator.py`.
2. `tests/sentry/spans/test_buffer.py::test_max_segment_spans_eviction` (Unit): Insert 1 root span (`end_timestamp_precise=1.0`, `is_segment_span=True`) and 1,049 child spans (`2.0..1050.0`); assert flushed segment contains 1,000 spans including the root span, lowest-timestamp child spans (`2.0..51.0`) are evicted, and `spans.buffer.process_spans.spans_evicted` is emitted with `amount=50`.
3. `tests/sentry/spans/test_buffer.py::test_zunionstore_aggregate_max` (Unit): Insert duplicate span payloads across child/parent ZSETs; assert merged score equals `MAX` (`end_timestamp_precise`), not `SUM`.
4. `tests/sentry/spans/test_buffer.py::test_legacy_set_segment_flush_and_merge` (Unit): Seed a legacy Redis `SET` (`sadd`) at `span-buf:s:*` and queue it in `span-buf:q:*`; assert both `process_spans` (merging into it) and `flush_segments` succeed without `WRONGTYPE`.
5. `tests/sentry/spans/consumers/process/test_consumer.py::test_basic` (Integration): Verify `process_batch` extracts `end_timestamp_precise` and falls back cleanly when omitted.

## Traceability
- **FR-1** $\rightarrow$ `tests/sentry/api/endpoints/test_organization_auditlogs.py::OrganizationAuditLogsTest::test_non_member_token_audit_logs`, `tests/sentry/api/test_paginator.py`
- **FR-2** $\rightarrow$ `tests/sentry/spans/test_buffer.py::test_zunionstore_aggregate_max`, `tests/sentry/spans/consumers/process/test_consumer.py::test_basic`
- **FR-3** $\rightarrow$ `tests/sentry/spans/test_buffer.py::test_max_segment_spans_eviction`
- **FR-4** $\rightarrow$ `tests/sentry/spans/test_buffer.py::test_legacy_set_segment_flush_and_merge`

## Observability & Operability
- **Metrics**: Emit `spans.buffer.process_spans.spans_evicted` (counter) and `spans.buffer.process_spans.missing_end_timestamp` (counter); track `spans.buffer.max_redirect_depth` (gauge, alert if `== 1000`).

## Rollout, Flagging & Rollback
- **Rollout**: Merge with pagination files reverted and legacy `SET` compatibility active; after `redis_ttl` (3,600s) elapses post-deploy, all `span-buf:s:*` keys are ZSETs.
- **Rollback**: To roll back without `WRONGTYPE` on ZSET keys, keep the `_load_segment_data` / Lua type check or flush `span-buf:*` keys in Redis (`redis_ttl = 3600s`).

## Dependencies & Supply Chain
`N/A: No new third-party dependencies or version changes introduced.`

# Executive Summary
**Do not ship this change as-is.** Revert the broken pagination and audit-log modifications (`src/sentry/api/endpoints/organization_auditlogs.py`, `src/sentry/api/paginator.py`, `src/sentry/utils/cursors.py`), which cause `AttributeError` (`500`) for non-member requests (`organization_context.member is None`), `TypeError` (`500`) on `datetime` cursors, and `ValueError` (`500`) on negative `QuerySet` slices. Ship the Redis ZSET span buffer cap (`src/sentry/scripts/spans/add-buffer.lua`, `src/sentry/spans/buffer.py`, `src/sentry/spans/consumers/process/factory.py`) only after scoring root spans as `+inf`, using `ZUNIONSTORE ... AGGREGATE MAX`, deleting dead `max_segment_spans`, wiring the 5th Lua return value to emit `spans.buffer.process_spans.spans_evicted`, handling pre-deploy legacy `SET` keys in `_load_segment_data` and Lua, and adding the four required tests.

=== S25 (council review summary, finding credited to Chief Engineer) ===
1. **The rollback plan doesn't work (01 Architecture §2 boundary safety; persona standard "Migration Safety": expand-contract with a data-safe rollback).** (`buffer.py:434`)  
   The draft says: *"To roll back without `WRONGTYPE` on ZSET keys, keep the `_load_segment_data` / Lua type check or flush `span-buf:*` keys."* Rolling back means going back to `main`, and `main` has no type check. On `main`, `buffer.py` reads with `p.sscan(...)` (the line this diff replaces at `buffer.py:434`), and `add-buffer.lua` calls `scard`/`sunionstore` (the lines this diff replaces at `add-buffer.lua:46-53`). Any `span-buf:s:*` ZSET written after the deploy, and still listed in `span-buf:q:*`, would then fail with `WRONGTYPE` in both the flusher and the ingest script. "Keep the type check" is not an option once you revert, and "flush `span-buf:*`" silently throws away up to `redis_ttl` (3,600s, `buffer.py:151`) of buffered segments.
   _Chief Engineer, round 2_

=== S26 (council review summary, finding credited to Chief Engineer) ===
2. **FR-4's Python-side conversion races with the flusher (02 Coding Practices §5; "Clean Blast Radius").** (`buffer.py:194-201`)  
   FR-4 says: *"Before `zadd` in `process_spans` (`buffer.py:194-201`) … any key whose Redis `TYPE` is `"set"` MUST be converted … (reading `SMEMBERS`, deleting the `SET`, and `ZADD`ing members)."* The `zadd` at `buffer.py:194-201` runs in a non-transactional pipeline (`transaction=False`, `buffer.py:194`). Doing `TYPE` → `SMEMBERS` → `DEL` → `ZADD` from Python is check-then-act across several round trips. Meanwhile the flusher reads the same key from another process (`_load_segment_data`, `buffer.py:430-454`). If its `zscan`/`sscan` lands between the `DEL` and the `ZADD`, it sees an empty or missing key and flushes a segment with spans missing. If two writers do the conversion at the same time, members get lost.
   _Chief Engineer, round 2_


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
