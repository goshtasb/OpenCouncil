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
