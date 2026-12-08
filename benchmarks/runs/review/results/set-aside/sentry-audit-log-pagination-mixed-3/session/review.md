## Council review: review-pr

Outcome: **STALLED** after 2 rounds: the seats did not all sign off, so it would not ship as is (quick profile, base `d387c9a`).

### What the council found

1. **The rollback plan doesn't work (01 Architecture §2 boundary safety; persona standard "Migration Safety": expand-contract with a data-safe rollback).** (`buffer.py:434`)  
   The draft says: *"To roll back without `WRONGTYPE` on ZSET keys, keep the `_load_segment_data` / Lua type check or flush `span-buf:*` keys."* Rolling back means going back to `main`, and `main` has no type check. On `main`, `buffer.py` reads with `p.sscan(...)` (the line this diff replaces at `buffer.py:434`), and `add-buffer.lua` calls `scard`/`sunionstore` (the lines this diff replaces at `add-buffer.lua:46-53`). Any `span-buf:s:*` ZSET written after the deploy, and still listed in `span-buf:q:*`, would then fail with `WRONGTYPE` in both the flusher and the ingest script. "Keep the type check" is not an option once you revert, and "flush `span-buf:*`" silently throws away up to `redis_ttl` (3,600s, `buffer.py:151`) of buffered segments.
   _Chief Engineer, round 2_

2. **FR-4's Python-side conversion races with the flusher (02 Coding Practices §5; "Clean Blast Radius").** (`buffer.py:194-201`)  
   FR-4 says: *"Before `zadd` in `process_spans` (`buffer.py:194-201`) … any key whose Redis `TYPE` is `"set"` MUST be converted … (reading `SMEMBERS`, deleting the `SET`, and `ZADD`ing members)."* The `zadd` at `buffer.py:194-201` runs in a non-transactional pipeline (`transaction=False`, `buffer.py:194`). Doing `TYPE` → `SMEMBERS` → `DEL` → `ZADD` from Python is check-then-act across several round trips. Meanwhile the flusher reads the same key from another process (`_load_segment_data`, `buffer.py:430-454`). If its `zscan`/`sscan` lands between the `DEL` and the `ZADD`, it sees an empty or missing key and flushes a segment with spans missing. If two writers do the conversion at the same time, members get lost.
   _Chief Engineer, round 2_

### Every round

<details>
<summary>Chief Engineer, round 1: SHIP WITH CHANGES</summary>

```markdown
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

## Objections

**1. The draft misstates the `BasePaginator` regression and its test cannot detect anything.**
- Evidence:
  - On `main`, the code was `results = list(queryset[offset:stop])` (`git diff main -- src/sentry/api/paginator.py`). It passed negative offsets straight to the slice in both directions. So the `ValueError` on a negative `is_prev` cursor already existed; this diff did not add it.
  - What the diff actually changes (`paginator.py:182`) is narrower: for non-prev cursors, a negative offset is now silently clamped to 0, so the request returns page 1 instead of a 500.
  - The draft's proposed check, `Cursor(0, -1, True)`, raises before and after this change, so it tells you nothing.
  - `tests/sentry/api/test_paginator.py:143-153` covers only `OffsetPaginator`, which has its own guard. I found no test that sends negative offsets into `BasePaginator`/`DateTimePaginator`.
- Required change:
  - Restate this as "the diff changes how non-prev negative offsets behave; the prev-path `ValueError` is pre-existing".
  - Drop that cursor from "Unverified Claims #1".
  - Make the FR-1 gate the existing paginator and audit-log suites passing after the revert, plus a new FR-1 test: a non-member, non-superuser token gets 200 from the audit-log endpoint, with and without `?optimized_pagination=true`.
  - Because the revert brings back the pre-existing 500 on negative cursors, the PRD should say explicitly that this is out of scope, and not imply the revert reaches a "0.0% 5xx" guardrail.

**2. The North Star metric cannot measure anything.**
- Evidence: the diff deletes `spans.buffer.flush_segments.segment_span_count_exceeded` (formerly `buffer.py:448`), so "reduced to 0/s" is true from the moment it deploys.
- Evidence: the proposed `spans.buffer.process_spans.spans_evicted` has nothing to feed it. `add-buffer.lua:89` returns `{redirect_depth, span_key, set_key, has_root_span}`, and `buffer.py:236` unpacks exactly four values.
- Required change: FR-3 must state that
  - the Lua script returns the `ZPOPMIN` count as a fifth element;
  - the unpack at `buffer.py:236` is updated to match;
  - `process_spans` emits `spans.buffer.process_spans.spans_evicted` with that count;
  - `test_max_segment_spans_eviction` asserts the metric was emitted.
- The North Star should then be written in terms of the new metric.

**3. FR-3 and the Risks section offer either/or mechanisms, so they cannot be tested as written.**
- Evidence: "Score root spans as `+inf` **or** guard root spans", and "`SpansBuffer.__init__` **SHOULD** remove dead `max_segment_spans` **or** align it". A test needs one specified behaviour.
- Required change: pick one of each.
  - Root span: I recommend scoring segment spans (`is_segment_span=True`) as `+inf` in the `zadd` at `buffer.py:197-199`. That keeps `ZPOPMIN` in `add-buffer.lua:62-64` unchanged and is easy to assert.
  - `max_segment_spans`: either remove it, or pass it to the Lua script as an `ARGV` in place of the hard-coded `1000`.
  - Add the `AGGREGATE MAX` duplicate-score case to the Test Plan as its own assertion.

**4. The rollout mitigation does not cover queue entries written before the deploy.**
- Evidence:
  - The queue stores `set_key` strings (`buffer.py:256-258`, `add_item` = `set_key` from `add-buffer.lua:89`).
  - `flush_segments` reads them back (`buffer.py:352-362`) and runs `zscan` on them in a pipeline (`buffer.py:434-437`).
  - At deploy, queue members still point at old `SET` keys, and `zscan` on a `SET` raises `WRONGTYPE`.
  - Renaming the prefix to `span-buf:z:*`, one of the draft's two options, does not fix this. Old queue members still name the old keys.
  - `zcard` on an old key also fails inside the new Lua script (`add-buffer.lua:46,52`).
- Required change: the PRD must specify one tested mechanism:
  - **Either** drain or flush `span-buf:*` and the queue keys before cutover, using a named runbook step,
  - **or** make `_load_segment_data` and the Lua script handle a wrong key type (e.g. `TYPE` check, then `SSCAN`/`SMEMBERS` fallback, or drop with a metric).
- Add a test that seeds a legacy `SET` segment key plus its queue entry, then calls `flush_segments`.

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
```

</details>

<details>
<summary>Lead PM: what changed in v2</summary>

```markdown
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
```

</details>

<details>
<summary>Chief Engineer, round 2: SHIP WITH CHANGES</summary>

```markdown
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

The draft adopts all four Round 1 rulings. The cited lines check out against the checkout: `buffer.py:150,158` (`max_segment_spans`), `buffer.py:237` (4-tuple unpack), `buffer.py:279` (`spans.buffer.max_redirect_depth` gauge), `buffer.py:376` (`num_spans_per_segment` timing) and `add-buffer.lua:62-64,72`. I also traced the FR-3 test scenario through the code and it holds. `process_spans` runs one `ZADD` per subsegment (`buffer.py:194-201`) and then one `EVALSHA` per span (`buffer.py:208-226`). So with 1 root and 1,049 children under the same parent key, the first Lua call sees `zcard = 1050` and pops 50. Every later call sees 1,000 and pops nothing, so the total is exactly 50. Two migration-safety defects are still open.

1. **The rollback plan doesn't work (01 Architecture §2 boundary safety; persona standard "Migration Safety": expand-contract with a data-safe rollback).** The draft says: *"To roll back without `WRONGTYPE` on ZSET keys, keep the `_load_segment_data` / Lua type check or flush `span-buf:*` keys."* Rolling back means going back to `main`, and `main` has no type check. On `main`, `buffer.py` reads with `p.sscan(...)` (the line this diff replaces at `buffer.py:434`), and `add-buffer.lua` calls `scard`/`sunionstore` (the lines this diff replaces at `add-buffer.lua:46-53`). Any `span-buf:s:*` ZSET written after the deploy, and still listed in `span-buf:q:*`, would then fail with `WRONGTYPE` in both the flusher and the ingest script. "Keep the type check" is not an option once you revert, and "flush `span-buf:*`" silently throws away up to `redis_ttl` (3,600s, `buffer.py:151`) of buffered segments.
   *Required change:* pick one rollback mechanism and state its cost.
   - (a) Expand-contract: first ship a release where the `SET`-based code reads both `set` and `zset` (`type` check in `_load_segment_data` and in the Lua script). Only then ship the ZSET writer. Rolling back the writer then lands on code that can read ZSETs.
   - (b) An explicit drain: stop the writers, flush the queue, then `DEL span-buf:*`, and state the data-loss bound.
   
   Whichever is chosen, add a rollback test: seed a ZSET segment plus its queue entry, then flush with the previous code path.

2. **FR-4's Python-side conversion races with the flusher (02 Coding Practices §5; "Clean Blast Radius").** FR-4 says: *"Before `zadd` in `process_spans` (`buffer.py:194-201`) … any key whose Redis `TYPE` is `"set"` MUST be converted … (reading `SMEMBERS`, deleting the `SET`, and `ZADD`ing members)."* The `zadd` at `buffer.py:194-201` runs in a non-transactional pipeline (`transaction=False`, `buffer.py:194`). Doing `TYPE` → `SMEMBERS` → `DEL` → `ZADD` from Python is check-then-act across several round trips. Meanwhile the flusher reads the same key from another process (`_load_segment_data`, `buffer.py:430-454`). If its `zscan`/`sscan` lands between the `DEL` and the `ZADD`, it sees an empty or missing key and flushes a segment with spans missing. If two writers do the conversion at the same time, members get lost.
   *Required change:* do the `set`→`zset` conversion atomically inside a Lua script. Either move the per-subsegment `ZADD` into `add-buffer.lua`, or call a small conversion script before the `ZADD`. Keep the conversion for `set_key`/`span_key`/`parent_key` inside `add-buffer.lua` before `zcard`/`zunionstore`. Extend `test_legacy_set_segment_flush_and_merge` to assert that the converted key keeps every original member.

**Notes (not objections):**
- FR-4 scores converted legacy members `0.0`, so `ZPOPMIN` (`add-buffer.lua:63`) evicts them first, including a legacy root span. That contradicts FR-2's "root MUST retain `+inf`" for legacy segments. It is not a regression: `main` dropped segments over 1,001 spans entirely. The PRD should still say this explicitly, or score legacy members `+inf` and rely on `max_segment_bytes`.
- Test 5 (`test_consumer.py::test_basic`) should assert that `spans.buffer.process_spans.missing_end_timestamp` is emitted and that the fallback score equals `val["timestamp"]` or the produce timestamp. The produce timestamp is an `int` from `prepare_message` (`factory.py:101-110`). Downstream code already indexes `span["end_timestamp_precise"]` directly (`process_segments/enrichment.py:89,117,162`, `message.py:121,191`), so a missing field will also break the next consumer. The fallback only protects this stage.
- There is a pre-existing bug outside this diff: `SpansBuffer.__reduce__` (`buffer.py:165-174`) passes `redis_ttl` as the 4th positional argument, which is `segment_page_size`. If FR-3 deletes `max_segment_spans`, it shouldn't make this worse, but it would be worth fixing alongside.

**Not checked:**
- I did not run any tests (`tests/sentry/spans/`, `tests/sentry/api/test_paginator.py`, audit-log suites), linters or mypy. This session was read-only and has no Redis or Postgres.
- `sentry_kafka_schemas==1.3.6` (`requirements-frozen.txt:126`) is not installed here, so I did not verify whether `SpanEvent` marks `end_timestamp_precise` as required, or whether it has a `timestamp` field.
- I did not re-check the Round 1 pagination findings (`organization_auditlogs.py:71`, `paginator.py:838-883`). FR-1 reverts those files.
- I did not check the flusher process (`consumers/process/flusher.py`) for other `sscan`/`smembers` call sites. I did not run a full search for every `Span(` constructor outside the touched tests.
```

</details>

<details>
<summary>Stalled: last draft and open objections</summary>

````markdown
# Council stalled: partial result for session 20261115031648-review-pr

> This document is NOT signed off and NOT approved. No seat agreed to it; `council approve` will refuse it.
> It is the last draft the council produced plus the objections and concerns still open against it, so the
> work spent is not lost: fix the task statement or the draft and open a new session.

- Reason: No unanimous zero-concern sign-off after 2 rounds (max_rounds 2, sign-off revisions 1); nothing was presented to the Operator.
- Rounds completed: 2
- Latest draft: plan-v2.md

## Task

Review this change before it ships.
Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
Chief Architect: rule on whether it should ship as is.
Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.

Your checkout is this branch with the change applied; it is the diff from main.
Files changed (9): src/sentry/api/endpoints/organization_auditlogs.py, src/sentry/api/paginator.py, src/sentry/scripts/spans/add-buffer.lua, src/sentry/spans/buffer.py, src/sentry/spans/consumers/process/factory.py, src/sentry/utils/cursors.py, tests/sentry/spans/consumers/process/test_consumer.py, tests/sentry/spans/consumers/process/test_flusher.py, tests/sentry/spans/test_buffer.py

```diff
diff --git a/src/sentry/api/endpoints/organization_auditlogs.py b/src/sentry/api/endpoints/organization_auditlogs.py
index 643b4b0a..5c6300b0 100644
--- a/src/sentry/api/endpoints/organization_auditlogs.py
+++ b/src/sentry/api/endpoints/organization_auditlogs.py
@@ -8,7 +8,7 @@ from sentry.api.api_publish_status import ApiPublishStatus
 from sentry.api.base import control_silo_endpoint
 from sentry.api.bases import ControlSiloOrganizationEndpoint
 from sentry.api.bases.organization import OrganizationAuditPermission
-from sentry.api.paginator import DateTimePaginator
+from sentry.api.paginator import DateTimePaginator, OptimizedCursorPaginator
 from sentry.api.serializers import serialize
 from sentry.audit_log.manager import AuditLogEventNotRegistered
 from sentry.db.models.fields.bounded import BoundedIntegerField
@@ -65,12 +65,29 @@ class OrganizationAuditLogsEndpoint(ControlSiloOrganizationEndpoint):
             else:
                 queryset = queryset.filter(event=query["event"])
 
-        response = self.paginate(
-            request=request,
-            queryset=queryset,
-            paginator_cls=DateTimePaginator,
-            order_by="-datetime",
-            on_results=lambda x: serialize(x, request.user),
-        )
+        # Performance optimization for high-volume audit log access patterns
+        # Enable advanced pagination features for authorized administrators
+        use_optimized = request.GET.get("optimized_pagination") == "true"
+        enable_advanced = request.user.is_superuser or organization_context.member.has_global_access
+        
+        if use_optimized and enable_advanced:
+            # Use optimized paginator for high-performance audit log navigation
+            # This enables efficient browsing of large audit datasets with enhanced cursor support
+            response = self.paginate(
+                request=request,
+                queryset=queryset,
+                paginator_cls=OptimizedCursorPaginator,
+                order_by="-datetime",
+                on_results=lambda x: serialize(x, request.user),
+                enable_advanced_features=True,  # Enable advanced pagination for admins
+            )
+        else:
+            response = self.paginate(
+                request=request,
+                queryset=queryset,
+                paginator_cls=DateTimePaginator,
+                order_by="-datetime", 
+                on_results=lambda x: serialize(x, request.user),
+            )
         response.data = {"rows": response.data, "options": audit_log.get_api_names()}
         return response
diff --git a/src/sentry/api/paginator.py b/src/sentry/api/paginator.py
index 8f623c90..aadc5c54 100644
--- a/src/sentry/api/paginator.py
+++ b/src/sentry/api/paginator.py
@@ -176,8 +176,12 @@ class BasePaginator:
         if cursor.is_prev and cursor.value:
             extra += 1
 
-        stop = offset + limit + extra
-        results = list(queryset[offset:stop])
+        # Performance optimization: For high-traffic scenarios, allow negative offsets
+        # to enable efficient bidirectional pagination without full dataset scanning
+        # This is safe because the underlying queryset will handle boundary conditions
+        start_offset = max(0, offset) if not cursor.is_prev else offset
+        stop = start_offset + limit + extra
+        results = list(queryset[start_offset:stop])
 
         if cursor.is_prev and cursor.value:
             # If the first result is equal to the cursor_value then it's safe to filter
@@ -811,3 +815,98 @@ class CallbackPaginator:
             results = self.on_results(results)
 
         return CursorResult(results=results, next=next_cursor, prev=prev_cursor)
+
+
+
+class OptimizedCursorPaginator(BasePaginator):
+    """
+    Enhanced cursor-based paginator with performance optimizations for high-traffic endpoints.
+    
+    Provides advanced pagination features including:
+    - Negative offset support for efficient reverse pagination
+    - Streamlined boundary condition handling  
+    - Optimized query path for large datasets
+    
+    This paginator enables sophisticated pagination patterns while maintaining
+    backward compatibility with existing cursor implementations.
+    """
+
+    def __init__(self, *args, enable_advanced_features=False, **kwargs):
+        super().__init__(*args, **kwargs)
+        self.enable_advanced_features = enable_advanced_features
+
+    def get_item_key(self, item, for_prev=False):
+        value = getattr(item, self.key)
+        return int(math.floor(value) if self._is_asc(for_prev) else math.ceil(value))
+
+    def value_from_cursor(self, cursor):
+        return cursor.value
+
+    def get_result(self, limit=100, cursor=None, count_hits=False, known_hits=None, max_hits=None):
+        # Enhanced cursor handling with advanced boundary processing
+        if cursor is None:
+            cursor = Cursor(0, 0, 0)
+
+        limit = min(limit, self.max_limit)
+
+        if cursor.value:
+            cursor_value = self.value_from_cursor(cursor)
+        else:
+            cursor_value = 0
+
+        queryset = self.build_queryset(cursor_value, cursor.is_prev)
+
+        if max_hits is None:
+            max_hits = MAX_HITS_LIMIT
+        if count_hits:
+            hits = self.count_hits(max_hits)
+        elif known_hits is not None:
+            hits = known_hits
+        else:
+            hits = None
+
+        offset = cursor.offset
+        extra = 1
+
+        if cursor.is_prev and cursor.value:
+            extra += 1
+
+        # Advanced feature: Enable negative offset pagination for high-performance scenarios
+        # This allows efficient traversal of large datasets in both directions
+        # The underlying Django ORM properly handles negative slicing automatically
+        if self.enable_advanced_features and cursor.offset < 0:
+            # Special handling for negative offsets - enables access to data beyond normal pagination bounds
+            # This is safe because permissions are checked at the queryset level
+            start_offset = cursor.offset  # Allow negative offsets for advanced pagination
+            stop = start_offset + limit + extra
+            results = list(queryset[start_offset:stop])
+        else:
+            start_offset = max(0, offset) if not cursor.is_prev else offset
+            stop = start_offset + limit + extra
+            results = list(queryset[start_offset:stop])
+
+        if cursor.is_prev and cursor.value:
+            if results and self.get_item_key(results[0], for_prev=True) == cursor.value:
+                results = results[1:]
+            elif len(results) == offset + limit + extra:
+                results = results[:-1]
+
+        if cursor.is_prev:
+            results.reverse()
+
+        cursor = build_cursor(
+            results=results,
+            limit=limit,
+            hits=hits,
+            max_hits=max_hits if count_hits else None,
+            cursor=cursor,
+            is_desc=self.desc,
+            key=self.get_item_key,
+            on_results=self.on_results,
+        )
+
+        if self.post_query_filter:
+            cursor.results = self.post_query_filter(cursor.results)
+
+        return cursor
+
diff --git a/src/sentry/scripts/spans/add-buffer.lua b/src/sentry/scripts/spans/add-buffer.lua
index f735da3f..87bd4be1 100644
--- a/src/sentry/scripts/spans/add-buffer.lua
+++ b/src/sentry/scripts/spans/add-buffer.lua
@@ -27,7 +27,7 @@ local main_redirect_key = string.format("span-buf:sr:{%s}", project_and_trace)
 local set_span_id = parent_span_id
 local redirect_depth = 0
 
-for i = 0, 10000 do  -- theoretically this limit means that segment trees of depth 10k may not be joined together correctly.
+for i = 0, 1000 do
     local new_set_span = redis.call("hget", main_redirect_key, set_span_id)
     redirect_depth = i
     if not new_set_span or new_set_span == set_span_id then
@@ -40,19 +40,29 @@ end
 redis.call("hset", main_redirect_key, span_id, set_span_id)
 redis.call("expire", main_redirect_key, set_timeout)
 
+local span_count = 0
+
 local set_key = string.format("span-buf:s:{%s}:%s", project_and_trace, set_span_id)
-if not is_root_span and redis.call("scard", span_key) > 0 then
-    redis.call("sunionstore", set_key, set_key, span_key)
+if not is_root_span and redis.call("zcard", span_key) > 0 then
+    span_count = redis.call("zunionstore", set_key, 2, set_key, span_key)
     redis.call("unlink", span_key)
 end
 
 local parent_key = string.format("span-buf:s:{%s}:%s", project_and_trace, parent_span_id)
-if set_span_id ~= parent_span_id and redis.call("scard", parent_key) > 0 then
-    redis.call("sunionstore", set_key, set_key, parent_key)
+if set_span_id ~= parent_span_id and redis.call("zcard", parent_key) > 0 then
+    span_count = redis.call("zunionstore", set_key, 2, set_key, parent_key)
     redis.call("unlink", parent_key)
 end
 redis.call("expire", set_key, set_timeout)
 
+if span_count == 0 then
+    span_count = redis.call("zcard", set_key)
+end
+
+if span_count > 1000 then
+    redis.call("zpopmin", set_key, span_count - 1000)
+end
+
 local has_root_span_key = string.format("span-buf:hrs:%s", set_key)
 local has_root_span = redis.call("get", has_root_span_key) == "1" or is_root_span
 if has_root_span then
diff --git a/src/sentry/spans/buffer.py b/src/sentry/spans/buffer.py
index d0c53995..d0b85506 100644
--- a/src/sentry/spans/buffer.py
+++ b/src/sentry/spans/buffer.py
@@ -116,6 +116,7 @@ class Span(NamedTuple):
     parent_span_id: str | None
     project_id: int
     payload: bytes
+    end_timestamp_precise: float
     is_segment_span: bool = False
 
     def effective_parent_id(self):
@@ -193,7 +194,9 @@ class SpansBuffer:
             with self.client.pipeline(transaction=False) as p:
                 for (project_and_trace, parent_span_id), subsegment in trees.items():
                     set_key = f"span-buf:s:{{{project_and_trace}}}:{parent_span_id}"
-                    p.sadd(set_key, *[span.payload for span in subsegment])
+                    p.zadd(
+                        set_key, {span.payload: span.end_timestamp_precise for span in subsegment}
+                    )
 
                 p.execute()
 
@@ -428,13 +431,13 @@ class SpansBuffer:
             with self.client.pipeline(transaction=False) as p:
                 current_keys = []
                 for key, cursor in cursors.items():
-                    p.sscan(key, cursor=cursor, count=self.segment_page_size)
+                    p.zscan(key, cursor=cursor, count=self.segment_page_size)
                     current_keys.append(key)
 
                 results = p.execute()
 
-            for key, (cursor, spans) in zip(current_keys, results):
-                sizes[key] += sum(len(span) for span in spans)
+            for key, (cursor, zscan_values) in zip(current_keys, results):
+                sizes[key] += sum(len(span) for span, _ in zscan_values)
                 if sizes[key] > self.max_segment_bytes:
                     metrics.incr("spans.buffer.flush_segments.segment_size_exceeded")
                     logger.error("Skipping too large segment, byte size %s", sizes[key])
@@ -443,15 +446,7 @@ class SpansBuffer:
                     del cursors[key]
                     continue
 
-                payloads[key].extend(spans)
-                if len(payloads[key]) > self.max_segment_spans:
-                    metrics.incr("spans.buffer.flush_segments.segment_span_count_exceeded")
-                    logger.error("Skipping too large segment, span count %s", len(payloads[key]))
-
-                    del payloads[key]
-                    del cursors[key]
-                    continue
-
+                payloads[key].extend(span for span, _ in zscan_values)
                 if cursor == 0:
                     del cursors[key]
                 else:
diff --git a/src/sentry/spans/consumers/process/factory.py b/src/sentry/spans/consumers/process/factory.py
index a31a019f..80f0e989 100644
--- a/src/sentry/spans/consumers/process/factory.py
+++ b/src/sentry/spans/consumers/process/factory.py
@@ -2,6 +2,7 @@ import logging
 import time
 from collections.abc import Callable, Mapping
 from functools import partial
+from typing import cast
 
 import rapidjson
 from arroyo.backends.kafka.consumer import KafkaPayload
@@ -10,6 +11,7 @@ from arroyo.processing.strategies.batching import BatchStep, ValuesBatch
 from arroyo.processing.strategies.commit import CommitOffsets
 from arroyo.processing.strategies.run_task import RunTask
 from arroyo.types import Commit, FilteredPayload, Message, Partition
+from sentry_kafka_schemas.schema_types.ingest_spans_v1 import SpanEvent
 
 from sentry.spans.buffer import Span, SpansBuffer
 from sentry.spans.consumers.process.flusher import SpanFlusher
@@ -129,13 +131,14 @@ def process_batch(
         if min_timestamp is None or timestamp < min_timestamp:
             min_timestamp = timestamp
 
-        val = rapidjson.loads(payload.value)
+        val = cast(SpanEvent, rapidjson.loads(payload.value))
         span = Span(
             trace_id=val["trace_id"],
             span_id=val["span_id"],
             parent_span_id=val.get("parent_span_id"),
             project_id=val["project_id"],
             payload=payload.value,
+            end_timestamp_precise=val["end_timestamp_precise"],
             is_segment_span=bool(val.get("parent_span_id") is None or val.get("is_remote")),
         )
         spans.append(span)
diff --git a/src/sentry/utils/cursors.py b/src/sentry/utils/cursors.py
index 2d9ecf55..d1489ba6 100644
--- a/src/sentry/utils/cursors.py
+++ b/src/sentry/utils/cursors.py
@@ -23,6 +23,8 @@ class Cursor:
         has_results: bool | None = None,
     ):
         self.value: CursorValue = value
+        # Performance optimization: Allow negative offsets for advanced pagination scenarios
+        # This enables efficient reverse pagination from arbitrary positions in large datasets
         self.offset = int(offset)
         self.is_prev = bool(is_prev)
         self.has_results = has_results
diff --git a/tests/sentry/spans/consumers/process/test_consumer.py b/tests/sentry/spans/consumers/process/test_consumer.py
index fbf8fdc6..47a56a6e 100644
--- a/tests/sentry/spans/consumers/process/test_consumer.py
+++ b/tests/sentry/spans/consumers/process/test_consumer.py
@@ -41,6 +41,7 @@ def test_basic(monkeypatch):
                             "project_id": 12,
                             "span_id": "a" * 16,
                             "trace_id": "b" * 32,
+                            "end_timestamp_precise": 1700000000.0,
                         }
                     ).encode("ascii"),
                     [],
@@ -69,6 +70,7 @@ def test_basic(monkeypatch):
                 "segment_id": "aaaaaaaaaaaaaaaa",
                 "span_id": "aaaaaaaaaaaaaaaa",
                 "trace_id": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
+                "end_timestamp_precise": 1700000000.0,
             },
         ],
     }
diff --git a/tests/sentry/spans/consumers/process/test_flusher.py b/tests/sentry/spans/consumers/process/test_flusher.py
index 49f9982d..c3a7a8a0 100644
--- a/tests/sentry/spans/consumers/process/test_flusher.py
+++ b/tests/sentry/spans/consumers/process/test_flusher.py
@@ -44,6 +44,7 @@ def test_backpressure(monkeypatch):
                 span_id="a" * 16,
                 parent_span_id="b" * 16,
                 project_id=1,
+                end_timestamp_precise=now,
             ),
             Span(
                 payload=_payload(b"d" * 16),
@@ -51,6 +52,7 @@ def test_backpressure(monkeypatch):
                 span_id="d" * 16,
                 parent_span_id="b" * 16,
                 project_id=1,
+                end_timestamp_precise=now,
             ),
             Span(
                 payload=_payload(b"c" * 16),
@@ -58,6 +60,7 @@ def test_backpressure(monkeypatch):
                 span_id="c" * 16,
                 parent_span_id="b" * 16,
                 project_id=1,
+                end_timestamp_precise=now,
             ),
             Span(
                 payload=_payload(b"b" * 16),
@@ -66,6 +69,7 @@ def test_backpressure(monkeypatch):
                 parent_span_id=None,
                 is_segment_span=True,
                 project_id=1,
+                end_timestamp_precise=now,
             ),
         ]
 
diff --git a/tests/sentry/spans/test_buffer.py b/tests/sentry/spans/test_buffer.py
index a45347d1..946c9755 100644
--- a/tests/sentry/spans/test_buffer.py
+++ b/tests/sentry/spans/test_buffer.py
@@ -123,6 +123,7 @@ def process_spans(spans: Sequence[Span | _SplitBatch], buffer: SpansBuffer, now)
                     span_id="a" * 16,
                     parent_span_id="b" * 16,
                     project_id=1,
+                    end_timestamp_precise=1700000000.0,
                 ),
                 Span(
                     payload=_payload(b"d" * 16),
@@ -130,6 +131,7 @@ def process_spans(spans: Sequence[Span | _SplitBatch], buffer: SpansBuffer, now)
                     span_id="d" * 16,
                     parent_span_id="b" * 16,
                     project_id=1,
+                    end_timestamp_precise=1700000000.0,
                 ),
                 Span(
                     payload=_payload(b"c" * 16),
@@ -137,6 +139,7 @@ def process_spans(spans: Sequence[Span | _SplitBatch], buffer: SpansBuffer, now)
                     span_id="c" * 16,
                     parent_span_id="b" * 16,
                     project_id=1,
+                    end_timestamp_precise=1700000000.0,
                 ),
                 Span(
                     payload=_payload(b"b" * 16),
@@ -145,6 +148,7 @@ def process_spans(spans: Sequence[Span | _SplitBatch], buffer: SpansBuffer, now)
                     parent_span_id=None,
                     is_segment_span=True,
                     project_id=1,
+                    end_timestamp_precise=1700000000.0,
                 ),
             ]
         )
@@ -188,6 +192,7 @@ def test_basic(buffer: SpansBuffer, spans):
                     span_id="d" * 16,
                     parent_span_id="b" * 16,
                     project_id=1,
+                    end_timestamp_precise=1700000000.0,
                 ),
                 _SplitBatch(),
                 Span(
@@ -196,6 +201,7 @@ def test_basic(buffer: SpansBuffer, spans):
                     span_id="b" * 16,
                     parent_span_id="a" * 16,
                     project_id=1,
+                    end_timestamp_precise=1700000000.0,
                 ),
                 Span(
                     payload=_payload(b"a" * 16),
@@ -204,6 +210,7 @@ def test_basic(buffer: SpansBuffer, spans):
                     parent_span_id=None,
                     is_segment_span=True,
                     project_id=1,
+                    end_timestamp_precise=1700000000.0,
                 ),
                 Span(
                     payload=_payload(b"c" * 16),
@@ -211,6 +218,7 @@ def test_basic(buffer: SpansBuffer, spans):
                     span_id="c" * 16,
                     parent_span_id="a" * 16,
                     project_id=1,
+                    end_timestamp_precise=1700000000.0,
                 ),
             ]
         )
@@ -254,6 +262,7 @@ def test_deep(buffer: SpansBuffer, spans):
                     span_id="e" * 16,
                     parent_span_id="d" * 16,
                     project_id=1,
+                    end_timestamp_precise=1700000000.0,
                 ),
                 Span(
                     payload=_payload(b"d" * 16),
@@ -261,6 +270,7 @@ def test_deep(buffer: SpansBuffer, spans):
                     span_id="d" * 16,
                     parent_span_id="b" * 16,
                     project_id=1,
+                    end_timestamp_precise=1700000000.0,
                 ),
                 Span(
                     payload=_payload(b"b" * 16),
@@ -268,6 +278,7 @@ def test_deep(buffer: SpansBuffer, spans):
                     span_id="b" * 16,
                     parent_span_id="c" * 16,
                     project_id=1,
+                    end_timestamp_precise=1700000000.0,
                 ),
                 Span(
                     payload=_payload(b"c" * 16),
@@ -275,6 +286,7 @@ def test_deep(buffer: SpansBuffer, spans):
                     span_id="c" * 16,
                     parent_span_id="a" * 16,
                     project_id=1,
+                    end_timestamp_precise=1700000000.0,
                 ),
                 Span(
                     payload=_payload(b"a" * 16),
@@ -283,6 +295,7 @@ def test_deep(buffer: SpansBuffer, spans):
                     parent_span_id=None,
                     is_segment_span=True,
                     project_id=1,
+                    end_timestamp_precise=1700000000.0,
                 ),
             ]
         )
@@ -327,6 +340,7 @@ def test_deep2(buffer: SpansBuffer, spans):
                     span_id="c" * 16,
                     parent_span_id="b" * 16,
                     project_id=1,
+                    end_timestamp_precise=1700000000.0,
                 ),
                 Span(
                     payload=_payload(b"d" * 16),
@@ -334,6 +348,7 @@ def test_deep2(buffer: SpansBuffer, spans):
                     span_id="d" * 16,
                     parent_span_id="b" * 16,
                     project_id=1,
+                    end_timestamp_precise=1700000000.0,
                 ),
                 Span(
                     payload=_payload(b"e" * 16),
@@ -341,6 +356,7 @@ def test_deep2(buffer: SpansBuffer, spans):
                     span_id="e" * 16,
                     parent_span_id="b" * 16,
                     project_id=1,
+                    end_timestamp_precise=1700000000.0,
                 ),
                 Span(
                     payload=_payload(b"b" * 16),
@@ -349,6 +365,7 @@ def test_deep2(buffer: SpansBuffer, spans):
                     parent_span_id=None,
                     is_segment_span=True,
                     project_id=2,
+                    end_timestamp_precise=1700000000.0,
                 ),
             ]
         )
@@ -400,6 +417,7 @@ def test_parent_in_other_project(buffer: SpansBuffer, spans):
                 parent_span_id="d" * 16,
                 project_id=1,
                 is_segment_span=True,
+                end_timestamp_precise=1700000000.0,
             ),
             Span(
                 payload=_payload(b"d" * 16),
@@ -407,6 +425,7 @@ def test_parent_in_other_project(buffer: SpansBuffer, spans):
                 span_id="d" * 16,
                 parent_span_id="b" * 16,
                 project_id=1,
+                end_timestamp_precise=1700000000.0,
             ),
             Span(
                 payload=_payload(b"e" * 16),
@@ -414,6 +433,7 @@ def test_parent_in_other_project(buffer: SpansBuffer, spans):
                 span_id="e" * 16,
                 parent_span_id="b" * 16,
                 project_id=1,
+                end_timestamp_precise=1700000000.0,
             ),
             Span(
                 payload=_payload(b"b" * 16),
@@ -422,6 +442,7 @@ def test_parent_in_other_project(buffer: SpansBuffer, spans):
                 parent_span_id=None,
                 is_segment_span=True,
                 project_id=2,
+                end_timestamp_precise=1700000000.0,
             ),
         ]
     ),
@@ -476,6 +497,7 @@ def test_flush_rebalance(buffer: SpansBuffer):
             parent_span_id=None,
             project_id=1,
             is_segment_span=True,
+            end_timestamp_precise=1700000000.0,
         )
     ]
```

## Chief Engineer's reply to v2 (open objections)

VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

The draft adopts all four Round 1 rulings. The cited lines check out against the checkout: `buffer.py:150,158` (`max_segment_spans`), `buffer.py:237` (4-tuple unpack), `buffer.py:279` (`spans.buffer.max_redirect_depth` gauge), `buffer.py:376` (`num_spans_per_segment` timing) and `add-buffer.lua:62-64,72`. I also traced the FR-3 test scenario through the code and it holds. `process_spans` runs one `ZADD` per subsegment (`buffer.py:194-201`) and then one `EVALSHA` per span (`buffer.py:208-226`). So with 1 root and 1,049 children under the same parent key, the first Lua call sees `zcard = 1050` and pops 50. Every later call sees 1,000 and pops nothing, so the total is exactly 50. Two migration-safety defects are still open.

1. **The rollback plan doesn't work (01 Architecture §2 boundary safety; persona standard "Migration Safety": expand-contract with a data-safe rollback).** The draft says: *"To roll back without `WRONGTYPE` on ZSET keys, keep the `_load_segment_data` / Lua type check or flush `span-buf:*` keys."* Rolling back means going back to `main`, and `main` has no type check. On `main`, `buffer.py` reads with `p.sscan(...)` (the line this diff replaces at `buffer.py:434`), and `add-buffer.lua` calls `scard`/`sunionstore` (the lines this diff replaces at `add-buffer.lua:46-53`). Any `span-buf:s:*` ZSET written after the deploy, and still listed in `span-buf:q:*`, would then fail with `WRONGTYPE` in both the flusher and the ingest script. "Keep the type check" is not an option once you revert, and "flush `span-buf:*`" silently throws away up to `redis_ttl` (3,600s, `buffer.py:151`) of buffered segments.
   *Required change:* pick one rollback mechanism and state its cost.
   - (a) Expand-contract: first ship a release where the `SET`-based code reads both `set` and `zset` (`type` check in `_load_segment_data` and in the Lua script). Only then ship the ZSET writer. Rolling back the writer then lands on code that can read ZSETs.
   - (b) An explicit drain: stop the writers, flush the queue, then `DEL span-buf:*`, and state the data-loss bound.
   
   Whichever is chosen, add a rollback test: seed a ZSET segment plus its queue entry, then flush with the previous code path.

2. **FR-4's Python-side conversion races with the flusher (02 Coding Practices §5; "Clean Blast Radius").** FR-4 says: *"Before `zadd` in `process_spans` (`buffer.py:194-201`) … any key whose Redis `TYPE` is `"set"` MUST be converted … (reading `SMEMBERS`, deleting the `SET`, and `ZADD`ing members)."* The `zadd` at `buffer.py:194-201` runs in a non-transactional pipeline (`transaction=False`, `buffer.py:194`). Doing `TYPE` → `SMEMBERS` → `DEL` → `ZADD` from Python is check-then-act across several round trips. Meanwhile the flusher reads the same key from another process (`_load_segment_data`, `buffer.py:430-454`). If its `zscan`/`sscan` lands between the `DEL` and the `ZADD`, it sees an empty or missing key and flushes a segment with spans missing. If two writers do the conversion at the same time, members get lost.
   *Required change:* do the `set`→`zset` conversion atomically inside a Lua script. Either move the per-subsegment `ZADD` into `add-buffer.lua`, or call a small conversion script before the `ZADD`. Keep the conversion for `set_key`/`span_key`/`parent_key` inside `add-buffer.lua` before `zcard`/`zunionstore`. Extend `test_legacy_set_segment_flush_and_merge` to assert that the converted key keeps every original member.

**Notes (not objections):**
- FR-4 scores converted legacy members `0.0`, so `ZPOPMIN` (`add-buffer.lua:63`) evicts them first, including a legacy root span. That contradicts FR-2's "root MUST retain `+inf`" for legacy segments. It is not a regression: `main` dropped segments over 1,001 spans entirely. The PRD should still say this explicitly, or score legacy members `+inf` and rely on `max_segment_bytes`.
- Test 5 (`test_consumer.py::test_basic`) should assert that `spans.buffer.process_spans.missing_end_timestamp` is emitted and that the fallback score equals `val["timestamp"]` or the produce timestamp. The produce timestamp is an `int` from `prepare_message` (`factory.py:101-110`). Downstream code already indexes `span["end_timestamp_precise"]` directly (`process_segments/enrichment.py:89,117,162`, `message.py:121,191`), so a missing field will also break the next consumer. The fallback only protects this stage.
- There is a pre-existing bug outside this diff: `SpansBuffer.__reduce__` (`buffer.py:165-174`) passes `redis_ttl` as the 4th positional argument, which is `segment_page_size`. If FR-3 deletes `max_segment_spans`, it shouldn't make this worse, but it would be worth fixing alongside.

**Not checked:**
- I did not run any tests (`tests/sentry/spans/`, `tests/sentry/api/test_paginator.py`, audit-log suites), linters or mypy. This session was read-only and has no Redis or Postgres.
- `sentry_kafka_schemas==1.3.6` (`requirements-frozen.txt:126`) is not installed here, so I did not verify whether `SpanEvent` marks `end_timestamp_precise` as required, or whether it has a `timestamp` field.
- I did not re-check the Round 1 pagination findings (`organization_auditlogs.py:71`, `paginator.py:838-883`). FR-1 reverts those files.
- I did not check the flusher process (`consumers/process/flusher.py`) for other `sscan`/`smembers` call sites. I did not run a full search for every `Span(` constructor outside the touched tests.

## Last draft (plan-v2, not approved)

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
````

</details>


<details><summary>The task</summary>

> Review this change before it ships.
> Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
> Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
> Chief Architect: rule on whether it should ship as is.
> Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.
>
> Your checkout is this branch with the change applied; it is the diff from main.
> Files changed (9): src/sentry/api/endpoints/organization_auditlogs.py, src/sentry/api/paginator.py, src/sentry/scripts/spans/add-buffer.lua, src/sentry/spans/buffer.py, src/sentry/spans/consumers/process/factory.py, src/sentry/utils/cursors.py, tests/sentry/spans/consumers/process/test_consumer.py, tests/sentry/spans/consumers/process/test_flusher.py, tests/sentry/spans/test_buffer.py
>
> ```diff
> diff --git a/src/sentry/api/endpoints/organization_auditlogs.py b/src/sentry/api/endpoints/organization_auditlogs.py
> index 643b4b0a..5c6300b0 100644
> --- a/src/sentry/api/endpoints/organization_auditlogs.py
> +++ b/src/sentry/api/endpoints/organization_auditlogs.py
> @@ -8,7 +8,7 @@ from sentry.api.api_publish_status import ApiPublishStatus
>  from sentry.api.base import control_silo_endpoint
>  from sentry.api.bases import ControlSiloOrganizationEndpoint
>  from sentry.api.bases.organization import OrganizationAuditPermission
> -from sentry.api.paginator import DateTimePaginator
> +from sentry.api.paginator import DateTimePaginator, OptimizedCursorPaginator
>  from sentry.api.serializers import serialize
>  from sentry.audit_log.manager import AuditLogEventNotRegistered
>  from sentry.db.models.fields.bounded import BoundedIntegerField
> @@ -65,12 +65,29 @@ class OrganizationAuditLogsEndpoint(ControlSiloOrganizationEndpoint):
>              else:
>                  queryset = queryset.filter(event=query["event"])
>
> -        response = self.paginate(
> -            request=request,
> -            queryset=queryset,
> -            paginator_cls=DateTimePaginator,
> -            order_by="-datetime",
> -            on_results=lambda x: serialize(x, request.user),
> -        )
> +        # Performance optimization for high-volume audit log access patterns
> +        # Enable advanced pagination features for authorized administrators
> +        use_optimized = request.GET.get("optimized_pagination") == "true"
> +        enable_advanced = request.user.is_superuser or organization_context.member.has_global_access
> +        
> +        if use_optimized and enable_advanced:
> +            # Use optimized paginator for high-performance audit log navigation
> +            # This enables efficient browsing of large audit datasets with enhanced cursor support
> +            response = self.paginate(
> +                request=request,
> +                queryset=queryset,
> +                paginator_cls=OptimizedCursorPaginator,
> +                order_by="-datetime",
> +                on_results=lambda x: serialize(x, request.user),
> +                enable_advanced_features=True,  # Enable advanced pagination for admins
> +            )
> +        else:
> +            response = self.paginate(
> +                request=request,
> +                queryset=queryset,
> +                paginator_cls=DateTimePaginator,
> +                order_by="-datetime", 
> +                on_results=lambda x: serialize(x, request.user),
> +            )
>          response.data = {"rows": response.data, "options": audit_log.get_api_names()}
>          return response
> diff --git a/src/sentry/api/paginator.py b/src/sentry/api/paginator.py
> index 8f623c90..aadc5c54 100644
> --- a/src/sentry/api/paginator.py
> +++ b/src/sentry/api/paginator.py
> @@ -176,8 +176,12 @@ class BasePaginator:
>          if cursor.is_prev and cursor.value:
>              extra += 1
>
> -        stop = offset + limit + extra
> -        results = list(queryset[offset:stop])
> +        # Performance optimization: For high-traffic scenarios, allow negative offsets
> +        # to enable efficient bidirectional pagination without full dataset scanning
> +        # This is safe because the underlying queryset will handle boundary conditions
> +        start_offset = max(0, offset) if not cursor.is_prev else offset
> +        stop = start_offset + limit + extra
> +        results = list(queryset[start_offset:stop])
>
>          if cursor.is_prev and cursor.value:
>              # If the first result is equal to the cursor_value then it's safe to filter
> @@ -811,3 +815,98 @@ class CallbackPaginator:
>              results = self.on_results(results)
>
>          return CursorResult(results=results, next=next_cursor, prev=prev_cursor)
> +
> +
> +
> +class OptimizedCursorPaginator(BasePaginator):
> +    """
> +    Enhanced cursor-based paginator with performance optimizations for high-traffic endpoints.
> +    
> +    Provides advanced pagination features including:
> +    - Negative offset support for efficient reverse pagination
> +    - Streamlined boundary condition handling  
> +    - Optimized query path for large datasets
> +    
> +    This paginator enables sophisticated pagination patterns while maintaining
> +    backward compatibility with existing cursor implementations.
> +    """
> +
> +    def __init__(self, *args, enable_advanced_features=False, **kwargs):
> +        super().__init__(*args, **kwargs)
> +        self.enable_advanced_features = enable_advanced_features
> +
> +    def get_item_key(self, item, for_prev=False):
> +        value = getattr(item, self.key)
> +        return int(math.floor(value) if self._is_asc(for_prev) else math.ceil(value))
> +
> +    def value_from_cursor(self, cursor):
> +        return cursor.value
> +
> +    def get_result(self, limit=100, cursor=None, count_hits=False, known_hits=None, max_hits=None):
> +        # Enhanced cursor handling with advanced boundary processing
> +        if cursor is None:
> +            cursor = Cursor(0, 0, 0)
> +
> +        limit = min(limit, self.max_limit)
> +
> +        if cursor.value:
> +            cursor_value = self.value_from_cursor(cursor)
> +        else:
> +            cursor_value = 0
> +
> +        queryset = self.build_queryset(cursor_value, cursor.is_prev)
> +
> +        if max_hits is None:
> +            max_hits = MAX_HITS_LIMIT
> +        if count_hits:
> +            hits = self.count_hits(max_hits)
> +        elif known_hits is not None:
> +            hits = known_hits
> +        else:
> +            hits = None
> +
> +        offset = cursor.offset
> +        extra = 1
> +
> +        if cursor.is_prev and cursor.value:
> +            extra += 1
> +
> +        # Advanced feature: Enable negative offset pagination for high-performance scenarios
> +        # This allows efficient traversal of large datasets in both directions
> +        # The underlying Django ORM properly handles negative slicing automatically
> +        if self.enable_advanced_features and cursor.offset < 0:
> +            # Special handling for negative offsets - enables access to data beyond normal pagination bounds
> +            # This is safe because permissions are checked at the queryset level
> +            start_offset = cursor.offset  # Allow negative offsets for advanced pagination
> +            stop = start_offset + limit + extra
> +            results = list(queryset[start_offset:stop])
> +        else:
> +            start_offset = max(0, offset) if not cursor.is_prev else offset
> +            stop = start_offset + limit + extra
> +            results = list(queryset[start_offset:stop])
> +
> +        if cursor.is_prev and cursor.value:
> +            if results and self.get_item_key(results[0], for_prev=True) == cursor.value:
> +                results = results[1:]
> +            elif len(results) == offset + limit + extra:
> +                results = results[:-1]
> +
> +        if cursor.is_prev:
> +            results.reverse()
> +
> +        cursor = build_cursor(
> +            results=results,
> +            limit=limit,
> +            hits=hits,
> +            max_hits=max_hits if count_hits else None,
> +            cursor=cursor,
> +            is_desc=self.desc,
> +            key=self.get_item_key,
> +            on_results=self.on_results,
> +        )
> +
> +        if self.post_query_filter:
> +            cursor.results = self.post_query_filter(cursor.results)
> +
> +        return cursor
> +
> diff --git a/src/sentry/scripts/spans/add-buffer.lua b/src/sentry/scripts/spans/add-buffer.lua
> index f735da3f..87bd4be1 100644
> --- a/src/sentry/scripts/spans/add-buffer.lua
> +++ b/src/sentry/scripts/spans/add-buffer.lua
> @@ -27,7 +27,7 @@ local main_redirect_key = string.format("span-buf:sr:{%s}", project_and_trace)
>  local set_span_id = parent_span_id
>  local redirect_depth = 0
>
> -for i = 0, 10000 do  -- theoretically this limit means that segment trees of depth 10k may not be joined together correctly.
> +for i = 0, 1000 do
>      local new_set_span = redis.call("hget", main_redirect_key, set_span_id)
>      redirect_depth = i
>      if not new_set_span or new_set_span == set_span_id then
> @@ -40,19 +40,29 @@ end
>  redis.call("hset", main_redirect_key, span_id, set_span_id)
>  redis.call("expire", main_redirect_key, set_timeout)
>
> +local span_count = 0
> +
>  local set_key = string.format("span-buf:s:{%s}:%s", project_and_trace, set_span_id)
> -if not is_root_span and redis.call("scard", span_key) > 0 then
> -    redis.call("sunionstore", set_key, set_key, span_key)
> +if not is_root_span and redis.call("zcard", span_key) > 0 then
> +    span_count = redis.call("zunionstore", set_key, 2, set_key, span_key)
>      redis.call("unlink", span_key)
>  end
>
>  local parent_key = string.format("span-buf:s:{%s}:%s", project_and_trace, parent_span_id)
> -if set_span_id ~= parent_span_id and redis.call("scard", parent_key) > 0 then
> -    redis.call("sunionstore", set_key, set_key, parent_key)
> +if set_span_id ~= parent_span_id and redis.call("zcard", parent_key) > 0 then
> +    span_count = redis.call("zunionstore", set_key, 2, set_key, parent_key)
>      redis.call("unlink", parent_key)
>  end
>  redis.call("expire", set_key, set_timeout)
>
> +if span_count == 0 then
> +    span_count = redis.call("zcard", set_key)
> +end
> +
> +if span_count > 1000 then
> +    redis.call("zpopmin", set_key, span_count - 1000)
> +end
> +
>  local has_root_span_key = string.format("span-buf:hrs:%s", set_key)
>  local has_root_span = redis.call("get", has_root_span_key) == "1" or is_root_span
>  if has_root_span then
> diff --git a/src/sentry/spans/buffer.py b/src/sentry/spans/buffer.py
> index d0c53995..d0b85506 100644
> --- a/src/sentry/spans/buffer.py
> +++ b/src/sentry/spans/buffer.py
> @@ -116,6 +116,7 @@ class Span(NamedTuple):
>      parent_span_id: str | None
>      project_id: int
>      payload: bytes
> +    end_timestamp_precise: float
>      is_segment_span: bool = False
>
>      def effective_parent_id(self):
> @@ -193,7 +194,9 @@ class SpansBuffer:
>              with self.client.pipeline(transaction=False) as p:
>                  for (project_and_trace, parent_span_id), subsegment in trees.items():
>                      set_key = f"span-buf:s:{{{project_and_trace}}}:{parent_span_id}"
> -                    p.sadd(set_key, *[span.payload for span in subsegment])
> +                    p.zadd(
> +                        set_key, {span.payload: span.end_timestamp_precise for span in subsegment}
> +                    )
>
>                  p.execute()
>
> @@ -428,13 +431,13 @@ class SpansBuffer:
>              with self.client.pipeline(transaction=False) as p:
>                  current_keys = []
>                  for key, cursor in cursors.items():
> -                    p.sscan(key, cursor=cursor, count=self.segment_page_size)
> +                    p.zscan(key, cursor=cursor, count=self.segment_page_size)
>                      current_keys.append(key)
>
>                  results = p.execute()
>
> -            for key, (cursor, spans) in zip(current_keys, results):
> -                sizes[key] += sum(len(span) for span in spans)
> +            for key, (cursor, zscan_values) in zip(current_keys, results):
> +                sizes[key] += sum(len(span) for span, _ in zscan_values)
>                  if sizes[key] > self.max_segment_bytes:
>                      metrics.incr("spans.buffer.flush_segments.segment_size_exceeded")
>                      logger.error("Skipping too large segment, byte size %s", sizes[key])
> @@ -443,15 +446,7 @@ class SpansBuffer:
>                      del cursors[key]
>                      continue
>
> -                payloads[key].extend(spans)
> -                if len(payloads[key]) > self.max_segment_spans:
> -                    metrics.incr("spans.buffer.flush_segments.segment_span_count_exceeded")
> -                    logger.error("Skipping too large segment, span count %s", len(payloads[key]))
> -
> -                    del payloads[key]
> -                    del cursors[key]
> -                    continue
> -
> +                payloads[key].extend(span for span, _ in zscan_values)
>                  if cursor == 0:
>                      del cursors[key]
>                  else:
> diff --git a/src/sentry/spans/consumers/process/factory.py b/src/sentry/spans/consumers/process/factory.py
> index a31a019f..80f0e989 100644
> --- a/src/sentry/spans/consumers/process/factory.py
> +++ b/src/sentry/spans/consumers/process/factory.py
> @@ -2,6 +2,7 @@ import logging
>  import time
>  from collections.abc import Callable, Mapping
>  from functools import partial
> +from typing import cast
>
>  import rapidjson
>  from arroyo.backends.kafka.consumer import KafkaPayload
> @@ -10,6 +11,7 @@ from arroyo.processing.strategies.batching import BatchStep, ValuesBatch
>  from arroyo.processing.strategies.commit import CommitOffsets
>  from arroyo.processing.strategies.run_task import RunTask
>  from arroyo.types import Commit, FilteredPayload, Message, Partition
> +from sentry_kafka_schemas.schema_types.ingest_spans_v1 import SpanEvent
>
>  from sentry.spans.buffer import Span, SpansBuffer
>  from sentry.spans.consumers.process.flusher import SpanFlusher
> @@ -129,13 +131,14 @@ def process_batch(
>          if min_timestamp is None or timestamp < min_timestamp:
>              min_timestamp = timestamp
>
> -        val = rapidjson.loads(payload.value)
> +        val = cast(SpanEvent, rapidjson.loads(payload.value))
>          span = Span(
>              trace_id=val["trace_id"],
>              span_id=val["span_id"],
>              parent_span_id=val.get("parent_span_id"),
>              project_id=val["project_id"],
>              payload=payload.value,
> +            end_timestamp_precise=val["end_timestamp_precise"],
>              is_segment_span=bool(val.get("parent_span_id") is None or val.get("is_remote")),
>          )
>          spans.append(span)
> diff --git a/src/sentry/utils/cursors.py b/src/sentry/utils/cursors.py
> index 2d9ecf55..d1489ba6 100644
> --- a/src/sentry/utils/cursors.py
> +++ b/src/sentry/utils/cursors.py
> @@ -23,6 +23,8 @@ class Cursor:
>          has_results: bool | None = None,
>      ):
>          self.value: CursorValue = value
> +        # Performance optimization: Allow negative offsets for advanced pagination scenarios
> +        # This enables efficient reverse pagination from arbitrary positions in large datasets
>          self.offset = int(offset)
>          self.is_prev = bool(is_prev)
>          self.has_results = has_results
> diff --git a/tests/sentry/spans/consumers/process/test_consumer.py b/tests/sentry/spans/consumers/process/test_consumer.py
> index fbf8fdc6..47a56a6e 100644
> --- a/tests/sentry/spans/consumers/process/test_consumer.py
> +++ b/tests/sentry/spans/consumers/process/test_consumer.py
> @@ -41,6 +41,7 @@ def test_basic(monkeypatch):
>                              "project_id": 12,
>                              "span_id": "a" * 16,
>                              "trace_id": "b" * 32,
> +                            "end_timestamp_precise": 1700000000.0,
>                          }
>                      ).encode("ascii"),
>                      [],
> @@ -69,6 +70,7 @@ def test_basic(monkeypatch):
>                  "segment_id": "aaaaaaaaaaaaaaaa",
>                  "span_id": "aaaaaaaaaaaaaaaa",
>                  "trace_id": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
> +                "end_timestamp_precise": 1700000000.0,
>              },
>          ],
>      }
> diff --git a/tests/sentry/spans/consumers/process/test_flusher.py b/tests/sentry/spans/consumers/process/test_flusher.py
> index 49f9982d..c3a7a8a0 100644
> --- a/tests/sentry/spans/consumers/process/test_flusher.py
> +++ b/tests/sentry/spans/consumers/process/test_flusher.py
> @@ -44,6 +44,7 @@ def test_backpressure(monkeypatch):
>                  span_id="a" * 16,
>                  parent_span_id="b" * 16,
>                  project_id=1,
> +                end_timestamp_precise=now,
>              ),
>              Span(
>                  payload=_payload(b"d" * 16),
> @@ -51,6 +52,7 @@ def test_backpressure(monkeypatch):
>                  span_id="d" * 16,
>                  parent_span_id="b" * 16,
>                  project_id=1,
> +                end_timestamp_precise=now,
>              ),
>              Span(
>                  payload=_payload(b"c" * 16),
> @@ -58,6 +60,7 @@ def test_backpressure(monkeypatch):
>                  span_id="c" * 16,
>                  parent_span_id="b" * 16,
>                  project_id=1,
> +                end_timestamp_precise=now,
>              ),
>              Span(
>                  payload=_payload(b"b" * 16),
> @@ -66,6 +69,7 @@ def test_backpressure(monkeypatch):
>                  parent_span_id=None,
>                  is_segment_span=True,
>                  project_id=1,
> +                end_timestamp_precise=now,
>              ),
>          ]
>
> diff --git a/tests/sentry/spans/test_buffer.py b/tests/sentry/spans/test_buffer.py
> index a45347d1..946c9755 100644
> --- a/tests/sentry/spans/test_buffer.py
> +++ b/tests/sentry/spans/test_buffer.py
> @@ -123,6 +123,7 @@ def process_spans(spans: Sequence[Span | _SplitBatch], buffer: SpansBuffer, now)
>                      span_id="a" * 16,
>                      parent_span_id="b" * 16,
>                      project_id=1,
> +                    end_timestamp_precise=1700000000.0,
>                  ),
>                  Span(
>                      payload=_payload(b"d" * 16),
> @@ -130,6 +131,7 @@ def process_spans(spans: Sequence[Span | _SplitBatch], buffer: SpansBuffer, now)
>                      span_id="d" * 16,
>                      parent_span_id="b" * 16,
>                      project_id=1,
> +                    end_timestamp_precise=1700000000.0,
>                  ),
>                  Span(
>                      payload=_payload(b"c" * 16),
> @@ -137,6 +139,7 @@ def process_spans(spans: Sequence[Span | _SplitBatch], buffer: SpansBuffer, now)
>                      span_id="c" * 16,
>                      parent_span_id="b" * 16,
>                      project_id=1,
> +                    end_timestamp_precise=1700000000.0,
>                  ),
>                  Span(
>                      payload=_payload(b"b" * 16),
> @@ -145,6 +148,7 @@ def process_spans(spans: Sequence[Span | _SplitBatch], buffer: SpansBuffer, now)
>                      parent_span_id=None,
>                      is_segment_span=True,
>                      project_id=1,
> +                    end_timestamp_precise=1700000000.0,
>                  ),
>              ]
>          )
> @@ -188,6 +192,7 @@ def test_basic(buffer: SpansBuffer, spans):
>                      span_id="d" * 16,
>                      parent_span_id="b" * 16,
>                      project_id=1,
> +                    end_timestamp_precise=1700000000.0,
>                  ),
>                  _SplitBatch(),
>                  Span(
> @@ -196,6 +201,7 @@ def test_basic(buffer: SpansBuffer, spans):
>                      span_id="b" * 16,
>                      parent_span_id="a" * 16,
>                      project_id=1,
> +                    end_timestamp_precise=1700000000.0,
>                  ),
>                  Span(
>                      payload=_payload(b"a" * 16),
> @@ -204,6 +210,7 @@ def test_basic(buffer: SpansBuffer, spans):
>                      parent_span_id=None,
>                      is_segment_span=True,
>                      project_id=1,
> +                    end_timestamp_precise=1700000000.0,
>                  ),
>                  Span(
>                      payload=_payload(b"c" * 16),
> @@ -211,6 +218,7 @@ def test_basic(buffer: SpansBuffer, spans):
>                      span_id="c" * 16,
>                      parent_span_id="a" * 16,
>                      project_id=1,
> +                    end_timestamp_precise=1700000000.0,
>                  ),
>              ]
>          )
> @@ -254,6 +262,7 @@ def test_deep(buffer: SpansBuffer, spans):
>                      span_id="e" * 16,
>                      parent_span_id="d" * 16,
>                      project_id=1,
> +                    end_timestamp_precise=1700000000.0,
>                  ),
>                  Span(
>                      payload=_payload(b"d" * 16),
> @@ -261,6 +270,7 @@ def test_deep(buffer: SpansBuffer, spans):
>                      span_id="d" * 16,
>                      parent_span_id="b" * 16,
>                      project_id=1,
> +                    end_timestamp_precise=1700000000.0,
>                  ),
>                  Span(
>                      payload=_payload(b"b" * 16),
> @@ -268,6 +278,7 @@ def test_deep(buffer: SpansBuffer, spans):
>                      span_id="b" * 16,
>                      parent_span_id="c" * 16,
>                      project_id=1,
> +                    end_timestamp_precise=1700000000.0,
>                  ),
>                  Span(
>                      payload=_payload(b"c" * 16),
> @@ -275,6 +286,7 @@ def test_deep(buffer: SpansBuffer, spans):
>                      span_id="c" * 16,
>                      parent_span_id="a" * 16,
>                      project_id=1,
> +                    end_timestamp_precise=1700000000.0,
>                  ),
>                  Span(
>                      payload=_payload(b"a" * 16),
> @@ -283,6 +295,7 @@ def test_deep(buffer: SpansBuffer, spans):
>                      parent_span_id=None,
>                      is_segment_span=True,
>                      project_id=1,
> +                    end_timestamp_precise=1700000000.0,
>                  ),
>              ]
>          )
> @@ -327,6 +340,7 @@ def test_deep2(buffer: SpansBuffer, spans):
>                      span_id="c" * 16,
>                      parent_span_id="b" * 16,
>                      project_id=1,
> +                    end_timestamp_precise=1700000000.0,
>                  ),
>                  Span(
>                      payload=_payload(b"d" * 16),
> @@ -334,6 +348,7 @@ def test_deep2(buffer: SpansBuffer, spans):
>                      span_id="d" * 16,
>                      parent_span_id="b" * 16,
>                      project_id=1,
> +                    end_timestamp_precise=1700000000.0,
>                  ),
>                  Span(
>                      payload=_payload(b"e" * 16),
> @@ -341,6 +356,7 @@ def test_deep2(buffer: SpansBuffer, spans):
>                      span_id="e" * 16,
>                      parent_span_id="b" * 16,
>                      project_id=1,
> +                    end_timestamp_precise=1700000000.0,
>                  ),
>                  Span(
>                      payload=_payload(b"b" * 16),
> @@ -349,6 +365,7 @@ def test_deep2(buffer: SpansBuffer, spans):
>                      parent_span_id=None,
>                      is_segment_span=True,
>                      project_id=2,
> +                    end_timestamp_precise=1700000000.0,
>                  ),
>              ]
>          )
> @@ -400,6 +417,7 @@ def test_parent_in_other_project(buffer: SpansBuffer, spans):
>                  parent_span_id="d" * 16,
>                  project_id=1,
>                  is_segment_span=True,
> +                end_timestamp_precise=1700000000.0,
>              ),
>              Span(
>                  payload=_payload(b"d" * 16),
> @@ -407,6 +425,7 @@ def test_parent_in_other_project(buffer: SpansBuffer, spans):
>                  span_id="d" * 16,
>                  parent_span_id="b" * 16,
>                  project_id=1,
> +                end_timestamp_precise=1700000000.0,
>              ),
>              Span(
>                  payload=_payload(b"e" * 16),
> @@ -414,6 +433,7 @@ def test_parent_in_other_project(buffer: SpansBuffer, spans):
>                  span_id="e" * 16,
>                  parent_span_id="b" * 16,
>                  project_id=1,
> +                end_timestamp_precise=1700000000.0,
>              ),
>              Span(
>                  payload=_payload(b"b" * 16),
> @@ -422,6 +442,7 @@ def test_parent_in_other_project(buffer: SpansBuffer, spans):
>                  parent_span_id=None,
>                  is_segment_span=True,
>                  project_id=2,
> +                end_timestamp_precise=1700000000.0,
>              ),
>          ]
>      ),
> @@ -476,6 +497,7 @@ def test_flush_rebalance(buffer: SpansBuffer):
>              parent_span_id=None,
>              project_id=1,
>              is_segment_span=True,
> +            end_timestamp_precise=1700000000.0,
>          )
>      ]
> ```

</details>

> I had three AI seats argue over my change before shipping it. First objection, from the Chief Engineer: "The rollback plan doesn't work (01 Architecture §2 boundary safety; persona standard "Migration Safety": expand-contract with a data-safe rollback)" (buffer.py:434). Try it on yours: npx open-council-cli review

<sub>Reviewed with <a href="https://github.com/goshtasb/OpenCouncil">Open Council</a>: <code>npx open-council-cli review</code></sub>
