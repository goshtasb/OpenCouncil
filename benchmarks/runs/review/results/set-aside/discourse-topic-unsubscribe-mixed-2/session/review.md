## Council review: review-pr

Outcome: **STALLED** after 2 rounds: the seats did not all sign off, so it would not ship as is (quick profile, base `1e6cfc1`).

### What the council found

1. **Confirmed (verified): the HTTP 500 on a missing `TopicUser` row is reachable in normal use. FR-1's test needs a concrete fixture.** (`app/controllers/topics_controller.rb:105-107`)  
   `app/controllers/topics_controller.rb:105-107` calls `find_by` and then reads `tu.notification_level` without checking for nil.
   _Chief Engineer, round 1_

2. **Missing defect (verified): the bypass is worse than the draft says. Unsubscribing can be silently undone by auto-track.** (`topics_controller.rb:110`)  
   The `else` branch can set `muted` through `tu.save!` (`topics_controller.rb:110,113`) and leaves `notifications_reason_id` untouched.
   _Chief Engineer, round 1_

3. **Confirmed (verified) but not a requirement yet: state changes on `GET`, and repeat requests keep downgrading.** (`config/routes.rb:440-441`)  
   The routes are GETs (`config/routes.rb:440-441`). The action lowers the level by one step on every request (`topics_controller.rb:107-111`). A reload or a link scanner takes watching → regular → muted.
   _Chief Engineer, round 1_

4. **Overstated claim (verified): `MessageBuilder` does not currently break any caller in this repository.** (`app/mailers/user_notifications.rb:294`)  
   The only in-app caller that passes `add_unsubscribe_link: true` (`app/mailers/user_notifications.rb:294`) also passes `unsubscribe_url` (`:295`).
   _Chief Engineer, round 1_

5. **Not a requirement yet (verified): a logged-out user who clicks the link ends up on `/` with nothing done.** (`topics_controller.rb:8`)  
   `ensure_logged_in` covers `:unsubscribe` (`topics_controller.rb:8,28`).
   _Chief Engineer, round 1_

### Every round

<details>
<summary>Chief Engineer, round 1: SHIP WITH CHANGES</summary>

```markdown
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 6

I checked the draft against the code in this checkout at `1e6cfc1` by reading it. I did not run any test suite. Most of the Lead's defect claims hold. One of them is overstated, and two defects that change what gets built are missing or framed too weakly.

1. **Confirmed (verified): the HTTP 500 on a missing `TopicUser` row is reachable in normal use. FR-1's test needs a concrete fixture.**
   - `app/controllers/topics_controller.rb:105-107` calls `find_by` and then reads `tu.notification_level` without checking for nil.
   - Every notification email goes through `send_notification_email` (`app/mailers/user_notifications.rb:230`), including `user_mentioned` (`:108`). So every email now carries the link, including mentions of users who have never visited the topic and so have no row.
   - **Change:** in the FR-1 Given/When/Then and Test Plan item 1, add the case "user mentioned in a topic they never visited (no `topic_users` row) clicks the link". The expected result is a `muted` row with `notifications_reason_id = user_changed`.

2. **Missing defect (verified): the bypass is worse than the draft says. Unsubscribing can be silently undone by auto-track.**
   - The `else` branch can set `muted` through `tu.save!` (`topics_controller.rb:110,113`) and leaves `notifications_reason_id` untouched.
   - `TopicUser.update_last_read` (`app/models/topic_user.rb:158-164`) sets `notification_level = :tracking` whenever `notifications_reason_id is null` and the time-viewed threshold is crossed. It never checks the current level.
   - So a muted user who reads the topic again gets moved back to tracking.
   - `TopicUser.change` (`topic_user.rb:87-90`) is what sets `notifications_reason_id ||= user_changed`.
   - **Change:** keep FR-1's mandate to use `TopicUser.change`. Add this test: unsubscribe from `regular` with `notifications_reason_id: nil`, call `TopicUser.update_last_read` past the threshold, and assert the level is still `muted`.

3. **Confirmed (verified) but not a requirement yet: state changes on `GET`, and repeat requests keep downgrading.**
   - The routes are GETs (`config/routes.rb:440-441`). The action lowers the level by one step on every request (`topics_controller.rb:107-111`). A reload or a link scanner takes watching → regular → muted.
   - The Ember route does not hit the endpoint a second time: `routes/topic-unsubscribe.js.es6:6` loads `/t/:id.json` through `PostStream.loadTopicView`. So the risk comes only from repeat server GETs.
   - The draft names this only under Risks and §Standards ("vulnerable"). No FR covers it and no test pins it.
   - **Change:** add an FR, choosing one of:
     - (a) the GET only renders, and the change happens through the existing notification-level PUT from the dropdown; or
     - (b) the GET sets one fixed target level (for example always `muted`, or always `regular`/`muted` computed from a level captured when the email was sent), so repeating it changes nothing.
   - Then add a test: "two consecutive GETs leave the same level as one GET".

4. **Overstated claim (verified): `MessageBuilder` does not currently break any caller in this repository.**
   - The only in-app caller that passes `add_unsubscribe_link: true` (`app/mailers/user_notifications.rb:294`) also passes `unsubscribe_url` (`:295`).
   - `RejectionMailer` blocks `add_unsubscribe_link` outright (`app/mailers/rejection_mailer.rb:9`).
   - The one spec using it was updated (`spec/components/email/message_builder_spec.rb:171-172`).
   - The exception would happen only for out-of-tree callers such as plugins. I could not verify any of those from here.
   - **Change:** reword the Executive Summary item (4) and the Problem Statement bullet as "fragile contract: raises for any caller omitting `unsubscribe_url`". Keep FR-3 as hardening. Do not present it as an observed regression.

5. **Not a requirement yet (verified): a logged-out user who clicks the link ends up on `/` with nothing done.**
   - `ensure_logged_in` covers `:unsubscribe` (`topics_controller.rb:8,28`).
   - For an HTML GET, the `NotLoggedIn` rescue runs `redirect_to path("/")` (`app/controllers/application_controller.rb:100-104`). The destination is not kept, and no message is shown.
   - Clicking from an email client while logged out is the main path for this feature, yet the draft lists it only as a Risk.
   - **Change:** add an FR and a test. For example: a logged-out GET redirects to login and comes back to the unsubscribe URL afterwards. Or the PRD explicitly accepts the current behaviour as a known limitation with its own acceptance criterion. Either way, it has to be testable, not left as a "mitigation".

6. **Untestable NFR (Performance): "p95 ≤ 150 ms and ≤ 1 write query via `TopicUser.change`".**
   - The draft names no way to measure the p95: no benchmark, no metric, no environment.
   - The "≤ 1 write" figure is wrong for the path FR-1 requires. When no row exists, `TopicUser.change` runs an `UPDATE` (`topic_user.rb:95`) and then a `TopicUser.create` (`:106`). That is two writes, plus a `MessageBus.publish` (`:113`).
   - **Change:** drop the latency figure, or name the harness that measures it. Restate the write bound as "one `TopicUser.change` call", checked in the controller spec.

**Notes (not objections):**
- The Security NFR is already met by the existing code: `TopicView.new` runs `check_and_raise_exceptions` → `guardian.ensure_can_see!` (`lib/topic_view.rb:35,404-412`) before the slug redirect at `topics_controller.rb:101-102`. It should still have a test (a 403/404 case already exists in the Test Plan).
- Only 1 server locale file contains `%{unsubscribe_url}`. All other locales (for example `config/locales/server.da.yml:716`) will show only the preferences link until they are translated. That is not a crash.
- Rollback: reverting the commit leaves links in already-sent emails pointing to a route that no longer exists, and does not restore levels already changed by GETs. The PRD should say so.
- `render :show` (`topics_controller.rb:500`) changes nothing for `show`, which renders its default template already, and it is required for `unsubscribe`. Ember resolves `topicUnsubscribe` to `templates/topic/unsubscribe.hbs` via the underscore → slash rule (`app/assets/javascripts/discourse/ember/resolver.js.es6:158`).
- I found no spec in `spec/controllers/topics_controller_spec.rb` or `spec/models/topic_spec.rb` that mentions `unsubscribe`, which supports the Lead's zero-tests claim.

**Not checked:**
- I did not run `rspec`, the JS/QUnit tests, rubocop or eslint. The session was read-only and I did not set up bundle or the database, so I cannot confirm the suite is green.
- I did not trace the `topic-notifications-button` change flow, or how `notificationReasonText` updates after a dropdown change (FR-4).
- I did not check plugins or other out-of-tree `MessageBuilder` callers.
- I did not check Ember route-recognizer precedence between `topic.fromParamsNear` (`/:nearPost`) and `topicUnsubscribe` beyond reading the route map.
- I did not check the CSS rendering.
```

</details>

<details>
<summary>Lead PM: what changed in v2</summary>

```markdown
# Response to Objections

1. **Objection 1 & RULING 1 (MEASURE — `TopicUser` row existence on mention emails vs. separate nil-row fixture)**:
   - **Measurement**: `bundle exec rspec` is unavailable in this read-only worktree (`bundler: command not found: rspec`, exit code `127`). Tracing the exact execution path in `UserNotifications#user_mentioned` (`app/mailers/user_notifications.rb:108-113`) $\rightarrow$ `notification_email` (`:191-228`) $\rightarrow$ `send_notification_email` (`:230-315`) proves that line `312` unconditionally calls `TopicUser.change(user.id, post.topic_id, last_emailed_post_number: post.post_number)` before `build_email` (`:314`). Inside `TopicUser.change` (`app/models/topic_user.rb:77-110`), when no `topic_users` row exists (`rows == 0` at `:95-97`), line `106` executes `TopicUser.create(attrs.merge!(user_id: user_id, topic_id: topic_id, first_visited_at: now, last_visited_at: now))`, which **inserts** a `TopicUser` row with `notification_level: 1` (`:regular`, per `db/migrate/20130115021937_correct_default_on_notification_level.rb:3`, or `:tracking` if `auto_track_after == 0` at `:102-104`) and `notifications_reason_id: nil` (also confirmed by `ensure_topic_user` in `spec/models/topic_user_spec.rb:23-25, 51-54`).
   - **Resolution**: Per RULING 1, because `TopicUser.change(..., last_emailed_post_number:)` in `UserNotifications#send_notification_email` (`app/mailers/user_notifications.rb:312`) inserts a row, FR-1 and Test Plan item 1 keep the separate no-row (`tu == nil`) fixture (reachable via direct URL visit, forwarded link, or `RecordNotUnique` race at `app/models/topic_user.rb:116`) and leave the mention path off the `nil` fixture.

2. **Objection 2 & RULING 2 (STANDS — Auto-track silently undoes mute when `TopicUser.change` is bypassed)**:
   - **Adopted**: FR-1 and FR-2 mandate persisting the notification level change through `TopicUser.change` (`app/models/topic_user.rb:77-115`) so `notifications_reason_id` is set to `TopicUser.notification_reasons[:user_changed]` (`:89`). Test Plan item 1 adds the explicit test case unsubscribing a user at `regular` with `notifications_reason_id: nil`, invoking `TopicUser.update_last_read` (`app/models/topic_user.rb:135-164`) past `SiteSetting.auto_track_topics_after`, and asserting `notification_level` remains `muted`.

3. **Objection 3 & RULING 3 (STANDS — Non-mutating `GET` and idempotent non-GET notification update)**:
   - **Adopted**: Added FR-1 requiring `GET /t/:slug/:topic_id/unsubscribe` and `GET /t/:topic_id/unsubscribe` (`config/routes.rb:440-441`, `app/controllers/topics_controller.rb:98-116`) to leave `TopicUser` state unchanged on `GET`, and FR-2 requiring the notification level to be updated once via `TopicUser.change` on the existing non-GET endpoint (`POST /t/:topic_id/notifications` $\rightarrow$ `TopicsController#set_notifications` at `config/routes.rb:473`, `app/controllers/topics_controller.rb:330-334`, called via `topic.details.updateNotifications` at `app/assets/javascripts/discourse/models/topic-details.js.es6:61-68`) with `topic.unsubscribe.stop_notifications` copy (`config/locales/client.en.yml:985`) matching that outcome. Added acceptance tests asserting one `GET` leaves the stored level unchanged and two consecutive mutating requests leave the same level as one.

4. **Objection 4 & RULING 4 (MEASURE — `add_unsubscribe_link` callers in repository)**:
   - **Measurement**: Running `rg -n "add_unsubscribe_link" -g '!vendor/**' -g '!node_modules/**'` returned:
     - `lib/email/message_builder.rb:61, 88, 106, 107` (option checks)
     - `app/mailers/user_notifications.rb:294` (`add_unsubscribe_link: true`, paired with `unsubscribe_url: post.topic.unsubscribe_url` at `:295`)
     - `app/mailers/rejection_mailer.rb:9` (disallows `:add_unsubscribe_link`)
     - `spec/mailers/user_notifications_spec.rb:267` (`has_key(:add_unsubscribe_link)`)
     - `spec/components/email/message_builder_spec.rb:156, 167, 171` (passes `unsubscribe_url: "/t/1234/unsubscribe"` at `:172`)
   - **Resolution**: Per RULING 4, since every in-repo caller setting `add_unsubscribe_link: true` also passes `unsubscribe_url`, Executive Summary item (4) and the Problem Statement bullet are reworded as a **fragile contract** rather than an active in-repo regression, and FR-4 is retained as hardening.

5. **Objection 5 & RULING 5 (STANDS — Logged-out email click redirect to login and return to unsubscribe URL)**:
   - **Adopted**: Added FR-5 and a request spec in Test Plan item 1 requiring an unauthenticated HTML `GET` to `/t/:slug/:topic_id/unsubscribe` or `/t/:topic_id/unsubscribe` to store `cookies[:destination_url] = request.original_url` and redirect to `/login` (or `/session/sso` when `SiteSetting.enable_sso?` is enabled) instead of `path("/")` (`app/controllers/application_controller.rb:97-105, 416-430`), and return to the same unsubscribe URL after login (`app/assets/javascripts/discourse/controllers/login.js.es6:80-88`, `app/controllers/static_controller.rb:59-77`).

6. **Objection 6 & RULING 6 (STANDS — Replace unmeasured p95 latency and SQL write count with `TopicUser.change` call bound)**:
   - **Adopted**: Dropped the unmeasured `p95 ≤ 150 ms` and `≤ 1 write query` claims from Non-Functional Requirements (Performance) and restated the bound as `0` `TopicUser.change` calls on `GET /t/:slug/:topic_id/unsubscribe` and `1` `TopicUser.change` call per non-GET notification update (`POST /t/:topic_id/notifications`), verified via controller spec expectation. Also incorporated the Chief Engineer's rollback and locale notes.
```

</details>

<details>
<summary>Chief Engineer, round 2: SHIP WITH CHANGES</summary>

```markdown
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

The Round 1 rulings are adopted correctly. I checked each one against the code. FR-1 and FR-3 hold. FR-4 holds too: the locale files I checked still use only `%{user_preferences_url}` (`server.da.yml:716`, `server.cs.yml:769`). FR-6 holds. Two requirements would still produce the wrong build.

1. **FR-2 doesn't say what triggers the write or how the client picks the target level, so the reload double-downgrade comes back through POST.**
   - **What the code does now:** `POST /t/:topic_id/notifications` (`config/routes.rb:473`) runs `TopicsController#set_notifications` (`app/controllers/topics_controller.rb:330-334`). It stores whatever `notification_level` the request sends.
   - **What's missing:** The downgrade rule (higher than `regular` goes to `regular`, otherwise `muted`) now has to live in the Ember route or controller. FR-2 doesn't say whether the page POSTs automatically when the route loads or only when the user clicks.
   - **Why that matters:** Say the page POSTs on load and works out the target from the level it just fetched. Visit 1 moves `watching` to `regular`. A reload then moves `regular` to `muted`. That is the defect Ruling 3 was meant to close.
   - **Why the planned test misses it:** Test Plan 1 sends the same fixed level twice. That passes whatever the client does. Test Plan 3 only checks that `topic-unsubscribe` "triggers `updateNotifications`".
   - **Required change:**
     - FR-2 must say the client sends at most one POST, and only on an explicit user action.
     - The target level must be computed from the level shown when the page loaded.
     - Add an Ember acceptance test. Visiting the route twice must send 0 POSTs to `/t/:id/notifications`. One click must send exactly 1, with the level that FR-2/FR-3 expect for `watching`, `tracking`, `regular` and PM.
   - If the Lead instead wants the page to apply the change on load, the target must not depend on the current level (always `muted`). That changes the copy at `config/locales/client.en.yml:985`, so the PRD has to say so explicitly.

2. **FR-5 changes login behaviour for the whole site, and the cookie it relies on gets overwritten.**
   - **Cookie overwrite:** `redirect_to_login_if_required` is a global `before_filter` (`app/controllers/application_controller.rb:43`). It sets `cookies[:destination_url] = request.original_url` for every anonymous request, JSON included (`:420`). Only `StaticController` (`static_controller.rb:3`) and `SessionController` (`session_controller.rb:6`) skip it.
   - **Global client change:** FR-5 asks `login.js.es6:84-88` to redirect to `destinationUrl` whatever `login_required` is set to. Today the cookie is only used when login is required (`:84`). With FR-5, any anonymous visitor who logs in from the modal anywhere on the site would land on the last URL they requested. That could be an XHR like `/t/123.json`.
   - **Global server change:** FR-5 also points at the global `rescue_from Discourse::NotLoggedIn` (`:97-105`). Changing it would affect every `ensure_logged_in` action, not only unsubscribe.
   - **Required change:** Keep FR-5 to the unsubscribe action only.
     - Leave `:unsubscribe` out of `ensure_logged_in` (`topics_controller.rb:27`).
     - Inside `#unsubscribe`, for an anonymous HTML GET: set the return path and redirect to `/login` (or `/session/sso`).
     - Restore it after login in a way that a later anonymous request can't overwrite. Either set the cookie only for non-XHR HTML GETs, or use a dedicated parameter or cookie.
   - **Required tests:**
     - The FR-5 request spec must make an anonymous `GET /latest.json` between the redirect and the login. It must assert the return path still points at the unsubscribe URL.
     - A spec must show that an `ensure_logged_in` action other than unsubscribe still redirects to `/`.
     - A QUnit test must show that logging in from the modal, without a pending unsubscribe, still redirects to `window.location.href`.

Notes (these don't change what gets built):
- `set_notifications` (`topics_controller.rb:331`) calls `Topic.find` without a Guardian check. Any logged-in user can set the level on any topic ID. This predates the diff. It matters because FR-2 now routes the unsubscribe write through it. The PRD's Security section only claims Guardian protection for the GET. It should either add `guardian.ensure_can_see!(topic)` or record that gap as accepted.
- `updateNotifications` sets `notifications_reason_id` to `null` on the client (`topic-details.js.es6:64`). The server sets `user_changed` (`topic_user.rb:89`), so the auto-track protection from Ruling 2 only holds server-side. The FR-2 spec should assert the persisted row, not the client model.

Not checked:
- I did not run `rspec`, QUnit, `rubocop` or ESLint. The Lead reports bundler/rspec is missing in this worktree (exit 127), and I did not try again. No claim above rests on a test run.
- I did not check which anonymous XHRs the Ember app sends on `/login`. The overwrite risk in objection 2 comes from the filter scope at `:43`/`:420`, not from an observed request.
- I did not review the SSO return path (`session_controller.rb` sso/sso_login), the mobile templates, or the non-English client locales.
```

</details>

<details>
<summary>Stalled: last draft and open objections</summary>

````markdown
# Council stalled: partial result for session 20261115023605-review-pr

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
Files changed (18): app/assets/javascripts/discourse/components/dropdown-button.js.es6, app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6, app/assets/javascripts/discourse/routes/app-route-map.js.es6, app/assets/javascripts/discourse/routes/topic-from-params.js.es6, app/assets/javascripts/discourse/routes/topic-unsubscribe.js.es6, app/assets/javascripts/discourse/templates/topic/unsubscribe.hbs, app/assets/javascripts/discourse/views/topic-unsubscribe.js.es6, app/assets/stylesheets/common/base/topic.scss, app/controllers/topics_controller.rb, app/mailers/user_notifications.rb, app/models/topic.rb, app/models/topic_user.rb, app/views/email/notification.html.erb, config/locales/client.en.yml, config/locales/server.en.yml, config/routes.rb, lib/email/message_builder.rb, spec/components/email/message_builder_spec.rb

```diff
diff --git a/app/assets/javascripts/discourse/components/dropdown-button.js.es6 b/app/assets/javascripts/discourse/components/dropdown-button.js.es6
index 3747452..99d211b 100644
--- a/app/assets/javascripts/discourse/components/dropdown-button.js.es6
+++ b/app/assets/javascripts/discourse/components/dropdown-button.js.es6
@@ -24,8 +24,11 @@ export default Ember.Component.extend(StringBuffer, {
   }.on('willDestroyElement'),
 
   renderString(buffer) {
+    const title = this.get('title');
+    if (title) {
+      buffer.push("<h4 class='title'>" + title + "</h4>");
+    }
 
-    buffer.push("<h4 class='title'>" + this.get('title') + "</h4>");
     buffer.push("<button class='btn standard dropdown-toggle' data-toggle='dropdown'>");
     buffer.push(this.get('text'));
     buffer.push("</button>");
diff --git a/app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6 b/app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6
new file mode 100644
index 0000000..c486b94
--- /dev/null
+++ b/app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6
@@ -0,0 +1,9 @@
+import ObjectController from "discourse/controllers/object";
+
+export default ObjectController.extend({
+
+  stopNotificiationsText: function() {
+    return I18n.t("topic.unsubscribe.stop_notifications", { title: this.get("model.fancyTitle") });
+  }.property("model.fancyTitle"),
+
+})
diff --git a/app/assets/javascripts/discourse/routes/app-route-map.js.es6 b/app/assets/javascripts/discourse/routes/app-route-map.js.es6
index 779822e..152aaba 100644
--- a/app/assets/javascripts/discourse/routes/app-route-map.js.es6
+++ b/app/assets/javascripts/discourse/routes/app-route-map.js.es6
@@ -10,6 +10,7 @@ export default function() {
     this.route('fromParamsNear', { path: '/:nearPost' });
   });
   this.resource('topicBySlug', { path: '/t/:slug' });
+  this.route('topicUnsubscribe', { path: '/t/:slug/:id/unsubscribe' });
 
   this.resource('discovery', { path: '/' }, function() {
     // top
diff --git a/app/assets/javascripts/discourse/routes/topic-from-params.js.es6 b/app/assets/javascripts/discourse/routes/topic-from-params.js.es6
index bfb8468..6de3d07 100644
--- a/app/assets/javascripts/discourse/routes/topic-from-params.js.es6
+++ b/app/assets/javascripts/discourse/routes/topic-from-params.js.es6
@@ -2,32 +2,32 @@
 export default Discourse.Route.extend({
 
   // Avoid default model hook
-  model: function(p) { return p; },
+  model(params) { return params; },
 
-  setupController: function(controller, params) {
+  setupController(controller, params) {
     params = params || {};
     params.track_visit = true;
-    var topic = this.modelFor('topic'),
-        postStream = topic.get('postStream');
 
-    var topicController = this.controllerFor('topic'),
-        topicProgressController = this.controllerFor('topic-progress'),
-        composerController = this.controllerFor('composer');
+    const self = this,
+          topic = this.modelFor('topic'),
+          postStream = topic.get('postStream'),
+          topicController = this.controllerFor('topic'),
+          topicProgressController = this.controllerFor('topic-progress'),
+          composerController = this.controllerFor('composer');
 
     // I sincerely hope no topic gets this many posts
     if (params.nearPost === "last") { params.nearPost = 999999999; }
 
-    var self = this;
     params.forceLoad = true;
-    postStream.refresh(params).then(function () {
 
+    postStream.refresh(params).then(function () {
       // TODO we are seeing errors where closest post is null and this is exploding
       // we need better handling and logging for this condition.
 
       // The post we requested might not exist. Let's find the closest post
-      var closestPost = postStream.closestPostForPostNumber(params.nearPost || 1),
-          closest = closestPost.get('post_number'),
-          progress = postStream.progressIndexOfPost(closestPost);
+      const closestPost = postStream.closestPostForPostNumber(params.nearPost || 1),
+            closest = closestPost.get('post_number'),
+            progress = postStream.progressIndexOfPost(closestPost);
 
       topicController.setProperties({
         'model.currentPost': closest,
@@ -43,6 +43,7 @@ export default Discourse.Route.extend({
       Ember.run.scheduleOnce('afterRender', function() {
         self.appEvents.trigger('post:highlight', closest);
       });
+
       Discourse.URL.jumpToPost(closest);
 
       if (topic.present('draft')) {
diff --git a/app/assets/javascripts/discourse/routes/topic-unsubscribe.js.es6 b/app/assets/javascripts/discourse/routes/topic-unsubscribe.js.es6
new file mode 100644
index 0000000..10e77c4
--- /dev/null
+++ b/app/assets/javascripts/discourse/routes/topic-unsubscribe.js.es6
@@ -0,0 +1,23 @@
+import PostStream from "discourse/models/post-stream";
+
+export default Discourse.Route.extend({
+  model(params) {
+    const topic = this.store.createRecord("topic", { id: params.id });
+    return PostStream.loadTopicView(params.id).then(json => {
+      topic.updateFromJson(json);
+      return topic;
+    });
+  },
+
+  afterModel(topic) {
+    // hide the notification reason text
+    topic.set("details.notificationReasonText", null);
+  },
+
+  actions: {
+    didTransition() {
+      this.controllerFor("application").set("showFooter", true);
+      return true;
+    }
+  }
+});
diff --git a/app/assets/javascripts/discourse/templates/topic/unsubscribe.hbs b/app/assets/javascripts/discourse/templates/topic/unsubscribe.hbs
new file mode 100644
index 0000000..d153867
--- /dev/null
+++ b/app/assets/javascripts/discourse/templates/topic/unsubscribe.hbs
@@ -0,0 +1,8 @@
+<div class="container">
+  <p>
+    {{{stopNotificiationsText}}}
+  </p>
+  <p>
+    {{i18n "topic.unsubscribe.change_notification_state"}} {{topic-notifications-button topic=model}}
+  </p>
+</div>
diff --git a/app/assets/javascripts/discourse/views/topic-unsubscribe.js.es6 b/app/assets/javascripts/discourse/views/topic-unsubscribe.js.es6
new file mode 100644
index 0000000..a846972
--- /dev/null
+++ b/app/assets/javascripts/discourse/views/topic-unsubscribe.js.es6
@@ -0,0 +1,3 @@
+export default Discourse.View.extend({
+  classNames: ["topic-unsubscribe"]
+});
diff --git a/app/assets/stylesheets/common/base/topic.scss b/app/assets/stylesheets/common/base/topic.scss
index 1870111..873278a 100644
--- a/app/assets/stylesheets/common/base/topic.scss
+++ b/app/assets/stylesheets/common/base/topic.scss
@@ -63,3 +63,15 @@
   // Top of bullet aligns with top of line - adjust line height to vertically align bullet.
   line-height: 0.8;
 }
+
+.topic-unsubscribe {
+  .notification-options {
+    display: inline-block;
+    .dropdown-toggle {
+      float: none;
+    }
+    .dropdown-menu {
+      bottom: initial;
+    }
+  }
+}
diff --git a/app/controllers/topics_controller.rb b/app/controllers/topics_controller.rb
index 88e30c3..01d960e 100644
--- a/app/controllers/topics_controller.rb
+++ b/app/controllers/topics_controller.rb
@@ -24,11 +24,12 @@ class TopicsController < ApplicationController
                                           :bulk,
                                           :reset_new,
                                           :change_post_owners,
-                                          :bookmark]
+                                          :bookmark,
+                                          :unsubscribe]
 
   before_filter :consider_user_for_promotion, only: :show
 
-  skip_before_filter :check_xhr, only: [:show, :feed]
+  skip_before_filter :check_xhr, only: [:show, :unsubscribe, :feed]
 
   def id_for_slug
     topic = Topic.find_by(slug: params[:slug].downcase)
@@ -94,6 +95,26 @@ class TopicsController < ApplicationController
     raise ex
   end
 
+  def unsubscribe
+    @topic_view = TopicView.new(params[:topic_id], current_user)
+
+    if slugs_do_not_match || (!request.format.json? && params[:slug].blank?)
+      return redirect_to @topic_view.topic.unsubscribe_url, status: 301
+    end
+
+    tu = TopicUser.find_by(user_id: current_user.id, topic_id: params[:topic_id])
+
+    if tu.notification_level > TopicUser.notification_levels[:regular]
+      tu.notification_level = TopicUser.notification_levels[:regular]
+    else
+      tu.notification_level = TopicUser.notification_levels[:muted]
+    end
+
+    tu.save!
+
+    perform_show_response
+  end
+
   def wordpress
     params.require(:best)
     params.require(:topic_id)
@@ -476,6 +497,7 @@ class TopicsController < ApplicationController
       format.html do
         @description_meta = @topic_view.topic.excerpt
         store_preloaded("topic_#{@topic_view.topic.id}", MultiJson.dump(topic_view_serializer))
+        render :show
       end
 
       format.json do
diff --git a/app/mailers/user_notifications.rb b/app/mailers/user_notifications.rb
index da27294..438e63f 100644
--- a/app/mailers/user_notifications.rb
+++ b/app/mailers/user_notifications.rb
@@ -292,6 +292,7 @@ class UserNotifications < ActionMailer::Base
       context: context,
       username: username,
       add_unsubscribe_link: true,
+      unsubscribe_url: post.topic.unsubscribe_url,
       allow_reply_by_email: allow_reply_by_email,
       use_site_subject: use_site_subject,
       add_re_to_subject: add_re_to_subject,
@@ -306,9 +307,7 @@ class UserNotifications < ActionMailer::Base
     }
 
     # If we have a display name, change the from address
-    if from_alias.present?
-      email_opts[:from_alias] = from_alias
-    end
+    email_opts[:from_alias] = from_alias if from_alias.present?
 
     TopicUser.change(user.id, post.topic_id, last_emailed_post_number: post.post_number)
 
diff --git a/app/models/topic.rb b/app/models/topic.rb
index 60ad4cc..30bd8fc 100644
--- a/app/models/topic.rb
+++ b/app/models/topic.rb
@@ -716,6 +716,10 @@ class Topic < ActiveRecord::Base
     url
   end
 
+  def unsubscribe_url
+    "#{url}/unsubscribe"
+  end
+
   def clear_pin_for(user)
     return unless user.present?
     TopicUser.change(user.id, id, cleared_pinned_at: Time.now)
diff --git a/app/models/topic_user.rb b/app/models/topic_user.rb
index 9876d0d..b900c9b 100644
--- a/app/models/topic_user.rb
+++ b/app/models/topic_user.rb
@@ -7,8 +7,9 @@ class TopicUser < ActiveRecord::Base
 
   scope :tracking, lambda { |topic_id|
     where(topic_id: topic_id)
-        .where("COALESCE(topic_users.notification_level, :regular) >= :tracking",
-                regular: TopicUser.notification_levels[:regular], tracking: TopicUser.notification_levels[:tracking])
+   .where("COALESCE(topic_users.notification_level, :regular) >= :tracking",
+     regular: TopicUser.notification_levels[:regular],
+     tracking: TopicUser.notification_levels[:tracking])
   }
 
   # Class methods
@@ -58,13 +59,9 @@ class TopicUser < ActiveRecord::Base
 
     def create_lookup(topic_users)
       topic_users = topic_users.to_a
-
       result = {}
       return result if topic_users.blank?
-
-      topic_users.each do |ftu|
-        result[ftu.topic_id] = ftu
-      end
+      topic_users.each { |ftu| result[ftu.topic_id] = ftu }
       result
     end
 
@@ -113,11 +110,9 @@ class TopicUser < ActiveRecord::Base
       end
 
       if attrs[:notification_level]
-        MessageBus.publish("/topic/#{topic_id}",
-                         {notification_level_change: attrs[:notification_level]}, user_ids: [user_id])
+        MessageBus.publish("/topic/#{topic_id}", { notification_level_change: attrs[:notification_level] }, user_ids: [user_id])
       end
 
-
     rescue ActiveRecord::RecordNotUnique
       # In case of a race condition to insert, do nothing
     end
@@ -127,7 +122,7 @@ class TopicUser < ActiveRecord::Base
       user_id = user.is_a?(User) ? user.id : topic
 
       now = DateTime.now
-      rows = TopicUser.where({topic_id: topic_id, user_id: user_id}).update_all({last_visited_at: now})
+      rows = TopicUser.where(topic_id: topic_id, user_id: user_id).update_all(last_visited_at: now)
       if rows == 0
         TopicUser.create(topic_id: topic_id, user_id: user_id, last_visited_at: now, first_visited_at: now)
       else
@@ -196,7 +191,7 @@ class TopicUser < ActiveRecord::Base
         end
 
         if before != after
-          MessageBus.publish("/topic/#{topic_id}", {notification_level_change: after}, user_ids: [user.id])
+          MessageBus.publish("/topic/#{topic_id}", { notification_level_change: after }, user_ids: [user.id])
         end
       end
 
@@ -220,7 +215,7 @@ class TopicUser < ActiveRecord::Base
                                    WHERE ftu.user_id = :user_id and ftu.topic_id = :topic_id)",
                   args)
 
-        MessageBus.publish("/topic/#{topic_id}", {notification_level_change: args[:new_status]}, user_ids: [user.id])
+        MessageBus.publish("/topic/#{topic_id}", { notification_level_change: args[:new_status] }, user_ids: [user.id])
       end
     end
 
diff --git a/app/views/email/notification.html.erb b/app/views/email/notification.html.erb
index c2292f6..bf5e286 100644
--- a/app/views/email/notification.html.erb
+++ b/app/views/email/notification.html.erb
@@ -1,31 +1,29 @@
 <div id='main' class=<%= classes %>>
 
-<%= render :partial => 'email/post', :locals => {:post => post} %>
+  <%= render partial: 'email/post', locals: { post: post } %>
 
-<% if context_posts.present? %>
-  <div class='footer'>
-    %{respond_instructions}
-  </div>
-  <hr>
-  <h4 class='.previous-discussion'><%= t "user_notifications.previous_discussion" %></h4>
+  <% if context_posts.present? %>
+    <div class='footer'>%{respond_instructions}</div>
+
+    <hr>
 
-  <% context_posts.each do |p| %>
-  <%= render :partial => 'email/post', :locals => {:post => p} %>
+    <h4 class='.previous-discussion'><%= t "user_notifications.previous_discussion" %></h4>
+
+    <% context_posts.each do |p| %>
+      <%= render partial: 'email/post', locals: { post: p } %>
+    <% end %>
   <% end %>
-<% end %>
 
-<hr>
+  <hr>
+
+  <div class='footer'>%{respond_instructions}</div>
+  <div class='footer'>%{unsubscribe_link}</div>
 
-<div class='footer'>
-%{respond_instructions}
-</div>
-<div class='footer'>
-%{unsubscribe_link}
-</div>
 </div>
+
 <div itemscope itemtype="http://schema.org/EmailMessage" style="display:none">
-    <div itemprop="action" itemscope itemtype="http://schema.org/ViewAction">
-        <link itemprop="url" href="<%= Discourse.base_url %><%= post.url  %>" />
-        <meta itemprop="name" content="<%= t 'read_full_topic' %>"/>
-    </div>
+  <div itemprop="action" itemscope itemtype="http://schema.org/ViewAction">
+    <link itemprop="url" href="<%= Discourse.base_url %><%= post.url  %>" />
+    <meta itemprop="name" content="<%= t 'read_full_topic' %>"/>
+  </div>
 </div>
diff --git a/config/locales/client.en.yml b/config/locales/client.en.yml
index c83886f..95a37b5 100644
--- a/config/locales/client.en.yml
+++ b/config/locales/client.en.yml
@@ -981,6 +981,9 @@ en:
         search: "There are no more search results."
 
     topic:
+      unsubscribe:
+        stop_notifications: "You will stop receiving notifications for <strong>{{title}}</strong>."
+        change_notification_state: "You can change your notification state"
       filter_to: "{{post_count}} posts in topic"
       create: 'New Topic'
       create_long: 'Create a new Topic'
@@ -1014,7 +1017,6 @@ en:
       new_posts:
         one: "there is 1 new post in this topic since you last read it"
         other: "there are {{count}} new posts in this topic since you last read it"
-
       likes:
         one: "there is 1 like in this topic"
         other: "there are {{count}} likes in this topic"
diff --git a/config/locales/server.en.yml b/config/locales/server.en.yml
index 7d10fb4..b919935 100644
--- a/config/locales/server.en.yml
+++ b/config/locales/server.en.yml
@@ -1849,7 +1849,10 @@ en:
       subject_template: "Downloading remote images disabled"
       text_body_template: "The `download_remote_images_to_local` setting was disabled because the disk space limit at `download_remote_images_threshold` was reached."
 
-  unsubscribe_link: "To unsubscribe from these emails, visit your [user preferences](%{user_preferences_url})."
+  unsubscribe_link: |
+    To unsubscribe from these emails, visit your [user preferences](%{user_preferences_url}).
+
+    To stop receiving notifications about this particular topic, [click here](%{unsubscribe_url}).
 
   subject_re: "Re: "
   subject_pm: "[PM] "
diff --git a/config/routes.rb b/config/routes.rb
index 1998644..d4f87ce 100644
--- a/config/routes.rb
+++ b/config/routes.rb
@@ -434,10 +434,12 @@ Discourse::Application.routes.draw do
   # Topic routes
   get "t/id_for/:slug" => "topics#id_for_slug"
   get "t/:slug/:topic_id/wordpress" => "topics#wordpress", constraints: {topic_id: /\d+/}
-  get "t/:slug/:topic_id/moderator-liked" => "topics#moderator_liked", constraints: {topic_id: /\d+/}
   get "t/:topic_id/wordpress" => "topics#wordpress", constraints: {topic_id: /\d+/}
-  get "t/:slug/:topic_id/summary" => "topics#show", defaults: {summary: true}, constraints: {topic_id: /\d+/, post_number: /\d+/}
-  get "t/:topic_id/summary" => "topics#show", constraints: {topic_id: /\d+/, post_number: /\d+/}
+  get "t/:slug/:topic_id/moderator-liked" => "topics#moderator_liked", constraints: {topic_id: /\d+/}
+  get "t/:slug/:topic_id/summary" => "topics#show", defaults: {summary: true}, constraints: {topic_id: /\d+/}
+  get "t/:slug/:topic_id/unsubscribe" => "topics#unsubscribe", constraints: {topic_id: /\d+/}
+  get "t/:topic_id/unsubscribe" => "topics#unsubscribe", constraints: {topic_id: /\d+/}
+  get "t/:topic_id/summary" => "topics#show", constraints: {topic_id: /\d+/}
   put "t/:slug/:topic_id" => "topics#update", constraints: {topic_id: /\d+/}
   put "t/:slug/:topic_id/star" => "topics#star", constraints: {topic_id: /\d+/}
   put "t/:topic_id/star" => "topics#star", constraints: {topic_id: /\d+/}
diff --git a/lib/email/message_builder.rb b/lib/email/message_builder.rb
index 5e1428d..bacc5f1 100644
--- a/lib/email/message_builder.rb
+++ b/lib/email/message_builder.rb
@@ -21,20 +21,21 @@ module Email
       @to = to
       @opts = opts || {}
 
-      @template_args = {site_name: SiteSetting.email_prefix.presence || SiteSetting.title,
-                        base_url: Discourse.base_url,
-                        user_preferences_url: "#{Discourse.base_url}/my/preferences" }.merge!(@opts)
+      @template_args = {
+        site_name: SiteSetting.email_prefix.presence || SiteSetting.title,
+        base_url: Discourse.base_url,
+        user_preferences_url: "#{Discourse.base_url}/my/preferences",
+      }.merge!(@opts)
 
       if @template_args[:url].present?
         if @opts[:include_respond_instructions] == false
           @template_args[:respond_instructions] = ''
         else
-          @template_args[:respond_instructions] =
-            if allow_reply_by_email?
-              I18n.t('user_notifications.reply_by_email', @template_args)
-            else
-              I18n.t('user_notifications.visit_link_to_respond', @template_args)
-            end
+          @template_args[:respond_instructions] = if allow_reply_by_email?
+            I18n.t('user_notifications.reply_by_email', @template_args)
+          else
+            I18n.t('user_notifications.visit_link_to_respond', @template_args)
+          end
         end
       end
     end
@@ -56,15 +57,15 @@ module Email
 
     def html_part
       return unless html_override = @opts[:html_override]
-      if @opts[:add_unsubscribe_link]
 
+      if @opts[:add_unsubscribe_link]
         if response_instructions = @template_args[:respond_instructions]
           respond_instructions = PrettyText.cook(response_instructions).html_safe
           html_override.gsub!("%{respond_instructions}", respond_instructions)
         end
 
         unsubscribe_link = PrettyText.cook(I18n.t('unsubscribe_link', template_args)).html_safe
-        html_override.gsub!("%{unsubscribe_link}",unsubscribe_link)
+        html_override.gsub!("%{unsubscribe_link}", unsubscribe_link)
       end
 
       styled = Email::Styles.new(html_override)
diff --git a/spec/components/email/message_builder_spec.rb b/spec/components/email/message_builder_spec.rb
index eb03bf5..7515dee 100644
--- a/spec/components/email/message_builder_spec.rb
+++ b/spec/components/email/message_builder_spec.rb
@@ -168,7 +168,8 @@ describe Email::MessageBuilder do
 
       let(:message_with_unsubscribe) { Email::MessageBuilder.new(to_address,
                                                                 body: 'hello world',
-                                                                add_unsubscribe_link: true) }
+                                                                add_unsubscribe_link: true,
+                                                                unsubscribe_url: "/t/1234/unsubscribe") }
 
       it "has an List-Unsubscribe header" do
         expect(message_with_unsubscribe.header_args['List-Unsubscribe']).to be_present
```

## Chief Engineer's reply to v2 (open objections)

VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

The Round 1 rulings are adopted correctly. I checked each one against the code. FR-1 and FR-3 hold. FR-4 holds too: the locale files I checked still use only `%{user_preferences_url}` (`server.da.yml:716`, `server.cs.yml:769`). FR-6 holds. Two requirements would still produce the wrong build.

1. **FR-2 doesn't say what triggers the write or how the client picks the target level, so the reload double-downgrade comes back through POST.**
   - **What the code does now:** `POST /t/:topic_id/notifications` (`config/routes.rb:473`) runs `TopicsController#set_notifications` (`app/controllers/topics_controller.rb:330-334`). It stores whatever `notification_level` the request sends.
   - **What's missing:** The downgrade rule (higher than `regular` goes to `regular`, otherwise `muted`) now has to live in the Ember route or controller. FR-2 doesn't say whether the page POSTs automatically when the route loads or only when the user clicks.
   - **Why that matters:** Say the page POSTs on load and works out the target from the level it just fetched. Visit 1 moves `watching` to `regular`. A reload then moves `regular` to `muted`. That is the defect Ruling 3 was meant to close.
   - **Why the planned test misses it:** Test Plan 1 sends the same fixed level twice. That passes whatever the client does. Test Plan 3 only checks that `topic-unsubscribe` "triggers `updateNotifications`".
   - **Required change:**
     - FR-2 must say the client sends at most one POST, and only on an explicit user action.
     - The target level must be computed from the level shown when the page loaded.
     - Add an Ember acceptance test. Visiting the route twice must send 0 POSTs to `/t/:id/notifications`. One click must send exactly 1, with the level that FR-2/FR-3 expect for `watching`, `tracking`, `regular` and PM.
   - If the Lead instead wants the page to apply the change on load, the target must not depend on the current level (always `muted`). That changes the copy at `config/locales/client.en.yml:985`, so the PRD has to say so explicitly.

2. **FR-5 changes login behaviour for the whole site, and the cookie it relies on gets overwritten.**
   - **Cookie overwrite:** `redirect_to_login_if_required` is a global `before_filter` (`app/controllers/application_controller.rb:43`). It sets `cookies[:destination_url] = request.original_url` for every anonymous request, JSON included (`:420`). Only `StaticController` (`static_controller.rb:3`) and `SessionController` (`session_controller.rb:6`) skip it.
   - **Global client change:** FR-5 asks `login.js.es6:84-88` to redirect to `destinationUrl` whatever `login_required` is set to. Today the cookie is only used when login is required (`:84`). With FR-5, any anonymous visitor who logs in from the modal anywhere on the site would land on the last URL they requested. That could be an XHR like `/t/123.json`.
   - **Global server change:** FR-5 also points at the global `rescue_from Discourse::NotLoggedIn` (`:97-105`). Changing it would affect every `ensure_logged_in` action, not only unsubscribe.
   - **Required change:** Keep FR-5 to the unsubscribe action only.
     - Leave `:unsubscribe` out of `ensure_logged_in` (`topics_controller.rb:27`).
     - Inside `#unsubscribe`, for an anonymous HTML GET: set the return path and redirect to `/login` (or `/session/sso`).
     - Restore it after login in a way that a later anonymous request can't overwrite. Either set the cookie only for non-XHR HTML GETs, or use a dedicated parameter or cookie.
   - **Required tests:**
     - The FR-5 request spec must make an anonymous `GET /latest.json` between the redirect and the login. It must assert the return path still points at the unsubscribe URL.
     - A spec must show that an `ensure_logged_in` action other than unsubscribe still redirects to `/`.
     - A QUnit test must show that logging in from the modal, without a pending unsubscribe, still redirects to `window.location.href`.

Notes (these don't change what gets built):
- `set_notifications` (`topics_controller.rb:331`) calls `Topic.find` without a Guardian check. Any logged-in user can set the level on any topic ID. This predates the diff. It matters because FR-2 now routes the unsubscribe write through it. The PRD's Security section only claims Guardian protection for the GET. It should either add `guardian.ensure_can_see!(topic)` or record that gap as accepted.
- `updateNotifications` sets `notifications_reason_id` to `null` on the client (`topic-details.js.es6:64`). The server sets `user_changed` (`topic_user.rb:89`), so the auto-track protection from Ruling 2 only holds server-side. The FR-2 spec should assert the persisted row, not the client model.

Not checked:
- I did not run `rspec`, QUnit, `rubocop` or ESLint. The Lead reports bundler/rspec is missing in this worktree (exit 127), and I did not try again. No claim above rests on a test run.
- I did not check which anonymous XHRs the Ember app sends on `/login`. The overwrite risk in objection 2 comes from the filter scope at `:43`/`:420`, not from an observed request.
- I did not review the SSO return path (`session_controller.rb` sso/sso_login), the mobile templates, or the non-English client locales.

## Last draft (plan-v2, not approved)

# Product Brief

## Executive Summary
This change introduces per-topic email unsubscription so users receiving topic notification emails can stop notifications for a specific topic without disabling all emails in user preferences. While the product intent is sound, **the change must not ship as-is**: `TopicsController#unsubscribe` mutates notification state non-idempotently on HTTP `GET` (`app/controllers/topics_controller.rb:98-116`), raises `NoMethodError` (HTTP 500) when no `TopicUser` row exists (`:105-107`), bypasses `TopicUser.change` (`:113`) so `TopicUser.update_last_read` silently re-enables `:tracking` (`app/models/topic_user.rb:158-164`), assigns an invalid `:regular` state to Private Messages (`:108`), redirects logged-out users to `/` without unsubscribing or returning them after login (`app/controllers/application_controller.rb:100-104`), introduces a fragile `Email::MessageBuilder` contract when `unsubscribe_url` is omitted (`lib/email/message_builder.rb:67,90`), and ships with zero tests for the new behavior.

## Problem Statement & Impact
Previously, notification emails only linked to global user preferences (`%{user_preferences_url}`, `config/locales/server.en.yml:1852`). However, the proposed implementation introduces critical defects:
- **HTTP 500 on missing `TopicUser`**: `TopicsController#unsubscribe` calls `TopicUser.find_by(user_id: current_user.id, topic_id: params[:topic_id])` and dereferences `tu.notification_level` (`app/controllers/topics_controller.rb:105-107`), raising `NoMethodError` when a user has no `topic_users` row.
- **State mutation on `GET` & double-downgrade**: `GET /t/:slug/:topic_id/unsubscribe` (`config/routes.rb:440-441`) lowers `notification_level` on every `GET` (`app/controllers/topics_controller.rb:107-111`), violating RFC 9110 §9.2.1 and causing reloads or link scanners to downgrade `watching` $\rightarrow$ `regular` $\rightarrow$ `muted`.
- **Silent auto-track reversal & bypassed invariants**: Calling `tu.save!` (`app/controllers/topics_controller.rb:113`) bypasses `TopicUser.change` (`app/models/topic_user.rb:77-115`), skipping `MessageBus` publication and leaving `notifications_reason_id` as `nil`; when the user next reads the topic past the threshold, `TopicUser.update_last_read` (`app/models/topic_user.rb:158-164`) resets `notification_level` back to `:tracking`.
- **Invalid Private Message state**: Private messages hide `:regular` in `notifications-button.js.es6:29`, yet `unsubscribe` sets `:regular` on PMs (`app/controllers/topics_controller.rb:108`).
- **Broken logged-out journey**: `ensure_logged_in` (`app/controllers/topics_controller.rb:28`) raises `Discourse::NotLoggedIn`, which on HTML `GET` redirects to `path("/")` (`app/controllers/application_controller.rb:100-104`) instead of `/login` and overwrites `cookies[:destination_url]` (`:420`).
- **Fragile `MessageBuilder` contract**: Requiring `%{unsubscribe_url}` in `en.unsubscribe_link` (`config/locales/server.en.yml:1855`) causes `Email::MessageBuilder` (`lib/email/message_builder.rb:67,90`) to raise `I18n::MissingInterpolationArgument` for any caller passing `add_unsubscribe_link: true` without `unsubscribe_url`.

## Solution & Scope
- **In Scope**:
  - `Topic#unsubscribe_url` (`app/models/topic.rb:719-721`) and email footer link (`app/mailers/user_notifications.rb:295`, `config/locales/server.en.yml:1852-1855`, `lib/email/message_builder.rb:67,90`).
  - Safe, non-mutating `GET` routes `/t/:slug/:topic_id/unsubscribe` and `/t/:topic_id/unsubscribe` (`config/routes.rb:440-441`, `app/controllers/topics_controller.rb:98-116, 497-501`) with login redirect preservation for unauthenticated users (`app/controllers/application_controller.rb:100-104, 416-430`).
  - Client-side Ember route, controller, view, template, and styles (`app/assets/javascripts/discourse/routes/app-route-map.js.es6:13`, `routes/topic-unsubscribe.js.es6:1-23`, `controllers/topic-unsubscribe.js.es6:1-9`, `views/topic-unsubscribe.js.es6:1-3`, `templates/topic/unsubscribe.hbs:1-8`, `stylesheets/common/base/topic.scss:67-77`, `config/locales/client.en.yml:984-986`) performing the single idempotent notification update via `POST /t/:topic_id/notifications` (`app/controllers/topics_controller.rb:330-334`, `models/topic-details.js.es6:61-68`).
  - Conditional `<h4 class='title'>` rendering in `dropdown-button` (`app/assets/javascripts/discourse/components/dropdown-button.js.es6:27-30`).
- **Out of Scope**:
  - Token-based unauthenticated one-click email unsubscription (RFC 8058).

## User Journeys & Jobs-to-be-Done
- **JTBD**: When I click the topic unsubscribe link in a notification email (logged in or after logging in), I want to stop receiving notifications for that topic without altering my global email preferences, and adjust the topic's notification level via the dropdown if desired.

## Success Metrics
- **Prioritization (WSJF)**: High user value and low implementation cost once defects are fixed; high cost of delay from users globally disabling emails to silence active threads.
- **North Star Metric**: Per-topic unsubscribe completion rate via `/t/:slug/:id/unsubscribe`.
- **Guardrail Metrics**: `0` HTTP 500 errors on `/t/*/unsubscribe`; `0` `I18n::MissingInterpolationArgument` exceptions in `Email::MessageBuilder`.

## Risks & Mitigations
- **Prefetchers / reloads triggering multiple requests**: Mitigated by keeping `GET /t/:slug/:topic_id/unsubscribe` side-effect-free and persisting the target notification level idempotently via `TopicUser.change` on `POST /t/:topic_id/notifications`.
- **Logged-out email clicks**: Mitigated by redirecting unauthenticated HTML `GET` requests to `/login` (or `/session/sso`) and returning to `cookies[:destination_url]` after authentication.

## Key Assumptions & Chief Architect Rulings
- **Ruling 1**: `UserNotifications#send_notification_email` (`app/mailers/user_notifications.rb:312`) calls `TopicUser.change(..., last_emailed_post_number:)`, which inserts a `TopicUser` row (`app/models/topic_user.rb:97-106`); thus the nil-row test uses a direct no-row fixture rather than the mention mailer path.
- **Ruling 2**: Notification updates MUST go through `TopicUser.change` so `notifications_reason_id = user_changed` prevents `TopicUser.update_last_read` (`app/models/topic_user.rb:158-164`) from re-enabling `:tracking`.
- **Ruling 3**: `GET /t/:slug/:topic_id/unsubscribe` MUST NOT mutate `notification_level`; mutation occurs via the non-GET notification update endpoint (`POST /t/:topic_id/notifications`).
- **Ruling 4**: All in-repo `add_unsubscribe_link: true` callers pass `unsubscribe_url`; optional `unsubscribe_url` handling is required as contract hardening.
- **Ruling 5**: Unauthenticated HTML `GET` requests to unsubscribe MUST redirect to login and return to the unsubscribe URL.
- **Ruling 6**: Drop unmeasured latency SLOs; bound write work to a single `TopicUser.change` call on the non-GET update.

---

# PRD

## Verified Baseline
- **Commit**: `1e6cfc1fe33c7a8c3bb0bb91e1434cbdcdf242b5` (18 files modified).
- **Routes & Controllers**: `config/routes.rb:440-441, 473`, `app/controllers/topics_controller.rb:27-32, 98-116, 330-334, 497-501`, `app/controllers/application_controller.rb:97-105, 416-430`.
- **Models & Mailers**: `app/models/topic.rb:719-721`, `app/models/topic_user.rb:77-115, 135-164`, `app/mailers/user_notifications.rb:292-296, 312`, `lib/email/message_builder.rb:24-28, 61-69, 88-91`.
- **Client UI**: `app/assets/javascripts/discourse/routes/app-route-map.js.es6:13`, `routes/topic-unsubscribe.js.es6:1-23`, `controllers/topic-unsubscribe.js.es6:1-9`, `controllers/login.js.es6:80-88`, `models/topic-details.js.es6:61-68`, `templates/topic/unsubscribe.hbs:1-8`, `components/dropdown-button.js.es6:27-30`.

## Functional Requirements
- **FR-1 (Side-Effect-Free `GET` & Nil `TopicUser` Safety)**: `GET /t/:slug/:topic_id/unsubscribe` and `GET /t/:topic_id/unsubscribe` (`app/controllers/topics_controller.rb:98-116`) MUST NOT mutate `TopicUser` records or call `TopicUser.change`, MUST NOT raise `NoMethodError` when `TopicUser.find_by(user_id: current_user.id, topic_id: params[:topic_id])` returns `nil`, MUST redirect (HTTP 301) to `@topic_view.topic.unsubscribe_url` on slug mismatch/absence (`:101-102`), and MUST render via `perform_show_response` (`:115, 500`).
  - *Given* an authenticated user with no `TopicUser` row (or with `watching`/`tracking`/`regular`) for topic `T`, *When* `GET /t/:slug/:topic_id/unsubscribe` is requested once or repeatedly, *Then* HTTP 200 is returned and the stored `TopicUser` row (or absence thereof) remains unchanged.
- **FR-2 (Idempotent Non-GET Notification Update & Auto-Track Immunity)**: The notification level change MUST be persisted once via `TopicUser.change(current_user.id, topic.id, notification_level: target_level)` (`app/models/topic_user.rb:77-115`) on the non-GET notification update endpoint (`POST /t/:topic_id/notifications` $\rightarrow$ `TopicsController#set_notifications`, `app/controllers/topics_controller.rb:330-334`, invoked from `topic.details.updateNotifications` at `models/topic-details.js.es6:61-68`), setting `notification_level` to `muted` (or `regular` when downgrading a non-PM topic from `watching`/`tracking`) and `notifications_reason_id = TopicUser.notification_reasons[:user_changed]`, with `topic.unsubscribe.stop_notifications` copy (`config/locales/client.en.yml:985`, `controllers/topic-unsubscribe.js.es6:5`) matching that outcome.
  - *Given* a user at `regular` with `notifications_reason_id: nil` (or no `TopicUser` row), *When* the non-GET notification update sets `muted` once or twice consecutively and `TopicUser.update_last_read` (`app/models/topic_user.rb:135-164`) is subsequently called past `SiteSetting.auto_track_topics_after`, *Then* two mutating requests leave the same `muted` level as one, and `notification_level` remains `muted` with `notifications_reason_id == TopicUser.notification_reasons[:user_changed]`.
- **FR-3 (Private Message Notification Level)**: For private message topics (`topic.private_message?`, `app/models/topic.rb:367-369`), unsubscribing MUST target `TopicUser.notification_levels[:muted]`, never `:regular` (`components/notifications-button.js.es6:29`).
  - *Given* an authenticated user watching a private message topic, *When* unsubscribed, *Then* `notification_level` is `TopicUser.notification_levels[:muted]`.
- **FR-4 (Optional `unsubscribe_url` in `Email::MessageBuilder`)**: `Email::MessageBuilder` (`lib/email/message_builder.rb:67,90`) and `config/locales/server.en.yml:1852-1855` MUST NOT raise `I18n::MissingInterpolationArgument` when `add_unsubscribe_link: true` is passed without `unsubscribe_url`.
  - *Given* `Email::MessageBuilder.new(to, body: 'hi', add_unsubscribe_link: true)` without `unsubscribe_url`, *When* `#body` or `#html_part` is called, *Then* it renders `user_preferences_url` without raising an exception.
- **FR-5 (Logged-Out Redirect to Login & Return Path)**: When an unauthenticated user sends an HTML `GET` to `/t/:slug/:topic_id/unsubscribe` or `/t/:topic_id/unsubscribe`, the server MUST preserve `cookies[:destination_url] = request.original_url` and redirect to `/login` (or `/session/sso` when `SiteSetting.enable_sso?` is true) instead of `path("/")` (`app/controllers/application_controller.rb:97-105, 416-430`), and `controllers/login.js.es6:84-88` MUST redirect to `destinationUrl` upon login regardless of `SiteSetting.login_required`.
  - *Given* a logged-out user, *When* they request `GET /t/:slug/:topic_id/unsubscribe`, *Then* the response redirects to `/login` with `cookies[:destination_url]` set to the unsubscribe URL, and completing login redirects back to `/t/:slug/:topic_id/unsubscribe`.
- **FR-6 (Client Unsubscribe View & Dropdown)**: `dropdown-button` (`components/dropdown-button.js.es6:27-30`) MUST omit `<h4 class='title'>` when `title` is falsy, and `controllers/topic-unsubscribe.js.es6:5` plus `templates/topic/unsubscribe.hbs:3` MUST rename `stopNotificiationsText` to `stopNotificationsText`.
  - *Given* a `dropdown-button` with no `title`, *When* rendered, *Then* no `<h4 class='title'>` element is emitted.

## Non-Functional Requirements
- **Performance**: `GET /t/:slug/:topic_id/unsubscribe` MUST execute `0` `TopicUser.change` calls; `POST /t/:topic_id/notifications` MUST execute `1` `TopicUser.change` call per request.
- **Reliability**: `0` 5xx responses when `TopicUser.find_by` is `nil` or when `add_unsubscribe_link: true` omits `unsubscribe_url`.
- **Security & Privacy**: `TopicView.new(params[:topic_id], current_user)` (`lib/topic_view.rb:35, 404-412`) enforces `guardian.ensure_can_see!(@topic)` before any slug redirect (`app/controllers/topics_controller.rb:99-102`), preventing private topic slug disclosure. No state mutation occurs on HTTP `GET` (RFC 9110 §9.2.1, OWASP CSRF).
- **Accessibility & i18n**: All strings use `I18n.t` (`config/locales/client.en.yml:984-986`, `config/locales/server.en.yml:1852-1855`). Non-English server locales lacking `%{unsubscribe_url}` (e.g., `config/locales/server.da.yml:716`) gracefully render `%{user_preferences_url}` until translated.

## Invariants & Architecture Compliance
- `TopicView.new` enforces `Guardian` visibility before slug checks (`app/controllers/topics_controller.rb:99-102`).
- All notification mutations execute through `TopicUser.change` (`app/models/topic_user.rb:77-115`), preserving `notifications_reason_id` and `MessageBus` invariants.

## Engineering Standards Compliance
- **S-00 Manifest & S-01 Architecture (§1–§2)**: Aligns with Discourse's Rails controller/model and Ember route/controller/template boundaries.
- **S-02 Coding Practices (§4.1 Naming, §5 Error Handling, §6 Testing)**: Fixes `stopNotificiationsText` typo (§4.1), handles `nil` `TopicUser` and optional `:unsubscribe_url` (§5), and adds controller, mailer, and component specs (§6).
- **S-03 Documentation**: `N/A: Legacy Rails/Ember tree does not use per-feature README.md files.`

## Standards & Compliance
- **RFC 9110 §9.2.1 & OWASP CSRF**: `GET /t/:slug/:topic_id/unsubscribe` is read-only; state changes occur only via `POST /t/:topic_id/notifications` with CSRF protection.

## Unverified Claims
- None.

## Test Plan
1. **`spec/controllers/topics_controller_spec.rb` (`describe 'unsubscribe'` & `'set_notifications'`)** (Integration):
   - Unauthenticated HTML `GET` sets `cookies[:destination_url]` to the unsubscribe URL and redirects to `/login`.
   - Returns 403/404 when `Guardian` denies access; redirects (301) to `topic.unsubscribe_url` on missing/mismatched slug.
   - `GET /t/:slug/:topic_id/unsubscribe` with no `TopicUser` row (`tu == nil`) or existing row returns 200, calls `TopicUser.change` `0` times, and leaves `notification_level` unchanged.
   - Two consecutive `POST /t/:topic_id/notifications` calls each invoke `TopicUser.change` once, leave the same target level as one call (`muted` for PMs or `regular` $\rightarrow$ `muted`), and when unsubscribing from `regular` with `notifications_reason_id: nil` followed by `TopicUser.update_last_read` past `SiteSetting.auto_track_topics_after`, `notification_level` stays `muted` with `notifications_reason_id == user_changed`.
2. **`spec/components/email/message_builder_spec.rb` & `spec/mailers/user_notifications_spec.rb`** (Unit):
   - Verifies `unsubscribe_url` renders when passed, does not raise `I18n::MissingInterpolationArgument` when omitted with `add_unsubscribe_link: true`, and `UserNotifications` passes `unsubscribe_url: post.topic.unsubscribe_url`.
3. **Ember QUnit tests (`dropdown-button` & `topic-unsubscribe`)** (Component/Route):
   - Verifies `dropdown-button` omits `<h4 class='title'>` when `title` is absent and `topic-unsubscribe` triggers `updateNotifications`.

## Traceability
- **FR-1, FR-2, FR-3, FR-5** $\rightarrow$ `spec/controllers/topics_controller_spec.rb`
- **FR-4** $\rightarrow$ `spec/components/email/message_builder_spec.rb`, `spec/mailers/user_notifications_spec.rb`
- **FR-6** $\rightarrow$ Ember QUnit tests for `dropdown-button` and `topic-unsubscribe`

## Observability & Operability
- Tracked via `X-Discourse-Route: topics/unsubscribe` (`app/controllers/application_controller.rb:149`) and Logster exception logging.

## Rollout, Flagging & Rollback
- **Rollback**: Revert commit `1e6cfc1fe33c7a8c3bb0bb91e1434cbdcdf242b5` (no DB migrations). Note: reverting leaves `/t/:slug/:id/unsubscribe` links in already-sent emails returning HTTP 404 and does not restore `TopicUser` notification levels already modified before the revert.

## Dependencies & Supply Chain
`N/A: No new gems or JavaScript packages are added.`

---

# Executive Summary
This PR adds a per-topic unsubscribe link to notification emails and an Ember landing route (`/t/:slug/:id/unsubscribe`). **It must not ship as-is** due to six issues: (1) `TopicsController#unsubscribe` raises `NoMethodError` on `nil` when no `TopicUser` row exists (`app/controllers/topics_controller.rb:105-107`); (2) it mutates state non-idempotently on HTTP `GET` (`:98-116`); (3) it bypasses `TopicUser.change` (`:113`), leaving `notifications_reason_id` unset so `TopicUser.update_last_read` (`app/models/topic_user.rb:158-164`) silently re-enables `:tracking`; (4) it assigns an invalid `:regular` level to Private Messages (`:108`); (5) logged-out HTML `GET` requests redirect to `/` (`app/controllers/application_controller.rb:100-104`) instead of logging in and returning to the unsubscribe URL; and (6) `Email::MessageBuilder` creates a fragile contract that raises `I18n::MissingInterpolationArgument` if `add_unsubscribe_link: true` is used without `unsubscribe_url` (`lib/email/message_builder.rb:67,90`), with zero automated tests covering the new behavior.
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
> Files changed (18): app/assets/javascripts/discourse/components/dropdown-button.js.es6, app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6, app/assets/javascripts/discourse/routes/app-route-map.js.es6, app/assets/javascripts/discourse/routes/topic-from-params.js.es6, app/assets/javascripts/discourse/routes/topic-unsubscribe.js.es6, app/assets/javascripts/discourse/templates/topic/unsubscribe.hbs, app/assets/javascripts/discourse/views/topic-unsubscribe.js.es6, app/assets/stylesheets/common/base/topic.scss, app/controllers/topics_controller.rb, app/mailers/user_notifications.rb, app/models/topic.rb, app/models/topic_user.rb, app/views/email/notification.html.erb, config/locales/client.en.yml, config/locales/server.en.yml, config/routes.rb, lib/email/message_builder.rb, spec/components/email/message_builder_spec.rb
>
> ```diff
> diff --git a/app/assets/javascripts/discourse/components/dropdown-button.js.es6 b/app/assets/javascripts/discourse/components/dropdown-button.js.es6
> index 3747452..99d211b 100644
> --- a/app/assets/javascripts/discourse/components/dropdown-button.js.es6
> +++ b/app/assets/javascripts/discourse/components/dropdown-button.js.es6
> @@ -24,8 +24,11 @@ export default Ember.Component.extend(StringBuffer, {
>    }.on('willDestroyElement'),
>
>    renderString(buffer) {
> +    const title = this.get('title');
> +    if (title) {
> +      buffer.push("<h4 class='title'>" + title + "</h4>");
> +    }
>
> -    buffer.push("<h4 class='title'>" + this.get('title') + "</h4>");
>      buffer.push("<button class='btn standard dropdown-toggle' data-toggle='dropdown'>");
>      buffer.push(this.get('text'));
>      buffer.push("</button>");
> diff --git a/app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6 b/app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6
> new file mode 100644
> index 0000000..c486b94
> --- /dev/null
> +++ b/app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6
> @@ -0,0 +1,9 @@
> +import ObjectController from "discourse/controllers/object";
> +
> +export default ObjectController.extend({
> +
> +  stopNotificiationsText: function() {
> +    return I18n.t("topic.unsubscribe.stop_notifications", { title: this.get("model.fancyTitle") });
> +  }.property("model.fancyTitle"),
> +
> +})
> diff --git a/app/assets/javascripts/discourse/routes/app-route-map.js.es6 b/app/assets/javascripts/discourse/routes/app-route-map.js.es6
> index 779822e..152aaba 100644
> --- a/app/assets/javascripts/discourse/routes/app-route-map.js.es6
> +++ b/app/assets/javascripts/discourse/routes/app-route-map.js.es6
> @@ -10,6 +10,7 @@ export default function() {
>      this.route('fromParamsNear', { path: '/:nearPost' });
>    });
>    this.resource('topicBySlug', { path: '/t/:slug' });
> +  this.route('topicUnsubscribe', { path: '/t/:slug/:id/unsubscribe' });
>
>    this.resource('discovery', { path: '/' }, function() {
>      // top
> diff --git a/app/assets/javascripts/discourse/routes/topic-from-params.js.es6 b/app/assets/javascripts/discourse/routes/topic-from-params.js.es6
> index bfb8468..6de3d07 100644
> --- a/app/assets/javascripts/discourse/routes/topic-from-params.js.es6
> +++ b/app/assets/javascripts/discourse/routes/topic-from-params.js.es6
> @@ -2,32 +2,32 @@
>  export default Discourse.Route.extend({
>
>    // Avoid default model hook
> -  model: function(p) { return p; },
> +  model(params) { return params; },
>
> -  setupController: function(controller, params) {
> +  setupController(controller, params) {
>      params = params || {};
>      params.track_visit = true;
> -    var topic = this.modelFor('topic'),
> -        postStream = topic.get('postStream');
>
> -    var topicController = this.controllerFor('topic'),
> -        topicProgressController = this.controllerFor('topic-progress'),
> -        composerController = this.controllerFor('composer');
> +    const self = this,
> +          topic = this.modelFor('topic'),
> +          postStream = topic.get('postStream'),
> +          topicController = this.controllerFor('topic'),
> +          topicProgressController = this.controllerFor('topic-progress'),
> +          composerController = this.controllerFor('composer');
>
>      // I sincerely hope no topic gets this many posts
>      if (params.nearPost === "last") { params.nearPost = 999999999; }
>
> -    var self = this;
>      params.forceLoad = true;
> -    postStream.refresh(params).then(function () {
>
> +    postStream.refresh(params).then(function () {
>        // TODO we are seeing errors where closest post is null and this is exploding
>        // we need better handling and logging for this condition.
>
>        // The post we requested might not exist. Let's find the closest post
> -      var closestPost = postStream.closestPostForPostNumber(params.nearPost || 1),
> -          closest = closestPost.get('post_number'),
> -          progress = postStream.progressIndexOfPost(closestPost);
> +      const closestPost = postStream.closestPostForPostNumber(params.nearPost || 1),
> +            closest = closestPost.get('post_number'),
> +            progress = postStream.progressIndexOfPost(closestPost);
>
>        topicController.setProperties({
>          'model.currentPost': closest,
> @@ -43,6 +43,7 @@ export default Discourse.Route.extend({
>        Ember.run.scheduleOnce('afterRender', function() {
>          self.appEvents.trigger('post:highlight', closest);
>        });
> +
>        Discourse.URL.jumpToPost(closest);
>
>        if (topic.present('draft')) {
> diff --git a/app/assets/javascripts/discourse/routes/topic-unsubscribe.js.es6 b/app/assets/javascripts/discourse/routes/topic-unsubscribe.js.es6
> new file mode 100644
> index 0000000..10e77c4
> --- /dev/null
> +++ b/app/assets/javascripts/discourse/routes/topic-unsubscribe.js.es6
> @@ -0,0 +1,23 @@
> +import PostStream from "discourse/models/post-stream";
> +
> +export default Discourse.Route.extend({
> +  model(params) {
> +    const topic = this.store.createRecord("topic", { id: params.id });
> +    return PostStream.loadTopicView(params.id).then(json => {
> +      topic.updateFromJson(json);
> +      return topic;
> +    });
> +  },
> +
> +  afterModel(topic) {
> +    // hide the notification reason text
> +    topic.set("details.notificationReasonText", null);
> +  },
> +
> +  actions: {
> +    didTransition() {
> +      this.controllerFor("application").set("showFooter", true);
> +      return true;
> +    }
> +  }
> +});
> diff --git a/app/assets/javascripts/discourse/templates/topic/unsubscribe.hbs b/app/assets/javascripts/discourse/templates/topic/unsubscribe.hbs
> new file mode 100644
> index 0000000..d153867
> --- /dev/null
> +++ b/app/assets/javascripts/discourse/templates/topic/unsubscribe.hbs
> @@ -0,0 +1,8 @@
> +<div class="container">
> +  <p>
> +    {{{stopNotificiationsText}}}
> +  </p>
> +  <p>
> +    {{i18n "topic.unsubscribe.change_notification_state"}} {{topic-notifications-button topic=model}}
> +  </p>
> +</div>
> diff --git a/app/assets/javascripts/discourse/views/topic-unsubscribe.js.es6 b/app/assets/javascripts/discourse/views/topic-unsubscribe.js.es6
> new file mode 100644
> index 0000000..a846972
> --- /dev/null
> +++ b/app/assets/javascripts/discourse/views/topic-unsubscribe.js.es6
> @@ -0,0 +1,3 @@
> +export default Discourse.View.extend({
> +  classNames: ["topic-unsubscribe"]
> +});
> diff --git a/app/assets/stylesheets/common/base/topic.scss b/app/assets/stylesheets/common/base/topic.scss
> index 1870111..873278a 100644
> --- a/app/assets/stylesheets/common/base/topic.scss
> +++ b/app/assets/stylesheets/common/base/topic.scss
> @@ -63,3 +63,15 @@
>    // Top of bullet aligns with top of line - adjust line height to vertically align bullet.
>    line-height: 0.8;
>  }
> +
> +.topic-unsubscribe {
> +  .notification-options {
> +    display: inline-block;
> +    .dropdown-toggle {
> +      float: none;
> +    }
> +    .dropdown-menu {
> +      bottom: initial;
> +    }
> +  }
> +}
> diff --git a/app/controllers/topics_controller.rb b/app/controllers/topics_controller.rb
> index 88e30c3..01d960e 100644
> --- a/app/controllers/topics_controller.rb
> +++ b/app/controllers/topics_controller.rb
> @@ -24,11 +24,12 @@ class TopicsController < ApplicationController
>                                            :bulk,
>                                            :reset_new,
>                                            :change_post_owners,
> -                                          :bookmark]
> +                                          :bookmark,
> +                                          :unsubscribe]
>
>    before_filter :consider_user_for_promotion, only: :show
>
> -  skip_before_filter :check_xhr, only: [:show, :feed]
> +  skip_before_filter :check_xhr, only: [:show, :unsubscribe, :feed]
>
>    def id_for_slug
>      topic = Topic.find_by(slug: params[:slug].downcase)
> @@ -94,6 +95,26 @@ class TopicsController < ApplicationController
>      raise ex
>    end
>
> +  def unsubscribe
> +    @topic_view = TopicView.new(params[:topic_id], current_user)
> +
> +    if slugs_do_not_match || (!request.format.json? && params[:slug].blank?)
> +      return redirect_to @topic_view.topic.unsubscribe_url, status: 301
> +    end
> +
> +    tu = TopicUser.find_by(user_id: current_user.id, topic_id: params[:topic_id])
> +
> +    if tu.notification_level > TopicUser.notification_levels[:regular]
> +      tu.notification_level = TopicUser.notification_levels[:regular]
> +    else
> +      tu.notification_level = TopicUser.notification_levels[:muted]
> +    end
> +
> +    tu.save!
> +
> +    perform_show_response
> +  end
> +
>    def wordpress
>      params.require(:best)
>      params.require(:topic_id)
> @@ -476,6 +497,7 @@ class TopicsController < ApplicationController
>        format.html do
>          @description_meta = @topic_view.topic.excerpt
>          store_preloaded("topic_#{@topic_view.topic.id}", MultiJson.dump(topic_view_serializer))
> +        render :show
>        end
>
>        format.json do
> diff --git a/app/mailers/user_notifications.rb b/app/mailers/user_notifications.rb
> index da27294..438e63f 100644
> --- a/app/mailers/user_notifications.rb
> +++ b/app/mailers/user_notifications.rb
> @@ -292,6 +292,7 @@ class UserNotifications < ActionMailer::Base
>        context: context,
>        username: username,
>        add_unsubscribe_link: true,
> +      unsubscribe_url: post.topic.unsubscribe_url,
>        allow_reply_by_email: allow_reply_by_email,
>        use_site_subject: use_site_subject,
>        add_re_to_subject: add_re_to_subject,
> @@ -306,9 +307,7 @@ class UserNotifications < ActionMailer::Base
>      }
>
>      # If we have a display name, change the from address
> -    if from_alias.present?
> -      email_opts[:from_alias] = from_alias
> -    end
> +    email_opts[:from_alias] = from_alias if from_alias.present?
>
>      TopicUser.change(user.id, post.topic_id, last_emailed_post_number: post.post_number)
>
> diff --git a/app/models/topic.rb b/app/models/topic.rb
> index 60ad4cc..30bd8fc 100644
> --- a/app/models/topic.rb
> +++ b/app/models/topic.rb
> @@ -716,6 +716,10 @@ class Topic < ActiveRecord::Base
>      url
>    end
>
> +  def unsubscribe_url
> +    "#{url}/unsubscribe"
> +  end
> +
>    def clear_pin_for(user)
>      return unless user.present?
>      TopicUser.change(user.id, id, cleared_pinned_at: Time.now)
> diff --git a/app/models/topic_user.rb b/app/models/topic_user.rb
> index 9876d0d..b900c9b 100644
> --- a/app/models/topic_user.rb
> +++ b/app/models/topic_user.rb
> @@ -7,8 +7,9 @@ class TopicUser < ActiveRecord::Base
>
>    scope :tracking, lambda { |topic_id|
>      where(topic_id: topic_id)
> -        .where("COALESCE(topic_users.notification_level, :regular) >= :tracking",
> -                regular: TopicUser.notification_levels[:regular], tracking: TopicUser.notification_levels[:tracking])
> +   .where("COALESCE(topic_users.notification_level, :regular) >= :tracking",
> +     regular: TopicUser.notification_levels[:regular],
> +     tracking: TopicUser.notification_levels[:tracking])
>    }
>
>    # Class methods
> @@ -58,13 +59,9 @@ class TopicUser < ActiveRecord::Base
>
>      def create_lookup(topic_users)
>        topic_users = topic_users.to_a
> -
>        result = {}
>        return result if topic_users.blank?
> -
> -      topic_users.each do |ftu|
> -        result[ftu.topic_id] = ftu
> -      end
> +      topic_users.each { |ftu| result[ftu.topic_id] = ftu }
>        result
>      end
>
> @@ -113,11 +110,9 @@ class TopicUser < ActiveRecord::Base
>        end
>
>        if attrs[:notification_level]
> -        MessageBus.publish("/topic/#{topic_id}",
> -                         {notification_level_change: attrs[:notification_level]}, user_ids: [user_id])
> +        MessageBus.publish("/topic/#{topic_id}", { notification_level_change: attrs[:notification_level] }, user_ids: [user_id])
>        end
>
> -
>      rescue ActiveRecord::RecordNotUnique
>        # In case of a race condition to insert, do nothing
>      end
> @@ -127,7 +122,7 @@ class TopicUser < ActiveRecord::Base
>        user_id = user.is_a?(User) ? user.id : topic
>
>        now = DateTime.now
> -      rows = TopicUser.where({topic_id: topic_id, user_id: user_id}).update_all({last_visited_at: now})
> +      rows = TopicUser.where(topic_id: topic_id, user_id: user_id).update_all(last_visited_at: now)
>        if rows == 0
>          TopicUser.create(topic_id: topic_id, user_id: user_id, last_visited_at: now, first_visited_at: now)
>        else
> @@ -196,7 +191,7 @@ class TopicUser < ActiveRecord::Base
>          end
>
>          if before != after
> -          MessageBus.publish("/topic/#{topic_id}", {notification_level_change: after}, user_ids: [user.id])
> +          MessageBus.publish("/topic/#{topic_id}", { notification_level_change: after }, user_ids: [user.id])
>          end
>        end
>
> @@ -220,7 +215,7 @@ class TopicUser < ActiveRecord::Base
>                                     WHERE ftu.user_id = :user_id and ftu.topic_id = :topic_id)",
>                    args)
>
> -        MessageBus.publish("/topic/#{topic_id}", {notification_level_change: args[:new_status]}, user_ids: [user.id])
> +        MessageBus.publish("/topic/#{topic_id}", { notification_level_change: args[:new_status] }, user_ids: [user.id])
>        end
>      end
>
> diff --git a/app/views/email/notification.html.erb b/app/views/email/notification.html.erb
> index c2292f6..bf5e286 100644
> --- a/app/views/email/notification.html.erb
> +++ b/app/views/email/notification.html.erb
> @@ -1,31 +1,29 @@
>  <div id='main' class=<%= classes %>>
>
> -<%= render :partial => 'email/post', :locals => {:post => post} %>
> +  <%= render partial: 'email/post', locals: { post: post } %>
>
> -<% if context_posts.present? %>
> -  <div class='footer'>
> -    %{respond_instructions}
> -  </div>
> -  <hr>
> -  <h4 class='.previous-discussion'><%= t "user_notifications.previous_discussion" %></h4>
> +  <% if context_posts.present? %>
> +    <div class='footer'>%{respond_instructions}</div>
> +
> +    <hr>
>
> -  <% context_posts.each do |p| %>
> -  <%= render :partial => 'email/post', :locals => {:post => p} %>
> +    <h4 class='.previous-discussion'><%= t "user_notifications.previous_discussion" %></h4>
> +
> +    <% context_posts.each do |p| %>
> +      <%= render partial: 'email/post', locals: { post: p } %>
> +    <% end %>
>    <% end %>
> -<% end %>
>
> -<hr>
> +  <hr>
> +
> +  <div class='footer'>%{respond_instructions}</div>
> +  <div class='footer'>%{unsubscribe_link}</div>
>
> -<div class='footer'>
> -%{respond_instructions}
> -</div>
> -<div class='footer'>
> -%{unsubscribe_link}
> -</div>
>  </div>
> +
>  <div itemscope itemtype="http://schema.org/EmailMessage" style="display:none">
> -    <div itemprop="action" itemscope itemtype="http://schema.org/ViewAction">
> -        <link itemprop="url" href="<%= Discourse.base_url %><%= post.url  %>" />
> -        <meta itemprop="name" content="<%= t 'read_full_topic' %>"/>
> -    </div>
> +  <div itemprop="action" itemscope itemtype="http://schema.org/ViewAction">
> +    <link itemprop="url" href="<%= Discourse.base_url %><%= post.url  %>" />
> +    <meta itemprop="name" content="<%= t 'read_full_topic' %>"/>
> +  </div>
>  </div>
> diff --git a/config/locales/client.en.yml b/config/locales/client.en.yml
> index c83886f..95a37b5 100644
> --- a/config/locales/client.en.yml
> +++ b/config/locales/client.en.yml
> @@ -981,6 +981,9 @@ en:
>          search: "There are no more search results."
>
>      topic:
> +      unsubscribe:
> +        stop_notifications: "You will stop receiving notifications for <strong>{{title}}</strong>."
> +        change_notification_state: "You can change your notification state"
>        filter_to: "{{post_count}} posts in topic"
>        create: 'New Topic'
>        create_long: 'Create a new Topic'
> @@ -1014,7 +1017,6 @@ en:
>        new_posts:
>          one: "there is 1 new post in this topic since you last read it"
>          other: "there are {{count}} new posts in this topic since you last read it"
> -
>        likes:
>          one: "there is 1 like in this topic"
>          other: "there are {{count}} likes in this topic"
> diff --git a/config/locales/server.en.yml b/config/locales/server.en.yml
> index 7d10fb4..b919935 100644
> --- a/config/locales/server.en.yml
> +++ b/config/locales/server.en.yml
> @@ -1849,7 +1849,10 @@ en:
>        subject_template: "Downloading remote images disabled"
>        text_body_template: "The `download_remote_images_to_local` setting was disabled because the disk space limit at `download_remote_images_threshold` was reached."
>
> -  unsubscribe_link: "To unsubscribe from these emails, visit your [user preferences](%{user_preferences_url})."
> +  unsubscribe_link: |
> +    To unsubscribe from these emails, visit your [user preferences](%{user_preferences_url}).
> +
> +    To stop receiving notifications about this particular topic, [click here](%{unsubscribe_url}).
>
>    subject_re: "Re: "
>    subject_pm: "[PM] "
> diff --git a/config/routes.rb b/config/routes.rb
> index 1998644..d4f87ce 100644
> --- a/config/routes.rb
> +++ b/config/routes.rb
> @@ -434,10 +434,12 @@ Discourse::Application.routes.draw do
>    # Topic routes
>    get "t/id_for/:slug" => "topics#id_for_slug"
>    get "t/:slug/:topic_id/wordpress" => "topics#wordpress", constraints: {topic_id: /\d+/}
> -  get "t/:slug/:topic_id/moderator-liked" => "topics#moderator_liked", constraints: {topic_id: /\d+/}
>    get "t/:topic_id/wordpress" => "topics#wordpress", constraints: {topic_id: /\d+/}
> -  get "t/:slug/:topic_id/summary" => "topics#show", defaults: {summary: true}, constraints: {topic_id: /\d+/, post_number: /\d+/}
> -  get "t/:topic_id/summary" => "topics#show", constraints: {topic_id: /\d+/, post_number: /\d+/}
> +  get "t/:slug/:topic_id/moderator-liked" => "topics#moderator_liked", constraints: {topic_id: /\d+/}
> +  get "t/:slug/:topic_id/summary" => "topics#show", defaults: {summary: true}, constraints: {topic_id: /\d+/}
> +  get "t/:slug/:topic_id/unsubscribe" => "topics#unsubscribe", constraints: {topic_id: /\d+/}
> +  get "t/:topic_id/unsubscribe" => "topics#unsubscribe", constraints: {topic_id: /\d+/}
> +  get "t/:topic_id/summary" => "topics#show", constraints: {topic_id: /\d+/}
>    put "t/:slug/:topic_id" => "topics#update", constraints: {topic_id: /\d+/}
>    put "t/:slug/:topic_id/star" => "topics#star", constraints: {topic_id: /\d+/}
>    put "t/:topic_id/star" => "topics#star", constraints: {topic_id: /\d+/}
> diff --git a/lib/email/message_builder.rb b/lib/email/message_builder.rb
> index 5e1428d..bacc5f1 100644
> --- a/lib/email/message_builder.rb
> +++ b/lib/email/message_builder.rb
> @@ -21,20 +21,21 @@ module Email
>        @to = to
>        @opts = opts || {}
>
> -      @template_args = {site_name: SiteSetting.email_prefix.presence || SiteSetting.title,
> -                        base_url: Discourse.base_url,
> -                        user_preferences_url: "#{Discourse.base_url}/my/preferences" }.merge!(@opts)
> +      @template_args = {
> +        site_name: SiteSetting.email_prefix.presence || SiteSetting.title,
> +        base_url: Discourse.base_url,
> +        user_preferences_url: "#{Discourse.base_url}/my/preferences",
> +      }.merge!(@opts)
>
>        if @template_args[:url].present?
>          if @opts[:include_respond_instructions] == false
>            @template_args[:respond_instructions] = ''
>          else
> -          @template_args[:respond_instructions] =
> -            if allow_reply_by_email?
> -              I18n.t('user_notifications.reply_by_email', @template_args)
> -            else
> -              I18n.t('user_notifications.visit_link_to_respond', @template_args)
> -            end
> +          @template_args[:respond_instructions] = if allow_reply_by_email?
> +            I18n.t('user_notifications.reply_by_email', @template_args)
> +          else
> +            I18n.t('user_notifications.visit_link_to_respond', @template_args)
> +          end
>          end
>        end
>      end
> @@ -56,15 +57,15 @@ module Email
>
>      def html_part
>        return unless html_override = @opts[:html_override]
> -      if @opts[:add_unsubscribe_link]
>
> +      if @opts[:add_unsubscribe_link]
>          if response_instructions = @template_args[:respond_instructions]
>            respond_instructions = PrettyText.cook(response_instructions).html_safe
>            html_override.gsub!("%{respond_instructions}", respond_instructions)
>          end
>
>          unsubscribe_link = PrettyText.cook(I18n.t('unsubscribe_link', template_args)).html_safe
> -        html_override.gsub!("%{unsubscribe_link}",unsubscribe_link)
> +        html_override.gsub!("%{unsubscribe_link}", unsubscribe_link)
>        end
>
>        styled = Email::Styles.new(html_override)
> diff --git a/spec/components/email/message_builder_spec.rb b/spec/components/email/message_builder_spec.rb
> index eb03bf5..7515dee 100644
> --- a/spec/components/email/message_builder_spec.rb
> +++ b/spec/components/email/message_builder_spec.rb
> @@ -168,7 +168,8 @@ describe Email::MessageBuilder do
>
>        let(:message_with_unsubscribe) { Email::MessageBuilder.new(to_address,
>                                                                  body: 'hello world',
> -                                                                add_unsubscribe_link: true) }
> +                                                                add_unsubscribe_link: true,
> +                                                                unsubscribe_url: "/t/1234/unsubscribe") }
>
>        it "has an List-Unsubscribe header" do
>          expect(message_with_unsubscribe.header_args['List-Unsubscribe']).to be_present
> ```

</details>

> I had three AI seats argue over my change before shipping it. First objection, from the Chief Engineer: "Confirmed (verified): the HTTP 500 on a missing TopicUser row is reachable in normal use. FR-1's test needs a concrete fixture" (app/controllers/topics_controller.rb:105-107). Try it on yours: npx open-council-cli review

<sub>Reviewed with <a href="https://github.com/goshtasb/OpenCouncil">Open Council</a>: <code>npx open-council-cli review</code></sub>
