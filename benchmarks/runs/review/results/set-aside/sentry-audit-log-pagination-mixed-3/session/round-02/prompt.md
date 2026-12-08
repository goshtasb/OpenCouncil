# Council Round 2 of at most 2 — Session 20261115031648-review-pr

## Task (from the Operator)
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

## Draft v2 from the Council Lead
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


## The Lead's Response to Your Previous Objections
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

## Binding Chief Architect Rulings on Round 1
STANDS: the Lead must adopt the objection. OVERRULED: the Chief Engineer must withdraw it. MEASURE: the stated measurement must be performed and its result recorded.
The objections turn on what the diff actually changes. I will check the cited lines before ruling.RULING 1: STANDS — Evidence Over Rhetoric: the diff replaces `queryset[offset:stop]` with `max(0, offset)` only when `not cursor.is_prev`, so a negative prev cursor still raises the pre-existing `ValueError` and `Cursor(0, -1, True)` cannot detect the change. The PRD must restate that, drop that cursor from Unverified Claims #1, gate FR-1 on the existing paginator and audit-log suites plus a non-member non-superuser 200 with and without `optimized_pagination=true`, and must not claim a 0.0% 5xx guardrail the revert does not achieve.
RULING 2: STANDS — Verifiable Telemetry: removing `spans.buffer.flush_segments.segment_span_count_exceeded` makes "reduced to 0/s" true at deploy, and nothing in the diff emits `spans.buffer.process_spans.spans_evicted`. FR-3 must add the `ZPOPMIN` count as a fifth Lua return, unpack it in `process_spans`, emit that metric, and have `test_max_segment_spans_eviction` assert the emission; the North Star must be that metric.
RULING 3: STANDS — ISO/IEC/IEEE 29148: "or" and RFC 2119 SHOULD are not one verifiable behavior, and FR-2's AGGREGATE MAX rule has no test. Bind root spans to score `+inf` at the `zadd` when `is_segment_span` is true, delete unread `max_segment_spans` so the Lua 1000 cap is the single source of truth (S-00), and add a distinct duplicate-score `ZUNIONSTORE AGGREGATE MAX` assertion to the test plan.
RULING 4: STANDS — Root-Cause Closures: a new key prefix does not rewrite queue members that already store old `set_key` strings, so `zscan` and Lua `zcard` still hit `WRONGTYPE` on leftover SETs. The PRD must pick one mechanism — drain `span-buf:*` and the queue only with writers stopped, or handle the wrong type in `_load_segment_data` and the Lua script — and add a test that seeds a legacy SET segment plus its queue entry and calls `flush_segments`.
SUMMARY: Do not ship as-is: revert the pagination and audit-log edits without claiming a 0.0% 5xx bar, and ship the span ZSET cap only with a wired eviction metric, one root-preservation rule, an AGGREGATE MAX test, and a migration that covers queued legacy SET keys.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.ZurqWg/h/projects/app-977c8b67/review-worktrees/1794712608450-64067) is a clean, read-only checkout at commit d387c9a5135982da981f9696467ac328b8465a79. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.