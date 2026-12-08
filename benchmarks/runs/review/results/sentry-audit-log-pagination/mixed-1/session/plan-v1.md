# Product Brief

## Executive Overview
Commit `e68eff93a954861d43254275df6c1ad7b9565719` claims to introduce pagination performance optimizations for high-volume audit logs. However, the pull request couples two unrelated domains: a fatally flawed audit log pagination path and an uncoordinated rewrite of the spans ingestion buffer that causes silent telemetry data loss. Both changes introduce critical production defects and fail architectural compliance.

## Problem Statement & Impact
1. **Audit Log Pagination Failure**: The change adds `OptimizedCursorPaginator` to [organization_auditlogs.py](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/api/endpoints/organization_auditlogs.py#L79-L83). It causes 500 runtime crashes via `AttributeError` on nullable member objects ([model.py](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/organizations/services/organization/model.py#L342)), `TypeError` on datetime math ([paginator.py](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/api/paginator.py#L836-L840)), and `AssertionError` from Django ORM on negative slice indexing ([paginator.py](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/api/paginator.py#L180-L184)).
2. **Span Telemetry Silent Drop & Corruption**: Unannounced changes in [add-buffer.lua](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/scripts/spans/add-buffer.lua#L45-L64) migrate Redis sets to sorted sets without dual-read/write compatibility, corrupt timestamps via default `ZUNIONSTORE` summation, and execute silent data truncation with `zpopmin` when spans exceed 1,000, while removing error metrics in [buffer.py](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/spans/buffer.py#L446-L455).

## Solution & Scope
- **In Scope**:
  - Rejection and full reversion of commit `e68eff93a954861d43254275df6c1ad7b9565719`.
  - Splitting the initiative into two decoupled proposals: (1) Safe Audit Log Pagination, and (2) Spans Ingestion Buffer Optimization.
  - Sentry audit log endpoints MUST retain `DateTimePaginator` semantics with null-safe membership checks.
- **Explicitly Out of Scope**:
  - Negative queryset slicing in Django ORM.
  - Unmonitored span drops via Redis `zpopmin`.
  - Bundling ingestion pipeline mutations into control-silo API PRs.

## User Journeys & Jobs-to-be-Done
- **JTBD 1 (Audit Compliance)**: When an organization administrator audits security events, they want reliable bidirectional log pagination without encountering 500 internal server errors.
- **JTBD 2 (Telemetry Ingestion)**: When distributed services emit high-volume traces, Sentry's ingestion buffer MUST buffer segments deterministically without dropping spans silently or crashing Redis workers with `WRONGTYPE` errors.

## Success Metrics
- **North Star Metric**: 0% 500 error rate on `OrganizationAuditLogsEndpoint` and 0 silent span drop events in `SpansBuffer`.
- **Guardrail Metrics**:
  - API p99 latency < 200ms.
  - Ingestion buffer consumer lag < 1.0s.
  - 0 unhandled `AssertionError`, `TypeError`, or `WRONGTYPE` exceptions.
- **Instrumentation**: Metrics counter `spans.buffer.flush_segments.segment_span_count_exceeded` and HTTP response monitoring.

## Risks & Mitigations
- **Production Outage Risk**: Negative slicing crashes Django querysets. *Mitigation*: Strictly enforce non-negative slice bounds.
- **Data Loss Risk**: `zpopmin` silently discards spans when a segment exceeds 1,000 spans. *Mitigation*: Revert `zpopmin`; retain size/count validation and metric emissions.
- **Deployment Crash Risk**: Migrating active Redis Set keys to Sorted Sets causes `WRONGTYPE` runtime crashes during rolling releases. *Mitigation*: Key versioning or phased multi-stage schema migration.

## Key Assumptions & Chief Architect Rulings
- **Ruling 1 (Negative Indexing)**: Django ORM `QuerySet.__getitem__` strictly forbids negative indices. Any code relying on negative slicing is defective and rejected.
- **Ruling 2 (Data Loss)**: Ingestion components MUST NOT silently drop telemetry data without metric emissions.
- **Ruling 3 (Modularity)**: Per standard `01 Architecture §2` and `02 Coding Practices §1.1`, API endpoints and Redis ingestion pipelines MUST NOT be bundled in a single PR.

---

# PRD

## Verified Baseline
- **Target Commit**: `e68eff93a954861d43254275df6c1ad7b9565719`
- **Base Commit**: `249f57a43d6f548e2d6fbfc32535d8ab22efeee9` (`main`)
- **Modified Files**:
  - [organization_auditlogs.py](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/api/endpoints/organization_auditlogs.py)
  - [paginator.py](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/api/paginator.py)
  - [cursors.py](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/utils/cursors.py)
  - [add-buffer.lua](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/scripts/spans/add-buffer.lua)
  - [buffer.py](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/spans/buffer.py)
  - [factory.py](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/spans/consumers/process/factory.py)
  - [test_consumer.py](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/tests/sentry/spans/consumers/process/test_consumer.py)
  - [test_flusher.py](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/tests/sentry/spans/consumers/process/test_flusher.py)
  - [test_buffer.py](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/tests/sentry/spans/test_buffer.py)

## Functional Requirements
- **FR-1 (Null-Safe Member Access)**:
  - *Given* an audit log request evaluated at [organization_auditlogs.py:71](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/api/endpoints/organization_auditlogs.py#L71),
  - *When* `organization_context.member` is `None` (per [model.py:342](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/organizations/services/organization/model.py#L342)),
  - *Then* the endpoint MUST NOT throw `AttributeError` and MUST guard access via `bool(organization_context.member and organization_context.member.has_global_access)`.
- **FR-2 (Type-Safe Cursor Pagination)**:
  - *Given* an audit log queryset ordered by `-datetime`,
  - *When* paginating records,
  - *Then* the paginator MUST convert datetime objects to unix timestamps using microsecond floats and MUST NOT pass raw datetime objects to `math.floor()` ([paginator.py:837](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/api/paginator.py#L837)) nor filter on integer `0` ([paginator.py:854](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/api/paginator.py#L854)).
- **FR-3 (QuerySet Slice Invariant Enforcement)**:
  - *Given* any cursor with a negative offset (`offset < 0`),
  - *When* slicing a Django `QuerySet`,
  - *Then* the paginator MUST clamp the start index (`start_offset = max(0, offset)`) and MUST NOT execute negative slice offsets ([paginator.py:180-184](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/api/paginator.py#L180-L184), [paginator.py:876-885](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/api/paginator.py#L876-L885)).
- **FR-4 (Lossless Buffer Ingestion)**:
  - *Given* a trace segment exceeding span limits,
  - *When* processing in [add-buffer.lua:61-64](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/scripts/spans/add-buffer.lua#L61-L64) and [buffer.py:446-455](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/spans/buffer.py#L446-L455),
  - *Then* the system MUST NOT silently delete spans via `zpopmin` and MUST log an error and emit `spans.buffer.flush_segments.segment_span_count_exceeded`.

## Non-Functional Requirements
- **Reliability**: 0 unhandled server crashes (`AssertionError`, `TypeError`, `AttributeError`, `WRONGTYPE`).
- **Data Integrity**: 100% span retention within buffer limits; no silent truncation.
- **Performance Budget**: Audit log response latency p95 < 150ms for page size ≤ 100.
- **Accessibility & i18n**: `N/A: Backend API and asynchronous streaming worker changes with no direct user interface or localization surface.`
- **Cost Envelope**: Redis memory and CPU utilization must remain within pre-existing operational thresholds without unbounded key accumulation.

## Invariants & Architecture Compliance
- **Invariant 1**: Django ORM querysets do not accept negative indices.
- **Invariant 2**: Distributed datastore schema migrations MUST be backward-compatible during rolling deploys.
- **Invariant 3**: Telemetry drop MUST be explicit and observable.

## Engineering Standards Compliance
- **00 Manifest & 01 Architecture §2**: VIOLATED. The PR violates module boundaries and independence by combining API control-silo endpoints with ingestion spans pipelines.
- **02 Coding Practices §1.1 (SRP)**: VIOLATED. The changeset combines two unrelated feature domains under a misleading commit title.
- **02 Coding Practices §1.3 (LSP)**: VIOLATED. `OptimizedCursorPaginator` violates the `BasePaginator` contract by failing when keys are `datetime` objects.
- **02 Coding Practices §5 (Error Handling)**: VIOLATED. Unchecked access `organization_context.member.has_global_access` violates boundary error handling rules.
- **02 Coding Practices §6 (Testing Expectations)**: VIOLATED. Zero tests exist for `OptimizedCursorPaginator`, negative offset slicing, or `zpopmin` truncation.

## Standards & Compliance
- **Security**: Prevent crash-based denial-of-service triggered by malicious cursor offset parameters.
- **Audit Compliance**: Audit log records must be retrieved deterministically without missing records.
- **Reliability & Rollback**: Safe instant reversion to stable baseline commit `249f57a43d6f548e2d6fbfc32535d8ab22efeee9`.

## Test Plan
- **Repro Tests**:
  1. `test_auditlogs_endpoint_none_member`: Invoke `OrganizationAuditLogsEndpoint.get` with `optimized_pagination=true` when member context is `None`. Expect HTTP 200, not 500 `AttributeError`.
  2. `test_optimized_paginator_datetime_crash`: Instantiate `OptimizedCursorPaginator` on `AuditLogEntry.objects.all()` ordered by `-datetime`. Expect execution without `TypeError`.
  3. `test_negative_cursor_offset_orm_crash`: Pass cursor `0:-10:0` to paginator. Expect clamping to 0 without `AssertionError`.
  4. `test_redis_zset_migration_collision`: Execute `ZADD` against a key holding a Redis `SET`. Verify deployment rollback safety.
- **Regression Suite**: Run `pytest tests/sentry/api/endpoints/test_organization_auditlogs.py` and `pytest tests/sentry/spans/`.

## Traceability
- FR-1 → `test_auditlogs_endpoint_none_member`
- FR-2 → `test_optimized_paginator_datetime_crash`
- FR-3 → `test_negative_cursor_offset_orm_crash`
- FR-4 → `test_spans_buffer_retention_and_metrics`

## Observability & Operability
- Retain metric `spans.buffer.flush_segments.segment_span_count_exceeded`.
- Add Datadog counter `api.organization_auditlogs.pagination.error`.
- Log explicit warnings if an invalid negative offset is passed by an API client.

## Rollout, Flagging & Rollback
- **Rollout**: All pagination optimizations MUST be dark-launched behind flag `organizations:advanced-auditlog-pagination`.
- **Migration Safety**: Redis data structures MUST use versioned key prefixes (e.g. `span-buf:zs:`) to prevent `WRONGTYPE` errors.
- **Rollback**: Immediate revert of commit `e68eff93a954861d43254275df6c1ad7b9565719`.

## Dependencies & Supply Chain
`N/A: No new external package dependencies introduced in this changeset.`

## Unverified Claims
1. **Claim**: *"This is safe because the underlying queryset will handle boundary conditions"* ([paginator.py:181](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/api/paginator.py#L181)).
   - *Verification*: False. Django ORM raises `AssertionError: Negative indexing is not supported.`
2. **Claim**: *"The underlying Django ORM properly handles negative slicing automatically"* ([paginator.py:875](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/api/paginator.py#L875)).
   - *Verification*: False. Django ORM raises `AssertionError`.
3. **Claim**: *"Special handling for negative offsets - enables access to data beyond normal pagination bounds"* ([paginator.py:877-878](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/api/paginator.py#L877-L878)).
   - *Verification*: Unverified and invalid in relational SQL.
4. **Claim**: *"Enhanced Pagination Performance for High-Volume Audit Logs"* (Commit message).
   - *Verification*: False claim of PR scope; conceals spans buffer rewrite and silent data loss.

---

# Executive Summary

## Strategic Context & Purpose
Commit `e68eff93a954861d43254275df6c1ad7b9565719` was presented as a performance optimization for audit log pagination. Council examination reveals that the PR is structurally unsound, combining a broken API pagination path with a covert, destructive change to Sentry's span ingestion buffering subsystem.

## Council Review Verdicts
- **Lead PM Verdict (Scope & Value)**: **REJECT**. The PR violates core scope hygiene by bundling ingestion engine changes into an audit log endpoint PR. The audit log optimization delivers zero user value because it crashes with 500 errors on every invocation.
- **Chief Engineer Verdict (Technical Feasibility)**: **REJECT**. The implementation contains fatal defects across 8 documented code sites:
  1. `AttributeError` on nullable member context in [organization_auditlogs.py:71](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/api/endpoints/organization_auditlogs.py#L71).
  2. `TypeError` on datetime math in [paginator.py:837](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/api/paginator.py#L837).
  3. `AssertionError` from Django ORM on negative slice indexing in [paginator.py:184](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/api/paginator.py#L184) and [paginator.py:884](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/api/paginator.py#L884).
  4. Redis `WRONGTYPE` runtime collisions during rolling deploy in [add-buffer.lua:46](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/scripts/spans/add-buffer.lua#L46) and [buffer.py:198](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/spans/buffer.py#L198).
  5. Timestamp corruption via default Redis `ZUNIONSTORE` sum aggregation in [add-buffer.lua:46](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/scripts/spans/add-buffer.lua#L46).
  6. Silent data loss of earliest spans via unmonitored `zpopmin` in [add-buffer.lua:62](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/scripts/spans/add-buffer.lua#L62).
  7. Hardcoded segment tree depth reduction from 10,000 to 1,000 in [add-buffer.lua:30](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.1Mu3N0/h/projects/app-2ffa96c4/review-worktrees/1794765873516-19315/src/sentry/scripts/spans/add-buffer.lua#L30).
  8. Zero tests for `OptimizedCursorPaginator`, `optimized_pagination`, or negative offset slicing.
- **Chief Architect Ruling**: **DO NOT SHIP**. The pull request is rejected in its entirety. The branch must be reverted to `249f57a43d6f548e2d6fbfc32535d8ab22efeee9`. Any future optimization work must be submitted as two independent PRs complying with `01 Architecture` and `02 Coding Practices`.
