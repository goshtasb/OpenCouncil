# Response to Objections

1. **Objection 1 & Ruling 1 (`BasePaginator` regression scope, `Unverified Claims #1`, FR-1 test gate, and 5xx guardrail) — ADOPTED**:
   - Restated the `BasePaginator` defect accurately: on `main`, `queryset[offset:stop]` already raised `ValueError("Negative indexing is not supported.")` for negative offsets in both directions. The diff (`src/sentry/api/paginator.py:182`) clamps negative offsets to `0` only when `not cursor.is_prev` (silently returning page 1 instead of failing), leaves the pre-existing `is_prev` `ValueError` unchanged, and introduces a new negative-slice `ValueError` path in `OptimizedCursorPaginator.get_result` (`src/sentry/api/paginator.py:880-883`).
   - Removed `Cursor(0, -1, True)` from `Unverified Claims #1` and replaced it with `Cursor(0, -1, False)` against `OptimizedCursorPaginator(..., enable_advanced_features=True)`.
   - Updated **FR-1** and the **Test Plan** to gate the revert on existing `tests/sentry/api/test_paginator.py` and `tests/sentry/api/endpoints/test_organization_auditlogs.py` suites plus a new test (`test_non_member_token_audit_logs`) verifying that a non-member, non-superuser request (`organization_context.member is None`, e.g., an `OrgAuthToken` with `org:write`) gets HTTP `200` with and without `?optimized_pagination=true`.
   - Stated explicitly that fixing the pre-existing `BasePaginator` negative-offset `ValueError` is out of scope, and scoped the guardrail metric to `0` regressions on valid non-negative cursors and non-member requests rather than an absolute `0.0%` 5xx rate.

2. **Objection 2 & Ruling 2 (Eviction telemetry and North Star metric) — ADOPTED**:
   - Specified in **FR-3** that `src/sentry/scripts/spans/add-buffer.lua:62-64,72` MUST capture `evicted_count` (`span_count - 1000` when `span_count > 1000`, else `0`) and return it as a 5th element: `{redirect_depth, span_key, set_key, has_root_span, evicted_count}`.
   - `SpansBuffer.process_spans` (`src/sentry/spans/buffer.py:237`) MUST unpack the 5-tuple and emit `metrics.incr("spans.buffer.process_spans.spans_evicted", amount=total_evicted)`.
   - Updated `test_max_segment_spans_eviction` in the **Test Plan** to assert emission of `spans.buffer.process_spans.spans_evicted` with the exact evicted count (`50`), and defined the **North Star** metric around `spans.buffer.process_spans.spans_evicted` and `spans.buffer.flush_segments.num_spans_per_segment` ($\le 1,000$).

3. **Objection 3 & Ruling 3 (Deterministic root-span scoring, `max_segment_spans` removal, `AGGREGATE MAX` test, and `end_timestamp_precise` handling) — ADOPTED**:
   - Eliminated all "or" / `SHOULD` ambiguity in **FR-2** and **FR-3**:
     - `SpansBuffer.process_spans` (`src/sentry/spans/buffer.py:197-199`) MUST score segment spans (`span.is_segment_span is True`) as `float("inf")` (`+inf`) and non-segment spans as `span.end_timestamp_precise` in `p.zadd`, guaranteeing `ZPOPMIN` (`add-buffer.lua:63`) never evicts root spans.
     - `SpansBuffer.__init__` (`src/sentry/spans/buffer.py:150,158`) MUST delete the unused `max_segment_spans` parameter and attribute so the `1000` cap in `add-buffer.lua:62-63` is the single source of truth (`S-00 Manifest`).
     - Added `tests/sentry/spans/test_buffer.py::test_zunionstore_aggregate_max` to the **Test Plan** and **Traceability** to verify `ZUNIONSTORE ... AGGREGATE MAX` (`add-buffer.lua:47,53`) does not sum duplicate span timestamps.
     - Required `process_batch` (`src/sentry/spans/consumers/process/factory.py:141`) to fall back to `float(val.get("timestamp") or timestamp)` and increment `spans.buffer.process_spans.missing_end_timestamp` when `end_timestamp_precise` is missing/null, and documented the `10000` $\rightarrow$ `1000` redirect depth cap (`add-buffer.lua:30`).

4. **Objection 4 & Ruling 4 (Legacy Redis `SET` queue compatibility during rollout) — ADOPTED**:
   - Specified one deterministic in-code migration mechanism in **FR-4**, **Standards & Compliance**, and **Rollout**:
     - `SpansBuffer._load_segment_data` (`src/sentry/spans/buffer.py:430-454`) MUST check key types via pipeline `p.type(key)` and scan legacy `b"set"` keys with `p.sscan` while scanning `b"zset"` keys with `p.zscan`.
     - `add-buffer.lua:45-60` (and `process_spans` before `zadd`) MUST convert any existing `type(key).ok == "set"` buffer key to a `ZSET` (via `SMEMBERS`, `DEL`, and `ZADD` with score `0.0`) before running `ZADD`/`ZCARD`/`ZUNIONSTORE`.
   - Added `tests/sentry/spans/test_buffer.py::test_legacy_set_segment_flush_and_merge` to seed a legacy `SET` key and queue entry in `span-buf:q:*` and assert `flush_segments` and `process_spans` succeed without `WRONGTYPE`.

=== REVISED DOCUMENT ===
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