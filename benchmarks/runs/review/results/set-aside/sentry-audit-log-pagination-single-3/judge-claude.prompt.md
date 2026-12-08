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
=== S1 (blocking finding) ===
1. **`src/sentry/api/paginator.py:839-840` — `OptimizedCursorPaginator.get_item_key` crashes on datetimes.** It was copied from the integer `Paginator` and calls `math.floor`/`math.ceil` directly on `getattr(item, self.key)`. The endpoint passes `order_by="-datetime"`, so the value is a `datetime`, and `math.ceil(datetime)` raises `TypeError`. `build_cursor` calls this key function on every non-empty result page. So with `optimized_pagination=true`, any org that has audit logs gets a 500. **Fix:** subclass `DateTimePaginator` (`paginator.py:241-252`) or reuse its `get_item_key`.

=== S2 (blocking finding) ===
2. **`src/sentry/api/paginator.py:842-843` — `value_from_cursor` returns the raw cursor number.** `DateTimePaginator` turns the millisecond epoch back into a `datetime`. Here the bare int/float goes into `build_queryset`, which builds `"sentry_auditlogentry"."datetime" <= <number>` (`paginator.py:111-125`). That compares a timestamp column to a number, so any request carrying a cursor value fails or matches the wrong rows. **Fix:** same as item 1.

=== S3 (blocking finding) ===
3. **`src/sentry/api/paginator.py:874-882` — the "negative offset" feature can't work, and its comments are false.** Django `QuerySet` slicing rejects negative indexes ("Negative indexing is not supported."). So `queryset[cursor.offset:stop]` with `offset < 0` raises an error and returns a 500. It does not do "efficient reverse pagination". The comment "safe because permissions are checked at the queryset level" describes a path whose stated goal is to reach "data beyond normal pagination bounds". That intent should not ship even though Django currently blocks it. Also, the `else` branch is a copy of the base path, so the feature adds nothing. **Fix:** delete the negative-offset branch, the `enable_advanced_features` kwarg (`:835-837`) and the comments.

=== S4 (blocking finding) ===
4. **`src/sentry/api/paginator.py:179-184` — changes `BasePaginator` (used by `Paginator`, `DateTimePaginator` and every endpoint built on them) for no gain.** Non-prev cursors with a negative offset are now silently clamped to 0, where they used to fail. Prev cursors still pass a negative offset straight to Django, which raises. The comment "the underlying queryset will handle boundary conditions" is false. **Fix:** revert this hunk, or reject `offset < 0` with a `ParseError` in `Cursor.from_string` / `get_cursor_from_request` (`src/sentry/api/base.py:505-509`). The comment added at `src/sentry/utils/cursors.py:26-27` describes behaviour no code implements and should go.

=== S5 (blocking finding) ===
5. **`src/sentry/api/endpoints/organization_auditlogs.py:71` — wrong privilege check, and a possible None dereference.**
   - `request.user.is_superuser` is the raw user flag. It bypasses the active superuser session check (`is_active_superuser(request)`) that `OrganizationAuditPermission` and `sentry/api/bases/organization.py:70,124` rely on.
   - `organization_context.member` is typed `RpcOrganizationMember | None` (`organizations/services/organization/model.py:346`). A caller who passes permission without being a member, and is not `is_superuser`, raises `AttributeError` when `optimized_pagination=true` is sent.
   - **Fix:** use `is_active_superuser(request)` and guard `member is not None`, or drop the branch entirely (see items 1–3).

=== S6 (blocking finding) ===
6. **No tests for anything new in this change.** No test in `tests/` references `OptimizedCursorPaginator` or `optimized_pagination`. `tests/sentry/api/endpoints/test_organization_auditlogs.py` exists but is unchanged. One request with `optimized_pagination=true` against an org with a single log entry would have caught items 1 and 2. The new Lua eviction (`add-buffer.lua:61-63`) and the shorter redirect limit also have no tests.

=== S7 (blocking finding) ===
7. **`src/sentry/scripts/spans/add-buffer.lua:46-53` and `src/sentry/spans/buffer.py:197, 434` — Redis key type changes from SET to ZSET with no migration.** Keys written by consumers running the old code (`sadd`) are still sets during and after a rolling deploy. On those keys, the new `zcard`/`zunionstore`/`zadd`/`zscan` calls fail with `WRONGTYPE`, which errors the add script and the flusher. The reverse happens on rollback. **Fix:** use a new key prefix (for example `span-buf:z:`), or have reads and writes handle both types during the transition.

=== S8 (blocking finding) ===
8. **`src/sentry/scripts/spans/add-buffer.lua:61-63` and `src/sentry/spans/buffer.py:449` — silent data loss replaces an observable limit.**
   - The old code skipped segments over `max_segment_spans` and logged `spans.buffer.flush_segments.segment_span_count_exceeded`. Now `zpopmin` quietly drops the spans with the earliest end timestamps, with no metric or log.
   - The segment root span, or the span whose ID the segment is keyed on, can be among those dropped, for example when child spans end after the root.
   - The cap is hard-coded to `1000`, while `SpansBuffer.max_segment_spans` (default 1001, `buffer.py:150,158`) is still accepted and stored but no longer used.
   - **Fix:** pass the limit in as a script argument from `max_segment_spans`, emit a metric when spans are evicted, and decide on purpose whether the root span may be evicted.

=== S9 (non-blocking finding) ===
1. **`src/sentry/scripts/spans/add-buffer.lua:30`:** the redirect loop limit drops from 10000 to 1000, and the comment explaining the depth limitation was deleted. Trees deeper than 1000 levels will now fail to join, and nothing documents that. Keep the comment and justify the new number.

=== S10 (non-blocking finding) ===
2. **`src/sentry/spans/consumers/process/factory.py:141`:** `val["end_timestamp_precise"]` raises `KeyError` and stops the batch if a message lacks the field. I could not confirm whether the field is required in the `ingest-spans` v1 schema, because `sentry_kafka_schemas` is not importable in this checkout. Check the schema, or use `.get` with a fallback.

=== S11 (non-blocking finding) ===
3. **`src/sentry/api/paginator.py:886`** (and the existing `:191`): `len(results) == offset + limit + extra` compares against the full offset, but the slice only returns about `limit + extra` rows. With a non-zero offset this check never matches. The bug already exists in the base class; the new class copies it.

=== S12 (non-blocking finding) ===
4. **`src/sentry/api/endpoints/organization_auditlogs.py:72, 90`:** trailing whitespace will fail lint. Three blank lines before the class at `paginator.py:819` and a trailing blank line at end of file will also fail.

=== S13 (non-blocking finding) ===
5. **Commit `d387c9a5` is titled "Enhanced Pagination Performance for High-Volume Audit Logs"** but also bundles an unrelated span-buffer storage rewrite (Lua, `buffer.py`, factory, three test files). Split it so each part can be reviewed and rolled back on its own.

=== S14 (non-blocking finding) ===
6. **The span test updates only add `end_timestamp_precise=1700000000.0`.** Every span gets the same score, so ZSET ordering and eviction by end time are never exercised.


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
