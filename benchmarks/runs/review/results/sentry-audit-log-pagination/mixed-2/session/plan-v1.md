# Product Brief

## Problem Statement & Impact
High-volume enterprise audit log queries currently experience performance degradation when traversing deep log histories using timestamp-ordered offsets. Simultaneously, the tracing ingestion pipeline buffers out-of-order spans in Redis, requiring bounded memory footprints and deterministic flushing without exhausting cluster storage.

## Solution & Scope
- **In Scope**:
  - Optional optimized cursor pagination on `OrganizationAuditLogsEndpoint` via query parameter `optimized_pagination=true` for privileged administrators.
  - Sorted-set (ZSET) span buffering in Redis keyed by `end_timestamp_precise` with automated buffer capping.
- **Explicitly Out of Scope**:
  - Modifying audit log data retention policies or changing underlying database schemas.
  - Altering ClickHouse/Snuba storage schemas for span events.

## User Journeys & Jobs-to-be-Done
- **Enterprise Security Admin**: Navigates audit logs bidirectionally across millions of records with stable pagination latency.
- **Ingestion Pipeline**: Buffers streaming Kafka spans in Redis grouped by segment trees and flushes completed segments to Snuba with minimal memory overhead.

## Success Metrics
- **North Star Metric**: Audit log P95 response latency reduced below 200ms on datasets $>1,000,000$ rows.
- **Guardrail Metrics**:
  - 0% HTTP 500 error rate on `GET /api/0/organizations/{org_slug}/audit-logs/`.
  - Zero dropped spans without telemetry (`spans.buffer.flush_segments.segment_span_count_exceeded` must not drop to zero silently).
  - Arroyo Kafka consumer crash rate remains 0.

## Risks & Mitigations
- **Redis Type Collision**: In-flight migration from `SET` to `ZSET` will throw `WRONGTYPE` errors on existing Redis keys, terminating ingest consumers. *Mitigation*: Must use key versioning or a scheduled maintenance buffer drain.
- **Trace Truncation**: Arbitrary eviction of early spans breaks trace tree reconstruction. *Mitigation*: Reject or drop entire oversize segments with metric alerts rather than silently pruning parent spans.
- **Negative Slicing Crashes**: Django ORM throws `AssertionError` on negative slice indices. *Mitigation*: Clamp all pagination offsets strictly to $\ge 0$.

## Key Assumptions & Chief Architect Rulings
- **Ruling**: **DO NOT SHIP / REJECT PR**. The pull request introduces critical runtime crashes, breaks core ORM contracts, silently truncates trace data, and commingles two unrelated domains in violation of engineering standards.
- **Assumption**: Audit log pagination requires microsecond-precision timestamp math, which cannot be treated as raw integer timestamps.

---

# PRD

## Verified Baseline
- **Repository Commit**: `e68eff93a954861d43254275df6c1ad7b9565719`
- **Base Commit**: `249f57a43d6f548e2d6fbfc32535d8ab22efeee9` (main)
- **Modified Files**:
  - `src/sentry/api/endpoints/organization_auditlogs.py`
  - `src/sentry/api/paginator.py`
  - `src/sentry/utils/cursors.py`
  - `src/sentry/scripts/spans/add-buffer.lua`
  - `src/sentry/spans/buffer.py`
  - `src/sentry/spans/consumers/process/factory.py`
  - `tests/sentry/spans/consumers/process/test_consumer.py`
  - `tests/sentry/spans/consumers/process/test_flusher.py`
  - `tests/sentry/spans/test_buffer.py`

## Functional Requirements
- **FR-1 (Audit Log Optimization Toggle)**:
  - When `optimized_pagination=true` is passed by an admin, the endpoint MUST use an optimized paginator compatible with `datetime` fields.
  - *Acceptance Criteria*: Given an authorized admin requesting `optimized_pagination=true`, When `order_by="-datetime"` is evaluated, Then results MUST serialize correctly without `TypeError`.
- **FR-2 (Safe QuerySet Slicing)**:
  - Paginators MUST NOT pass negative slice bounds to Django QuerySets.
  - *Acceptance Criteria*: Given a cursor with `offset < 0`, When `BasePaginator.get_result` or `OptimizedCursorPaginator.get_result` executes, Then `start_offset` MUST be clamped to $\ge 0$.
- **FR-3 (Span Buffer Eviction Observability)**:
  - If a segment tree exceeds maximum span thresholds, the buffer MUST NOT silently drop spans via `zpopmin` without incrementing an error metric.
  - *Acceptance Criteria*: Given a segment with $>1000$ spans, When buffered, Then parent/root spans MUST NOT be purged independently of child spans.

## Unverified Claims
- **Claim 1** (`paginator.py:876`): *"The underlying Django ORM properly handles negative slicing automatically"*. **Verification**: Run `QuerySet()[-5:10]`; raises `AssertionError: Negative indexing is not supported.`
- **Claim 2** (`paginator.py:823-832`): `OptimizedCursorPaginator` provides *"streamlined boundary condition handling while maintaining backward compatibility"*. **Verification**: Fails on any non-integer field.
- **Claim 3** (`cursors.py:23-25`): Allowing negative offsets in `Cursor` enables reverse pagination. **Verification**: Produces invalid SQL offsets in Django.
- **Claim 4** (`add-buffer.lua:62-64`): Truncating via `zpopmin` to 1000 spans is safe. **Verification**: Drops root spans with earliest timestamps, breaking trace assembly in Snuba.

## Non-Functional Requirements
- **Performance**: Audit log pagination query time $\le 200\text{ms}$ at P95.
- **Availability / Error Budget**: Zero 500 status codes from pagination errors or `WRONGTYPE` Redis exceptions.
- **Data Integrity**: Zero orphaned child spans caused by buffer pruning.
- **Accessibility**: N/A: Backend API and data-layer streaming service with no UI components.
- **Internationalization**: N/A: No localized strings or UI copy.
- **Cost Envelope**: Neutral Redis memory consumption.

## Invariants & Architecture Compliance
- **S-01 Architecture §2 & §4 (Vertical Slice Isolation)**: VIOLATED. The PR couples control-silo audit log API endpoints (`organization_auditlogs.py`) with region-silo span buffer ingestion (`buffer.py`).
- **S-02 Coding Practices §1.1 (Single Responsibility)**: VIOLATED. Two disparate concerns bundled in one commit.
- **S-02 Coding Practices §1.3 (Liskov Substitution)**: VIOLATED. `OptimizedCursorPaginator` crashes when replacing `DateTimePaginator`.

## Engineering Standards Compliance
- **00 Manifest §Guiding Principles**: Fails modularity and loose coupling standards.
- **01 Architecture §2.2**: Cross-domain mixing of ingestion pipelines and audit endpoints without public interfaces.
- **02 Coding Practices §3**: File sizes maintained under 250 lines, but cohesion principle violated.
- **02 Coding Practices §5**: Unhandled `KeyError` in `factory.py:140` and unhandled `TypeError` in `paginator.py:840`.
- **02 Coding Practices §6**: VIOLATED. Zero tests written for new paginator or Lua script changes.
- **03 Documentation §5**: VIOLATED. Inline comments assert false claims about Django ORM negative slicing.

## Standards & Compliance
- **Security & RBAC**: `organization_auditlogs.py:71` fails safe-navigation if `organization_context.member` is `None`.
- **Privacy & GDPR**: N/A: No change to audit log PII classification.
- **Reliability**: Immediate production outage on rolling deploy due to Redis key type collisions (`SET` vs `ZSET`).

## Chief Engineer Review & Codebase Objections
1. `src/sentry/api/endpoints/organization_auditlogs.py:76-83` & `src/sentry/api/paginator.py:838-840`:
   - `OptimizedCursorPaginator.get_item_key` executes `math.floor(value)` directly on `getattr(item, "datetime")`. This raises unhandled `TypeError: must be real number, not datetime.datetime`.
2. `src/sentry/api/paginator.py:182-184` & `src/sentry/api/paginator.py:880-882`:
   - Slicing a Django QuerySet with negative bounds (`queryset[start_offset:stop]`) raises `AssertionError: Negative indexing is not supported.` Modifying `BasePaginator:182` propagates this defect globally to all endpoints across Sentry.
3. `src/sentry/api/endpoints/organization_auditlogs.py:71`:
   - `enable_advanced` evaluates `organization_context.member.has_global_access` without checking if `member` is `None`, risking unhandled `AttributeError`.
4. `src/sentry/scripts/spans/add-buffer.lua:46-55` & `src/sentry/spans/buffer.py:197-199, 434`:
   - Changing Redis commands from `sadd`/`scard`/`sunionstore`/`sscan` to `zadd`/`zcard`/`zunionstore`/`zscan` on existing keys `span-buf:s:{...}` causes `WRONGTYPE Operation against a key holding the wrong kind of value` in active clusters.
5. `src/sentry/scripts/spans/add-buffer.lua:62-64` & `src/sentry/spans/buffer.py:443-455`:
   - `zpopmin` removes spans with the lowest `end_timestamp_precise`, evicting root/parent spans and leaving disconnected child spans.
   - Deleting `segment_span_count_exceeded` metrics and logging in `buffer.py:443-455` creates silent data loss. `self.max_segment_spans = 1001` (`buffer.py:150`) is left as dead code.
6. `src/sentry/scripts/spans/add-buffer.lua:30`:
   - Loop limit reduced from 10,000 to 1,000 without explanation, risking recursion cutoff for large traces.
7. `src/sentry/spans/consumers/process/factory.py:140`:
   - Direct subscript `val["end_timestamp_precise"]` causes `KeyError` crashes on payloads omitting the property.
8. `tests/sentry/` (Test Omissions):
   - Zero test coverage added for `OptimizedCursorPaginator`, negative offset handling, or Lua buffer truncation.

## Test Plan
- **Reproduction Tests**:
  - `test_optimized_cursor_paginator_datetime`: Call `OptimizedCursorPaginator` with `datetime` field; assert `TypeError` occurs.
  - `test_negative_offset_queryset_assertion`: Pass `cursor.offset = -5`; assert `AssertionError` in Django ORM.
  - `test_redis_wrongtype_migration`: Seed Redis key with `SADD`, invoke Lua `add-buffer`; assert `WRONGTYPE` error.
- **Regression Gates**:
  - Unit tests for all endpoints inheriting from `BasePaginator`.
  - Integration tests for Kafka span consumer message processing.

## Traceability
- **FR-1**: Traced to `tests/sentry/api/endpoints/test_organization_auditlogs.py` (Missing; must be implemented).
- **FR-2**: Traced to `tests/sentry/api/test_paginator.py` (Missing; must be implemented).
- **FR-3**: Traced to `tests/sentry/spans/test_buffer.py` (Missing; must be implemented).

## Observability & Operability
- **Telemetry**: Restore `spans.buffer.flush_segments.segment_span_count_exceeded` counter.
- **Alerts**: Alert on any Redis `WRONGTYPE` error or consumer unhandled exception rate $>0.01\%$.
- **Runbook**: In the event of buffer stalling, drain Redis queues prior to deploying storage structure alterations.

## Rollout, Flagging & Rollback
- **Plan**: Complete rejection of current commit.
- **Rollback**: Hard revert of commit `e68eff93a954861d43254275df6c1ad7b9565719`. Re-deploy `main` immediately.

## Dependencies & Supply Chain
- N/A: No new external packages or supply chain dependencies introduced in this diff.

---

# Executive Summary

Pull request commit `e68eff93a954861d43254275df6c1ad7b9565719`, titled *"Enhanced Pagination Performance for High-Volume Audit Logs"*, MUST BE REJECTED and CANNOT SHIP. 

Under the guise of an audit log pagination optimization, this change bundles an untested, defective paginator with a breaking architectural overhaul of the Redis span buffering ingestion pipeline. 

The audit log optimization path is completely non-functional: `OptimizedCursorPaginator` assumes numeric floor calculations on `datetime` objects, causing an immediate `TypeError: must be real number, not datetime.datetime` (HTTP 500) whenever invoked on audit logs. Furthermore, it introduces negative offsets into `BasePaginator` under the false claim that Django ORM supports negative slicing; in reality, Django's `QuerySet` raises `AssertionError: Negative indexing is not supported.`, breaking pagination globally across the application.

Concurrently, the smuggled span buffer modifications migrate Redis data structures from `SET` to `ZSET` without a key namespace migration, which will trigger fatal Redis `WRONGTYPE` exceptions and halt Arroyo Kafka consumer processing during a rolling deploy. Finally, the Lua buffer script silently truncates segment trees using `zpopmin`, evicting parent and root spans without logging or metric counters, corrupting distributed trace reconstruction in ClickHouse/Snuba.

The Council unanimously rules **DO NOT SHIP**. The commit must be reverted in full. Any subsequent attempts must split these changes into separate, isolated pull requests adhering to S-01 module boundaries, correct datetime pagination inheritance, key versioning for Redis, and complete unit test coverage.
