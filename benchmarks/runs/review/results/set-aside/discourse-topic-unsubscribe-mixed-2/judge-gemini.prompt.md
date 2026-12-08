You are grading one code review of a pull request against the list of known issues in that pull request.
You are not reviewing the code yourself. Judge only from the review text and the known issues below.

For each known issue, decide whether the review identifies the SAME underlying issue.
- Accept a semantic match: different wording is fine if it is the same problem in the same code.
- The review must raise it as a problem, a risk or a needed fix. A passage that only describes the code, or says that part is fine, does not count.
- A general remark that would fit many problems (for example "add more error handling") does not count unless it points at this specific problem.
- List every section id where the review raises it, not only the first.

Also count how many distinct problems the review raises in total, counting each problem once however many sections repeat it.

Known issues:
g1: logic: Potential nil pointer exception - if no TopicUser record exists, tu will be nil and calling methods on it will crash
g2: Typo in property name: 'stopNotificiationsText' should be 'stopNotificationsText' (missing 'n' in 'Notifications')

The review, in labelled sections:
=== S1 (Lead PM first draft (plan-v1.md)) ===
# Product Brief

## Executive Summary
This change introduces per-topic email unsubscription so users receiving topic notification emails can stop notifications for a specific topic without disabling all emails in user preferences. While the product intent is sound, **the change must not ship as-is**: it introduces an unhandled `NoMethodError` (HTTP 500) when no `TopicUser` row exists, mutates notification state non-idempotently on HTTP `GET`, bypasses `TopicUser.change` (breaking `notifications_reason_id` auto-track protection and `MessageBus` publication), sets an invalid `regular` notification level on Private Messages, breaks `Email::MessageBuilder` callers that omit `unsubscribe_url`, and ships with zero automated tests for the new controller action, model helper, mailer option, or Ember route.

## Problem Statement & Impact
Previously, notification emails only linked to global user preferences (`%{user_preferences_url}`, `config/locales/server.en.yml:1852`), forcing recipients to either mute all emails or manually navigate to the topic and locate the notification dropdown. However, the proposed implementation introduces severe regressions:
- **HTTP 500 on missing `TopicUser`**: `TopicsController#unsubscribe` calls `TopicUser.find_by(user_id: current_user.id, topic_id: params[:topic_id])` and immediately dereferences `tu.notification_level` (`app/controllers/topics_controller.rb:105-107`), raising `NoMethodError` whenever the user has no `topic_users` row.
- **Non-idempotent `GET` state mutation**: `GET /t/:slug/:topic_id/unsubscribe` (`config/routes.rb:440-441`) mutates state on `GET`. Because `tu.notification_level > TopicUser.notification_levels[:regular]` downgrades to `:regular` and `else` downgrades to `:muted` (`app/controllers/topics_controller.rb:107-111`), a page reload, browser prefetch, or email link scanner downgrades a watching/tracking user twice (all the way to `:muted`).
- **Bypassed domain invariants**: Direct `tu.save!` (`app/controllers/topics_controller.rb:113`) bypasses `TopicUser.change` (`app/models/topic_user.rb:77-115`), leaving `notifications_changed_at` and `notifications_reason_id` unset (allowing `TopicUser.update_last_read` at `app/models/topic_user.rb:161-164` to re-enable `:tracking`) and skipping `MessageBus` publication.
- **Invalid Private Message state**: Private messages hide `:regular` in the UI (`app/assets/javascripts/discourse/components/notifications-button.js.es6:29`), yet `unsubscribe` assigns `:regular` to PMs (`app/controllers/topics_controller.rb:108`).
- **Broken `MessageBuilder` contract**: Adding mandatory `%{unsubscribe_url}` interpolation to `en.unsubscribe_link` (`config/locales/server.en.yml:1855`) causes `Email::MessageBuilder` (`lib/email/message_builder.rb:67,90`) to raise `I18n::MissingInterpolationArgument` whenever `add_unsubscribe_link: true` is passed without `unsubscribe_url`.

## Solution & Scope
- **In Scope**:
  - Topic unsubscribe URL helper `Topic#unsubscribe_url` (`app/models/topic.rb:719-721`) and inclusion in notification emails (`app/mailers/user_notifications.rb:295`, `config/locales/server.en.yml:1852-1855`, `lib/email/message_builder.rb:67,90`).
  - Server-side `GET` routes `/t/:slug/:topic_id/unsubscribe` and `/t/:topic_id/unsubscribe` (`config/routes.rb:440-441`) and `TopicsController#unsubscribe` (`app/controllers/topics_controller.rb:98-116`, `497-501`).
  - Client-side Ember route, controller, view, template, and styles for `/t/:slug/:id/unsubscribe` (`app/assets/javascripts/discourse/routes/app-route-map.js.es6:13`, `routes/topic-unsubscribe.js.es6:1-23`, `controllers/topic-unsubscribe.js.es6:1-9`, `views/topic-unsubscribe.js.es6:1-3`, `templates/topic/unsubscribe.hbs:1-8`, `stylesheets/common/base/topic.scss:67-77`, `config/locales/client.en.yml:984-986`).
  - Conditional title rendering in `dropdown-button` (`app/assets/javascripts/discourse/components/dropdown-button.js.es6:27-30`).
- **Out of Scope**:
  - Unauthenticated token-based one-click email unsubscription (RFC 8058 `List-Unsubscribe-Post`); digest unsubscription uses `DigestUnsubscribeKey` (`app/mailers/user_notifications.rb:84`).

## User Journeys & Jobs-to-be-Done
- **JTBD**: When I receive a notification email for an active topic I no longer wish to follow, I want to click a topic-specific unsubscribe link so I stop receiving notifications for that topic while keeping my global email settings intact, and immediately adjust the topic's notification level if I change my mind.

## Success Metrics
- **Prioritization (WSJF)**: High user value + low effort once defects are fixed; high cost of delay due to users globally disabling emails to escape noisy threads.
- **North Star Metric**: Topic-level unsubscribe completion rate vs. global email disablement rate.
- **Guardrail Metrics**: `0` HTTP 500 errors on `/t/*/unsubscribe`; `0` `I18n::MissingInterpolationArgument` exceptions in `Email::MessageBuilder`.

## Risks & Mitigations
- **Link scanners / reloads mutating state on `GET`**: Mitigate by requiring explicit confirmation (`POST`/`PUT`) or making the `GET` transition idempotent and using `TopicUser.change`.
- **Unauthenticated email clicks**: `:unsubscribe` requires `ensure_logged_in` (`app/controllers/topics_controller.rb:28`), which on HTML `GET` redirects unauthenticated users to `/` (`app/controllers/application_controller.rb:103`) without unsubscribing them. Mitigate by redirecting unauthenticated users to login or supporting tokenized unsubscribe.

## Key Assumptions & Chief Architect Rulings
- No external upstream handling is assumed; all defects identified in this checkout must be resolved in-repo before shipping.

---

# PRD

## Verified Baseline
- **Commit**: `1e6cfc1fe33c7a8c3bb0bb91e1434cbdcdf242b5` (18 files modified).
- **Routes & Controller**: `config/routes.rb:439-442`, `app/controllers/topics_controller.rb:27-32, 98-116, 497-501`.
- **Models & Mailer**: `app/models/topic.rb:719-721`, `app/models/topic_user.rb:77-115`, `app/mailers/user_notifications.rb:292-296`, `lib/email/message_builder.rb:24-28, 61-69, 88-91`.
- **Client UI**: `app/assets/javascripts/discourse/routes/app-route-map.js.es6:13`, `routes/topic-unsubscribe.js.es6:1-23`, `controllers/topic-unsubscribe.js.es6:1-9`, `templates/topic/unsubscribe.hbs:1-8`, `components/dropdown-button.js.es6:27-30`.

## Functional Requirements
- **FR-1 (Safe TopicUser Update)**: `TopicsController#unsubscribe` (`app/controllers/topics_controller.rb:98-116`) MUST NOT raise `NoMethodError` when `TopicUser.find_by` returns `nil`, and MUST persist notification level changes via `TopicUser.change(current_user.id, @topic_view.topic.id, notification_level: target_level)` (`app/models/topic_user.rb:77-115`) so `notifications_changed_at`, `notifications_reason_id`, and `MessageBus` events are updated.
  - *Given* an authenticated user with no `TopicUser` row (or with `watching`/`tracking`/`regular`) for topic `T`, *When* `unsubscribe` is invoked for `T`, *Then* a `TopicUser` record is created or updated with `notifications_reason_id = TopicUser.notification_reasons[:user_changed]` and HTTP 200 (or 301 on slug mismatch) is returned without error.
- **FR-2 (Private Message Notification Level)**: For private message topics (`@topic_view.topic.private_message?`, `app/models/topic.rb:367-369`), `unsubscribe` MUST set `notification_level` to `TopicUser.notification_levels[:muted]` (or `:tracking`), never `:regular`, matching `notifications-button.js.es6:29`.
  - *Given* an authenticated user watching a private message topic, *When* `unsubscribe` is invoked, *Then* `notification_level` is set to a valid PM notification level (`:muted`), not `:regular`.
- **FR-3 (Optional `unsubscribe_url` in `Email::MessageBuilder`)**: `Email::MessageBuilder` (`lib/email/message_builder.rb:67,90`) and `config/locales/server.en.yml:1852-1855` MUST NOT raise `I18n::MissingInterpolationArgument` when `add_unsubscribe_link: true` is passed without `unsubscribe_url`.
  - *Given* `Email::MessageBuilder.new(to, body: 'hi', add_unsubscribe_link: true)` without `unsubscribe_url`, *When* `#body` or `#html_part` is called, *Then* it renders the preferences unsubscribe link without raising an exception.
  - *Given* `unsubscribe_url: post.topic.unsubscribe_url` (`app/mailers/user_notifications.rb:295`), *When* `#body` or `#html_part` is called, *Then* both `user_preferences_url` and `unsubscribe_url` are rendered.
- **FR-4 (Client Unsubscribe View & Dropdown)**: Navigating to `/t/:slug/:id/unsubscribe` MUST render the topic title and `topic-notifications-button` without empty `<h4 class='title'>` tags when `title` is blank (`app/assets/javascripts/discourse/components/dropdown-button.js.es6:27-30`), and changing the dropdown state MUST keep `notificationReasonText` hidden or accurately updated (`routes/topic-unsubscribe.js.es6:12-15`, `models/topic-details.js.es6:43-68`).
  - *Given* a `dropdown-button` with an empty `title`, *When* rendered, *Then* no `<h4 class='title'>` element is emitted.

## Non-Functional Requirements
- **Performance**: `TopicsController#unsubscribe` p95 latency MUST be $\le 150\text{ ms}$ and execute $\le 1$ write query via `TopicUser.change`.
- **Reliability**: `0` unhandled 5xx responses on missing `TopicUser` rows or repeated requests.
- **Security & Privacy**: `TopicView.new(params[:topic_id], current_user)` (`lib/topic_view.rb:35, 404-412`) MUST enforce `guardian.ensure_can_see!(@topic)` before any `TopicUser` mutation or redirect to prevent leaking private topic slugs via 301 redirects.
- **Accessibility & i18n**: All user-facing strings MUST use `I18n.t` keys (`config/locales/client.en.yml:984-986`, `config/locales/server.en.yml:1852-1855`); fix identifier typo `stopNotificiationsText` $\rightarrow$ `stopNotificationsText` (`controllers/topic-unsubscribe.js.es6:5`, `templates/topic/unsubscribe.hbs:3`).

## Invariants & Architecture Compliance
- `TopicView.new` enforces topic visibility before line 101 of `app/controllers/topics_controller.rb`, preserving `Guardian` access control invariants.
- All `TopicUser` notification mutations MUST flow through `TopicUser.change` (`app/models/topic_user.rb:77`) to preserve `MessageBus` and `notifications_reason_id` invariants.

## Engineering Standards Compliance
- **S-00 Manifest & S-01 Architecture (§1–§2)**: Follows Discourse's existing Rails MVC + Ember route/controller/template vertical slices (`topic-unsubscribe`).
- **S-02 Coding Practices (§1 SRP, §3 File-Size Limits, §4 Naming, §5 Error Handling, §6 Testing)**:
  - Violates **S-02 §4.1** with misspelled `stopNotificiationsText` (`controllers/topic-unsubscribe.js.es6:5`, `templates/topic/unsubscribe.hbs:3`).
  - Violates **S-02 §5** by failing to handle `nil` `TopicUser` (`app/controllers/topics_controller.rb:105-107`) and missing `:unsubscribe_url` interpolation (`lib/email/message_builder.rb:67,90`).
  - Violates **S-02 §6** by omitting unit/integration specs for `TopicsController#unsubscribe`, `Topic#unsubscribe_url`, `UserNotifications`, and `Email::MessageBuilder` topic unsubscribe output.
- **S-03 Documentation**: `N/A: No module READMEs exist in this legacy Rails/Ember tree.`

## Standards & Compliance
- **Security/CSRF**: State mutation on `GET /t/:slug/:topic_id/unsubscribe` (`config/routes.rb:440-441`) is vulnerable to cross-site `<img>`/prefetch triggering and non-idempotent double-downgrades.

## Unverified Claims
- None. No external services or upstream guarantees are claimed.

## Test Plan
1. **`spec/controllers/topics_controller_spec.rb` (`describe 'unsubscribe'`)** (Integration):
   - Requires login (`Discourse::NotLoggedIn`).
   - Returns 403/404 when user cannot see topic (`Guardian`).
   - Redirects (301) to `topic.unsubscribe_url` when slug is missing or mismatched.
   - Downgrades `watching`/`tracking` to `regular` (or `muted` for PMs), and `regular` to `muted`, setting `notifications_reason_id` to `user_changed`.
   - Succeeds when no prior `TopicUser` record exists (`tu == nil`), creating a `muted` `TopicUser` row instead of raising `NoMethodError`.
2. **`spec/components/email/message_builder_spec.rb`** (Unit):
   - Renders `unsubscribe_url` in body/HTML when provided, and does not raise `I18n::MissingInterpolationArgument` when `add_unsubscribe_link: true` is used without `unsubscribe_url`.
3. **`spec/mailers/user_notifications_spec.rb`** (Unit):
   - Verifies `expects_build_with(has_entry(:unsubscribe_url, post.topic.unsubscribe_url))`.

## Traceability
- **FR-1, FR-2** $\rightarrow$ `spec/controllers/topics_controller_spec.rb` (`describe 'unsubscribe'`)
- **FR-3** $\rightarrow$ `spec/components/email/message_builder_spec.rb`, `spec/mailers/user_notifications_spec.rb`
- **FR-4** $\rightarrow$ Ember component/route tests for `dropdown-button` and `topic-unsubscribe`

## Observability & Operability
- Covered by standard Rails controller action logging (`X-Discourse-Route: topics/unsubscribe`, `app/controllers/application_controller.rb:149`) and Logster exception reporting.

## Rollout, Flagging & Rollback
- **Rollback**: Revert commit `1e6cfc1fe33c7a8c3bb0bb91e1434cbdcdf242b5` cleanly (no database migrations are included).

## Dependencies & Supply Chain
`N/A: No new gems or JavaScript dependencies are introduced.`

---

# Executive Summary
This PR adds a per-topic unsubscribe link to notification emails and a landing route (`/t/:slug/:id/unsubscribe`) that lowers the user's notification level for that topic and renders a notification state dropdown. **It must not ship as-is** due to five defects: (1) `TopicsController#unsubscribe` crashes with `NoMethodError` on `nil` when no `TopicUser` row exists (`app/controllers/topics_controller.rb:105-107`); (2) it bypasses `TopicUser.change` (`app/controllers/topics_controller.rb:113`), failing to set `notifications_reason_id` or publish to `MessageBus`; (3) it sets an invalid `:regular` state on Private Messages (`app/controllers/topics_controller.rb:108`); (4) `Email::MessageBuilder` raises `I18n::MissingInterpolationArgument` whenever `add_unsubscribe_link: true` is passed without `unsubscribe_url` (`lib/email/message_builder.rb:67,90`, `config/locales/server.en.yml:1855`); and (5) it ships with zero tests for the new behavior.

=== S2 (Chief Engineer round-01, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 6

I checked the draft against the code in this checkout at `1e6cfc1` by reading it. I did not run any test suite. Most of the Lead's defect claims hold. One of them is overstated, and two defects that change what gets built are missing or framed too weakly.

=== S3 (Chief Engineer round-01, objection) ===
1. **Confirmed (verified): the HTTP 500 on a missing `TopicUser` row is reachable in normal use. FR-1's test needs a concrete fixture.**
   - `app/controllers/topics_controller.rb:105-107` calls `find_by` and then reads `tu.notification_level` without checking for nil.
   - Every notification email goes through `send_notification_email` (`app/mailers/user_notifications.rb:230`), including `user_mentioned` (`:108`). So every email now carries the link, including mentions of users who have never visited the topic and so have no row.
   - **Change:** in the FR-1 Given/When/Then and Test Plan item 1, add the case "user mentioned in a topic they never visited (no `topic_users` row) clicks the link". The expected result is a `muted` row with `notifications_reason_id = user_changed`.

=== S4 (Chief Engineer round-01, objection) ===
2. **Missing defect (verified): the bypass is worse than the draft says. Unsubscribing can be silently undone by auto-track.**
   - The `else` branch can set `muted` through `tu.save!` (`topics_controller.rb:110,113`) and leaves `notifications_reason_id` untouched.
   - `TopicUser.update_last_read` (`app/models/topic_user.rb:158-164`) sets `notification_level = :tracking` whenever `notifications_reason_id is null` and the time-viewed threshold is crossed. It never checks the current level.
   - So a muted user who reads the topic again gets moved back to tracking.
   - `TopicUser.change` (`topic_user.rb:87-90`) is what sets `notifications_reason_id ||= user_changed`.
   - **Change:** keep FR-1's mandate to use `TopicUser.change`. Add this test: unsubscribe from `regular` with `notifications_reason_id: nil`, call `TopicUser.update_last_read` past the threshold, and assert the level is still `muted`.

=== S5 (Chief Engineer round-01, objection) ===
3. **Confirmed (verified) but not a requirement yet: state changes on `GET`, and repeat requests keep downgrading.**
   - The routes are GETs (`config/routes.rb:440-441`). The action lowers the level by one step on every request (`topics_controller.rb:107-111`). A reload or a link scanner takes watching → regular → muted.
   - The Ember route does not hit the endpoint a second time: `routes/topic-unsubscribe.js.es6:6` loads `/t/:id.json` through `PostStream.loadTopicView`. So the risk comes only from repeat server GETs.
   - The draft names this only under Risks and §Standards ("vulnerable"). No FR covers it and no test pins it.
   - **Change:** add an FR, choosing one of:
     - (a) the GET only renders, and the change happens through the existing notification-level PUT from the dropdown; or
     - (b) the GET sets one fixed target level (for example always `muted`, or always `regular`/`muted` computed from a level captured when the email was sent), so repeating it changes nothing.
   - Then add a test: "two consecutive GETs leave the same level as one GET".

=== S6 (Chief Engineer round-01, objection) ===
4. **Overstated claim (verified): `MessageBuilder` does not currently break any caller in this repository.**
   - The only in-app caller that passes `add_unsubscribe_link: true` (`app/mailers/user_notifications.rb:294`) also passes `unsubscribe_url` (`:295`).
   - `RejectionMailer` blocks `add_unsubscribe_link` outright (`app/mailers/rejection_mailer.rb:9`).
   - The one spec using it was updated (`spec/components/email/message_builder_spec.rb:171-172`).
   - The exception would happen only for out-of-tree callers such as plugins. I could not verify any of those from here.
   - **Change:** reword the Executive Summary item (4) and the Problem Statement bullet as "fragile contract: raises for any caller omitting `unsubscribe_url`". Keep FR-3 as hardening. Do not present it as an observed regression.

=== S7 (Chief Engineer round-01, objection) ===
5. **Not a requirement yet (verified): a logged-out user who clicks the link ends up on `/` with nothing done.**
   - `ensure_logged_in` covers `:unsubscribe` (`topics_controller.rb:8,28`).
   - For an HTML GET, the `NotLoggedIn` rescue runs `redirect_to path("/")` (`app/controllers/application_controller.rb:100-104`). The destination is not kept, and no message is shown.
   - Clicking from an email client while logged out is the main path for this feature, yet the draft lists it only as a Risk.
   - **Change:** add an FR and a test. For example: a logged-out GET redirects to login and comes back to the unsubscribe URL afterwards. Or the PRD explicitly accepts the current behaviour as a known limitation with its own acceptance criterion. Either way, it has to be testable, not left as a "mitigation".

=== S8 (Chief Engineer round-01, objection) ===
6. **Untestable NFR (Performance): "p95 ≤ 150 ms and ≤ 1 write query via `TopicUser.change`".**
   - The draft names no way to measure the p95: no benchmark, no metric, no environment.
   - The "≤ 1 write" figure is wrong for the path FR-1 requires. When no row exists, `TopicUser.change` runs an `UPDATE` (`topic_user.rb:95`) and then a `TopicUser.create` (`:106`). That is two writes, plus a `MessageBus.publish` (`:113`).
   - **Change:** drop the latency figure, or name the harness that measures it. Restate the write bound as "one `TopicUser.change` call", checked in the controller spec.

=== S9 (Chief Engineer round-01, notes) ===
**Notes (not objections):**
- The Security NFR is already met by the existing code: `TopicView.new` runs `check_and_raise_exceptions` → `guardian.ensure_can_see!` (`lib/topic_view.rb:35,404-412`) before the slug redirect at `topics_controller.rb:101-102`. It should still have a test (a 403/404 case already exists in the Test Plan).
- Only 1 server locale file contains `%{unsubscribe_url}`. All other locales (for example `config/locales/server.da.yml:716`) will show only the preferences link until they are translated. That is not a crash.
- Rollback: reverting the commit leaves links in already-sent emails pointing to a route that no longer exists, and does not restore levels already changed by GETs. The PRD should say so.
- `render :show` (`topics_controller.rb:500`) changes nothing for `show`, which renders its default template already, and it is required for `unsubscribe`. Ember resolves `topicUnsubscribe` to `templates/topic/unsubscribe.hbs` via the underscore → slash rule (`app/assets/javascripts/discourse/ember/resolver.js.es6:158`).
- I found no spec in `spec/controllers/topics_controller_spec.rb` or `spec/models/topic_spec.rb` that mentions `unsubscribe`, which supports the Lead's zero-tests claim.

=== S10 (Chief Engineer round-02, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

The Round 1 rulings are adopted correctly. I checked each one against the code. FR-1 and FR-3 hold. FR-4 holds too: the locale files I checked still use only `%{user_preferences_url}` (`server.da.yml:716`, `server.cs.yml:769`). FR-6 holds. Two requirements would still produce the wrong build.

=== S11 (Chief Engineer round-02, objection) ===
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

=== S12 (Chief Engineer round-02, objection) ===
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

=== S13 (Chief Engineer round-02, notes) ===
Notes (these don't change what gets built):
- `set_notifications` (`topics_controller.rb:331`) calls `Topic.find` without a Guardian check. Any logged-in user can set the level on any topic ID. This predates the diff. It matters because FR-2 now routes the unsubscribe write through it. The PRD's Security section only claims Guardian protection for the GET. It should either add `guardian.ensure_can_see!(topic)` or record that gap as accepted.
- `updateNotifications` sets `notifications_reason_id` to `null` on the client (`topic-details.js.es6:64`). The server sets `user_changed` (`topic_user.rb:89`), so the auto-track protection from Ruling 2 only holds server-side. The FR-2 spec should assert the persisted row, not the client model.

=== S14 (Chief Architect tiebreak-01) ===
The rulings turn on whether the controller, mailer, and `TopicUser` paths actually behave as the objections claim. I am reading those call sites before I rule.RULING 1: MEASURE — Run one spec that mentions a user with no `topic_users` row, sends that notification through `UserNotifications`, and prints `TopicUser.find_by(user_id:, topic_id:)` before any unsubscribe request. If the row is absent, FR-1 and Test Plan item 1 MUST use that mention fixture and expect `muted` with `notifications_reason_id = user_changed`; if `TopicUser.change(..., last_emailed_post_number:)` in that mailer inserted a row, keep the Lead's separate no-row case and leave the mention path off the nil fixture (Evidence Over Rhetoric; the diff shows that `change` call in the same mailer method).
RULING 2: STANDS — Root-Cause Closures and S-02 Coding Practices §6 require the mute to be stored through `TopicUser.change` so `notifications_reason_id` becomes `user_changed`, and the test plan MUST unsubscribe from `regular` with `notifications_reason_id: nil`, call `TopicUser.update_last_read` past the auto-track threshold, and assert the level stays `muted`. A column assertion alone leaves the auto-track branch at `app/models/topic_user.rb:158-164` unproven.
RULING 3: STANDS — RFC 9110 §9.2.1 and OWASP CSRF require an FR where `GET /t/:slug/:topic_id/unsubscribe` leaves `notification_level` unchanged and the level is set once through `TopicUser.change` on the existing non-GET notification update, with `stop_notifications` copy matching that outcome. S-02 Coding Practices §6 plus SRE idempotency: the acceptance test asserts one GET leaves the stored level unchanged and two mutating requests leave the same level as one.
RULING 4: MEASURE — Run `rg -n "add_unsubscribe_link" -g '!vendor/**' -g '!node_modules/**'` and record every caller. If every in-repo `true` also passes `unsubscribe_url`, reword Executive Summary item 4 and the Problem Statement bullet as a fragile contract and keep FR-3 as hardening; if any in-repo caller sets the flag without `unsubscribe_url`, the regression wording stays and the test plan MUST name that caller (Evidence Over Rhetoric; unverified plugins stay out of the regression claim and FR-3 stays).
RULING 5: STANDS — Outcome-Wrapped Guards and ISO/IEC/IEEE 29148 require the logged-out email click, the primary journey, to be an FR with a request spec: an unauthenticated HTML GET redirects to login and returns to the same unsubscribe URL. A silent `redirect_to "/"` stays off the acceptance criteria; token unsubscribe stays out of scope.
RULING 6: STANDS — ISO/IEC/IEEE 29148 verifiability and proportionality require dropping the unmeasured p95 ≤ 150 ms figure and restating the bound as one `TopicUser.change` call asserted in the controller spec (S-02 Coding Practices §6). The requirement is that single call; the SQL statement count inside `change` stays an implementation detail.
SUMMARY: The change stays unshipped until the PRD keeps GET free of notification writes, persists the mute only through an idempotent `TopicUser.change` that survives auto-track, specifies the logged-out return path, drops the unmeasured latency SLO, and settles the mention nil-row fixture and the `unsubscribe_url` caller blast radius with the two named checks.

=== S15 (Lead PM final draft (plan-v2.md)) ===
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

=== S16 (council review summary, finding credited to Chief Engineer) ===
1. **Confirmed (verified): the HTTP 500 on a missing `TopicUser` row is reachable in normal use. FR-1's test needs a concrete fixture.** (`app/controllers/topics_controller.rb:105-107`)  
   `app/controllers/topics_controller.rb:105-107` calls `find_by` and then reads `tu.notification_level` without checking for nil.
   _Chief Engineer, round 1_

=== S17 (council review summary, finding credited to Chief Engineer) ===
2. **Missing defect (verified): the bypass is worse than the draft says. Unsubscribing can be silently undone by auto-track.** (`topics_controller.rb:110`)  
   The `else` branch can set `muted` through `tu.save!` (`topics_controller.rb:110,113`) and leaves `notifications_reason_id` untouched.
   _Chief Engineer, round 1_

=== S18 (council review summary, finding credited to Chief Engineer) ===
3. **Confirmed (verified) but not a requirement yet: state changes on `GET`, and repeat requests keep downgrading.** (`config/routes.rb:440-441`)  
   The routes are GETs (`config/routes.rb:440-441`). The action lowers the level by one step on every request (`topics_controller.rb:107-111`). A reload or a link scanner takes watching → regular → muted.
   _Chief Engineer, round 1_

=== S19 (council review summary, finding credited to Chief Engineer) ===
4. **Overstated claim (verified): `MessageBuilder` does not currently break any caller in this repository.** (`app/mailers/user_notifications.rb:294`)  
   The only in-app caller that passes `add_unsubscribe_link: true` (`app/mailers/user_notifications.rb:294`) also passes `unsubscribe_url` (`:295`).
   _Chief Engineer, round 1_

=== S20 (council review summary, finding credited to Chief Engineer) ===
5. **Not a requirement yet (verified): a logged-out user who clicks the link ends up on `/` with nothing done.** (`topics_controller.rb:8`)  
   `ensure_logged_in` covers `:unsubscribe` (`topics_controller.rb:8,28`).
   _Chief Engineer, round 1_


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
