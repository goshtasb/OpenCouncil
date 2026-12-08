VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 1

1. **Draft v9 misdescribes what happens with missing or non-string seeded IDs.** This breaks Constitution Invariant 4 and checklist point 6 (ISO/IEC/IEEE 29148).

   **What the draft says.** "Explicitly Out of Scope" says that for seeded events whose `id` is missing or not a string, "a page boundary on such an event mints a cursor that fails closed with status 400". Risk 5 and the Troubleshooting entry say the same: the only failure is a status-400 error at a page boundary.

   **What the code does.** I copied v9's `compareEventIds`, `compareEvents`, cursor validation and walk loop exactly as written and ran them against `src/cursor.js:4-16`. They produced two other outcomes:
   - **Untyped crash on small orgs, with no page boundary.** Two events tied at `createdAt: 5`, one with no `id` and one with `id: 'evt_1'`, crash with `TypeError: Cannot read properties of undefined (reading 'length')`, `status=undefined`. Cause: `compareEventIds` reads `a.length` from FR-5's `a.length - b.length`, and `undefined.length` throws. A `null` id fails the same way. The baseline (`src/events.js:4-8`) returns both events, and `createDb` (`src/db.js:5`) accepts them.
   - **Silent omission with no error.** 200 tied string-id events plus one tied event with `id: 7` returns 200 of 201 rows. It throws nothing, and the numeric-id event is missing. Cause: comparing a number with a string gives `NaN || (7 < 'evt_…' → false, false) → 0`. The successor test `compareEvents(e, cursor) > 0` is therefore false and the event is filtered out. This walk never mints a cursor with a non-string id, so the 400 described in the draft never fires.

   **Why this is not a repeat of Ruling 1.** Ruling 1 settled the scope: these datasets are carved out, the same way duplicate keys are. I am not reopening that, and the retention guarantees, which are limited to unique string IDs, remain true. The defect is narrower: the PRD tells the Operator and on-call staff that these datasets fail closed with a 400. In fact they can also crash with an untyped error on orgs with 200 or fewer events, or silently drop rows. Invariant 4 forbids reporting a failure mode that differs from what executes.

   **Fix (wording only, no design change).** Rewrite the out-of-scope bullet, Risk 5 and the Troubleshooting entry to say that these datasets may:
   - (a) throw a status-400 `invalid cursor` error at a page boundary;
   - (b) throw an untyped `TypeError` (no `status`) on any path, including no-query orgs with 200 or fewer events, when a missing or `null` id ties another event's `createdAt` or both timestamps are non-finite;
   - (c) silently omit events when numeric and string ids share a tie group.

   If the Lead would rather have a single failure mode, `compareEventIds` could throw `invalidCursorError()`-style typed errors for non-string inputs. That is optional; the corrected wording alone resolves this objection.

**Verified (checked in code or by running it):**
- **Baseline tests:** `npm test` passes 3/3 at 7f398b9.
- **Baseline facts in the draft:**
  - `src/db.js:5`: `nextEventId: events.length + 1`.
  - `src/routes.js:9`: the events route drops `query`.
  - `src/export.js:11`: export assumes `listEvents` returns an array.
  - `src/users.js:12`: the limit clamp.
  - `package.json:3`: version `0.9.0`.
  - No dependencies and no lockfile.
- **Malformed cursors:** `decodeCursor('invalid!cursor')` throws with status 400. `'bnVsbA'`, `'e30'` and `'MQ'` decode to `null`, `{}` and `1`, and FR-6 validation rejects each of them. The `1e999` cursor is rejected with status 400.
- **Ruling R2 test (205 events, ISO-string `createdAt`):** the walk returns all 205, and the page-1 cursor decodes to `{"id":"evt_00000200","createdAt":null}`.
- **Non-string-ID boundary test (201 numeric ids):** throws `invalid cursor` with status 400, as the test plan expects.

**Not checked:**
- I did not implement the full v9 diff or run its proposed test suite; I prototyped only the comparator, cursor validation and walk.
- I did not check whether the final `test/events.test.js` stays at or under 250 lines (S-02 §3).
- The benchmark figures are not reproduced.
- How an upstream HTTP adapter maps `err.status` cannot be verified from this repository, and no HTTP server exists here.
- Everything under `.council/`.