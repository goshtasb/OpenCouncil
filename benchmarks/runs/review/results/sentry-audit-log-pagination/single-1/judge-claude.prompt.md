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
1. **`src/sentry/api/paginator.py:838-843` makes the new audit-log path fail on every request.** The endpoint sorts by `-datetime`, so `self.key` is `datetime`. `get_item_key` calls `math.floor`/`math.ceil` on a `datetime` object, which raises `TypeError`. `build_cursor` runs on every page, so even the first page fails. `value_from_cursor` also returns the raw integer cursor value and compares it to a `DateTimeField` in `build_queryset`; `DateTimePaginator` (`paginator.py:230-241`) converts it with `/ 1000` first. Net effect: any superuser or global-access member who sends `?optimized_pagination=true` gets a 500. **Fix:** subclass `DateTimePaginator`, or copy its `get_item_key`/`value_from_cursor` and `multiplier`.

=== S2 (blocking finding) ===
2. **`src/sentry/api/paginator.py:877-882` passes negative offsets straight into the queryset slice.** The comment "access to data beyond normal pagination bounds" describes an intent to bypass pagination limits, which a reviewer should reject. Django querysets also don't support negative indexing, so `queryset[-N:...]` raises an unhandled error and returns a 500, not data. The comment "the Django ORM properly handles negative slicing" is false. **Fix:** remove this branch and reject `offset < 0` with `BadPaginationError`, as `OffsetPaginator` already does (tested at `tests/sentry/api/test_paginator.py:143-153`).

=== S3 (blocking finding) ===
3. **`src/sentry/api/paginator.py:182-183` (`BasePaginator`, used by every cursor-paginated endpoint) changes shared behaviour with no tests.**
   - A negative offset on a next cursor is now silently treated as 0 instead of failing.
   - A negative offset on a prev cursor still goes into a negative slice and fails.
   - Line 192 still compares against `offset`, not `start_offset`.
   - The comment "safe because the underlying queryset will handle boundary conditions" is false.
   
   **Fix:** revert, or raise `BadPaginationError` for any `offset < 0`.

=== S4 (blocking finding) ===
4. **`src/sentry/utils/cursors.py:26-28` adds a comment that is inaccurate.** It says negative offsets are allowed "for advanced pagination", but `Cursor` behaves exactly as before. Negative offsets should be rejected when a cursor is parsed or used.

=== S5 (blocking finding) ===
5. **`src/sentry/api/endpoints/organization_auditlogs.py:71` has a crash path and a permission bug.**
   - `organization_context.member` is typed `RpcOrganizationMember | None` (`organizations/services/organization/model.py:346`). If the user is not a superuser and has no member record, `.has_global_access` raises `AttributeError`.
   - `request.user.is_superuser` ignores whether the superuser session is active. Other endpoints use `is_active_superuser(request)` (e.g. `organization_dashboards.py:53`).
   - The new branch, the query parameter and the permission check have no tests.

=== S6 (blocking finding) ===
6. **`src/sentry/scripts/spans/add-buffer.lua:62-63` silently deletes spans.** Segments over 1000 spans lose their earliest-ending spans through `ZPOPMIN`, with no metric or log. Before, an oversized segment was dropped and counted (`spans.buffer.flush_segments.segment_span_count_exceeded`); that check was removed from `src/sentry/spans/buffer.py:446-449`. The limit of 1000 is hardcoded, so the `max_segment_spans` constructor argument (`buffer.py:150,158`) is now unused. No test covers eviction. **Fix:** pass the limit into the script as an argument, emit a metric when spans are evicted, and add a test that sends more than 1000 spans.

=== S7 (blocking finding) ===
7. **`src/sentry/spans/buffer.py:197-199` and `add-buffer.lua:46-54` switch the Redis key type with no migration.** `span-buf:s:*` keys change from sets to sorted sets. During a deploy, keys already in Redis are still sets, so `ZADD`, `ZCARD`, `ZUNIONSTORE` and `ZSCAN` against them fail with `WRONGTYPE`. That breaks ingestion and flushing for in-flight segments until those keys expire. **Fix:** use a new key prefix or version the key, or handle the old type during the transition.

=== S8 (blocking finding) ===
8. **`src/sentry/scripts/spans/add-buffer.lua:30` lowers the redirect-depth limit from 10000 to 1000.** It also deletes the comment that explained the limit. Segment trees deeper than 1000 levels will now be joined incorrectly, and the commit gives no reason for the change.

=== S9 (blocking finding) ===
9. **`src/sentry/spans/consumers/process/factory.py:141` makes the field mandatory with no fallback.** `val["end_timestamp_precise"]` raises `KeyError` on any message without the field, which crashes the batch and the consumer. The `cast(SpanEvent, ...)` at line 134 is only a type hint and checks nothing at runtime. I could not confirm from the repo that the schema requires this field for every producer. **Fix:** validate the field, or handle a missing value explicitly.

=== S10 (non-blocking finding) ===
1. **`add-buffer.lua:47,53`:** `ZUNIONSTORE` sums scores by default. A duplicated payload (e.g. a Kafka redelivery) gets a doubled score, which changes which spans are evicted. Use `AGGREGATE MAX`.

=== S11 (non-blocking finding) ===
2. **The commit title doesn't cover the change.** It is "Enhanced Pagination Performance for High-Volume Audit Logs", but the commit also reworks the span buffer. These are unrelated and should be split into separate PRs.

=== S12 (non-blocking finding) ===
3. **`paginator.py:818-820`:** extra blank lines, a trailing blank line, and trailing whitespace in the docstring and at `organization_auditlogs.py:71,89`.

=== S13 (non-blocking finding) ===
4. **`OptimizedCursorPaginator.get_result`** copies `BasePaginator.get_result` almost line for line. If it is kept, override only what differs.

=== S14 (non-blocking finding) ===
5. **`tests/sentry/spans/test_buffer.py`:** every test uses the same `end_timestamp_precise=1700000000.0`, so sorted-set ordering and eviction are never tested.


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
