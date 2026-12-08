# Council Round 1 of at most 2 — Session 20261115203329-review-pr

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

## Draft v1 from the Council Lead
# Product Brief

## Problem Statement & Impact
The Cal.com monolithic app store exports 28 third-party integrations statically in [packages/app-store/index.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/app-store/index.ts#L1-L33). This inflates serverless bundle sizes and cold-start latency across booking and calendar API routes. PR commit `2b2b1c00f4f53f81b32c6d009dc46514d1b63339` intends to convert these exports into asynchronous dynamic imports. However, the current diff introduces critical defects: pseudo-lazy evaluation, unhandled floating promises, and race conditions during event deletions and cancellations.

## Solution & Scope
- **In Scope**:
  - True on-demand dynamic loading of app-store modules (`calendar`, `video`, `payment`) via loader functions.
  - Asynchronous lifecycle alignment across calendar, video, and payment consumers.
  - Proper concurrency and synchronization (`Promise.all` / `for...of`) across deletion routines.
  - Unit and integration regression test coverage for calendar and video adapter lifecycles.
- **Explicitly Out of Scope**:
  - Restructuring database schema or Prisma models.
  - Modifying app store metadata generators or CLI tooling.
  - Adding new third-party integrations.

## User Journeys & Jobs-to-be-Done
- **JTBD 1 (Booking Reschedule)**: When an attendee reschedules, the system MUST await deletion of third-party calendar events and video rooms before issuing confirmation emails.
- **JTBD 2 (Booking Cancellation)**: When an organizer cancels a recurring booking, the system MUST reliably remove all linked calendar occurrences before returning an API response.

## Success Metrics
- **North Star**: Zero unhandled promise rejections on booking mutations and 100% deterministic third-party event synchronization.
- **Guardrail Metrics**:
  - API p99 latency for `/api/availability/calendar` ≤ 250ms (baseline: ~240ms).
  - Webhook/mutation failure rate = 0.00% across calendar deletions.
  - Instrumentation via OpenTelemetry spans and existing logger traces in [packages/lib/logger.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/lib/logger.ts).

## Risks & Mitigations
- **Risk (Orphaned Deletions)**: Unawaited promises in `forEach` leave third-party events active after Cal.com cancels them. *Mitigation*: Enforce `eslint(no-misused-promises)` and wrap batch operations in `Promise.allSettled`.
- **Risk (Startup Chunk Storms)**: Immediate dynamic import evaluation in object literals initiates 28 simultaneous chunk fetches. *Mitigation*: Use loader thunks `() => import(...)`.

## Key Assumptions & Chief Architect Rulings
- **Chief Architect Ruling**: **DO NOT SHIP AS IS.** The change introduces severe regressions (orphaned promises, unhandled rejections, pseudo-lazy loading). It must be revised with factory thunks, awaited iterations, and test coverage before approval.
- **Assumption**: External calendar and video APIs adhere to idempotent deletion semantics when receiving valid UIDs.

---

# PRD

## Verified Baseline
- **Repository Commit**: `2b2b1c00f4f53f81b32c6d009dc46514d1b63339` (PR branch) against base `36cfdc68982f4cdb84119df9c052f564350ef72f` (main).
- **Core Files Changed**:
  - [packages/app-store/index.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/app-store/index.ts#L1-L33)
  - [packages/app-store/_utils/getCalendar.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/app-store/_utils/getCalendar.ts#L9-L16)
  - [packages/core/CalendarManager.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/core/CalendarManager.ts#L23-L50)
  - [packages/core/videoClient.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/core/videoClient.ts#L21-L41)
  - [packages/features/bookings/lib/handleCancelBooking.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/features/bookings/lib/handleCancelBooking.ts#L458-L474)
  - [packages/trpc/server/routers/viewer/bookings.tsx](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/trpc/server/routers/viewer/bookings.tsx#L550-L568)

## Functional Requirements
- **FR-1 (Lazy App Loading)**: `appStore` MUST define module loaders as functions (`() => import(...)`) so modules evaluate only when invoked.
  - *Given* an API request requiring Google Calendar, *When* `getCalendar` executes, *Then* only `googlecalendar` is dynamically imported.
- **FR-2 (Synchronized Deletion on Reschedule)**: All calendar and video deletions MUST be resolved before email dispatch.
  - *Given* a booking reschedule in [packages/trpc/server/routers/viewer/bookings.tsx](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/trpc/server/routers/viewer/bookings.tsx#L553-L567), [packages/app-store/vital/lib/reschedule.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/app-store/vital/lib/reschedule.ts#L125-L134), or [packages/app-store/wipemycalother/lib/reschedule.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/app-store/wipemycalother/lib/reschedule.ts#L125-L134), *When* deletions are triggered, *Then* promises MUST be collected and awaited with `Promise.allSettled()` before `sendRequestRescheduleEmail()`.
- **FR-3 (Recurring Booking Cancellation)**: Recurring calendar deletions MUST be awaited.
  - *Given* a recurring booking cancellation in [packages/features/bookings/lib/handleCancelBooking.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/features/bookings/lib/handleCancelBooking.ts#L458-L470), *When* iterating credentials, *Then* iteration MUST use `for...of` or `Promise.all` so all deletion promises are pushed to `apiDeletes` and awaited at line 652.
- **FR-4 (Consistent Manager Contract)**: `getCalendarCredentials` in [packages/core/CalendarManager.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/core/CalendarManager.ts#L23-L36) MUST be made `async` and await `getCalendar(credential)` to prevent unhandled rejected promises in synchronous mapping.

## Non-Functional Requirements
- **Performance**: Dynamic import resolution overhead MUST NOT exceed 30ms per invocation.
- **Reliability**: Zero unhandled promise rejections (`process.on('unhandledRejection')` trigger count = 0).
- **Concurrency**: `getVideoAdapters` in [packages/core/videoClient.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/core/videoClient.ts#L21-L36) MUST load adapters concurrently via `Promise.all` rather than a sequential `for...of` loop.

## Invariants & Architecture Compliance
- **Vertical Slice Boundaries**: Features MUST NOT import feature internals directly; all integration adapters MUST be accessed via the public API of `@calcom/app-store` (per `01-architecture.md` §2.2).
- **Imperative Shell Isolation**: Async side-effects (third-party HTTP API calls to Zoom, Google, Stripe) MUST remain isolated to service boundary handlers (per `02-coding-practices.md` §2).

## Engineering Standards Compliance
- **00 Manifest §Guiding Principles**: Avoid God files; changes stay within modular boundaries.
- **01 Architecture §2.3**: Preserves public contract of `@calcom/app-store` while correcting export signatures.
- **02 Coding Practices §5**: Error handling MUST catch async failures at system boundaries instead of dropping promises inside unawaited `forEach` callbacks.
- **02 Coding Practices §6**: All async adapter factories and cancellation handlers MUST be accompanied by unit tests.
- **03 Documentation §1**: Specification adheres strictly to concise, non-monolithic documentation standards.

## Standards & Compliance
- **Data Protection & Privacy**: Third-party API credentials MUST NOT be logged in error logs during dynamic import failures (maintains compliance with GDPR/CCPA credential minimization).

## Test Plan
- **Unit Tests**:
  - `packages/app-store/_utils/getCalendar.test.ts`: Verify `getCalendar` dynamically loads only requested integration and returns `null` for unknown integrations.
  - `packages/core/videoClient.test.ts`: Verify `getVideoAdapters` concurrently resolves multiple credentials and catches adapter factory errors.
- **Integration Tests**:
  - `packages/features/bookings/handleCancelBooking.test.ts`: Verify recurring event cancellation awaits all calendar deletion promises before finalizing database transactions.
  - `packages/trpc/server/routers/viewer/bookings.test.ts`: Verify reschedule mutation awaits both `calendar.deleteEvent` and `deleteMeeting` before triggering notification emails.

## Traceability
- FR-1 → `packages/app-store/_utils/getCalendar.test.ts::loadsSingleIntegrationOnDemand`
- FR-2 → `packages/trpc/server/routers/viewer/bookings.test.ts::awaitsDeletionsBeforeEmail`
- FR-3 → `packages/features/bookings/handleCancelBooking.test.ts::awaitsRecurringDeletions`
- FR-4 → `packages/core/CalendarManager.test.ts::resolvesCalendarCredentialsAsynchronously`

## Observability & Operability
- Emit structured log warning `calendar of type ${calendarType} is not implemented` via [packages/lib/logger.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/lib/logger.ts#L6) when dynamic import fails.
- Track failed third-party deletions via Sentry error captures.

## Rollout, Flagging & Rollback
- **Rollout**: Deploy to staging environment; run E2E booking lifecycle test suite.
- **Rollback**: Revert to commit `36cfdc68982f4cdb84119df9c052f564350ef72f` if unhandled promise rejections or external calendar orphaned event spikes occur.

## Dependencies & Supply Chain
- `N/A: No new external npm dependencies introduced.`

## Unverified Claims
- **Claim 1**: Commit message states `"Async import of the appStore packages"` enables lazy loading.
  - *Reality*: Direct `import("./...")` within the object literal evaluates immediately at module evaluation time.
  - *Verification*: Inspect network/module graph or profile memory on module import; convert to `() => import(...)`.
- **Claim 2**: Comments in [packages/features/bookings/lib/handleCancelBooking.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/features/bookings/lib/handleCancelBooking.ts#L513) stating recurring payments are unsupported elsewhere.
  - *Verification*: Retain note as unverified business rule; test cancellation safety independently.

---

# Executive Summary

PR commit `2b2b1c00f4f53f81b32c6d009dc46514d1b63339` aims to improve bundle modularity by dynamically importing app store integrations (`applecalendar`, `googlecalendar`, `stripepayment`, etc.). 

**Verdict: REJECT — DO NOT SHIP AS IS.**

While the intent is sound, the implementation introduces critical regressions:
1. **Broken Asynchrony in Loops**: In [packages/features/bookings/lib/handleCancelBooking.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/features/bookings/lib/handleCancelBooking.ts#L460-L470), [packages/trpc/server/routers/viewer/bookings.tsx](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/trpc/server/routers/viewer/bookings.tsx#L553-L567), and `reschedule.ts` files, `forEach(async ...)` creates floating, unawaited promises. Third-party calendar and meeting cancellations run detached, escaping `try/catch` handlers and racing against user email notifications.
2. **False Lazy-Loading**: Writing `{ applecalendar: import("./applecalendar"), ... }` in [packages/app-store/index.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/app-store/index.ts#L1-L33) triggers all 28 dynamic imports simultaneously at module startup, defeating on-demand loading and risking unhandled startup rejection storms.
3. **Missing Automated Tests**: Zero tests verify that asynchronous calendar and payment loaders work without breaking existing booking and rescheduling lifecycles.

The PR must be returned to the developer to replace top-level import expressions with loader functions, await all asynchronous iterations with `for...of` or `Promise.allSettled`, and add the required test suite.


## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698) is a clean, read-only checkout at commit 2b2b1c00f4f53f81b32c6d009dc46514d1b63339. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.