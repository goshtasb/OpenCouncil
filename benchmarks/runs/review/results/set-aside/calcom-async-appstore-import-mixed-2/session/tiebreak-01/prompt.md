# Council Tie-Break — Session 20261115025719-review-pr, Round 1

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

## Current Draft
# Product Brief

## Executive Summary
Commit `b188954d18b46aa107f071d67f428d321a347140` converts `@calcom/app-store` (`packages/app-store/index.ts:1-33`) from static barrel imports (`import * as ...`) to dynamic `import("./...")` promises and updates downstream calendar, video, payment, and booking callers to `await` app-store resolution. However, the change is defective as written and **MUST NOT ship as is**:
1. `packages/app-store/index.ts:3-30` evaluates all 28 `import("./...")` calls eagerly at module load rather than lazily via thunks (`() => import("./...")`).
2. Four call sites (`packages/features/bookings/lib/handleCancelBooking.ts:458-470`, `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, `packages/trpc/server/routers/viewer/bookings.tsx:553-567`) pass `async` callbacks to `Array.prototype.forEach`, causing unawaited floating promises, bypassed `try/catch` blocks, and race conditions where `apiDeletes` is empty when `Promise.all` runs (`packages/features/bookings/lib/handleCancelBooking.ts:652`).

## Problem Statement & Impact
Static imports in `packages/app-store/index.ts:1-30` previously forced every server path importing `@calcom/app-store` to synchronously parse and evaluate all 28 app integrations. Making `appStore` asynchronous changes `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9`) and `getVideoAdapters` (`packages/core/videoClient.ts:21`) from synchronous functions to `Promise`-returning functions, requiring every caller across calendar, video, payment, and booking flows to properly `await` resolution.

## Solution & Scope
- **In Scope**:
  - Dynamic import map in `packages/app-store/index.ts:1-33` (remediated to lazy thunks or safely awaited promises).
  - Async propagation in `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9-15`), `CalendarManager` (`packages/core/CalendarManager.ts:28-335`), `EventManager` (`packages/core/EventManager.ts:488`), `videoClient` (`packages/core/videoClient.ts:21-206`), payment helpers (`packages/lib/payment/deletePayment.ts:16`, `packages/lib/payment/handlePayment.ts:26`), booking handlers (`packages/features/bookings/lib/handleCancelBooking.ts:243-589`, `packages/features/bookings/lib/handleNewBooking.ts:888`), tRPC bookings router (`packages/trpc/server/routers/viewer/bookings.tsx:553-967`), and app-store reschedule handlers (`packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`).
- **Out of Scope**:
  - Refactoring metadata generation in `packages/app-store-cli/src/build.ts` or altering external third-party API contracts.

## User Journeys & Jobs-to-be-Done
- **Booker / Attendee**: When creating, rescheduling, or cancelling a single or recurring booking (`packages/features/bookings/lib/handleNewBooking.ts:888`, `packages/features/bookings/lib/handleCancelBooking.ts:243-589`), calendar events, video meetings, and payment refunds execute deterministically without orphaned external events.
- **Organizer**: When viewing connected calendars (`packages/core/CalendarManager.ts:38-115`) or requesting a reschedule (`packages/trpc/server/routers/viewer/bookings.tsx:550-567`), all linked calendar and video references are deleted before completion.

## Success Metrics
- **North Star Metric**: 100% completion of calendar/video deletion promises prior to booking cancellation or reschedule handler return (baseline: broken in 4 `.forEach(async ...)` paths → target: 100% awaited via `Promise.all` / `for...of`).
- **Guardrail Metrics**:
  - 0 unhandled promise rejections during booking cancellation, reschedule, and payment refund flows.
  - 0 regressions in calendar availability (`getConnectedCalendars`, `getCachedResults`) and video adapter resolution (`getVideoAdapters`).
- **Prioritization (WSJF)**: High cost of delay (orphaned calendar/video events and uncaught promise rejections on production booking flows) divided by minimal job size (fixing 4 loop constructs and lazy import thunks in existing diff files).

## Risks & Mitigations
- **Floating Promises in `.forEach(async ...)`**: `Array.prototype.forEach` discards returned promises in `handleCancelBooking.ts:460`, `bookings.tsx:553`, `vital/lib/reschedule.ts:125`, and `wipemycalother/lib/reschedule.ts:125`. *Mitigation*: Replace `.forEach(async ...)` with `await Promise.all(items.map(async ...))` or `for...of` loops pushing promises to `apiDeletes`.
- **Eager Import Evaluation**: `packages/app-store/index.ts:3-30` invokes `import("./...")` immediately upon module load. *Mitigation*: If on-demand loading is required, wrap imports in thunks `() => import("./...")` or ensure all callers handle rejected module promises.
- **Unnecessary Credential Resolution**: `packages/core/CalendarManager.ts:28` calls `getCalendar(credential)` before checking `app.variant === "calendar"`, and `packages/features/bookings/lib/handleCancelBooking.ts:452` awaits `getCalendar(calendarCredential)` before branching into recurring event loop `lines 458-470`. *Mitigation*: Guard `getCalendar` calls behind branch conditions.

## Key Assumptions & Chief Architect Rulings
- No external service or caller compensates for unawaited promises inside `handleCancelBooking.ts`, `bookings.tsx`, `vital/lib/reschedule.ts`, or `wipemycalother/lib/reschedule.ts`.

---

# PRD

## Verified Baseline
- **Head Commit**: `b188954d18b46aa107f071d67f428d321a347140` (`Async import of the appStore packages`) against base `9d7b693`.
- **Modified Files (12)**: `packages/app-store/index.ts`, `packages/app-store/_utils/getCalendar.ts`, `packages/app-store/vital/lib/reschedule.ts`, `packages/app-store/wipemycalother/lib/reschedule.ts`, `packages/core/CalendarManager.ts`, `packages/core/EventManager.ts`, `packages/core/videoClient.ts`, `packages/features/bookings/lib/handleCancelBooking.ts`, `packages/features/bookings/lib/handleNewBooking.ts`, `packages/lib/payment/deletePayment.ts`, `packages/lib/payment/handlePayment.ts`, `packages/trpc/server/routers/viewer/bookings.tsx`.

## Functional Requirements
- **FR-1 (App Store Module Resolution)**: `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9-15`), `getVideoAdapters` (`packages/core/videoClient.ts:21-36`), and payment handlers (`packages/lib/payment/deletePayment.ts:16`, `packages/lib/payment/handlePayment.ts:26`, `packages/features/bookings/lib/handleCancelBooking.ts:589`, `packages/trpc/server/routers/viewer/bookings.tsx:967`) MUST `await` the dynamically imported app module from `packages/app-store/index.ts:1-33` before inspecting `"lib" in app`.
  - *Given* a valid credential for a calendar, video, or payment app, *When* the service factory is invoked, *Then* it resolves the module promise and instantiates `CalendarService`, `VideoApiAdapter`, or `PaymentService`.
- **FR-2 (Recurring Booking Cancellation Completeness)**: `packages/features/bookings/lib/handleCancelBooking.ts:458-470` MUST NOT use `.forEach(async ...)`. It MUST resolve `getCalendar(credential)` and push each `calendar.deleteEvent(uid, evt, externalCalendarId)` promise into `apiDeletes` before `await Promise.all(prismaPromises.concat(apiDeletes))` executes at `line 652` (and `line 617` MUST `await Promise.all(apiDeletes)`).
  - *Given* a recurring booking cancellation with `allRemainingBookings: true`, *When* `handleCancelBooking` runs, *Then* all `deleteEvent` promises for all remaining bookings are populated in `apiDeletes` and awaited before the handler returns.
- **FR-3 (Reschedule Deletion & Error Handling)**: `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, and `packages/trpc/server/routers/viewer/bookings.tsx:553-567` MUST replace `bookingRefsFiltered.forEach(async ...)` with `await Promise.all(bookingRefsFiltered.map(async ...))` so that `getCalendar`, `calendar?.deleteEvent`, and `deleteMeeting` complete and any thrown errors are caught by the enclosing `try / catch` block.
  - *Given* a booking with `_calendar` and `_video` references being rescheduled, *When* reschedule runs, *Then* all external calendar and video deletions settle before reschedule emails are sent, and rejections in `vital` / `wipemycalother` are caught by `try / catch` (`lines 124-139`).
- **FR-4 (Conditional Calendar Instantiation)**: `packages/core/CalendarManager.ts:28-29` SHOULD only invoke `getCalendar(credential)` when `app.variant === "calendar"`, and `packages/features/bookings/lib/handleCancelBooking.ts:452-473` SHOULD only await `getCalendar(calendarCredential)` in the non-recurring `else` branch.
  - *Given* a non-calendar app variant or recurring booking cancellation, *When* credentials are mapped or deleted, *Then* redundant `getCalendar` promises are not created.

## Non-Functional Requirements
- **NFR-1 (Reliability & Error Budget)**: 0 unhandled promise rejections across all modified async paths; 100% of external deletion promises in `handleCancelBooking` and `reschedule` flows MUST settle prior to HTTP/tRPC response completion.
- **NFR-2 (Performance)**: `getCachedResults` (`packages/core/CalendarManager.ts:142`) MUST resolve `getCalendar` calls concurrently via `Promise.all` (O(1) batch wait across `N` credentials). `getVideoAdapters` (`packages/core/videoClient.ts:21-36`) SHOULD resolve adapter imports concurrently via `Promise.all`.
- **NFR-3 (Accessibility & i18n)**: `N/A: Backend-only module loading and integration service orchestration with no UI or locale changes.`

## Invariants & Architecture Compliance
- `getConnectedCalendars` (`packages/core/CalendarManager.ts:48-56`) preserves the credential-sanitization invariant (`cleanIntegrationKeys` at `lines 89, 105, 123-132`), never leaking `credential.key` to clients.
- `deleteEvent` (`packages/core/CalendarManager.ts:330-340`) and `deleteMeeting` (`packages/core/videoClient.ts:142-152`) preserve their `Promise<unknown>` return contract, resolving to `{}` when no adapter/calendar exists.

## Engineering Standards Compliance
- **00 Manifest**: Identifies `01 Architecture`, `02 Coding Practices`, and `03 Documentation` as applicable.
- **01 Architecture §2.2 & §2.3**: `packages/app-store/index.ts` acts as the public module map for app integrations, though callers importing `@calcom/app-store/_utils/getCalendar` bypass `index.ts` (pre-existing boundary debt).
- **02 Coding Practices §3 (File-Size Limits)**: Five modified files exceed the 250-line review trigger without top-of-file justifications (`CalendarManager.ts`: 341, `EventManager.ts`: 575, `handleCancelBooking.ts`: 687, `bookings.tsx`: 1,027, `handleNewBooking.ts`: 2,124). This PR must not expand logic sprawl in these files.
- **02 Coding Practices §5 (Error Handling)**: Violated in `packages/app-store/vital/lib/reschedule.ts:124-139` and `packages/app-store/wipemycalother/lib/reschedule.ts:124-139` where `try / catch` wraps `.forEach(async ...)`, failing to catch async rejections. Additionally, `console.warn` in `handleCancelBooking.ts:591`, `deletePayment.ts:18`, `handlePayment.ts:28`, and `bookings.tsx:969` interpolates `${paymentApp}` (resolved module/undefined) instead of the app `dirName`.
- **02 Coding Practices §6 (Testing Expectations)**: Violated — 0 unit or integration tests cover the async conversion of `getCalendar`, `getVideoAdapters`, or the modified booking cancellation/reschedule loops.
- **03 Documentation §6 (Documentation Maintenance)**: `apps/docs/pages/developer/app-store.mdx:43-56` still instructs developers to use static `import` syntax in `packages/app-store/index.ts` and requires updating if `index.ts` syntax changes.

## Standards & Compliance
- **Security & Privacy**: Credentials (`CredentialPayload`) remain server-side; `getConnectedCalendars` (`packages/core/CalendarManager.ts:49-56`) strips keys before returning.
- **Rollback**: Single-commit revert of `b188954d18b46aa107f071d67f428d321a347140` cleanly restores synchronous static imports with zero schema or data migrations.

## Test Plan
- **Unit Tests (Jest)**:
  - `getCalendar.test.ts`: Verify `await getCalendar(credential)` returns `CalendarService` instance for valid calendar and `*_other_calendar` credentials, and `null` for missing/unimplemented apps (`packages/app-store/_utils/getCalendar.ts:9-23`).
  - `videoClient.test.ts`: Verify `getVideoAdapters`, `getBusyVideoTimes`, `createMeeting`, `updateMeeting`, and `deleteMeeting` await async `appStore` entries (`packages/core/videoClient.ts:21-152`).
- **Integration Tests (Jest)**:
  - `handleCancelBooking.test.ts`: Verify recurring booking cancellation (`allRemainingBookings: true`) awaits all `calendar.deleteEvent` calls before resolving (`packages/features/bookings/lib/handleCancelBooking.ts:458-470, 652`).
  - `reschedule.test.ts`: Verify `bookings.requestReschedule` (`packages/trpc/server/routers/viewer/bookings.tsx:553-567`), `vital/lib/reschedule.ts:125-134`, and `wipemycalother/lib/reschedule.ts:125-134` await `deleteEvent` and `deleteMeeting` and catch rejections without unhandled promise rejections.

## Traceability
| Requirement | Verification Test |
| --- | --- |
| FR-1 (`appStore` async resolution) | `getCalendar.test.ts`, `videoClient.test.ts` |
| FR-2 (Recurring `handleCancelBooking` awaiting) | `handleCancelBooking.test.ts` |
| FR-3 (`reschedule` awaiting & error catching) | `reschedule.test.ts` |
| FR-4 (Conditional `getCalendar` invocation) | `getCalendar.test.ts`, `handleCancelBooking.test.ts` |

## Observability & Operability
- Existing performance markers `getBusyCalendarTimesStart` / `getBusyCalendarTimesEnd` (`packages/core/CalendarManager.ts:143-173`) and `CalendarManager` / `videoClient` child loggers remain active. Fix `console.warn` in payment handlers (`deletePayment.ts:18`, `handlePayment.ts:28`, `handleCancelBooking.ts:591`, `bookings.tsx:969`) to log `dirName`.

## Rollout, Flagging & Rollback
- **Rollout**: Ship only after fixing FR-2, FR-3, and FR-4 defects and passing the automated test suite.
- **Rollback**: `git revert b188954d18b46aa107f071d67f428d321a347140` (stateless code change; zero database migrations).

## Dependencies & Supply Chain
`N/A: No new packages, licenses, or lockfile changes are introduced in this diff.`

## Unverified Claims
- `packages/features/bookings/lib/handleCancelBooking.ts:476, 503`: Inline comments claim *"For bookings made before the refactor we go through the old behaviour of running through each calendar/video credential"*. Verified only by testing legacy booking records without `credentialId` in `handleCancelBooking.test.ts`.
- `packages/app-store/vital/lib/reschedule.ts:116`, `packages/app-store/wipemycalother/lib/reschedule.ts:116`, `packages/trpc/server/routers/viewer/bookings.tsx:545`: Inline comments claim *"This can set previous time as available, until virtual calendar is done"*. Unverified external roadmap claim; deletion must be awaited directly in-process via `Promise.all`.

---

# Executive Summary
This change (`b188954d18b46aa107f071d67f428d321a347140`) converts `packages/app-store/index.ts` from static imports to dynamic `import("./...")` promises and updates `getCalendar`, `getVideoAdapters`, `CalendarManager`, `EventManager`, `videoClient`, payment helpers, and booking handlers to `await` app-store modules. **It must not ship as is.** Converting `getCalendar` and `deleteMeeting` to `async` introduced four broken `.forEach(async ...)` loops (`packages/features/bookings/lib/handleCancelBooking.ts:458-470`, `packages/trpc/server/routers/viewer/bookings.tsx:553-567`, `packages/app-store/vital/lib/reschedule.ts:125-134`, and `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`) that drop returned promises, leave `apiDeletes` unpopulated when `Promise.all` executes on recurring booking cancellations, and bypass `try / catch` error handling. Additionally, `packages/app-store/index.ts:3-30` eagerly evaluates all 28 `import()` calls at module load time rather than on demand. Replacing the `.forEach(async ...)` loops with `Promise.all` / `for...of`, guarding redundant `getCalendar` calls, and adding unit/integration tests are required before merge.


## Council Lead's Rationale
(The Lead recorded no separate rationale; see the draft.)

## Chief Engineer's Open Objections
VERDICT: RETHINK
OPEN OBJECTIONS: 6

1. **The draft blames this change for four broken `.forEach(async …)` loops. Three of them were already broken before it, and the regression the change actually introduces is not named.**
   - **Already present in base `9d7b693`:**
     - The recurring-cancel loop already used `forEach(async (credential) => {… await calendar?.deleteEvent …; apiDeletes.push(…)})` (`git show 9d7b693:packages/features/bookings/lib/handleCancelBooking.ts`, lines 460-469).
     - `await apiDeletes;` (awaiting an array) is at base line 616 and is now `handleCancelBooking.ts:617`.
     - The base reschedule loops already discarded the promises from `deleteEvent` and `deleteMeeting` (base `vital/lib/reschedule.ts:125-134`, base `bookings.tsx:553-567`).
   - **New in this diff:** `getCalendar` used to throw synchronously, and now it rejects. The CalDAV-family constructor runs `JSON.parse(symmetricDecrypt(credential.key …))` synchronously (`packages/lib/CalendarService.ts:95`), and `getCalendar` calls it at `packages/app-store/_utils/getCalendar.ts:22`.
     - In base, a bad key threw out of `forEach`. The `try/catch` at `vital/lib/reschedule.ts:124-139` and `wipemycalother/lib/reschedule.ts:124-139` caught it. In `bookings.tsx` it failed the tRPC mutation.
     - Now the error is an unhandled rejection inside a dropped callback. The flow continues and sends reschedule emails (`bookings.tsx:570`).
     - On Node 18 (`.nvmrc` = `v18`) the default `--unhandled-rejections=throw` terminates the process unless a host-level handler exists. I did not find such a handler in this checkout, and the draft's "Key Assumptions" line asserts it without evidence.
   - **Change required:**
     - Rewrite the Executive Summary and Risks so they separate "introduced by b188954" (the sync-throw becoming an unhandled rejection at `vital:128`, `wipemycalother:128` and `bookings.tsx:556`) from "pre-existing" (`handleCancelBooking.ts:458-470` and `:617`).
     - FR-3's test must assert this exact case: a credential whose `CalendarService` constructor throws is logged or surfaced, with no `unhandledRejection` event.

2. **FR-2 and line 617 fix pre-existing defects, and the Operator said "Do not invent scope the diff does not show."** The diff does edit line 461 inside the broken loop, so this sits on the boundary.
   QUESTION FOR ARCHITECT: Are defects that predate this commit, on lines this diff modifies (`handleCancelBooking.ts:458-470`, and the dropped-promise behaviour of the three reschedule loops), required fixes before merge? Or should they be recorded as pre-existing follow-ups, with the gate limited to regressions the diff introduces (objection 1)?

3. **Eager `import()` in `index.ts:3-30` is not a correctness defect, and the repo already uses the same pattern.** `packages/app-store/apps.server.generated.ts:6-8` builds the same map of `import("./x/api")` promises, and `apps/web/pages/api/integrations/[...args].ts:56` consumes it.
   - The commit message ("Async import of the appStore packages") gives no goal such as lazy loading, cold-start time or bundle size, so "defective because eager" is a requirement the draft invented.
   - **Change required:** either move this to Notes, or state the goal with a measurement (for example, which modules are loaded after `import "@calcom/app-store"` without any key being accessed) and a test. Do not ask for thunks without a stated requirement.

4. **NFR-2 cannot be tested as written.**
   - "O(1) batch wait across N credentials" is not a measurable quantity.
   - Every module promise is already started at module load (`index.ts:3-30`), so the sequential `for … await` in `videoClient.ts:24-35` waits on promises that are already in flight. Switching to `Promise.all` would not change latency in a way you could see.
   - **Change required:** delete NFR-2, or name a metric, a harness and a threshold.

5. **FR-4 gives the wrong reason for its `CalendarManager.ts:28` change, and its `handleCancelBooking.ts:452` change is out of scope.**
   - Both call sites existed in base. As a performance "SHOULD", FR-4 is scope the diff does not show.
   - The real issue at `CalendarManager.ts:28-29` is correctness: a promise created for a credential that is not a `"calendar"` variant is never awaited, so if it rejects, the rejection is unhandled. The consumers (`viewer.tsx:367`, `viewer.tsx:442`, `apps/web/pages/api/availability/calendar.ts:83`) await only the items that are returned.
   - **Change required:** restate FR-4 for `CalendarManager.ts` as "no promise is created unless it is awaited", with a test that makes the rejection happen. Drop the `handleCancelBooking.ts:452` part.

6. **The test plan and done-gate are incomplete.**
   - **No typecheck gate:** `getCalendar`'s signature changed, and `getCalendarCredentials()[n].calendar` is now `Promise<Calendar|null>`. The draft has no typecheck or lint gate, and I could not run one (no `node_modules` in this checkout).
   - **No co-located tests:** the proposed tests have no locations. 02 Coding Practices §6 requires them adjacent to the code, for example `packages/app-store/_utils/getCalendar.test.ts`. No existing test covers any changed file: the unit tests I found are `apps/web/test/lib/*`, `packages/lib/*` and `packages/app-store/closecom/test/…`, and none of them references `getCalendar` or `appStore`.
   - **NFR-1 has no measurement:** it says "0 unhandled rejections" but not how that is checked.
   - **Change required:**
     - Add `yarn type-check` and `yarn lint` passing as a merge gate.
     - Give each test's path.
     - Measure NFR-1 with a `process.on("unhandledRejection")` spy that is asserted to have no calls in each test.
     - Mock `appStore` entries as `Promise.resolve({ lib: … })`, so the tests exercise the new async shape.

Notes (not objections):
- The `console.warn(... ${paymentApp} ...)` lines (`deletePayment.ts:18`, `handlePayment.ts:28`, `handleCancelBooking.ts:591`, `bookings.tsx:969`) printed the module or `undefined` in base too. This is pre-existing.
- The documentation claim checks out. `apps/docs/pages/developer/app-store.mdx:43` and `:56` still say to "import your app" into `index.ts`, so a one-line doc update is reasonable under 03 Documentation §6.
- If any app module fails to evaluate, the eager map at `index.ts` now produces a rejected promise that nothing has awaited yet. In base the whole import failed instead. Both end in a crash on Node 18. I did not measure which behaviour is worse.

Not checked:
- I did not run any typecheck, lint or tests, because dependencies are not installed. The typecheck in objection 6 is therefore unverified.
- I did not check how the Next.js/webpack server build treats `import()`, i.e. whether it splits chunks or inlines them.
- I did not check whether a process-level `unhandledRejection` handler exists in the deployment or host runtime, outside this repo.
- I did not check `getVideoAdapters` callers outside `videoClient.ts` beyond the `git grep` results, or individual `VideoApiAdapter` factories for synchronous throws.
- I did not review `handleNewBooking.ts` beyond line 888.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): Are defects that predate this commit, on lines this diff modifies (handleCancelBooking.ts:458-470, and the dropped-promise behaviour of the three reschedule loops), required fixes before merge? Or should they be recorded as pre-existing follow-ups, with the gate limited to regressions the diff introduces (objection 1)?
  RULING: A defect on a line this diff modifies blocks merge when the new text changes when the side effect starts or which try/Promise.all observes its rejection; vital/lib/reschedule.ts, wipemycalother/lib/reschedule.ts, and packages/trpc/server/routers/viewer/bookings.tsx must replace bookingRefsFiltered.forEach(async …) with await Promise.all(bookingRefsFiltered.map(async …)) that returns each deleteEvent/deleteMeeting promise into that Promise.all inside the existing try, and handleCancelBooking.ts:458-470 must replace forEach(async …) with for…of or Promise.all that awaits getCalendar and places every following deleteEvent/updateEvent promise on apiDeletes before the handler’s existing Promise.all(apiDeletes) runs; a pre-existing defect on a modified line whose start timing and error observer are unchanged is recorded as a follow-up and stays outside this merge gate. Compliance: git diff main shows no forEach(async at those four sites, and a test in which deleteEvent rejects reaches the reschedule catch or is present in the apiDeletes array passed to Promise.all. — Outcome-Wrapped Guards and 02 Coding Practices §5: the added await inside forEach moves deleteEvent/deleteMeeting past the enclosing try and past Promise.all, so this edit must wrap that outcome (Root-Cause Closures). Proportionality records an unchanged failure mode as a follow-up so the gate stays on that regression.

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.