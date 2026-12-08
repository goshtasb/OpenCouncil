## Council review: review-pr

Outcome: **STALLED** after 2 rounds: the seats did not all sign off, so it would not ship as is (quick profile, base `b188954`).

### What the council found

1. **The draft says the reschedule deletions became fire-and-forget because of this diff. They were already fire-and-forget on main. The real regression is narrower and different.** (`packages/app-store/vital/lib/reschedule.ts:125-129`)  
   On main (`git show 9d7b693:packages/app-store/vital/lib/reschedule.ts:125-129`), the `forEach` callback was synchronous. It returned `calendar?.deleteEvent(...)`, which nobody used, so the `try/catch` at `:124-139` never caught a delete rejection there either.
   _Chief Engineer, round 1_

2. **The draft's FR-5 claim that this diff breaks recurring cancellation (`handleCancelBooking.ts:458-470`) is incorrect; that defect is pre-existing.** (`handleCancelBooking.ts:458-470`)  
   On main (`9d7b693` `handleCancelBooking.ts:458-470`), the code was already `.forEach(async (credential) => { … const deletedEvent = await calendar?.deleteEvent(...); apiDeletes.push(deletedEvent); })`.
   _Chief Engineer, round 1_

3. **No test covers any changed path, and the T-1…T-5 plan has nothing to stand on yet.** (`tests/config/singleton.ts:7`)  
   The only test touching these modules is `apps/web/test/lib/getSchedule.test.ts`. It goes through `tests/config/singleton.ts:7` (`jest.mock("@calcom/core/CalendarManager")`), which auto-mocks the whole module, so none of the new `await` paths run.
   _Chief Engineer, round 1_

4. **Lazy loading is unverified; the `import()` calls in `packages/app-store/index.ts:3-30` run eagerly.** (`packages/app-store/index.ts:3-30`)  
   Every `import("./x")` in the object literal is evaluated when `@calcom/app-store` is first imported. That happens at module load of `getCalendar.ts:5`, `videoClient.ts:4`, `handleCancelBooking.ts:5`, `bookings.tsx:6`, `deletePayment.ts:3` and `handlePayment.ts:3`.
   _Chief Engineer, round 1_

5. **NFR-2 and the latency guardrail ("≤ 5 ms p95") have no measurement path.** (`videoClient.ts:21-36`)  
   `getVideoAdapters` (`videoClient.ts:21-36`) has no timing instrumentation.
   _Chief Engineer, round 1_

### Every round

<details>
<summary>Chief Engineer, round 1: RETHINK</summary>

```markdown
VERDICT: RETHINK
OPEN OBJECTIONS: 6

1. **The draft says the reschedule deletions became fire-and-forget because of this diff. They were already fire-and-forget on main. The real regression is narrower and different.**
   - On main (`git show 9d7b693:packages/app-store/vital/lib/reschedule.ts:125-129`), the `forEach` callback was synchronous. It returned `calendar?.deleteEvent(...)`, which nobody used, so the `try/catch` at `:124-139` never caught a delete rejection there either.
   - What this diff changes (`vital/lib/reschedule.ts:125-128`, `wipemycalother/lib/reschedule.ts:125-128`, `packages/trpc/server/routers/viewer/bookings.tsx:553-556`): anything `getCalendar` throws synchronously is now an unhandled rejection instead of a caught exception. That includes `new CalendarService(credential)` failing on a malformed key.
     - In the two `reschedule.ts` files, the surrounding `try/catch` (`logger.error(...)`) no longer sees it.
     - In `bookings.tsx` there is no `try`. On main, such a throw failed the `requestReschedule` mutation in front of the caller. Now the mutation succeeds and the rejection goes unhandled.
   - The runtime is Node ≥18 (`package.json:119`, `.nvmrc` = `v18`). Whether the server process survives an unhandled rejection depends on Next.js / host handlers. I found no `unhandledRejection` handler under `apps/web` or `packages`, so I cannot verify it here.
   - **Required change:** in all three sites, replace `forEach(async …)` with `await Promise.all(bookingRefsFiltered.map(async …))` inside the existing `try`. In `bookings.tsx`, add the same `try/catch` + `logger.error` pattern the other two use, or explicitly decide to let the mutation fail.
   - FR-4's wording is fine. The Problem Statement and Risk 1 must be corrected to "pre-existing unawaited deletes, plus a new loss of sync-error handling". The PRD should not present this as a regression that the diff introduced in delete completion.

2. **The draft's FR-5 claim that this diff breaks recurring cancellation (`handleCancelBooking.ts:458-470`) is incorrect; that defect is pre-existing.**
   - On main (`9d7b693` `handleCancelBooking.ts:458-470`), the code was already `.forEach(async (credential) => { … const deletedEvent = await calendar?.deleteEvent(...); apiDeletes.push(deletedEvent); })`.
   - So `apiDeletes` was already missing these entries when `Promise.all(prismaPromises.concat(apiDeletes))` ran at `:652`.
   - `await apiDeletes;` (`:616`, awaiting an array, not `Promise.all`) is also unchanged from main (`9d7b693:616`).
   - The new `await getCalendar` only adds microtask delay before each delete starts.
   - **Required change:** if FR-5 stays in scope (I recommend it, since this diff already edits these lines), the fix must:
     - start all deletes and push the promises (not their resolved values) before `:616`/`:652`;
     - change `:616` to `await Promise.all(apiDeletes)`;
     - be labelled in the PRD as a pre-existing defect fixed opportunistically.
   - Per Fixed Means Tested, T-4 must fail on main and on b188954 before the fix.

3. **No test covers any changed path, and the T-1…T-5 plan has nothing to stand on yet.**
   - The only test touching these modules is `apps/web/test/lib/getSchedule.test.ts`. It goes through `tests/config/singleton.ts:7` (`jest.mock("@calcom/core/CalendarManager")`), which auto-mocks the whole module, so none of the new `await` paths run.
   - I found no test of `getCalendar`, `videoClient`, `handleCancelBooking`, the `reschedule` files, or `handlePayment`/`deletePayment`.
   - **Required change:** T-1…T-5 must be written and green before merge, with these specifics:
     - T-3 asserts on a rejection *from `getCalendar`*, not only from `deleteEvent`, because that is the actual regression in objection 1.
     - Each test stubs `appStore` entries as resolved promises, so the tests also pin the new contract.

4. **Lazy loading is unverified; the `import()` calls in `packages/app-store/index.ts:3-30` run eagerly.**
   - Every `import("./x")` in the object literal is evaluated when `@calcom/app-store` is first imported. That happens at module load of `getCalendar.ts:5`, `videoClient.ts:4`, `handleCancelBooking.ts:5`, `bookings.tsx:6`, `deletePayment.ts:3` and `handlePayment.ts:3`.
   - So all 28 app modules still load on the first import. Nothing in the checkout shows a cold-start or bundle benefit.
   - A new failure mode also appears: if any app module throws during evaluation, the rejection is unhandled until someone awaits that key. If nobody awaits it, it stays unhandled.
   - **Required change:** the PRD must state the goal (lazy loading vs. code-splitting vs. something else) and pick one design:
     - (a) thunks `key: () => import("./x")`, with every `await appStore[k]` becoming `await appStore[k]?.()`; or
     - (b) keep eager promises, drop any "lazy/on-demand" claim, and attach a `.catch` / log per entry.
   - The draft's FR text currently allows either ("or awaiting all resulting promises safely"), which cannot be tested.
   - Whatever metric backs the goal (cold start, bundle size) needs a named measurement method, or it is not an NFR.

5. **NFR-2 and the latency guardrail ("≤ 5 ms p95") have no measurement path.**
   - `getVideoAdapters` (`videoClient.ts:21-36`) has no timing instrumentation.
   - The `performance.mark` calls in `CalendarManager.ts:143,168` time `getAvailability` over the network, not adapter resolution. A 5 ms change cannot be told apart from third-party API variance with that instrument, and there is no baseline.
   - **Required change:** either drop the numeric targets, or specify a benchmark harness: stubbed adapters, N iterations, baseline recorded on 9d7b693, run in CI. Given objection 4, the sequential `await` inside `for…of` costs only microtasks once the promises have settled, so I recommend dropping NFR-2.

6. **Toolchain checks were not run (contract item 2).**
   - There is no `node_modules` in this worktree, so I could not run `tsc`, ESLint or Jest.
   - One spot needs checking in particular. `"lib" in calendarApp` / `"PaymentService" in paymentApp.lib` now narrows over `Awaited<Promise<typeof import(...)>>` unions. The cast `appStore[x as keyof typeof appStore]` on an `undefined` `dirName` is only safe because `await undefined` resolves.
   - **Required change:** `yarn type-check`, `yarn lint` and the Jest suite must be green on the final commit, with the output attached to the PRD before approval.

**Corrections to the draft**
- "Zero test coverage" and the `singleton.ts:7` citation are correct.
- `getCalendarCredentials` consumers are fine: `packages/trpc/server/routers/viewer.tsx:367,442` and `apps/web/pages/api/availability/calendar.ts:83` only pass the result into `getConnectedCalendars`, which awaits `item.calendar` at `CalendarManager.ts:48` inside its `try`.
- `getBusyVideoTimes`'s only caller (`packages/core/getBusyTimes.ts:137`) already awaits it.
- I found no remaining synchronous use of `appStore[...]` or `getCalendar(...)` in `apps/` or `packages/`.

**Notes (not objections)**
- Risk 3 (`CalendarManager.ts:28` calls `getCalendar` before the `variant` check) is wasteful but harmless. In that one case the promise is dropped, and a failure there would be an unhandled rejection. Moving the check is a cheap fix.
- The S-03 §6 doc drift at `apps/docs/pages/developer/app-store.mdx:43,56` should be resolved in the same change once objection 4 settles the format.
- The comment "until virtual calendar is done" (`vital/lib/reschedule.ts:116`, `bookings.tsx:545`) cannot be verified here and does not affect objection 1.

**Not checked:**
- I did not run typecheck, lint or tests (no `node_modules` installed).
- I did not trace Next.js/webpack chunking of `import()` or check runtime behaviour on unhandled rejections in the deployed server.
- I did not read `EventManager.ts`, `handleNewBooking.ts` or the payment files beyond the changed hunks.
- I did not check app packages' module-evaluation side effects.
- I did not check `apps/api` or other apps outside the `apps/` and `packages/` source search.
```

</details>

<details>
<summary>Lead PM: what changed in v2</summary>

```markdown
# Response to Objections

1. **Objection 1 & Ruling 1 (Adopted)**: Agreed. On `main` (`9d7b693`), `bookingRefsFiltered.forEach(...)` in `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, and `packages/trpc/server/routers/viewer/bookings.tsx:553-567` already discarded the promises returned by `calendar?.deleteEvent` and `deleteMeeting`. The new regression introduced by `b188954` is that marking the `forEach` callbacks `async` converts synchronous exceptions inside `getCalendar(credential)` (such as `new CalendarService(credential)` failing on a malformed key) into unhandled rejections that bypass the surrounding `try/catch` (`logger.error`) in both `reschedule.ts` files and fail to reject the `requestReschedule` mutation in `bookings.tsx`. Problem Statement, Risk 1, and FR-4 are updated to state this accurately and require `await Promise.all(bookingRefsFiltered.map(async ...))` in all three sites, preserving `try`/`logger.error` in both `reschedule.ts` files while letting `requestReschedule` fail closed.
2. **Objection 2 & Ruling 2 (Adopted)**: Agreed. On `main` (`9d7b693`), `packages/features/bookings/lib/handleCancelBooking.ts:458-470` already used `.forEach(async (credential) => ...)` and `await apiDeletes` (`:616`, `:617` on `b188954`). Problem Statement, Risk 2, FR-5, and T-4 now explicitly label this as an opportunistic fix of a pre-existing defect while these lines are open: each `calendar?.deleteEvent(uid, evt, externalCalendarId)` promise (not its resolved value) must be pushed into `apiDeletes` before `:617`/`:652`, `:617` must be `await Promise.all(apiDeletes)`, and T-4 must fail on both `9d7b693` and `b188954` before the fix.
3. **Objection 3 & Ruling 3 (Adopted)**: Agreed. Because `tests/config/singleton.ts:7` auto-mocks `@calcom/core/CalendarManager` and no test exercises the modified paths, FRs and the Test Plan now mandate that T-1 through T-5 be implemented and green before merge, stubbing `appStore` entries as promises and asserting in T-3 that a rejection from `getCalendar` itself is caught in `reschedule.ts` and fails closed in `requestReschedule`.
4. **Objection 4 & Ruling 4 (Adopted)**: Agreed. The PRD locks option (b): `packages/app-store/index.ts:3-30` keeps eager `import("./...")` promises (preserving the `await appStore[k]` caller contract across the diff), drops any lazy/on-demand load claim, attaches a `.catch` error logger to each entry so unawaited keys cannot trigger `UnhandledPromiseRejection`, and updates `apps/docs/pages/developer/app-store.mdx:43,56` to match.
5. **Objection 5 & Ruling 5 (Adopted)**: Agreed. `performance.mark("getBusyCalendarTimesStart")` (`CalendarManager.ts:143,168`) measures network `getAvailability` after calendar resolution, and `getVideoAdapters` has no timing mark. NFR-2 and the 5 ms p95 guardrail metric are removed.
6. **Objection 6 & Ruling 6 (Adopted)**: Agreed. No `node_modules` exists in this worktree. Rollout and NFR-2 now require attached green output of `yarn type-check`, `yarn lint`, and `yarn test` (including TypeScript narrowing of `"lib" in app` and `"PaymentService" in paymentApp.lib` over `Awaited` dynamic-import unions) on the final commit before merge approval.
```

</details>

<details>
<summary>Chief Engineer, round 2: SHIP WITH CHANGES</summary>

```markdown
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

The draft follows Rulings 1–6. I checked it against the code at `b188954`. The reschedule loops, the payment sites and the `getCalendarCredentials` guard are described correctly. Two errors remain. Fixing the first changes what gets built and tested. The second is a false statement about this repository that would go into the approved PRD.

1. **FR-5, Risk 2 and Executive Summary item 2 tell the developer to pass the wrong event IDs in the recurring-cancel fix.**
   - **What the draft says:** push every `calendar?.deleteEvent(uid, evt, externalCalendarId)` promise.
   - **Why that is wrong:** in this function, `uid` and `externalCalendarId` belong to the outer booking reference, taken from `bookingCalendarReference` at `packages/features/bookings/lib/handleCancelBooking.ts:444`.
   - **What the code actually does:** the recurring loop at `:462-468` declares its own `uid` and `externalCalendarId` for each booking in the series (`const { uid, externalCalendarId } = bookingRef;` at `:465`, where `bookingRef = updBooking.references.find(...)` at `:463`).
   - **Effect if built as written:** the first occurrence's event is deleted N times. The other occurrences in the series stay on the external calendar. That is a new defect on top of the original one.
   - **Required change:**
     - Rewrite FR-5 to say: for each `_calendar` credential, `await getCalendar(credential)`. Then, for each `updBooking` with a `_calendar` reference, push `calendar?.deleteEvent(bookingRef.uid, evt, bookingRef.externalCalendarId)` into `apiDeletes`. This is the promise itself, not its awaited value.
     - Use a `for…of` loop instead of `.forEach(async …)`.
     - Keep `await Promise.all(apiDeletes)` at `:617`.
     - Make the same wording change in Risk 2 and Executive Summary item 2.
     - Extend T-4: with a series of at least 2 occurrences, assert that `deleteEvent` is called once per occurrence with that occurrence's `bookingRef.uid` and `externalCalendarId`, and that every call settles before `:652` resolves.

2. **The "Unverified Claims" section is factually wrong.**
   - **What the draft says:** Claim 1 says the comment "until virtual calendar is done" is "Not present in this checkout".
   - **What is actually there:** the comment `// This can set previous time as available, until virtual calendar is done` is at:
     - `packages/app-store/vital/lib/reschedule.ts:116`
     - `packages/app-store/wipemycalother/lib/reschedule.ts:116`
     - `packages/trpc/server/routers/viewer/bookings.tsx:545`
   - **Why it matters:** S-03 Documentation §6 forbids docs that mislead.
   - **Required change:** say the comment is present at those three lines. Say it describes a known limitation (deleting the external event frees the slot before the reschedule is done). It does not show that any deletion is handled elsewhere. FR-4 and T-3 make the deletions awaited no matter what the comment says.

Checked and correct (no objection):
- **Other callers:** `getCalendarCredentials` is also called at `apps/web/pages/api/availability/calendar.ts:83` and `packages/trpc/server/routers/viewer.tsx:367,442`. Every one passes its result straight to `getConnectedCalendars`, which awaits `item.calendar` inside its own `try` (`CalendarManager.ts:48`). No other code reads `.calendar` from that result.
- **Remaining sync calls:** across `apps/` and `packages/`, `CalendarManager.ts:28` is the only call to `getCalendar(` or use of `appStore[` that is still not awaited. FR-2's `variant === "calendar"` guard fixes it.
- **`getBusyVideoTimes`:** its only outside caller, `packages/core/getBusyTimes.ts:137`, already awaits it.
- **`requestReschedule`:** `bookings.tsx:553-567` has no `try` around the loop, so the FR-4 fail-closed rule (the mutation rejects before `sendRequestRescheduleEmail` at `:570`) can be built as stated.
- **The two `reschedule.ts` files:** both wrap the loop in `try`/`logger.error` (`vital/lib/reschedule.ts:124-139`).
- **Line references:**
  - Docs lines `apps/docs/pages/developer/app-store.mdx:43,56` match.
  - `package.json:119` is `"node": ">=18.x"`.
  - The bare `await apiDeletes` is at `handleCancelBooking.ts:617`.

Notes (not objections):
- With `.catch` added to each `appStore` entry, a module that fails to load resolves to `undefined`. Callers then hit the existing "not implemented" warn and return `null`. T-1 or T-5 should pin that fallback.

Not checked:
- I did not run `yarn type-check`, `yarn lint` or `yarn test`. This worktree has no `node_modules`, so whether the `"lib" in app` / `"PaymentService" in paymentApp.lib` checks still type-check is unverified. That is still Ruling 6's gate.
- I did not re-run a `9d7b693` vs `b188954` diff for this round; I relied on the Round 1 rulings.
- I did not review `EventManager.ts` or `handleNewBooking.ts` beyond the lines this change touches.
- I made no checks at runtime or in a bundler of when the dynamic imports actually load.
```

</details>

<details>
<summary>Stalled: last draft and open objections</summary>

````markdown
# Council stalled: partial result for session 20261115013833-review-pr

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
Files changed (12): packages/app-store/_utils/getCalendar.ts, packages/app-store/index.ts, packages/app-store/vital/lib/reschedule.ts, packages/app-store/wipemycalother/lib/reschedule.ts, packages/core/CalendarManager.ts, packages/core/EventManager.ts, packages/core/videoClient.ts, packages/features/bookings/lib/handleCancelBooking.ts, packages/features/bookings/lib/handleNewBooking.ts, packages/lib/payment/deletePayment.ts, packages/lib/payment/handlePayment.ts, packages/trpc/server/routers/viewer/bookings.tsx

```diff
diff --git a/packages/app-store/_utils/getCalendar.ts b/packages/app-store/_utils/getCalendar.ts
index 8a32948..10c60ed 100644
--- a/packages/app-store/_utils/getCalendar.ts
+++ b/packages/app-store/_utils/getCalendar.ts
@@ -6,13 +6,13 @@ import appStore from "..";
 
 const log = logger.getChildLogger({ prefix: ["CalendarManager"] });
 
-export const getCalendar = (credential: CredentialPayload | null): Calendar | null => {
+export const getCalendar = async (credential: CredentialPayload | null): Promise<Calendar | null> => {
   if (!credential || !credential.key) return null;
   let { type: calendarType } = credential;
   if (calendarType?.endsWith("_other_calendar")) {
     calendarType = calendarType.split("_other_calendar")[0];
   }
-  const calendarApp = appStore[calendarType.split("_").join("") as keyof typeof appStore];
+  const calendarApp = await appStore[calendarType.split("_").join("") as keyof typeof appStore];
   if (!(calendarApp && "lib" in calendarApp && "CalendarService" in calendarApp.lib)) {
     log.warn(`calendar of type ${calendarType} is not implemented`);
     return null;
diff --git a/packages/app-store/index.ts b/packages/app-store/index.ts
index 2aacc67..e232b9f 100644
--- a/packages/app-store/index.ts
+++ b/packages/app-store/index.ts
@@ -1,63 +1,33 @@
-// import * as example from "./_example";
-import * as applecalendar from "./applecalendar";
-import * as caldavcalendar from "./caldavcalendar";
-import * as closecom from "./closecom";
-import * as dailyvideo from "./dailyvideo";
-import * as exchange2013calendar from "./exchange2013calendar";
-import * as exchange2016calendar from "./exchange2016calendar";
-import * as exchangecalendar from "./exchangecalendar";
-import * as facetime from "./facetime";
-import * as giphy from "./giphy";
-import * as googlecalendar from "./googlecalendar";
-import * as googlevideo from "./googlevideo";
-import * as hubspot from "./hubspot";
-import * as huddle01video from "./huddle01video";
-import * as jitsivideo from "./jitsivideo";
-import * as larkcalendar from "./larkcalendar";
-import * as office365calendar from "./office365calendar";
-import * as office365video from "./office365video";
-import * as plausible from "./plausible";
-import * as salesforce from "./salesforce";
-import * as sendgrid from "./sendgrid";
-import * as stripepayment from "./stripepayment";
-import * as sylapsvideo from "./sylapsvideo";
-import * as tandemvideo from "./tandemvideo";
-import * as vital from "./vital";
-import * as wipemycalother from "./wipemycalother";
-import * as zapier from "./zapier";
-import * as zohocrm from "./zohocrm";
-import * as zoomvideo from "./zoomvideo";
-
 const appStore = {
-  //   example,
-  applecalendar,
-  caldavcalendar,
-  closecom,
-  dailyvideo,
-  googlecalendar,
-  googlevideo,
-  hubspot,
-  huddle01video,
-  jitsivideo,
-  sylapsvideo,
-  larkcalendar,
-  office365calendar,
-  office365video,
-  plausible,
-  salesforce,
-  zohocrm,
-  sendgrid,
-  stripepayment,
-  tandemvideo,
-  vital,
-  zoomvideo,
-  wipemycalother,
-  giphy,
-  zapier,
-  exchange2013calendar,
-  exchange2016calendar,
-  exchangecalendar,
-  facetime,
+  // example: import("./example"),
+  applecalendar: import("./applecalendar"),
+  caldavcalendar: import("./caldavcalendar"),
+  closecom: import("./closecom"),
+  dailyvideo: import("./dailyvideo"),
+  googlecalendar: import("./googlecalendar"),
+  googlevideo: import("./googlevideo"),
+  hubspot: import("./hubspot"),
+  huddle01video: import("./huddle01video"),
+  jitsivideo: import("./jitsivideo"),
+  larkcalendar: import("./larkcalendar"),
+  office365calendar: import("./office365calendar"),
+  office365video: import("./office365video"),
+  plausible: import("./plausible"),
+  salesforce: import("./salesforce"),
+  zohocrm: import("./zohocrm"),
+  sendgrid: import("./sendgrid"),
+  stripepayment: import("./stripepayment"),
+  tandemvideo: import("./tandemvideo"),
+  vital: import("./vital"),
+  zoomvideo: import("./zoomvideo"),
+  wipemycalother: import("./wipemycalother"),
+  giphy: import("./giphy"),
+  zapier: import("./zapier"),
+  exchange2013calendar: import("./exchange2013calendar"),
+  exchange2016calendar: import("./exchange2016calendar"),
+  exchangecalendar: import("./exchangecalendar"),
+  facetime: import("./facetime"),
+  sylapsvideo: import("./sylapsvideo"),
 };
 
 export default appStore;
diff --git a/packages/app-store/vital/lib/reschedule.ts b/packages/app-store/vital/lib/reschedule.ts
index d216a98..07733c5 100644
--- a/packages/app-store/vital/lib/reschedule.ts
+++ b/packages/app-store/vital/lib/reschedule.ts
@@ -122,10 +122,10 @@ const Reschedule = async (bookingUid: string, cancellationReason: string) => {
       (ref) => !!credentialsMap.get(ref.type)
     );
     try {
-      bookingRefsFiltered.forEach((bookingRef) => {
+      bookingRefsFiltered.forEach(async (bookingRef) => {
         if (bookingRef.uid) {
           if (bookingRef.type.endsWith("_calendar")) {
-            const calendar = getCalendar(credentialsMap.get(bookingRef.type));
+            const calendar = await getCalendar(credentialsMap.get(bookingRef.type));
             return calendar?.deleteEvent(bookingRef.uid, builder.calendarEvent);
           } else if (bookingRef.type.endsWith("_video")) {
             return deleteMeeting(credentialsMap.get(bookingRef.type), bookingRef.uid);
diff --git a/packages/app-store/wipemycalother/lib/reschedule.ts b/packages/app-store/wipemycalother/lib/reschedule.ts
index 5e73509..bf62fdc 100644
--- a/packages/app-store/wipemycalother/lib/reschedule.ts
+++ b/packages/app-store/wipemycalother/lib/reschedule.ts
@@ -122,10 +122,10 @@ const Reschedule = async (bookingUid: string, cancellationReason: string) => {
       (ref) => !!credentialsMap.get(ref.type)
     );
     try {
-      bookingRefsFiltered.forEach((bookingRef) => {
+      bookingRefsFiltered.forEach(async (bookingRef) => {
         if (bookingRef.uid) {
           if (bookingRef.type.endsWith("_calendar")) {
-            const calendar = getCalendar(credentialsMap.get(bookingRef.type));
+            const calendar = await getCalendar(credentialsMap.get(bookingRef.type));
             return calendar?.deleteEvent(bookingRef.uid, builder.calendarEvent);
           } else if (bookingRef.type.endsWith("_video")) {
             return deleteMeeting(credentialsMap.get(bookingRef.type), bookingRef.uid);
diff --git a/packages/core/CalendarManager.ts b/packages/core/CalendarManager.ts
index 4d5bf31..9a5c312 100644
--- a/packages/core/CalendarManager.ts
+++ b/packages/core/CalendarManager.ts
@@ -28,6 +28,7 @@ export const getCalendarCredentials = (credentials: Array<CredentialPayload>) =>
         const calendar = getCalendar(credential);
         return app.variant === "calendar" ? [{ integration: app, credential, calendar }] : [];
       });
+
       return credentials.length ? credentials : [];
     });
 
@@ -43,8 +44,8 @@ export const getConnectedCalendars = async (
   const connectedCalendars = await Promise.all(
     calendarCredentials.map(async (item) => {
       try {
-        const { calendar, integration, credential } = item;
-
+        const { integration, credential } = item;
+        const calendar = await item.calendar;
         // Don't leak credentials to the client
         const credentialId = credential.id;
         if (!calendar) {
@@ -138,7 +139,7 @@ export const getCachedResults = async (
   selectedCalendars: SelectedCalendar[]
 ): Promise<EventBusyDate[][]> => {
   const calendarCredentials = withCredentials.filter((credential) => credential.type.endsWith("_calendar"));
-  const calendars = calendarCredentials.map((credential) => getCalendar(credential));
+  const calendars = await Promise.all(calendarCredentials.map((credential) => getCalendar(credential)));
   performance.mark("getBusyCalendarTimesStart");
   const results = calendars.map(async (c, i) => {
     /** Filter out nulls */
@@ -229,7 +230,7 @@ export const createEvent = async (
   calEvent: CalendarEvent
 ): Promise<EventResult<NewCalendarEventType>> => {
   const uid: string = getUid(calEvent);
-  const calendar = getCalendar(credential);
+  const calendar = await getCalendar(credential);
   let success = true;
   let calError: string | undefined = undefined;
 
@@ -280,7 +281,7 @@ export const updateEvent = async (
   externalCalendarId: string | null
 ): Promise<EventResult<NewCalendarEventType>> => {
   const uid = getUid(calEvent);
-  const calendar = getCalendar(credential);
+  const calendar = await getCalendar(credential);
   let success = false;
   let calError: string | undefined = undefined;
   let calWarnings: string[] | undefined = [];
@@ -326,12 +327,12 @@ export const updateEvent = async (
   };
 };
 
-export const deleteEvent = (
+export const deleteEvent = async (
   credential: CredentialPayload,
   uid: string,
   event: CalendarEvent
 ): Promise<unknown> => {
-  const calendar = getCalendar(credential);
+  const calendar = await getCalendar(credential);
   if (calendar) {
     return calendar.deleteEvent(uid, event);
   }
diff --git a/packages/core/EventManager.ts b/packages/core/EventManager.ts
index d8bc62d..4b3b356 100644
--- a/packages/core/EventManager.ts
+++ b/packages/core/EventManager.ts
@@ -485,8 +485,7 @@ export default class EventManager {
               id: oldCalendarEvent.credentialId,
             },
           });
-          const calendar = getCalendar(calendarCredential);
-
+          const calendar = await getCalendar(calendarCredential);
           await calendar?.deleteEvent(oldCalendarEvent.uid, event, oldCalendarEvent.externalCalendarId);
         }
       }
diff --git a/packages/core/videoClient.ts b/packages/core/videoClient.ts
index ff5308b..06887ce 100644
--- a/packages/core/videoClient.ts
+++ b/packages/core/videoClient.ts
@@ -18,21 +18,25 @@ const log = logger.getChildLogger({ prefix: ["[lib] videoClient"] });
 const translator = short();
 
 // factory
-const getVideoAdapters = (withCredentials: CredentialPayload[]): VideoApiAdapter[] =>
-  withCredentials.reduce<VideoApiAdapter[]>((acc, cred) => {
+const getVideoAdapters = async (withCredentials: CredentialPayload[]): Promise<VideoApiAdapter[]> => {
+  const videoAdapters: VideoApiAdapter[] = [];
+
+  for (const cred of withCredentials) {
     const appName = cred.type.split("_").join(""); // Transform `zoom_video` to `zoomvideo`;
-    const app = appStore[appName as keyof typeof appStore];
+    const app = await appStore[appName as keyof typeof appStore];
+
     if (app && "lib" in app && "VideoApiAdapter" in app.lib) {
       const makeVideoApiAdapter = app.lib.VideoApiAdapter as VideoApiAdapterFactory;
       const videoAdapter = makeVideoApiAdapter(cred);
-      acc.push(videoAdapter);
-      return acc;
+      videoAdapters.push(videoAdapter);
     }
-    return acc;
-  }, []);
+  }
+
+  return videoAdapters;
+};
 
-const getBusyVideoTimes = (withCredentials: CredentialPayload[]) =>
-  Promise.all(getVideoAdapters(withCredentials).map((c) => c?.getAvailability())).then((results) =>
+const getBusyVideoTimes = async (withCredentials: CredentialPayload[]) =>
+  Promise.all((await getVideoAdapters(withCredentials)).map((c) => c?.getAvailability())).then((results) =>
     results.reduce((acc, availability) => acc.concat(availability), [] as (EventBusyDate | undefined)[])
   );
 
@@ -45,7 +49,7 @@ const createMeeting = async (credential: CredentialWithAppName, calEvent: Calend
     );
   }
 
-  const videoAdapters = getVideoAdapters([credential]);
+  const videoAdapters = await getVideoAdapters([credential]);
   const [firstVideoAdapter] = videoAdapters;
   let createdMeeting;
   let returnObject: {
@@ -104,7 +108,7 @@ const updateMeeting = async (
 
   let success = true;
 
-  const [firstVideoAdapter] = getVideoAdapters([credential]);
+  const [firstVideoAdapter] = await getVideoAdapters([credential]);
   const updatedMeeting =
     credential && bookingRef
       ? await firstVideoAdapter?.updateMeeting(bookingRef, calEvent).catch(async (e) => {
@@ -135,9 +139,9 @@ const updateMeeting = async (
   };
 };
 
-const deleteMeeting = (credential: CredentialPayload, uid: string): Promise<unknown> => {
+const deleteMeeting = async (credential: CredentialPayload, uid: string): Promise<unknown> => {
   if (credential) {
-    const videoAdapter = getVideoAdapters([credential])[0];
+    const videoAdapter = (await getVideoAdapters([credential]))[0];
     // There are certain video apps with no video adapter defined. e.g. riverby,whereby
     if (videoAdapter) {
       return videoAdapter.deleteMeeting(uid);
@@ -155,7 +159,7 @@ const createMeetingWithCalVideo = async (calEvent: CalendarEvent) => {
   } catch (e) {
     return;
   }
-  const [videoAdapter] = getVideoAdapters([
+  const [videoAdapter] = await getVideoAdapters([
     {
       id: 0,
       appId: "daily-video",
@@ -178,7 +182,7 @@ const getRecordingsOfCalVideoByRoomName = async (
     console.error("Error: Cal video provider is not installed.");
     return;
   }
-  const [videoAdapter] = getVideoAdapters([
+  const [videoAdapter] = await getVideoAdapters([
     {
       id: 0,
       appId: "daily-video",
@@ -199,7 +203,7 @@ const getDownloadLinkOfCalVideoByRecordingId = async (recordingId: string) => {
     console.error("Error: Cal video provider is not installed.");
     return;
   }
-  const [videoAdapter] = getVideoAdapters([
+  const [videoAdapter] = await getVideoAdapters([
     {
       id: 0,
       appId: "daily-video",
diff --git a/packages/features/bookings/lib/handleCancelBooking.ts b/packages/features/bookings/lib/handleCancelBooking.ts
index 679d8bd..dd87a16 100644
--- a/packages/features/bookings/lib/handleCancelBooking.ts
+++ b/packages/features/bookings/lib/handleCancelBooking.ts
@@ -240,7 +240,7 @@ async function handler(req: CustomRequest) {
               integrationsToDelete.push(deleteMeeting(credential, reference.uid));
             }
             if (reference.type.includes("_calendar")) {
-              const calendar = getCalendar(credential);
+              const calendar = await getCalendar(credential);
               if (calendar) {
                 integrationsToDelete.push(
                   calendar?.deleteEvent(reference.uid, evt, reference.externalCalendarId)
@@ -262,7 +262,7 @@ async function handler(req: CustomRequest) {
               );
             }
             if (reference.type.includes("_calendar")) {
-              const calendar = getCalendar(credential);
+              const calendar = await getCalendar(credential);
               if (calendar) {
                 integrationsToDelete.push(
                   calendar?.updateEvent(reference.uid, updatedEvt, reference.externalCalendarId)
@@ -449,7 +449,7 @@ async function handler(req: CustomRequest) {
         (credential) => credential.id === credentialId
       );
       if (calendarCredential) {
-        const calendar = getCalendar(calendarCredential);
+        const calendar = await getCalendar(calendarCredential);
         if (
           bookingToDelete.eventType?.recurringEvent &&
           bookingToDelete.recurringEventId &&
@@ -458,7 +458,7 @@ async function handler(req: CustomRequest) {
           bookingToDelete.user.credentials
             .filter((credential) => credential.type.endsWith("_calendar"))
             .forEach(async (credential) => {
-              const calendar = getCalendar(credential);
+              const calendar = await getCalendar(credential);
               for (const updBooking of updatedBookings) {
                 const bookingRef = updBooking.references.find((ref) => ref.type.includes("_calendar"));
                 if (bookingRef) {
@@ -474,12 +474,13 @@ async function handler(req: CustomRequest) {
       }
     } else {
       // For bookings made before the refactor we go through the old behaviour of running through each calendar credential
-      bookingToDelete.user.credentials
-        .filter((credential) => credential.type.endsWith("_calendar"))
-        .forEach((credential) => {
-          const calendar = getCalendar(credential);
-          apiDeletes.push(calendar?.deleteEvent(uid, evt, externalCalendarId) as Promise<unknown>);
-        });
+      const calendarCredentials = bookingToDelete.user.credentials.filter((credential) =>
+        credential.type.endsWith("_calendar")
+      );
+      for (const credential of calendarCredentials) {
+        const calendar = await getCalendar(credential);
+        apiDeletes.push(calendar?.deleteEvent(uid, evt, externalCalendarId) as Promise<unknown>);
+      }
     }
   }
 
@@ -585,7 +586,7 @@ async function handler(req: CustomRequest) {
     }
 
     // Posible to refactor TODO:
-    const paymentApp = appStore[paymentAppCredential?.app?.dirName as keyof typeof appStore];
+    const paymentApp = await appStore[paymentAppCredential?.app?.dirName as keyof typeof appStore];
     if (!(paymentApp && "lib" in paymentApp && "PaymentService" in paymentApp.lib)) {
       console.warn(`payment App service of type ${paymentApp} is not implemented`);
       return null;
diff --git a/packages/features/bookings/lib/handleNewBooking.ts b/packages/features/bookings/lib/handleNewBooking.ts
index 9776737..9fe941e 100644
--- a/packages/features/bookings/lib/handleNewBooking.ts
+++ b/packages/features/bookings/lib/handleNewBooking.ts
@@ -885,7 +885,7 @@ async function handler(
               integrationsToDelete.push(deleteMeeting(credential, reference.uid));
             }
             if (reference.type.includes("_calendar") && originalBookingEvt) {
-              const calendar = getCalendar(credential);
+              const calendar = await getCalendar(credential);
               if (calendar) {
                 integrationsToDelete.push(
                   calendar?.deleteEvent(reference.uid, originalBookingEvt, reference.externalCalendarId)
diff --git a/packages/lib/payment/deletePayment.ts b/packages/lib/payment/deletePayment.ts
index b4e1fb4..9afa9b3 100644
--- a/packages/lib/payment/deletePayment.ts
+++ b/packages/lib/payment/deletePayment.ts
@@ -13,7 +13,7 @@ const deletePayment = async (
     } | null;
   }
 ): Promise<boolean> => {
-  const paymentApp = appStore[paymentAppCredentials?.app?.dirName as keyof typeof appStore];
+  const paymentApp = await appStore[paymentAppCredentials?.app?.dirName as keyof typeof appStore];
   if (!(paymentApp && "lib" in paymentApp && "PaymentService" in paymentApp.lib)) {
     console.warn(`payment App service of type ${paymentApp} is not implemented`);
     return false;
diff --git a/packages/lib/payment/handlePayment.ts b/packages/lib/payment/handlePayment.ts
index dcded8e..ff65249 100644
--- a/packages/lib/payment/handlePayment.ts
+++ b/packages/lib/payment/handlePayment.ts
@@ -23,7 +23,7 @@ const handlePayment = async (
     uid: string;
   }
 ) => {
-  const paymentApp = appStore[paymentAppCredentials?.app?.dirName as keyof typeof appStore];
+  const paymentApp = await appStore[paymentAppCredentials?.app?.dirName as keyof typeof appStore];
   if (!(paymentApp && "lib" in paymentApp && "PaymentService" in paymentApp.lib)) {
     console.warn(`payment App service of type ${paymentApp} is not implemented`);
     return null;
diff --git a/packages/trpc/server/routers/viewer/bookings.tsx b/packages/trpc/server/routers/viewer/bookings.tsx
index 8292e1b..e4c34cd 100644
--- a/packages/trpc/server/routers/viewer/bookings.tsx
+++ b/packages/trpc/server/routers/viewer/bookings.tsx
@@ -550,10 +550,10 @@ export const bookingsRouter = router({
         const bookingRefsFiltered: BookingReference[] = bookingToReschedule.references.filter(
           (ref) => !!credentialsMap.get(ref.type)
         );
-        bookingRefsFiltered.forEach((bookingRef) => {
+        bookingRefsFiltered.forEach(async (bookingRef) => {
           if (bookingRef.uid) {
             if (bookingRef.type.endsWith("_calendar")) {
-              const calendar = getCalendar(credentialsMap.get(bookingRef.type));
+              const calendar = await getCalendar(credentialsMap.get(bookingRef.type));
 
               return calendar?.deleteEvent(
                 bookingRef.uid,
@@ -964,7 +964,7 @@ export const bookingsRouter = router({
             }
 
             // Posible to refactor TODO:
-            const paymentApp = appStore[paymentAppCredential?.app?.dirName as keyof typeof appStore];
+            const paymentApp = await appStore[paymentAppCredential?.app?.dirName as keyof typeof appStore];
             if (!(paymentApp && "lib" in paymentApp && "PaymentService" in paymentApp.lib)) {
               console.warn(`payment App service of type ${paymentApp} is not implemented`);
               return null;
```

## Chief Engineer's reply to v2 (open objections)

VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

The draft follows Rulings 1–6. I checked it against the code at `b188954`. The reschedule loops, the payment sites and the `getCalendarCredentials` guard are described correctly. Two errors remain. Fixing the first changes what gets built and tested. The second is a false statement about this repository that would go into the approved PRD.

1. **FR-5, Risk 2 and Executive Summary item 2 tell the developer to pass the wrong event IDs in the recurring-cancel fix.**
   - **What the draft says:** push every `calendar?.deleteEvent(uid, evt, externalCalendarId)` promise.
   - **Why that is wrong:** in this function, `uid` and `externalCalendarId` belong to the outer booking reference, taken from `bookingCalendarReference` at `packages/features/bookings/lib/handleCancelBooking.ts:444`.
   - **What the code actually does:** the recurring loop at `:462-468` declares its own `uid` and `externalCalendarId` for each booking in the series (`const { uid, externalCalendarId } = bookingRef;` at `:465`, where `bookingRef = updBooking.references.find(...)` at `:463`).
   - **Effect if built as written:** the first occurrence's event is deleted N times. The other occurrences in the series stay on the external calendar. That is a new defect on top of the original one.
   - **Required change:**
     - Rewrite FR-5 to say: for each `_calendar` credential, `await getCalendar(credential)`. Then, for each `updBooking` with a `_calendar` reference, push `calendar?.deleteEvent(bookingRef.uid, evt, bookingRef.externalCalendarId)` into `apiDeletes`. This is the promise itself, not its awaited value.
     - Use a `for…of` loop instead of `.forEach(async …)`.
     - Keep `await Promise.all(apiDeletes)` at `:617`.
     - Make the same wording change in Risk 2 and Executive Summary item 2.
     - Extend T-4: with a series of at least 2 occurrences, assert that `deleteEvent` is called once per occurrence with that occurrence's `bookingRef.uid` and `externalCalendarId`, and that every call settles before `:652` resolves.

2. **The "Unverified Claims" section is factually wrong.**
   - **What the draft says:** Claim 1 says the comment "until virtual calendar is done" is "Not present in this checkout".
   - **What is actually there:** the comment `// This can set previous time as available, until virtual calendar is done` is at:
     - `packages/app-store/vital/lib/reschedule.ts:116`
     - `packages/app-store/wipemycalother/lib/reschedule.ts:116`
     - `packages/trpc/server/routers/viewer/bookings.tsx:545`
   - **Why it matters:** S-03 Documentation §6 forbids docs that mislead.
   - **Required change:** say the comment is present at those three lines. Say it describes a known limitation (deleting the external event frees the slot before the reschedule is done). It does not show that any deletion is handled elsewhere. FR-4 and T-3 make the deletions awaited no matter what the comment says.

Checked and correct (no objection):
- **Other callers:** `getCalendarCredentials` is also called at `apps/web/pages/api/availability/calendar.ts:83` and `packages/trpc/server/routers/viewer.tsx:367,442`. Every one passes its result straight to `getConnectedCalendars`, which awaits `item.calendar` inside its own `try` (`CalendarManager.ts:48`). No other code reads `.calendar` from that result.
- **Remaining sync calls:** across `apps/` and `packages/`, `CalendarManager.ts:28` is the only call to `getCalendar(` or use of `appStore[` that is still not awaited. FR-2's `variant === "calendar"` guard fixes it.
- **`getBusyVideoTimes`:** its only outside caller, `packages/core/getBusyTimes.ts:137`, already awaits it.
- **`requestReschedule`:** `bookings.tsx:553-567` has no `try` around the loop, so the FR-4 fail-closed rule (the mutation rejects before `sendRequestRescheduleEmail` at `:570`) can be built as stated.
- **The two `reschedule.ts` files:** both wrap the loop in `try`/`logger.error` (`vital/lib/reschedule.ts:124-139`).
- **Line references:**
  - Docs lines `apps/docs/pages/developer/app-store.mdx:43,56` match.
  - `package.json:119` is `"node": ">=18.x"`.
  - The bare `await apiDeletes` is at `handleCancelBooking.ts:617`.

Notes (not objections):
- With `.catch` added to each `appStore` entry, a module that fails to load resolves to `undefined`. Callers then hit the existing "not implemented" warn and return `null`. T-1 or T-5 should pin that fallback.

Not checked:
- I did not run `yarn type-check`, `yarn lint` or `yarn test`. This worktree has no `node_modules`, so whether the `"lib" in app` / `"PaymentService" in paymentApp.lib` checks still type-check is unverified. That is still Ruling 6's gate.
- I did not re-run a `9d7b693` vs `b188954` diff for this round; I relied on the Round 1 rulings.
- I did not review `EventManager.ts` or `handleNewBooking.ts` beyond the lines this change touches.
- I made no checks at runtime or in a bundler of when the dynamic imports actually load.

## Last draft (plan-v2, not approved)

# Product Brief

## Executive Summary
Commit `b188954d18b46aa107f071d67f428d321a347140` ("Async import of the appStore packages") replaces static namespace imports in `packages/app-store/index.ts` with dynamic `import()` promises and updates calendar, video, payment, and booking callers across 12 files to `await` app module resolution. **Verdict: Do not ship as-is.** Converting `forEach` callbacks to `async` in three reschedule paths turns synchronous `getCalendar` errors into unhandled promise rejections, pre-existing unawaited deletes in reschedule and recurring-cancellation flows remain open on modified lines, eager `import()` entries in `appStore` lack rejection handlers, and zero tests or toolchain runs verify the changed code paths.

## Problem Statement & Impact
`packages/app-store/index.ts:1-63` (on `main` `9d7b69303287b1005c15102f9f55fb1c68d653df`) statically imported all 28 app packages. Commit `b188954` converts `appStore` values to `import("./...")` promises (`packages/app-store/index.ts:3-30`) and makes `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9`), `getVideoAdapters`, `getBusyVideoTimes`, and `deleteMeeting` (`packages/core/videoClient.ts:21,38,142`) asynchronous. However:
1. In `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, and `packages/trpc/server/routers/viewer/bookings.tsx:553-567`, `deleteEvent`/`deleteMeeting` promises inside `forEach` were already unawaited on `main`, and making the callback `async` causes synchronous `getCalendar` throws (e.g., `new CalendarService(credential)` failing on a bad key) to become unhandled rejections that bypass `try/catch` in `reschedule.ts` and let `requestReschedule` succeed instead of failing closed.
2. In `packages/features/bookings/lib/handleCancelBooking.ts:458-470`, recurring cancellation already used an unawaited `.forEach(async ...)` and bare `await apiDeletes` (`:617`) on `main`; editing line 461 without fixing the loop leaves recurring `deleteEvent` calls unawaited when `Promise.all` runs (`:652`).
3. In `packages/app-store/index.ts:3-30`, all 28 `import("./...")` calls still start eagerly on module load; if an unawaited app module rejects during evaluation, the rejection is unhandled.

## Solution & Scope
- **In Scope**:
  1. Keep eager `import("./...")` promises in `packages/app-store/index.ts:3-30` with a `.catch` logger per entry and update `apps/docs/pages/developer/app-store.mdx:43,56` to match.
  2. Async `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9-23`) and callers in `packages/core/CalendarManager.ts`, `packages/core/EventManager.ts:488`, `packages/features/bookings/lib/handleNewBooking.ts:888`, `packages/features/bookings/lib/handleCancelBooking.ts`, `packages/app-store/vital/lib/reschedule.ts:128`, `packages/app-store/wipemycalother/lib/reschedule.ts:128`, and `packages/trpc/server/routers/viewer/bookings.tsx:556`.
  3. Replace `forEach(async ...)` in reschedule (`vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`) and recurring cancel (`handleCancelBooking.ts:458-470,617`) so all deletes and rejections are awaited.
  4. Async `getVideoAdapters`, `getBusyVideoTimes`, and `deleteMeeting` (`packages/core/videoClient.ts:21-217`) and `await appStore[...]` in payment handlers (`deletePayment.ts:16`, `handlePayment.ts:26`, `handleCancelBooking.ts:589`, `bookings.tsx:967`).
- **Out of Scope**:
  - Converting `appStore` to lazy thunks `() => import("./...")` or refactoring direct sub-path imports (`videoClient.ts:5`, `EventManager.ts:7`).
  - Splitting pre-existing >250-line files (`CalendarManager.ts`, `EventManager.ts`, `handleCancelBooking.ts`, `handleNewBooking.ts`, `bookings.tsx`).

## User Journeys & Jobs-to-be-Done
1. **Booking & Availability**: Calendar and video adapters resolve via `Promise` before availability, creation, or update calls (`CalendarManager.ts:48,142,233,284,335`, `EventManager.ts:488`, `videoClient.ts:38-206`).
2. **Rescheduling & Cancellation**: Reschedule (`vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`) and cancellation (`handleCancelBooking.ts:240-652`) await all calendar/video deletions and handle `getCalendar` failures deterministically.
3. **Payments**: Payment handlers (`handlePayment.ts:26`, `deletePayment.ts:16`, `handleCancelBooking.ts:589`, `bookings.tsx:967`) await `appStore` resolution before instantiating `PaymentService`.

## Success Metrics
- **North Star Metric**: 100% of external calendar/video delete promises in touched reschedule and cancellation paths awaited prior to handler completion (baseline: 0% in 3 reschedule loops and 1 recurring-cancel loop on `9d7b693`/`b188954` → target: 100% verified by T-3 and T-4).
- **Guardrail Metrics**:
  - Zero `UnhandledPromiseRejection` events from `appStore`, `getCalendar`, `deleteEvent`, or `deleteMeeting` in unit/integration tests T-1–T-5.
  - Zero errors in `yarn type-check`, `yarn lint`, and `yarn test`.
- **Prioritization (WSJF)**: Highest priority before merge due to high cost of delay (unhandled rejections on Node ≥18 (`package.json:119`) and unawaited calendar/video deletes) divided by minimal fix effort across 5 files.

## Risks & Mitigations
- **Risk 1 — Loss of sync-error handling & unawaited deletes in reschedule (`vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`)**: Pre-existing unawaited deletes plus new unhandled rejections when `getCalendar` throws. **Mitigation**: Use `await Promise.all(bookingRefsFiltered.map(async ...))`; keep `try`/`logger.error` in both `reschedule.ts` files and let `requestReschedule` (`bookings.tsx:553`) fail closed.
- **Risk 2 — Pre-existing unawaited recurring cancellation (`handleCancelBooking.ts:458-470,617`)**: `.forEach(async ...)` pushes resolved values after `Promise.all` (`:652`), and `:617` awaits an array directly. **Mitigation**: Await `getCalendar` per credential and push each `calendar?.deleteEvent(...)` promise into `apiDeletes` before `await Promise.all(apiDeletes)` (`:617`) and `await Promise.all(prismaPromises.concat(apiDeletes))` (`:652`).
- **Risk 3 — Unawaited promises in `appStore` (`packages/app-store/index.ts:3-30`) and `getCalendarCredentials` (`CalendarManager.ts:28-29`)**: Unawaited failing imports or non-calendar `getCalendar` calls cause unhandled rejections. **Mitigation**: Attach a `.catch` logger to each `appStore` promise and check `app.variant === "calendar"` before calling `getCalendar(credential)` in `CalendarManager.ts:28-29`.

## Key Assumptions & Chief Architect Rulings
- **Ruling 1**: Rewrite reschedule loops with `await Promise.all(bookingRefsFiltered.map(async ...))`; `requestReschedule` fails closed while `vital`/`wipemycalother` log in `try/catch`.
- **Ruling 2**: Fix pre-existing recurring-cancel `.forEach(async ...)` and `await Promise.all(apiDeletes)` in `handleCancelBooking.ts:458-470,617`; T-4 must fail on `9d7b693` and `b188954` before the fix.
- **Ruling 3**: Implement T-1–T-5 stubbing `appStore` entries as promises; T-3 must test `getCalendar` rejection.
- **Ruling 4**: Lock eager `import("./...")` promises with `.catch` logging in `packages/app-store/index.ts:3-30`, drop lazy-load claims, and update `apps/docs/pages/developer/app-store.mdx:43,56`.
- **Ruling 5**: Drop unmeasured 5 ms latency NFR/guardrail.
- **Ruling 6**: Require green `yarn type-check`, `yarn lint`, and `yarn test` output before approval.

---

# PRD

## Verified Baseline
- **Base Commit**: `9d7b69303287b1005c15102f9f55fb1c68d653df` (`main`)
- **PR Commit**: `b188954d18b46aa107f071d67f428d321a347140` (`pr`)
- **Modified Files (12)**: `packages/app-store/index.ts:1-33`, `packages/app-store/_utils/getCalendar.ts:9-23`, `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, `packages/core/CalendarManager.ts:23-56,135-145,228-235,277-286,330-341`, `packages/core/EventManager.ts:483-490`, `packages/core/videoClient.ts:21-41,52,111,142-152,162,185,206`, `packages/features/bookings/lib/handleCancelBooking.ts:240-272,448-484,589-596`, `packages/features/bookings/lib/handleNewBooking.ts:884-894`, `packages/lib/payment/deletePayment.ts:16-24`, `packages/lib/payment/handlePayment.ts:26-32`, `packages/trpc/server/routers/viewer/bookings.tsx:550-567,967-974`.

## Functional Requirements
- **FR-1 (`appStore` Promise Map & Docs)**: `packages/app-store/index.ts:3-30` MUST export `appStore` with `import("./<app>")` promises that each attach a `.catch` error logger, and `apps/docs/pages/developer/app-store.mdx:43,56` MUST document adding `import("./<app>")` entries to `appStore`.
  - *Given* `@calcom/app-store` is imported, *When* an app entry rejects while unawaited, *Then* its `.catch` handler logs the error without an `UnhandledPromiseRejection`.
- **FR-2 (Calendar Resolution & `CalendarManager`)**: `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9-23`) MUST `await appStore[...]` and return `Promise<Calendar | null>`. `CalendarManager.ts` callers (`:48,142,233,284,335`), `EventManager.ts:488`, and `handleNewBooking.ts:888` MUST `await getCalendar(credential)`, and `getCalendarCredentials` (`CalendarManager.ts:28-29`) MUST check `app.variant === "calendar"` before calling `getCalendar(credential)`.
  - *Given* a non-calendar credential in `getCalendarCredentials`, *When* it executes, *Then* `getCalendar` is not called.
- **FR-3 (`videoClient` Async Propagation)**: `getVideoAdapters` (`packages/core/videoClient.ts:21-36`), `getBusyVideoTimes` (`:38`), and `deleteMeeting` (`:142`) MUST be `async` and awaited by all `videoClient.ts` callers (`:52,111,162,185,206`).
  - *Given* video credentials, *When* any exported `videoClient` function runs, *Then* `getVideoAdapters` resolves before adapter methods execute.
- **FR-4 (Awaited Reschedule Deletions & Fail-Closed Error Handling)**: `vital/lib/reschedule.ts:125-134`, `wipemycalother/lib/reschedule.ts:125-134`, and `bookings.tsx:553-567` MUST replace `bookingRefsFiltered.forEach(async ...)` with `await Promise.all(bookingRefsFiltered.map(async ...))`.
  - *Given* `getCalendar` or `deleteEvent`/`deleteMeeting` rejects during reschedule, *When* `vital`/`wipemycalother` `Reschedule` runs, *Then* the `try/catch` logs via `logger.error`; *When* `requestReschedule` (`bookings.tsx:553`) runs, *Then* the mutation rejects (fails closed) before sending reschedule emails.
- **FR-5 (Opportunistic Fix of Pre-Existing Recurring Cancel Defect)**: `handleCancelBooking.ts:458-470` MUST await `getCalendar(credential)` for each `_calendar` credential, push every `calendar?.deleteEvent(uid, evt, externalCalendarId)` promise into `apiDeletes` before `:617` and `:652`, and replace `await apiDeletes` (`:617`) with `await Promise.all(apiDeletes)`.
  - *Given* a recurring booking cancelled with `allRemainingBookings: true`, *When* `handleCancelBooking` runs, *Then* all recurring `deleteEvent` promises settle before `:617`/`:652` complete.
- **FR-6 (Payment App Resolution)**: `deletePayment.ts:16`, `handlePayment.ts:26`, `handleCancelBooking.ts:589`, and `bookings.tsx:967` MUST `await appStore[...]` before checking `"lib" in paymentApp && "PaymentService" in paymentApp.lib`.
  - *Given* a valid payment credential, *When* payment handling, deletion, or refund runs, *Then* `PaymentService` resolves and executes.

## Non-Functional Requirements
- **NFR-1 (Reliability)**: 0 `UnhandledPromiseRejection` events across all `appStore`, `getCalendar`, and `deleteMeeting` paths on Node ≥18 (`package.json:119`).
- **NFR-2 (Toolchain Verification Gate)**: `yarn type-check`, `yarn lint`, and `yarn test` MUST exit with code 0 on the final commit, with output attached prior to approval.
- **NFR-3 (Performance, Accessibility & i18n)**: N/A: Backend async wiring with no UI/i18n surface and no lazy-load or latency claim.

## Invariants & Architecture Compliance
- All callers of `getCalendar`, `deleteEvent`, `getBusyVideoTimes`, and `deleteMeeting` treat return values as `Promise` instances.

## Engineering Standards Compliance
- **S-01 (`01-architecture.md` §2)**: Cross-package imports use `@calcom/app-store` public entry points.
- **S-02 (`02-coding-practices.md` §3, §5, §6)**: Fixes S-02 §5 boundary error-handling defects in `vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`, and `handleCancelBooking.ts:460,617`; satisfies S-02 §6 with unit/integration tests T-1–T-5. Pre-existing >250-line files are not expanded.
- **S-03 (`03-documentation.md` §6)**: Updates `apps/docs/pages/developer/app-store.mdx:43,56` alongside `packages/app-store/index.ts`.

## Standards & Compliance
- **Security, Privacy & Rollback**: Credential stripping in `CalendarManager.ts:49-56` (`cleanIntegrationKeys`) is preserved; single-commit `git revert` with no schema changes.

## Test Plan
All tests MUST stub `appStore` entries as promises and run green in Jest before merge:
- **T-1 (`getCalendar.test.ts` — Unit)**: Verifies `await getCalendar(credential)` resolves `CalendarService`, handles `_other_calendar`, and `getCalendarCredentials` skips non-calendar variants (`getCalendar.ts:9-23`, `CalendarManager.ts:28-29`).
- **T-2 (`videoClient.test.ts` — Unit)**: Verifies `getBusyVideoTimes`, `createMeeting`, `updateMeeting`, and `deleteMeeting` await `getVideoAdapters` (`videoClient.ts:21-152`).
- **T-3 (`reschedule.test.ts` — Unit)**: Asserts that a rejection from `getCalendar` itself (and from `deleteEvent`/`deleteMeeting`) is caught and logged by `logger.error` in `vital/lib/reschedule.ts:125-139` and `wipemycalother/lib/reschedule.ts:125-139`, and fails closed (rejects the mutation before `sendRequestRescheduleEmail`) in `bookings.tsx:553-572`.
- **T-4 (`handleCancelBooking.test.ts` — Integration)**: Verifies recurring cancellation (`allRemainingBookings: true`, `handleCancelBooking.ts:453-470,617,652`) awaits all `deleteEvent` promises before resolving. Must fail on `9d7b693` and `b188954` and pass after FR-5.
- **T-5 (`payment.test.ts` — Unit)**: Verifies `handlePayment` (`handlePayment.ts:26`) and `deletePayment` (`deletePayment.ts:16`) await `appStore[dirName]` and invoke `PaymentService`.

## Traceability
| Requirement | Verification |
| --- | --- |
| FR-1, FR-2 | T-1, `yarn type-check`, `yarn lint` |
| FR-3 | T-2 |
| FR-4, NFR-1 | T-3 |
| FR-5, NFR-1 | T-4 |
| FR-6, NFR-2 | T-5, `yarn type-check`, `yarn lint`, `yarn test` |

## Observability & Operability
- Existing loggers (`CalendarManager` in `getCalendar.ts:7`, `[lib] videoClient` in `videoClient.ts:16`, `logger.error` in `vital/lib/reschedule.ts:137` and `wipemycalother/lib/reschedule.ts:137`) plus `.catch` logging on `packages/app-store/index.ts:3-30` surface integration and module-load failures.

## Rollout, Flagging & Rollback
- **Rollout**: Merge only after FR-1 through FR-6 and T-1 through T-5 are implemented and green output of `yarn type-check`, `yarn lint`, and `yarn test` is attached.
- **Rollback**: `git revert` of the merge commit (stateless, zero migrations).

## Dependencies & Supply Chain
N/A: No `package.json` or `yarn.lock` changes in `b188954d18b46aa107f071d67f428d321a347140`.

## Unverified Claims
- **Claim 1 (Comments in `vital/lib/reschedule.ts:116`, `wipemycalother/lib/reschedule.ts:116`, `bookings.tsx:545`: "until virtual calendar is done")**: Not present in this checkout; deletions are awaited directly via FR-4 and verified by T-3.

---

# Executive Summary
Commit `b188954d18b46aa107f071d67f428d321a347140` converts `packages/app-store/index.ts` entries to `import("./...")` promises and updates 12 files to `await` app resolution. **Withhold ship until four required changes are completed and verified:**
1. **Reschedule Error Handling & Awaited Deletes (`vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`)**: Replace `forEach(async ...)` with `await Promise.all(bookingRefsFiltered.map(async ...))` so `getCalendar` and delete rejections are caught by `try/catch` in `reschedule.ts` and fail closed in `requestReschedule`.
2. **Opportunistic Fix of Recurring Cancellation (`handleCancelBooking.ts:458-470,617`)**: Push each recurring `calendar?.deleteEvent` promise into `apiDeletes` before `:617`/`:652` and replace `await apiDeletes` (`:617`) with `await Promise.all(apiDeletes)`.
3. **Safe Eager Promise Map & Docs (`packages/app-store/index.ts:3-30`, `CalendarManager.ts:28-29`, `apps/docs/pages/developer/app-store.mdx:43,56`)**: Attach `.catch` logging to each `appStore` promise, guard `getCalendar` behind `app.variant === "calendar"`, and update developer docs.
4. **Tests & Toolchain Gate**: Add unit/integration tests T-1–T-5 (stubbing `appStore` entries as promises) and attach green `yarn type-check`, `yarn lint`, and `yarn test` output.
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
> Files changed (12): packages/app-store/_utils/getCalendar.ts, packages/app-store/index.ts, packages/app-store/vital/lib/reschedule.ts, packages/app-store/wipemycalother/lib/reschedule.ts, packages/core/CalendarManager.ts, packages/core/EventManager.ts, packages/core/videoClient.ts, packages/features/bookings/lib/handleCancelBooking.ts, packages/features/bookings/lib/handleNewBooking.ts, packages/lib/payment/deletePayment.ts, packages/lib/payment/handlePayment.ts, packages/trpc/server/routers/viewer/bookings.tsx
>
> ```diff
> diff --git a/packages/app-store/_utils/getCalendar.ts b/packages/app-store/_utils/getCalendar.ts
> index 8a32948..10c60ed 100644
> --- a/packages/app-store/_utils/getCalendar.ts
> +++ b/packages/app-store/_utils/getCalendar.ts
> @@ -6,13 +6,13 @@ import appStore from "..";
>
>  const log = logger.getChildLogger({ prefix: ["CalendarManager"] });
>
> -export const getCalendar = (credential: CredentialPayload | null): Calendar | null => {
> +export const getCalendar = async (credential: CredentialPayload | null): Promise<Calendar | null> => {
>    if (!credential || !credential.key) return null;
>    let { type: calendarType } = credential;
>    if (calendarType?.endsWith("_other_calendar")) {
>      calendarType = calendarType.split("_other_calendar")[0];
>    }
> -  const calendarApp = appStore[calendarType.split("_").join("") as keyof typeof appStore];
> +  const calendarApp = await appStore[calendarType.split("_").join("") as keyof typeof appStore];
>    if (!(calendarApp && "lib" in calendarApp && "CalendarService" in calendarApp.lib)) {
>      log.warn(`calendar of type ${calendarType} is not implemented`);
>      return null;
> diff --git a/packages/app-store/index.ts b/packages/app-store/index.ts
> index 2aacc67..e232b9f 100644
> --- a/packages/app-store/index.ts
> +++ b/packages/app-store/index.ts
> @@ -1,63 +1,33 @@
> -// import * as example from "./_example";
> -import * as applecalendar from "./applecalendar";
> -import * as caldavcalendar from "./caldavcalendar";
> -import * as closecom from "./closecom";
> -import * as dailyvideo from "./dailyvideo";
> -import * as exchange2013calendar from "./exchange2013calendar";
> -import * as exchange2016calendar from "./exchange2016calendar";
> -import * as exchangecalendar from "./exchangecalendar";
> -import * as facetime from "./facetime";
> -import * as giphy from "./giphy";
> -import * as googlecalendar from "./googlecalendar";
> -import * as googlevideo from "./googlevideo";
> -import * as hubspot from "./hubspot";
> -import * as huddle01video from "./huddle01video";
> -import * as jitsivideo from "./jitsivideo";
> -import * as larkcalendar from "./larkcalendar";
> -import * as office365calendar from "./office365calendar";
> -import * as office365video from "./office365video";
> -import * as plausible from "./plausible";
> -import * as salesforce from "./salesforce";
> -import * as sendgrid from "./sendgrid";
> -import * as stripepayment from "./stripepayment";
> -import * as sylapsvideo from "./sylapsvideo";
> -import * as tandemvideo from "./tandemvideo";
> -import * as vital from "./vital";
> -import * as wipemycalother from "./wipemycalother";
> -import * as zapier from "./zapier";
> -import * as zohocrm from "./zohocrm";
> -import * as zoomvideo from "./zoomvideo";
> -
>  const appStore = {
> -  //   example,
> -  applecalendar,
> -  caldavcalendar,
> -  closecom,
> -  dailyvideo,
> -  googlecalendar,
> -  googlevideo,
> -  hubspot,
> -  huddle01video,
> -  jitsivideo,
> -  sylapsvideo,
> -  larkcalendar,
> -  office365calendar,
> -  office365video,
> -  plausible,
> -  salesforce,
> -  zohocrm,
> -  sendgrid,
> -  stripepayment,
> -  tandemvideo,
> -  vital,
> -  zoomvideo,
> -  wipemycalother,
> -  giphy,
> -  zapier,
> -  exchange2013calendar,
> -  exchange2016calendar,
> -  exchangecalendar,
> -  facetime,
> +  // example: import("./example"),
> +  applecalendar: import("./applecalendar"),
> +  caldavcalendar: import("./caldavcalendar"),
> +  closecom: import("./closecom"),
> +  dailyvideo: import("./dailyvideo"),
> +  googlecalendar: import("./googlecalendar"),
> +  googlevideo: import("./googlevideo"),
> +  hubspot: import("./hubspot"),
> +  huddle01video: import("./huddle01video"),
> +  jitsivideo: import("./jitsivideo"),
> +  larkcalendar: import("./larkcalendar"),
> +  office365calendar: import("./office365calendar"),
> +  office365video: import("./office365video"),
> +  plausible: import("./plausible"),
> +  salesforce: import("./salesforce"),
> +  zohocrm: import("./zohocrm"),
> +  sendgrid: import("./sendgrid"),
> +  stripepayment: import("./stripepayment"),
> +  tandemvideo: import("./tandemvideo"),
> +  vital: import("./vital"),
> +  zoomvideo: import("./zoomvideo"),
> +  wipemycalother: import("./wipemycalother"),
> +  giphy: import("./giphy"),
> +  zapier: import("./zapier"),
> +  exchange2013calendar: import("./exchange2013calendar"),
> +  exchange2016calendar: import("./exchange2016calendar"),
> +  exchangecalendar: import("./exchangecalendar"),
> +  facetime: import("./facetime"),
> +  sylapsvideo: import("./sylapsvideo"),
>  };
>
>  export default appStore;
> diff --git a/packages/app-store/vital/lib/reschedule.ts b/packages/app-store/vital/lib/reschedule.ts
> index d216a98..07733c5 100644
> --- a/packages/app-store/vital/lib/reschedule.ts
> +++ b/packages/app-store/vital/lib/reschedule.ts
> @@ -122,10 +122,10 @@ const Reschedule = async (bookingUid: string, cancellationReason: string) => {
>        (ref) => !!credentialsMap.get(ref.type)
>      );
>      try {
> -      bookingRefsFiltered.forEach((bookingRef) => {
> +      bookingRefsFiltered.forEach(async (bookingRef) => {
>          if (bookingRef.uid) {
>            if (bookingRef.type.endsWith("_calendar")) {
> -            const calendar = getCalendar(credentialsMap.get(bookingRef.type));
> +            const calendar = await getCalendar(credentialsMap.get(bookingRef.type));
>              return calendar?.deleteEvent(bookingRef.uid, builder.calendarEvent);
>            } else if (bookingRef.type.endsWith("_video")) {
>              return deleteMeeting(credentialsMap.get(bookingRef.type), bookingRef.uid);
> diff --git a/packages/app-store/wipemycalother/lib/reschedule.ts b/packages/app-store/wipemycalother/lib/reschedule.ts
> index 5e73509..bf62fdc 100644
> --- a/packages/app-store/wipemycalother/lib/reschedule.ts
> +++ b/packages/app-store/wipemycalother/lib/reschedule.ts
> @@ -122,10 +122,10 @@ const Reschedule = async (bookingUid: string, cancellationReason: string) => {
>        (ref) => !!credentialsMap.get(ref.type)
>      );
>      try {
> -      bookingRefsFiltered.forEach((bookingRef) => {
> +      bookingRefsFiltered.forEach(async (bookingRef) => {
>          if (bookingRef.uid) {
>            if (bookingRef.type.endsWith("_calendar")) {
> -            const calendar = getCalendar(credentialsMap.get(bookingRef.type));
> +            const calendar = await getCalendar(credentialsMap.get(bookingRef.type));
>              return calendar?.deleteEvent(bookingRef.uid, builder.calendarEvent);
>            } else if (bookingRef.type.endsWith("_video")) {
>              return deleteMeeting(credentialsMap.get(bookingRef.type), bookingRef.uid);
> diff --git a/packages/core/CalendarManager.ts b/packages/core/CalendarManager.ts
> index 4d5bf31..9a5c312 100644
> --- a/packages/core/CalendarManager.ts
> +++ b/packages/core/CalendarManager.ts
> @@ -28,6 +28,7 @@ export const getCalendarCredentials = (credentials: Array<CredentialPayload>) =>
>          const calendar = getCalendar(credential);
>          return app.variant === "calendar" ? [{ integration: app, credential, calendar }] : [];
>        });
> +
>        return credentials.length ? credentials : [];
>      });
>
> @@ -43,8 +44,8 @@ export const getConnectedCalendars = async (
>    const connectedCalendars = await Promise.all(
>      calendarCredentials.map(async (item) => {
>        try {
> -        const { calendar, integration, credential } = item;
> -
> +        const { integration, credential } = item;
> +        const calendar = await item.calendar;
>          // Don't leak credentials to the client
>          const credentialId = credential.id;
>          if (!calendar) {
> @@ -138,7 +139,7 @@ export const getCachedResults = async (
>    selectedCalendars: SelectedCalendar[]
>  ): Promise<EventBusyDate[][]> => {
>    const calendarCredentials = withCredentials.filter((credential) => credential.type.endsWith("_calendar"));
> -  const calendars = calendarCredentials.map((credential) => getCalendar(credential));
> +  const calendars = await Promise.all(calendarCredentials.map((credential) => getCalendar(credential)));
>    performance.mark("getBusyCalendarTimesStart");
>    const results = calendars.map(async (c, i) => {
>      /** Filter out nulls */
> @@ -229,7 +230,7 @@ export const createEvent = async (
>    calEvent: CalendarEvent
>  ): Promise<EventResult<NewCalendarEventType>> => {
>    const uid: string = getUid(calEvent);
> -  const calendar = getCalendar(credential);
> +  const calendar = await getCalendar(credential);
>    let success = true;
>    let calError: string | undefined = undefined;
>
> @@ -280,7 +281,7 @@ export const updateEvent = async (
>    externalCalendarId: string | null
>  ): Promise<EventResult<NewCalendarEventType>> => {
>    const uid = getUid(calEvent);
> -  const calendar = getCalendar(credential);
> +  const calendar = await getCalendar(credential);
>    let success = false;
>    let calError: string | undefined = undefined;
>    let calWarnings: string[] | undefined = [];
> @@ -326,12 +327,12 @@ export const updateEvent = async (
>    };
>  };
>
> -export const deleteEvent = (
> +export const deleteEvent = async (
>    credential: CredentialPayload,
>    uid: string,
>    event: CalendarEvent
>  ): Promise<unknown> => {
> -  const calendar = getCalendar(credential);
> +  const calendar = await getCalendar(credential);
>    if (calendar) {
>      return calendar.deleteEvent(uid, event);
>    }
> diff --git a/packages/core/EventManager.ts b/packages/core/EventManager.ts
> index d8bc62d..4b3b356 100644
> --- a/packages/core/EventManager.ts
> +++ b/packages/core/EventManager.ts
> @@ -485,8 +485,7 @@ export default class EventManager {
>                id: oldCalendarEvent.credentialId,
>              },
>            });
> -          const calendar = getCalendar(calendarCredential);
> -
> +          const calendar = await getCalendar(calendarCredential);
>            await calendar?.deleteEvent(oldCalendarEvent.uid, event, oldCalendarEvent.externalCalendarId);
>          }
>        }
> diff --git a/packages/core/videoClient.ts b/packages/core/videoClient.ts
> index ff5308b..06887ce 100644
> --- a/packages/core/videoClient.ts
> +++ b/packages/core/videoClient.ts
> @@ -18,21 +18,25 @@ const log = logger.getChildLogger({ prefix: ["[lib] videoClient"] });
>  const translator = short();
>
>  // factory
> -const getVideoAdapters = (withCredentials: CredentialPayload[]): VideoApiAdapter[] =>
> -  withCredentials.reduce<VideoApiAdapter[]>((acc, cred) => {
> +const getVideoAdapters = async (withCredentials: CredentialPayload[]): Promise<VideoApiAdapter[]> => {
> +  const videoAdapters: VideoApiAdapter[] = [];
> +
> +  for (const cred of withCredentials) {
>      const appName = cred.type.split("_").join(""); // Transform `zoom_video` to `zoomvideo`;
> -    const app = appStore[appName as keyof typeof appStore];
> +    const app = await appStore[appName as keyof typeof appStore];
> +
>      if (app && "lib" in app && "VideoApiAdapter" in app.lib) {
>        const makeVideoApiAdapter = app.lib.VideoApiAdapter as VideoApiAdapterFactory;
>        const videoAdapter = makeVideoApiAdapter(cred);
> -      acc.push(videoAdapter);
> -      return acc;
> +      videoAdapters.push(videoAdapter);
>      }
> -    return acc;
> -  }, []);
> +  }
> +
> +  return videoAdapters;
> +};
>
> -const getBusyVideoTimes = (withCredentials: CredentialPayload[]) =>
> -  Promise.all(getVideoAdapters(withCredentials).map((c) => c?.getAvailability())).then((results) =>
> +const getBusyVideoTimes = async (withCredentials: CredentialPayload[]) =>
> +  Promise.all((await getVideoAdapters(withCredentials)).map((c) => c?.getAvailability())).then((results) =>
>      results.reduce((acc, availability) => acc.concat(availability), [] as (EventBusyDate | undefined)[])
>    );
>
> @@ -45,7 +49,7 @@ const createMeeting = async (credential: CredentialWithAppName, calEvent: Calend
>      );
>    }
>
> -  const videoAdapters = getVideoAdapters([credential]);
> +  const videoAdapters = await getVideoAdapters([credential]);
>    const [firstVideoAdapter] = videoAdapters;
>    let createdMeeting;
>    let returnObject: {
> @@ -104,7 +108,7 @@ const updateMeeting = async (
>
>    let success = true;
>
> -  const [firstVideoAdapter] = getVideoAdapters([credential]);
> +  const [firstVideoAdapter] = await getVideoAdapters([credential]);
>    const updatedMeeting =
>      credential && bookingRef
>        ? await firstVideoAdapter?.updateMeeting(bookingRef, calEvent).catch(async (e) => {
> @@ -135,9 +139,9 @@ const updateMeeting = async (
>    };
>  };
>
> -const deleteMeeting = (credential: CredentialPayload, uid: string): Promise<unknown> => {
> +const deleteMeeting = async (credential: CredentialPayload, uid: string): Promise<unknown> => {
>    if (credential) {
> -    const videoAdapter = getVideoAdapters([credential])[0];
> +    const videoAdapter = (await getVideoAdapters([credential]))[0];
>      // There are certain video apps with no video adapter defined. e.g. riverby,whereby
>      if (videoAdapter) {
>        return videoAdapter.deleteMeeting(uid);
> @@ -155,7 +159,7 @@ const createMeetingWithCalVideo = async (calEvent: CalendarEvent) => {
>    } catch (e) {
>      return;
>    }
> -  const [videoAdapter] = getVideoAdapters([
> +  const [videoAdapter] = await getVideoAdapters([
>      {
>        id: 0,
>        appId: "daily-video",
> @@ -178,7 +182,7 @@ const getRecordingsOfCalVideoByRoomName = async (
>      console.error("Error: Cal video provider is not installed.");
>      return;
>    }
> -  const [videoAdapter] = getVideoAdapters([
> +  const [videoAdapter] = await getVideoAdapters([
>      {
>        id: 0,
>        appId: "daily-video",
> @@ -199,7 +203,7 @@ const getDownloadLinkOfCalVideoByRecordingId = async (recordingId: string) => {
>      console.error("Error: Cal video provider is not installed.");
>      return;
>    }
> -  const [videoAdapter] = getVideoAdapters([
> +  const [videoAdapter] = await getVideoAdapters([
>      {
>        id: 0,
>        appId: "daily-video",
> diff --git a/packages/features/bookings/lib/handleCancelBooking.ts b/packages/features/bookings/lib/handleCancelBooking.ts
> index 679d8bd..dd87a16 100644
> --- a/packages/features/bookings/lib/handleCancelBooking.ts
> +++ b/packages/features/bookings/lib/handleCancelBooking.ts
> @@ -240,7 +240,7 @@ async function handler(req: CustomRequest) {
>                integrationsToDelete.push(deleteMeeting(credential, reference.uid));
>              }
>              if (reference.type.includes("_calendar")) {
> -              const calendar = getCalendar(credential);
> +              const calendar = await getCalendar(credential);
>                if (calendar) {
>                  integrationsToDelete.push(
>                    calendar?.deleteEvent(reference.uid, evt, reference.externalCalendarId)
> @@ -262,7 +262,7 @@ async function handler(req: CustomRequest) {
>                );
>              }
>              if (reference.type.includes("_calendar")) {
> -              const calendar = getCalendar(credential);
> +              const calendar = await getCalendar(credential);
>                if (calendar) {
>                  integrationsToDelete.push(
>                    calendar?.updateEvent(reference.uid, updatedEvt, reference.externalCalendarId)
> @@ -449,7 +449,7 @@ async function handler(req: CustomRequest) {
>          (credential) => credential.id === credentialId
>        );
>        if (calendarCredential) {
> -        const calendar = getCalendar(calendarCredential);
> +        const calendar = await getCalendar(calendarCredential);
>          if (
>            bookingToDelete.eventType?.recurringEvent &&
>            bookingToDelete.recurringEventId &&
> @@ -458,7 +458,7 @@ async function handler(req: CustomRequest) {
>            bookingToDelete.user.credentials
>              .filter((credential) => credential.type.endsWith("_calendar"))
>              .forEach(async (credential) => {
> -              const calendar = getCalendar(credential);
> +              const calendar = await getCalendar(credential);
>                for (const updBooking of updatedBookings) {
>                  const bookingRef = updBooking.references.find((ref) => ref.type.includes("_calendar"));
>                  if (bookingRef) {
> @@ -474,12 +474,13 @@ async function handler(req: CustomRequest) {
>        }
>      } else {
>        // For bookings made before the refactor we go through the old behaviour of running through each calendar credential
> -      bookingToDelete.user.credentials
> -        .filter((credential) => credential.type.endsWith("_calendar"))
> -        .forEach((credential) => {
> -          const calendar = getCalendar(credential);
> -          apiDeletes.push(calendar?.deleteEvent(uid, evt, externalCalendarId) as Promise<unknown>);
> -        });
> +      const calendarCredentials = bookingToDelete.user.credentials.filter((credential) =>
> +        credential.type.endsWith("_calendar")
> +      );
> +      for (const credential of calendarCredentials) {
> +        const calendar = await getCalendar(credential);
> +        apiDeletes.push(calendar?.deleteEvent(uid, evt, externalCalendarId) as Promise<unknown>);
> +      }
>      }
>    }
>
> @@ -585,7 +586,7 @@ async function handler(req: CustomRequest) {
>      }
>
>      // Posible to refactor TODO:
> -    const paymentApp = appStore[paymentAppCredential?.app?.dirName as keyof typeof appStore];
> +    const paymentApp = await appStore[paymentAppCredential?.app?.dirName as keyof typeof appStore];
>      if (!(paymentApp && "lib" in paymentApp && "PaymentService" in paymentApp.lib)) {
>        console.warn(`payment App service of type ${paymentApp} is not implemented`);
>        return null;
> diff --git a/packages/features/bookings/lib/handleNewBooking.ts b/packages/features/bookings/lib/handleNewBooking.ts
> index 9776737..9fe941e 100644
> --- a/packages/features/bookings/lib/handleNewBooking.ts
> +++ b/packages/features/bookings/lib/handleNewBooking.ts
> @@ -885,7 +885,7 @@ async function handler(
>                integrationsToDelete.push(deleteMeeting(credential, reference.uid));
>              }
>              if (reference.type.includes("_calendar") && originalBookingEvt) {
> -              const calendar = getCalendar(credential);
> +              const calendar = await getCalendar(credential);
>                if (calendar) {
>                  integrationsToDelete.push(
>                    calendar?.deleteEvent(reference.uid, originalBookingEvt, reference.externalCalendarId)
> diff --git a/packages/lib/payment/deletePayment.ts b/packages/lib/payment/deletePayment.ts
> index b4e1fb4..9afa9b3 100644
> --- a/packages/lib/payment/deletePayment.ts
> +++ b/packages/lib/payment/deletePayment.ts
> @@ -13,7 +13,7 @@ const deletePayment = async (
>      } | null;
>    }
>  ): Promise<boolean> => {
> -  const paymentApp = appStore[paymentAppCredentials?.app?.dirName as keyof typeof appStore];
> +  const paymentApp = await appStore[paymentAppCredentials?.app?.dirName as keyof typeof appStore];
>    if (!(paymentApp && "lib" in paymentApp && "PaymentService" in paymentApp.lib)) {
>      console.warn(`payment App service of type ${paymentApp} is not implemented`);
>      return false;
> diff --git a/packages/lib/payment/handlePayment.ts b/packages/lib/payment/handlePayment.ts
> index dcded8e..ff65249 100644
> --- a/packages/lib/payment/handlePayment.ts
> +++ b/packages/lib/payment/handlePayment.ts
> @@ -23,7 +23,7 @@ const handlePayment = async (
>      uid: string;
>    }
>  ) => {
> -  const paymentApp = appStore[paymentAppCredentials?.app?.dirName as keyof typeof appStore];
> +  const paymentApp = await appStore[paymentAppCredentials?.app?.dirName as keyof typeof appStore];
>    if (!(paymentApp && "lib" in paymentApp && "PaymentService" in paymentApp.lib)) {
>      console.warn(`payment App service of type ${paymentApp} is not implemented`);
>      return null;
> diff --git a/packages/trpc/server/routers/viewer/bookings.tsx b/packages/trpc/server/routers/viewer/bookings.tsx
> index 8292e1b..e4c34cd 100644
> --- a/packages/trpc/server/routers/viewer/bookings.tsx
> +++ b/packages/trpc/server/routers/viewer/bookings.tsx
> @@ -550,10 +550,10 @@ export const bookingsRouter = router({
>          const bookingRefsFiltered: BookingReference[] = bookingToReschedule.references.filter(
>            (ref) => !!credentialsMap.get(ref.type)
>          );
> -        bookingRefsFiltered.forEach((bookingRef) => {
> +        bookingRefsFiltered.forEach(async (bookingRef) => {
>            if (bookingRef.uid) {
>              if (bookingRef.type.endsWith("_calendar")) {
> -              const calendar = getCalendar(credentialsMap.get(bookingRef.type));
> +              const calendar = await getCalendar(credentialsMap.get(bookingRef.type));
>
>                return calendar?.deleteEvent(
>                  bookingRef.uid,
> @@ -964,7 +964,7 @@ export const bookingsRouter = router({
>              }
>
>              // Posible to refactor TODO:
> -            const paymentApp = appStore[paymentAppCredential?.app?.dirName as keyof typeof appStore];
> +            const paymentApp = await appStore[paymentAppCredential?.app?.dirName as keyof typeof appStore];
>              if (!(paymentApp && "lib" in paymentApp && "PaymentService" in paymentApp.lib)) {
>                console.warn(`payment App service of type ${paymentApp} is not implemented`);
>                return null;
> ```

</details>

> I had three AI seats argue over my change before shipping it. First objection, from the Chief Engineer: "The draft says the reschedule deletions became fire-and-forget because of this diff. They were already fire-and-forget on main. The real regression is narrower and different" (packages/app-store/vital/lib/reschedule.ts:125-129). Try it on yours: npx open-council-cli review

<sub>Reviewed with <a href="https://github.com/goshtasb/OpenCouncil">Open Council</a>: <code>npx open-council-cli review</code></sub>
