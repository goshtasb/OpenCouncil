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
