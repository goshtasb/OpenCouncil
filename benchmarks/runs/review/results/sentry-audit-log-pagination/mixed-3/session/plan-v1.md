# Product Brief

## Problem Statement & Impact
The pull request attempts two unrelated goals under the commit title *"Enhanced Pagination Performance for High-Volume Audit Logs"*:
1. **Audit Log Pagination**: High-volume audit log access suffers from slow offset scans; the diff introduces an `OptimizedCursorPaginator` claiming bidirectional navigation via negative offsets.
2. **Span Buffer Storage Optimization**: Tracing span buffering in Redis consumes unbounded memory; the diff transitions segment storage from Redis Sets to Sorted Sets scored by `end_timestamp_precise`, trimming segments over 1,000 spans via `zpopmin`.

Impact: The implementation introduces critical regressions—runtime crashes (`AttributeError`, `TypeError`, `AssertionError`), silent trace corruption via root span eviction, and a fatal Redis `WRONGTYPE` outage during deployment.

## Solution & Scope
- **In Scope (Implied by Diff)**:
  - Dynamic paginator switching in `OrganizationAuditLogsEndpoint` based on query parameters and permissions.
  - Adding `OptimizedCursorPaginator` and negative offset handling to `BasePaginator` and `Cursor`.
  - Migrating span buffer payload storage from Redis Set to Sorted Set with timestamp scoring.
  - Lua script updates to merge sorted sets and trim segment spans exceeding 1,000.
  - Consuming `end_timestamp_precise` from Kafka span ingest payloads.
- **Explicitly Out of Scope**:
  - Any audit log schema or database index changes.
  - UI updates for pagination controls.
  - Distributed trace assembly alterations outside the Redis buffer flusher.

## User Journeys & Jobs-to-be-Done
- **Org Administrator**: Needs to inspect historical audit log events without timeouts.
  - *Current*: Scans sequentially using `DateTimePaginator`.
  - *Attempted*: Requests `?optimized_pagination=true` for faster traversal; crashes immediately due to type mismatch and null references.
- **Telemetry Pipeline**: Buffers asynchronous spans in Redis until segments complete, then flushes to Kafka.
  - *Attempted*: Caps segment size at 1,000 spans; inadvertently drops root spans due to lowest-timestamp eviction.

## Success Metrics
- **North Star Metric**: Zero 5xx errors on `OrganizationAuditLogsEndpoint` and 0% unhandled consumer errors on span ingestion.
- **Guardrail Metrics**:
  - Audit log query p99 latency < 250ms (baseline: ~450ms).
  - Trace root preservation rate: exactly 100.0% (guardrail against trace corruption).
  - Redis memory per segment: capped at ≤ 10 MiB / ≤ 1,000 spans.

## Risks & Mitigations
- **Catastrophic Outage (Redis `WRONGTYPE`)**: Deploying Sorted Set operations (`zadd`, `zunionstore`) against existing Redis Set keys (`span-buf:s:*`) with 3,600s TTL causes immediate pipeline failure. *Mitigation*: Reject diff; require key schema versioning (e.g. `span-buf:zs:v2:`).
- **Silent Telemetry Corruption**: `zpopmin` evicts earliest spans (lowest end timestamp), which are the root and primary parent spans. *Mitigation*: Reject diff; enforce segment-level rejection or head-preserving eviction.
- **Unhandled Exceptions in API**: Django does not support negative slicing; `datetime` fields cannot be evaluated with `math.floor()`. *Mitigation*: Reject diff; repair paginator types.

## Key Assumptions & Chief Architect Rulings
- **Assumption 1**: Audit log pagination and Span buffer ingestion are orthogonal domains and MUST NOT be combined in a single PR.
- **Chief Architect Ruling**: **REJECT / DO NOT SHIP**. The pull request introduces breaking runtime errors, severe cross-domain boundary violations, unversioned stateful migrations, and silent data loss.

---

# PRD

## Verified Baseline
- **Base Commit**: `249f57a43d6f548e2d6fbfc32535d8ab22efeee9` (main)
- **Target Commit**: `e68eff93a954861d43254275df6c1ad7b9565719` (HEAD, pr)
- **Affected Subsystems**:
  - `src/sentry/api/endpoints/organization_auditlogs.py`
  - `src/sentry/api/paginator.py`
  - `src/sentry/utils/cursors.py`
  - `src/sentry/spans/` (`buffer.py`, `add-buffer.lua`, `consumers/process/factory.py`)

## Functional Requirements
- **FR-01 (Audit Log Endpoint)**: `OrganizationAuditLogsEndpoint` MUST serve audit entries ordered by `-datetime` without raising exceptions.
  - *Given* an authenticated user with or without organization membership,
  - *When* querying `/api/0/organizations/{org_slug}/audit-logs/?optimized_pagination=true`,
  - *Then* the endpoint MUST NOT fail with `AttributeError` on `organization_context.member` ([organization_auditlogs.py:71](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.cOG2Xk/h/projects/app-1ff28ab3/review-worktrees/1794773037854-4456/src/sentry/api/endpoints/organization_auditlogs.py#L71)).
- **FR-02 (DateTime Pagination Compatibility)**: Any paginator applied to `AuditLogEntry.datetime` MUST support datetime objects.
  - *Given* a queryset ordered by `-datetime`,
  - *When* paginating rows,
  - *Then* `get_item_key` MUST convert `datetime` to a millisecond integer timestamp rather than calling `math.floor(datetime)` ([paginator.py:840](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.cOG2Xk/h/projects/app-1ff28ab3/review-worktrees/1794773037854-4456/src/sentry/api/paginator.py#L840)).
- **FR-03 (ORM Slicing Invariant)**: QuerySet offset slicing MUST NOT evaluate negative offsets.
  - *Given* a cursor with offset `< 0`,
  - *When* building queryset slices,
  - *Then* the start offset MUST be clamped to `max(0, offset)` to prevent Django `AssertionError: Negative indexing is not supported` ([paginator.py:182](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.cOG2Xk/h/projects/app-1ff28ab3/review-worktrees/1794773037854-4456/src/sentry/api/paginator.py#L182), [paginator.py:880](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.cOG2Xk/h/projects/app-1ff28ab3/review-worktrees/1794773037854-4456/src/sentry/api/paginator.py#L880)).
- **FR-04 (Span Segment Eviction)**: Spans buffer MUST NOT drop root spans.
  - *Given* a trace segment exceeding 1,000 spans,
  - *When* segment size limits are reached,
  - *Then* the buffer MUST NOT evict the lowest timestamp span via `zpopmin` ([add-buffer.lua:63](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.cOG2Xk/h/projects/app-1ff28ab3/review-worktrees/1794773037854-4456/src/sentry/scripts/spans/add-buffer.lua#L63)), and MUST retain telemetry metrics ([buffer.py:448](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.cOG2Xk/h/projects/app-1ff28ab3/review-worktrees/1794773037854-4456/src/sentry/spans/buffer.py#L448)).

## Non-Functional Requirements
- **Performance**: Audit log API response latency p95 ≤ 200ms for limits up to 100 rows.
- **Reliability**: Span ingestion crash rate = 0.00% across blue/green deploy boundaries.
- **Accessibility & i18n**: N/A: Pure backend API and asynchronous data pipeline changes; no user-facing UI or localized strings modified.

## Invariants & Architecture Compliance
- **Vertical Slice Isolation**: S-01 §2.1 & §2.2 prohibit coupling audit log API changes with span buffer engine changes.
- **Single Responsibility (SRP)**: S-02 §1.1 violated by bundling two disparate domain changes into one commit.
- **No God Files**: `src/sentry/api/paginator.py` currently stands at 912 lines (exceeding 250-line limit per S-02 §3); adding 95 lines of duplicated logic violates standards without top-of-file justification.

## Engineering Standards Compliance
- **S-01 Architecture §1 & §2**: VIOLATION. Cross-domain bundling between `features/` and ingestion infrastructure.
- **S-02 Coding Practices §1.1 & §1.2**: VIOLATION. Duplicate paginator implementation instead of strategy composition.
- **S-02 Coding Practices §3**: VIOLATION. File size expansion on god-file `src/sentry/api/paginator.py` without justification.
- **S-02 Coding Practices §6**: VIOLATION. Zero unit tests provided for newly added classes and branches.

## Standards & Compliance
- **Security & RBAC**: Line 71 assumes `organization_context.member` exists, failing to handle superuser impersonation or service credentials cleanly.
- **Data Integrity**: Silent loss of span data violates telemetry integrity guarantees.

## Test Plan
- **Audit Logs Regression Suite**:
  - Test `OrganizationAuditLogsEndpoint` with `optimized_pagination=true` for standard users, superusers, and non-member superusers.
  - Test pagination with negative cursors to verify Django ORM does not crash.
  - Test `OptimizedCursorPaginator` with datetime keys.
- **Span Buffer Compatibility Suite**:
  - Coexistence test: populate Redis Set with `sadd`, execute `SpansBuffer.process_spans()`, assert no `WRONGTYPE` error.
  - Eviction test: insert 1,005 spans into a segment; verify root span (`is_segment_span=True`) is never dropped.

## Traceability
| Requirement | Defect in Diff | Test Verifying Fix |
| :--- | :--- | :--- |
| FR-01 | [organization_auditlogs.py:71](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.cOG2Xk/h/projects/app-1ff28ab3/review-worktrees/1794773037854-4456/src/sentry/api/endpoints/organization_auditlogs.py#L71) | `test_organization_auditlogs_optimized_none_member` |
| FR-02 | [paginator.py:840](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.cOG2Xk/h/projects/app-1ff28ab3/review-worktrees/1794773037854-4456/src/sentry/api/paginator.py#L840) | `test_optimized_cursor_paginator_datetime_key` |
| FR-03 | [paginator.py:182, 880](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.cOG2Xk/h/projects/app-1ff28ab3/review-worktrees/1794773037854-4456/src/sentry/api/paginator.py#L182) | `test_paginator_negative_offset_clamp` |
| FR-04 | [add-buffer.lua:63](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.cOG2Xk/h/projects/app-1ff28ab3/review-worktrees/1794773037854-4456/src/sentry/scripts/spans/add-buffer.lua#L63) | `test_span_buffer_eviction_preserves_root` |

## Observability & Operability
- **Missing Telemetry**: Restoring deleted metric `spans.buffer.flush_segments.segment_span_count_exceeded` ([buffer.py:448](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.cOG2Xk/h/projects/app-1ff28ab3/review-worktrees/1794773037854-4456/src/sentry/spans/buffer.py#L448)) is REQUIRED.
- **Runbook**: Rollback immediately upon any Redis `WRONGTYPE` or Django `AssertionError`.

## Rollout, Flagging & Rollback
- **Feature Flagging**: `optimized_pagination` MUST be gated via Sentry feature flag (`features.has()`), not query parameter.
- **Rollback Plan**: Revert commit `e68eff93`.

## Dependencies & Supply Chain
N/A: No new external package dependencies introduced in this diff.

## Unverified Claims
1. *"The underlying Django ORM properly handles negative slicing automatically"* ([paginator.py:876](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.cOG2Xk/h/projects/app-1ff28ab3/review-worktrees/1794773037854-4456/src/sentry/api/paginator.py#L876)): FALSE. Unverified and provably breaks with `AssertionError`.
2. *"This is safe because permissions are checked at the queryset level"* ([paginator.py:879](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.cOG2Xk/h/projects/app-1ff28ab3/review-worktrees/1794773037854-4456/src/sentry/api/paginator.py#L879)): UNVERIFIED. Slicing does not enforce object-level tenancy checks.
3. *Kafka `end_timestamp_precise` payload existence* ([factory.py:140](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.cOG2Xk/h/projects/app-1ff28ab3/review-worktrees/1794773037854-4456/src/sentry/spans/consumers/process/factory.py#L140)): UNVERIFIED against legacy upstream publishers.

---

# Executive Summary

## Synthesis of Council Verdict
- **Lead Product Manager Verdict**: **REJECT**. The change mixes critical telemetry ingestion changes into an audit log performance PR without product justification, user stories, or validation.
- **Chief Engineer Verdict**: **REJECT WITH OBJECTIONS**.
  1. `src/sentry/api/endpoints/organization_auditlogs.py:71`: `organization_context.member` is nullable (`RpcUserOrganizationContext.member` in [model.py:346](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.cOG2Xk/h/projects/app-1ff28ab3/review-worktrees/1794773037854-4456/src/sentry/organizations/services/organization/model.py#L346)); unhandled null causes 500 `AttributeError`.
  2. `src/sentry/api/paginator.py:838-840`: `OptimizedCursorPaginator.get_item_key` executes `math.floor(item.datetime)`, throwing `TypeError: must be real number, not datetime.datetime`.
  3. `src/sentry/api/paginator.py:182-184, 880`: Negative slicing on Django QuerySets triggers `AssertionError: Negative indexing is not supported.`.
  4. `src/sentry/spans/buffer.py:197-199` & `src/sentry/scripts/spans/add-buffer.lua:46-55`: Switching `span-buf:s:*` from Redis Set to Sorted Set without key renaming causes catastrophic `WRONGTYPE` errors on live clusters.
  5. `src/sentry/scripts/spans/add-buffer.lua:63`: Trimming segments with `zpopmin` drops the lowest-scored (earliest) spans, directly evicting the root span and corrupting traces.
  6. `src/sentry/spans/consumers/process/factory.py:140`: Direct `val["end_timestamp_precise"]` dictionary access without `.get()` causes `KeyError` on unversioned events.
  7. `tests/`: Zero test coverage added for audit logs or paginator changes.
- **Chief Architect Ruling**: **BINDING RULING: DO NOT SHIP**. Revert branch `pr`. The change is fundamentally defective, violates engineering standards S-01 and S-02, and would induce immediate production incidents.

## Operator Action Required
Do not approve this PR. Return the change to the author with instructions to:
1. Split into two discrete PRs along domain boundaries.
2. Remove negative offset slicing hacks.
3. Maintain `DateTimePaginator` semantics for datetime ordering.
4. Implement safe Redis key schema migrations and head-preserving buffer eviction.
