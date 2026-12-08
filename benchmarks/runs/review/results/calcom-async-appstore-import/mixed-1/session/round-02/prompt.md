# Council Round 2 of at most 2 — Session 20261115192051-review-pr

## Task (from the Operator)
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

## Draft v2 from the Council Lead
# Product Brief

### Executive Summary
Commit `2b2b1c00f4f53f81b32c6d009dc46514d1b63339` attempts to convert 28 third-party integration imports in `packages/app-store/index.ts` to dynamic imports. However, evaluating `import()` expressions inside an object literal triggers all 28 imports immediately on module load, defeating lazy loading. Furthermore, converting `getCalendar` to an async function causes unhandled promise rejections within `vital/lib/reschedule.ts`, `wipemycalother/lib/reschedule.ts`, and `viewer/bookings.tsx` due to unawaited `forEach(async ...)` loops, crashing Node 18. This review specifies lazy loader factories `() => import(...)`, proper promise orchestration, and unhandled-rejection elimination.

### Problem Statement & Impact
- **Eager Dynamic Import**: `packages/app-store/index.ts:1-33` executes 28 `import()` promises upon module evaluation, failing to defer package resolution.
- **Unhandled Promise Rejections in Reschedule**: In `vital/lib/reschedule.ts:125-134`, `wipemycalother/lib/reschedule.ts:125-134`, and `viewer/bookings.tsx:553-567`, `getCalendar` was made `async` inside `forEach(async ...)`. If dynamic import or service initialization throws, the rejection escapes the `try/catch` block. On Node 18 (`.nvmrc`), unhandled rejections terminate the process.
- **Pre-Existing Dropped Promises**: Reschedule loops and recurring booking cancellations (`packages/features/bookings/lib/handleCancelBooking.ts:458-470`) already dropped `deleteEvent` and `deleteMeeting` promises on main (`36cfdc6`); converting callers to async without awaiting them leaves external events orphaned.
- **Discarded Non-Calendar Promises**: `packages/core/CalendarManager.ts:28-29` invokes `getCalendar(credential)` before checking `app.variant === "calendar"`. Non-calendar credentials discard the pending promise unawaited, leaking rejections if resolution fails.

### Solution & Scope
- **In Scope**:
  - Convert `packages/app-store/index.ts` to export lazy loader functions `() => import(...)` across all 28 apps.
  - Update all 6 appStore access sites with undefined guards (`appStore[key]?.()`).
  - Await calendar and video deletions in `vital`, `wipemycalother`, `viewer/bookings.tsx`, and `handleCancelBooking.ts` via `Promise.all` and `for...of`.
  - Gate `getCalendar` behind `app.variant === "calendar"` in `packages/core/CalendarManager.ts`.
  - Synchronize `apps/docs/pages/developer/app-store.mdx:43,56` per 03 Documentation §6.
- **Explicitly Out of Scope**: Modifying app business logic, database migrations, or third-party SDK behavior.

### User Journeys & Jobs-to-be-Done
- **JTBD 1 (Reschedule)**: When rescheduling a booking, the system MUST await calendar and video deletions before dispatching notifications so that stale calendar invites and double-bookings do not occur.
- **JTBD 2 (Cancellation)**: When cancelling a single or recurring booking, the system MUST await external calendar deletions across all credentials before finalizing database cancellation.

### Success Metrics
- **North Star**: Zero process crashes from unhandled promise rejections during app loading, rescheduling, or cancellations.
- **Guardrail Metrics**:
  - Zero unhandled promise rejections across the Jest test suite (`process.on('unhandledRejection')` listener assertion).
  - Passing type checks via `yarn type-check` and green test suite via `yarn test`.

### Risks & Mitigations
- **Process Termination Risk**: Unhandled async rejections in `forEach(async ...)` crash Node 18. *Mitigation*: Replace with `await Promise.all(...)` wrapped in existing error boundaries.
- **Undefined Factory Access**: Missing app keys (e.g., `paymentAppCredential?.app?.dirName`) throw `TypeError` if invoked directly. *Mitigation*: Mandatory optional chaining `appStore[key]?.()`.

### Key Assumptions & Chief Architect Rulings
- **Rulings Incorporated**: Chief Architect Rulings 1–7 bindingly applied: separating baseline bugs from commit regressions, fixing discarded promises in `CalendarManager.ts`, specifying lazy factories with guards, removing unanchored metrics, and using in-repo test infrastructure.

---

# PRD

### Verified Baseline
- **Base Commit**: `36cfdc68982f4cdb84119df9c052f564350ef72f`
- **Working Tree Commit**: `2b2b1c00f4f53f81b32c6d009dc46514d1b63339`
- **Impacted Files (12)**: `packages/app-store/_utils/getCalendar.ts`, `packages/app-store/index.ts`, `packages/app-store/vital/lib/reschedule.ts`, `packages/app-store/wipemycalother/lib/reschedule.ts`, `packages/core/CalendarManager.ts`, `packages/core/EventManager.ts`, `packages/core/videoClient.ts`, `packages/features/bookings/lib/handleCancelBooking.ts`, `packages/features/bookings/lib/handleNewBooking.ts`, `packages/lib/payment/deletePayment.ts`, `packages/lib/payment/handlePayment.ts`, `packages/trpc/server/routers/viewer/bookings.tsx`.

### Functional Requirements
- **FR-1 (Lazy App Store Loader Factories)**: `packages/app-store/index.ts` MUST export an object where each of the 28 app keys maps to a function returning a dynamic import promise (`() => import("./<app>")`).
  - Consumers MUST invoke the factory using optional chaining `appStore[key]?.()` across all 6 call sites:
    1. `packages/app-store/_utils/getCalendar.ts:15`
    2. `packages/core/videoClient.ts:26`
    3. `packages/features/bookings/lib/handleCancelBooking.ts:589`
    4. `packages/lib/payment/deletePayment.ts:16`
    5. `packages/lib/payment/handlePayment.ts:26`
    6. `packages/trpc/server/routers/viewer/bookings.tsx:967`
  - *Given* an app key, *When* accessed, *Then* the underlying module MUST NOT evaluate until the factory function is invoked.
- **FR-2 (Awaited Reschedule Deletions)**: In `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, and `packages/trpc/server/routers/viewer/bookings.tsx:553-567`, the system MUST replace `forEach(async ...)` with `await Promise.all(bookingRefsFiltered.map(async ...))` within the `try/catch` block before sending reschedule emails.
  - *Given* a booking with external integrations, *When* rescheduled, *Then* all calendar and video deletion promises MUST be awaited and any rejection MUST be caught by the enclosing `catch` block.
- **FR-3 (Deterministic Cancellation Deletions)**: In `packages/features/bookings/lib/handleCancelBooking.ts:458-472`, the system MUST await recurring booking deletions using `for...of` loops and collect all returned promises into `apiDeletes`, which MUST be awaited via `await Promise.all(apiDeletes)` prior to database record cancellation.
  - *Given* a recurring booking cancellation, *When* processed, *Then* all external calendar deletions MUST resolve before finalizing the database transaction.
- **FR-4 (Gated Calendar Credential Resolution)**: `packages/core/CalendarManager.ts:28-29` MUST evaluate `app.variant === "calendar"` before invoking `getCalendar(credential)`. If `app.variant !== "calendar"`, `getCalendar` MUST NOT be called. `item.calendar` MUST be explicitly typed as `Promise<Calendar | null>`.
  - *Given* credentials containing non-calendar integrations, *When* `getCalendarCredentials` runs, *Then* no dynamic import promise for a non-calendar app is instantiated or discarded.

### Non-Functional Requirements
- **Reliability (ISO/IEC 25010)**: Zero unhandled promise rejections during module loading, booking rescheduling, or booking cancellations.
- **Performance**: Third-party app dependencies MUST NOT evaluate upon importing `@calcom/app-store`.
- **Security & Privacy**: N/A: No credentials or authentication payloads are logged or exposed.
- **Accessibility & i18n**: N/A: Backend service orchestration change only.
- **Cost**: Eliminates memory overhead of prematurely importing 28 SDK modules on serverless/API boot.

### Invariants & Architecture Compliance
- **Vertical Slice Architecture (01 Architecture §2.3)**: App store public API contracts in `packages/app-store/index.ts` MUST maintain uniform export typing.
- **Functional Core, Imperative Shell (02 Coding Practices §2)**: The imperative shell MUST deterministically await external API side-effects and handle rejection boundaries explicitly.

### Engineering Standards Compliance
- **00 Manifest §How to Use**: Applies S-01, S-02, and S-03.
- **01 Architecture §2.3**: `packages/app-store/index.ts` serves as the public interface contract for integration access.
- **02 Coding Practices §2**: Eliminates unawaited side-effects in imperative handlers.
- **02 Coding Practices §5**: Eliminates unhandled promise rejections escaping error handling boundaries at system entry points.
- **02 Coding Practices §6**: All tests collocated and integrated into existing Jest harness.
- **03 Documentation §6**: Developer documentation at `apps/docs/pages/developer/app-store.mdx:43,56` MUST be updated from `import your app` to `add your app as a lazy import factory () => import(...)`.

### Standards & Compliance
- **Reliability & Rollback**: Reverting commit `2b2b1c00f4f53f81b32c6d009dc46514d1b63339` cleanly restores working static imports without schema migrations or data loss.

### Test Plan
- **T-1 (Unit - Lazy Loading Verification)**: `apps/web/test/lib/appStoreLazy.test.ts`. Use `jest.mock` on two apps (`applecalendar`, `googlecalendar`). Import `@calcom/app-store`. Assert neither mock evaluated. Invoke `appStore.applecalendar()`. Assert only `applecalendar` evaluated.
- **T-2 (Integration - Reschedule Rejection Handling)**: `apps/web/test/lib/rescheduleDeletions.test.ts`. Mock `getCalendar` returning a rejecting promise. Invoke `reschedule` logic from `vital` and `viewer/bookings.tsx`. Assert error is caught in `try/catch` and `process.on('unhandledRejection')` captures 0 rejections.
- **T-3 (Integration - Cancellation Promise Awaiting)**: `apps/web/test/lib/cancelDeletions.test.ts`. Mock `deleteEvent` with delayed promise resolution. Verify `handleCancelBooking` awaits all deletions before executing DB delete operations.
- **T-4 (Unit - Calendar Credential Filtering)**: `apps/web/test/lib/calendarCredentialsFilter.test.ts`. Pass credential payload with `app.variant !== "calendar"`. Assert `getCalendar` is not invoked and no dangling promises are generated.
- **Automated Gates**: `yarn type-check` and `yarn test` must pass with zero failures.

### Traceability
- FR-1 → T-1 (`apps/web/test/lib/appStoreLazy.test.ts`)
- FR-2 → T-2 (`apps/web/test/lib/rescheduleDeletions.test.ts`)
- FR-3 → T-3 (`apps/web/test/lib/cancelDeletions.test.ts`)
- FR-4 → T-4 (`apps/web/test/lib/calendarCredentialsFilter.test.ts`)

### Observability & Operability
- **Process Safety**: Registering a global `unhandledRejection` listener during test execution verifies rejection containment. Runbook: Any uncaught rejection in Node 18 indicates missing `await` or missing error wrapper in an imperative shell caller.

### Rollout, Flagging & Rollback
- **Rollout**: Atomic pull request merge following validation of `yarn type-check` and Jest suite.
- **Rollback**: `git revert 2b2b1c00f4f53f81b32c6d009dc46514d1b63339` restores static imports with zero database or configuration side-effects.

### Dependencies & Supply Chain
- N/A: No new dependencies or third-party packages introduced.

### Unverified Claims
- **Claim 1**: Next.js / Webpack build successfully chunks each `() => import(...)` into a separate bundle. *Verification*: Execute `yarn build` and verify separate chunk emission for `@calcom/app-store` integrations.
- **Claim 2**: Third-party calendar SDKs never throw synchronously before returning promises. *Verification*: T-2 tests both synchronous throw and rejected promise scenarios.

### Follow-ups (not in this change)
- Add structured `[appStore]` logger metrics for tracking dynamic import load latencies and failures.
- Establish APM alerting if external calendar API deletion failures exceed 0.1% of cancellations.
- Instrument p95 latency benchmarks for booking reschedule endpoints.

---

# Executive Summary

Commit `2b2b1c00f4f53f81b32c6d009dc46514d1b63339` ("Async import of the appStore packages") aims to reduce startup overhead by dynamically loading third-party integration packages. Council deliberation reveals two distinct categories of defects:

1. **Defects Introduced by `2b2b1c0`**:
   - **Eager Import Evaluation (`packages/app-store/index.ts:1-33`)**: Immediate `import()` statements inside an object literal evaluate on module load, failing to defer the loading of 28 integration packages.
   - **Unhandled Rejection Crashes (`vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `viewer/bookings.tsx:553`)**: Making `getCalendar` async inside unawaited `forEach(async ...)` loops allows import or constructor rejections to bypass enclosing `try/catch` handlers. On Node 18, this crashes the process.
   - **Discarded Promises (`packages/core/CalendarManager.ts:28-29`)**: `getCalendar` is called before filtering by `app.variant === "calendar"`, discarding unhandled promises for non-calendar credentials.
2. **Pre-Existing Baseline Defects**:
   - Unawaited deletion promises during recurring cancellations (`handleCancelBooking.ts:458-470`) and reschedule loops existed on main (`36cfdc6`).

**Lead Recommendation**: Do not ship in its current form. Rework `packages/app-store/index.ts` to export factory functions `() => import(...)`, guard lookups with optional chaining (`appStore[key]?.()`), await all deletion operations using `Promise.all` and `for...of`, gate calendar credentials before invoking `getCalendar`, update developer docs, and enforce zero unhandled rejections across `yarn type-check` and `yarn test`.


## The Lead's Response to Your Previous Objections
# Response to Objections

1. **Objection 1 (Attribution of Defects — Pre-Existing vs. Introduced)**: **Adopted** per Ruling 1. 
   - *Baseline on main (`36cfdc6`)*: Dropped deletion promises were already present in `packages/features/bookings/lib/handleCancelBooking.ts:458-470` (`forEach(async ...)`), and in `packages/app-store/vital/lib/reschedule.ts:124-134` and `packages/trpc/server/routers/viewer/bookings.tsx:553-567` (unawaited promises before `sendRequestRescheduleEmail`).
   - *Delta in `2b2b1c0`*: `getCalendar` was converted from synchronous to async. Inside `vital/lib/reschedule.ts:125-134`, `wipemycalother/lib/reschedule.ts:125-134`, and `viewer/bookings.tsx:553-567`, `getCalendar` now executes inside `forEach(async ...)`. If dynamic import or a constructor throws, the rejection escapes the enclosing `try/catch`. In Node 18 (`.nvmrc`, `package.json:118-119`), unhandled promise rejections terminate the process.
   - *Action taken*: Problem Statement, Risks, Summary, FR-2, and FR-3 explicitly distinguish the pre-existing dropped promises from the commit's fatal unhandled rejections, while closing both in touched lines using `await Promise.all(...)` and `for...of`.

2. **Objection 2 (CalendarManager Contract & Defect Framing)**: **Adopted** per Ruling 2.
   - Removed the citation of 02 Coding Practices §1.3 (LSP) and the claim of a broken synchronous signature (`getConnectedCalendars` already awaits `item.calendar` at `packages/core/CalendarManager.ts:48`).
   - Identified the real defect added at `CalendarManager.ts:28-29`: `getCalendar(credential)` is called before the `app.variant === "calendar"` filter. For non-calendar credentials, the returned promise is discarded unawaited, leaking unhandled rejections if it fails.
   - *Action taken*: FR-4 rewritten to filter on `app.variant === "calendar"` before calling `getCalendar`, and explicitly type `item.calendar` as `Promise<Calendar | null>`.

3. **Objection 3 (Lazy Loading Call Sites, Guards & Test Coverage)**: **Adopted** per Ruling 3.
   - Enumerated all 6 call sites requiring factory execution: `packages/app-store/_utils/getCalendar.ts:15`, `packages/core/videoClient.ts:26`, `packages/features/bookings/lib/handleCancelBooking.ts:589`, `packages/lib/payment/deletePayment.ts:16`, `packages/lib/payment/handlePayment.ts:26`, and `packages/trpc/server/routers/viewer/bookings.tsx:967`.
   - Added undefined-key guard requirements (`appStore[key]?.()`) for payment lookups where `dirName` can be undefined.
   - Added test T-1 mocking two app modules to assert only the invoked factory evaluates.

4. **Objection 4 (Invented Governance Outputs)**: **Adopted** per Ruling 4.
   - Removed unauthorized "Chief Architect Ruling: DO NOT SHIP / REJECT" and references to the Chief Engineer's inspection.
   - Formulated all findings as the Lead's evidence-backed claims for Council evaluation per 03 Documentation §6.

5. **Objection 5 (Unmeasurable Metrics & Scope Control)**: **Adopted** per Ruling 5.
   - Replaced unmeasurable latency and alert thresholds with checkable in-repo criteria: zero `unhandledRejection` events captured via `process.on('unhandledRejection')` in the test harness.
   - Moved production latency SLOs and APM alerting to "Follow-ups (not in this change)".

6. **Objection 6 (Measured In-Repo Test Paths & Singleton Mocking)**: **Adopted** per Ruling 6.
   - Measured: `git ls-files` confirmed that `packages/app-store/_utils/*.test.ts`, `packages/features/bookings/test/**`, `packages/trpc/server/routers/viewer/*.test.*`, and `CalendarManager.test.ts` do not exist.
   - Read `jest.config.ts`: test collection is rooted in `apps/web/test/lib/` using `tests/config/singleton.ts` (which already mocks `CalendarManager` and Prisma).
   - Re-anchored T-1 through T-4 under `apps/web/test/lib/` with controllable promise mocks, removed the phantom `CalendarManager.test.ts` citation, and bound verification to `yarn type-check` and `yarn test`.

7. **Objection 7 (Scope Creep & Follow-ups)**: **Adopted** per Ruling 7.
   - Moved `[appStore]` logger changes, 0.1% external alerting, and the 800ms SLO out of core PRD requirements into "Follow-ups (not in this change)".

## Binding Chief Architect Rulings on Round 1
STANDS: the Lead must adopt the objection. OVERRULED: the Chief Engineer must withdraw it. MEASURE: the stated measurement must be performed and its result recorded.
The tie-break turns on what the diff actually changes versus what was already on main. I am checking those call sites and the draft's claims against the tree before ruling.RULING 1: STANDS — The diff shows the reschedule `forEach` callbacks were synchronous on main and the recurring-cancel `forEach(async …)` in `handleCancelBooking.ts` was already async, so dropped `deleteEvent` promises are pre-existing; the new defect is that an async `getCalendar` rejection now escapes the `try` in `vital/lib/reschedule.ts`, `wipemycalother/lib/reschedule.ts`, and `viewer/bookings.tsx`. Outcome-Wrapped Guards and ISO/IEC/IEEE 29148 require the Problem Statement, Risks, Summary, FR-2, and FR-3 to separate that baseline from the `2b2b1c0` delta and still close both in the lines this diff touches.

RULING 2: STANDS — 02 Coding Practices §1.3 (LSP) governs subtype substitution, and `getConnectedCalendars` already awaits `item.calendar`, so the LSP citation and the "sync signature" framing of FR-4 misstate the contract. The defect the diff adds is `CalendarManager.ts:28-29`, where `getCalendar` runs before the `app.variant === "calendar"` filter and a rejection on the discarded promise is unhandled (Outcome-Wrapped Guards); FR-4 must skip that call, type the field as `Promise<Calendar | null>`, and drop the LSP citation.

RULING 3: STANDS — FR-1 must name every lookup this type change touches (`getCalendar.ts`, `videoClient.ts:26`, `handleCancelBooking.ts:589`, `deletePayment.ts:16`, `handlePayment.ts:26`, `viewer/bookings.tsx:967`) and guard `paymentAppCredential?.app?.dirName` with `appStore[key]?.()`. 02 Coding Practices §6: T-1 passes for both eager and lazy loading, so the plan needs a test that mocks two app modules, imports `@calcom/app-store`, and asserts only the requested factory loaded.

RULING 4: STANDS — No Chief Architect ruling and no Chief Engineer inspection existed when the draft wrote "DO NOT SHIP / REJECT" and "the Chief Engineer's inspection reveals". 03 Documentation §6 and ISO/IEC/IEEE 42010 require those sentences to be removed and the findings stated as the Lead's claims.

RULING 5: STANDS — Google SRE SLI practice, ISO/IEC/IEEE 29148, and Rulings Must Be Checkable: a target with no measurement method is not a requirement. For each of p95, bundle size, the 0.1% alert, and "no memory leaks", name an in-repo check (for example `next build` size for an entry that imports `@calcom/app-store`, before versus after, with a threshold, and a test where `process.on('unhandledRejection')` sees zero calls) or delete the item.

RULING 6: MEASURE — Run `git ls-files 'packages/app-store/_utils/*.test.ts' 'packages/features/bookings/test/**' 'packages/trpc/server/routers/viewer/*.test.*' '**/CalendarManager.test.ts'` and read `testMatch` in `jest.config.ts`: paths that are missing or excluded mean rewrite T-1–T-3 onto the Jest setup that actually collects (`tests/config/singleton`), with injected promise mocks and a `yarn type-check` / `yarn test` gate (02 Coding Practices §6); paths that exist and are collected withdraw only the missing-file claim. In both outcomes delete the FR-4 traceability cite of `CalendarManager.test.ts`, which T-1 never defines (ISO/IEC/IEEE 29148).

RULING 7: STANDS — Proportionality and the Operator's scope rule: the `[appStore]` telemetry, the 0.1% alert, and the 800ms SLO are outside the 12-file diff. Move them to "Follow-ups (not in this change)" unless a item is the in-repo check required by ruling 5; the unhandled-rejection and eager-import defects remain in this review.

SUMMARY: Do not ship `2b2b1c0` on this draft: separate pre-existing dropped deletions from the new unhandled rejections, specify real lazy factories and an undefined-key guard at every appStore call site, stop discarding `getCalendar` promises for non-calendar credentials, and replace the invented ruling, unmeasurable NFRs, and unanchored tests with checkable in-repo gates.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.8AxONI/h/projects/app-fe1efd88/review-worktrees/1794770451958-12618) is a clean, read-only checkout at commit 2b2b1c00f4f53f81b32c6d009dc46514d1b63339. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.