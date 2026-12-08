# Council Tie-Break — Session 20261115031648-review-pr, Round 1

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

## Current Draft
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


## Council Lead's Rationale
(The Lead recorded no separate rationale; see the draft.)

## Chief Engineer's Open Objections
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

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.