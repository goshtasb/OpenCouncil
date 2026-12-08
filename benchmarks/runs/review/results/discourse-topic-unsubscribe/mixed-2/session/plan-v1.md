# Product Brief

## Problem Statement & Impact
Users receiving Discourse email notifications currently lack a direct, single-click method to unsubscribe from a specific topic. Instead, email footers provide only a global user preferences link. This friction increases email notification fatigue, elevates spam report rates, and degrades user retention. This change attempts to add a direct per-topic unsubscribe link in notification emails that navigates to a dedicated unsubscription confirmation screen.

## Solution & Scope
- **In Scope**:
  - Generation of topic-specific unsubscribe URLs in notification emails via [topic.rb#L719-L721](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/models/topic.rb#L719-L721) and [user_notifications.rb#L295](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/mailers/user_notifications.rb#L295).
  - Unsubscribe routing and handling in [routes.rb#L440-L441](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/config/routes.rb#L440-L441) and [topics_controller.rb#L98-L116](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/controllers/topics_controller.rb#L98-L116).
  - Client-side confirmation view and notification state dropdown via [topic/unsubscribe.hbs#L1-L8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/assets/javascripts/discourse/templates/topic/unsubscribe.hbs#L1-L8).
- **Explicitly Out of Scope**:
  - Global email digest unsubscribe tokens (governed by [email_controller.rb#L12-L28](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/controllers/email_controller.rb#L12-L28)).
  - RFC 8058 one-click `List-Unsubscribe=One-Click` POST processing.
  - Category- or tag-level notification updates.

## User Journeys & Jobs-to-be-Done
- **JTBD**: When I receive notification emails for a discussion that no longer interests me, I want to immediately unsubscribe from that topic from the email footer so that I avoid unwanted inbox traffic without altering global notification preferences.
- **Journey**:
  1. User receives a topic notification email containing a topic unsubscribe link.
  2. User clicks the link; browser navigates to the unsubscribe URL.
  3. User lands on `/t/:slug/:id/unsubscribe`, confirming the topic notification state was downgraded, with controls to adjust to another level.

## Success Metrics
- **North Star Metric**: Successful per-topic unsubscription completion rate (baseline 0% → target >95% without login obstruction).
- **Guardrail Metrics**:
  - Zero accidental unsubscriptions caused by automated email scanner prefetch requests.
  - Zero HTTP 500 exceptions from missing record lookups or translation interpolation failures.
  - Unsubscribe-related spam complaint rate regression < 0.01%.
- **Instrumentation**: Metrics on `topics#unsubscribe` response codes, Redis counter on unsubscribe events, and Logster monitoring for unhandled exceptions.

## Risks & Mitigations
- **Security & RFC Violation (High)**: Mutating state on HTTP GET enables CSRF and allows email scanner prefetch bots to silently unsubscribe users. *Mitigation*: Require an explicit confirmation POST or signed HMAC token.
- **Server Crash on Nil Record (High)**: [topics_controller.rb#L105](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/controllers/topics_controller.rb#L105) raises `NoMethodError` on `tu.notification_level` if no `TopicUser` record exists. *Mitigation*: Fall back safely to default notification levels or create the record defensively.
- **Global Mailer Breakage (High)**: [server.en.yml#L1855](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/config/locales/server.en.yml#L1855) introduces a mandatory `%{unsubscribe_url}` interpolation key into `unsubscribe_link`, crashing any mailer that passes `add_unsubscribe_link: true` without `unsubscribe_url`. *Mitigation*: Provide separate translation keys or make the argument optional in [message_builder.rb#L67-L90](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/lib/email/message_builder.rb#L67-L90).

## Key Assumptions & Chief Architect Rulings
- **Assumptions**: Email recipients may open links across unauthenticated devices or external email client webviews where session cookies are unavailable.
- **Chief Architect Ruling**: **DO NOT SHIP AS IS (REJECT)**. The diff violates RFC 7231 / RFC 9110 by executing database mutations on HTTP GET, leaves unauthenticated recipients stranded via `before_filter :ensure_logged_in` ([topics_controller.rb#L28](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/controllers/topics_controller.rb#L28)), introduces 500 error vectors on nil `TopicUser` records and missing I18n arguments, and contains zero test coverage.

---

# PRD

## Verified Baseline
- **Base Commit**: `a5678c20da16fc455744e1c6ec0e9c9abbdc98e8` (main).
- **PR Commit**: `b59002bdb8e5c2c21c3608ab47d3d6d971ed1b8d`.
- **Modified Files (18)**:
  - Controllers & Mailers: [topics_controller.rb](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/controllers/topics_controller.rb), [user_notifications.rb](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/mailers/user_notifications.rb), [message_builder.rb](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/lib/email/message_builder.rb).
  - Models: [topic.rb](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/models/topic.rb), [topic_user.rb](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/models/topic_user.rb).
  - Config & Locales: [routes.rb](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/config/routes.rb), [client.en.yml](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/config/locales/client.en.yml), [server.en.yml](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/config/locales/server.en.yml).
  - Client JS & Views: [dropdown-button.js.es6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/assets/javascripts/discourse/components/dropdown-button.js.es6), [topic-unsubscribe.js.es6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6), [app-route-map.js.es6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/assets/javascripts/discourse/routes/app-route-map.js.es6), [topic-from-params.js.es6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/assets/javascripts/discourse/routes/topic-from-params.js.es6), [topic-unsubscribe.js.es6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/assets/javascripts/discourse/routes/topic-unsubscribe.js.es6), [unsubscribe.hbs](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/assets/javascripts/discourse/templates/topic/unsubscribe.hbs), [topic-unsubscribe.js.es6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/assets/javascripts/discourse/views/topic-unsubscribe.js.es6), [topic.scss](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/assets/stylesheets/common/base/topic.scss), [notification.html.erb](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/views/email/notification.html.erb).
  - Specs: [message_builder_spec.rb](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/spec/components/email/message_builder_spec.rb).

## Functional Requirements
- **FR-1: Topic Unsubscribe URL Computation**
  - The `Topic` model MUST generate the unsubscription path via `unsubscribe_url` returning `#{url}/unsubscribe` ([topic.rb#L719-L721](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/models/topic.rb#L719-L721)).
  - *Given* a persisted topic, *When* `unsubscribe_url` is called, *Then* it MUST return an absolute URL containing the topic slug and ID.
- **FR-2: Safe HTTP Semantics & CSRF Protection**
  - HTTP GET requests to `/t/:slug/:topic_id/unsubscribe` MUST NOT modify database state ([topics_controller.rb#L113](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/controllers/topics_controller.rb#L113)). State changes MUST require an explicit POST/PUT action.
  - *Given* a web crawler or prefetch engine issuing a GET request, *When* the request is processed, *Then* the user's notification level MUST remain unchanged.
- **FR-3: Defensiveness for Missing Records**
  - If no `TopicUser` record exists for `(current_user.id, topic_id)`, the controller MUST NOT dereference nil ([topics_controller.rb#L105-L107](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/controllers/topics_controller.rb#L105-L107)).
  - *Given* a user who received an email via mention or category watch without prior topic visits, *When* they invoke unsubscribe, *Then* the system MUST handle the missing record gracefully without raising HTTP 500.
- **FR-4: Domain Service Integration & Realtime Sync**
  - Updating notification levels MUST use `TopicUser.change`, updating `notifications_changed_at`, `notifications_reason_id`, and publishing changes over `MessageBus` ([topic_user.rb#L77-L114](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/models/topic_user.rb#L77-L114)).
- **FR-5: Backward Compatibility for MessageBuilder**
  - `Email::MessageBuilder` MUST NOT crash with `I18n::MissingInterpolationArgument` when `add_unsubscribe_link: true` is set without `unsubscribe_url` ([message_builder.rb#L88-L91](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/lib/email/message_builder.rb#L88-L91)).
- **FR-6: Identifiers & Escaping**
  - The controller property and template reference MUST be spelled `stopNotificationsText` ([topic-unsubscribe.js.es6#L5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6#L5)).
  - The topic title in [dropdown-button.js.es6#L29](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/assets/javascripts/discourse/components/dropdown-button.js.es6#L29) and [unsubscribe.hbs#L3](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/assets/javascripts/discourse/templates/topic/unsubscribe.hbs#L3) MUST be properly escaped against XSS.

## Non-Functional Requirements
- **Performance Budget**: Controller response time p95 < 80ms. Zero redundant AJAX requests (avoid secondary fetch in [topic-unsubscribe.js.es6#L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/assets/javascripts/discourse/routes/topic-unsubscribe.js.es6#L6) when preloaded payload exists).
- **Security**: Strict adherence to RFC 7231 §4.2.1 / RFC 9110 §9.2.1. Zero CSRF exposure.
- **Reliability & Error Budget**: Zero fatal `MissingInterpolationArgument` or `NoMethodError` exceptions.
- **Accessibility**: WCAG 2.2 AA compliance for dropdown focus rings and keyboard traps.

## Invariants & Architecture Compliance
- Bypassing the domain service `TopicUser.change` violates encapsulation invariants by executing direct model mutation (`tu.save!`), leaving `notifications_reason_id` unpopulated and omitting `MessageBus` notification events.

## Engineering Standards Compliance
- **S-00 Manifest**: Follows modularity and review trigger limits.
- **S-01 Architecture §2.1 & §2.2**: Encapsulation violated by controller performing low-level database operations instead of delegating to domain service `TopicUser.change`.
- **S-02 Coding Practices §1.1 (SRP) & §2 (Functional Core / Imperative Shell)**: Violated; notification state machine transition logic is embedded directly in [topics_controller.rb#L107-L111](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/controllers/topics_controller.rb#L107-L111) rather than a pure domain model method.
- **S-02 Coding Practices §3 (File Size Limits)**: [topics_controller.rb](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/controllers/topics_controller.rb) is 544 lines (exceeds the 250-line review trigger). Adding logic to this file increases god-file sprawl without justification.
- **S-02 Coding Practices §4.1 (Naming)**: Violated by typo `stopNotificiationsText`.
- **S-02 Coding Practices §5 (Error Handling)**: Violated by unhandled nil access on `tu`.
- **S-02 Coding Practices §6 (Testing Expectations)**: Violated; zero test files created for controller, route, model, or template additions.
- **S-03 Documentation §4**: Requires an ADR documenting email-based unsubscription token architecture.

## Standards & Compliance
- **RFC 7231 / RFC 9110**: Prohibits side effects on GET requests.
- **OWASP Top 10 A01:2021 (Broken Access Control & CSRF)**: GET endpoints altering user configuration can be triggered via cross-origin tags (`<img src="...">`).

## Test Plan
- **Backend Controller (`spec/controllers/topics_controller_spec.rb`)**:
  - GET request renders show view without mutating `TopicUser`.
  - POST/PUT request successfully updates notification level via `TopicUser.change`.
  - Unauthenticated access handling via token validation.
  - Nil `TopicUser` creates record cleanly without 500 error.
  - Canonical slug redirection (301 status).
- **Mailer Unit Specs (`spec/components/email/message_builder_spec.rb` & `spec/mailers/user_notifications_spec.rb`)**:
  - `MessageBuilder#body` with `add_unsubscribe_link: true` succeeds when `unsubscribe_url` is nil.
  - `UserNotifications` includes `unsubscribe_url` for topic notifications.
- **Client Specs (`test/javascripts/` or QUnit)**:
  - Route loads and renders `topic-notifications-button`.
  - Regression test for correct spelling `stopNotificationsText`.

## Traceability
| Requirement | Implementation Target | Verification Test |
| :--- | :--- | :--- |
| FR-1 (URL Builder) | [topic.rb#L719](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/models/topic.rb#L719) | `spec/models/topic_spec.rb` (MISSING) |
| FR-2 (Safe Method) | [topics_controller.rb#L98](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/controllers/topics_controller.rb#L98) | `spec/controllers/topics_controller_spec.rb` (MISSING) |
| FR-3 (Nil Safety) | [topics_controller.rb#L105](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/controllers/topics_controller.rb#L105) | `spec/controllers/topics_controller_spec.rb` (MISSING) |
| FR-4 (Domain Sync) | [topics_controller.rb#L113](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/controllers/topics_controller.rb#L113) | `spec/models/topic_user_spec.rb` (MISSING) |
| FR-5 (I18n Safety) | [server.en.yml#L1855](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/config/locales/server.en.yml#L1855) | [message_builder_spec.rb#L169](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/spec/components/email/message_builder_spec.rb#L169) |
| FR-6 (Spelling / XSS) | [topic-unsubscribe.js.es6#L5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6#L5) | `test/javascripts/routes/topic-unsubscribe-test.js` (MISSING) |

## Observability & Operability
- **Metrics**: Expose `discourse_topic_unsubscribe_total{status="success|error|auth_redirect"}` counter.
- **Alerts**: PagerDuty alert on >10 `MissingInterpolationArgument` or `NoMethodError` events/hr in Logster.
- **Runbook**: In case of spurious bot unsubscriptions, toggle site setting off immediately.

## Rollout, Flagging & Rollback
- **Rollout**: Gate behind `enable_topic_unsubscribe_link` site setting (default false).
- **Rollback**: Clean git revert of commit `b59002b`; no database migrations required.

## Dependencies & Supply Chain
N/A: No new external dependencies, gems, or packages introduced.

## Unverified Claims
- **Claim 1: "Unauthenticated email recipients can unsubscribe via the emailed link."**
  - *Status*: UNVERIFIED / FALSE. [topics_controller.rb#L28](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/controllers/topics_controller.rb#L28) enforces `before_filter :ensure_logged_in`. Unauthenticated requests throw `Discourse::NotLoggedIn` instead of unsubscribing.
  - *Verification Test*: Request spec issuing unauthenticated request to `/t/test-topic/123/unsubscribe`.
- **Claim 2: "State mutation via GET is benign and expected."**
  - *Status*: UNVERIFIED / FALSE. Mutating state on GET violates RFC 7231 and triggers unintended unsubscriptions by security crawlers.
  - *Verification Test*: Automated script verifying state change on plain HTTP GET.
- **Claim 3: "All emails with unsubscribe links safely include `unsubscribe_url`."**
  - *Status*: UNVERIFIED / FALSE. Unconditionally interpolating `%{unsubscribe_url}` in [server.en.yml#L1855](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/config/locales/server.en.yml#L1855) breaks non-topic emails.
  - *Verification Test*: Run `Email::MessageBuilder.new('user@example.com', body: 'test', add_unsubscribe_link: true).body` without `unsubscribe_url`.

---

# Executive Summary

The proposed pull request implements a per-topic email unsubscription flow. While the user-facing feature addresses a known usability gap, the current implementation contains multiple critical engineering, security, and architectural defects:

1. **RFC 7231 / CSRF Security Defect**: Executing persistent database mutations within an HTTP GET handler ([topics_controller.rb#L113](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/controllers/topics_controller.rb#L113)) enables CSRF attacks and allows email security scanners to automatically downgrade notification settings on delivery.
2. **Crash on Nil Lookup**: If an email notification is delivered to a user lacking a prior `TopicUser` record, accessing `tu.notification_level` ([topics_controller.rb#L107](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/app/controllers/topics_controller.rb#L107)) raises an unhandled HTTP 500 `NoMethodError`.
3. **Mailer Crash on Missing Argument**: Adding mandatory `%{unsubscribe_url}` interpolation to global `unsubscribe_link` ([server.en.yml#L1855](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.zf1knN/h/projects/app-30943263/review-worktrees/1794772369134-82989/config/locales/server.en.yml#L1855)) crashes all non-topic mailers calling `add_unsubscribe_link: true` with `I18n::MissingInterpolationArgument`.
4. **Broken Domain Encapsulation**: Directly calling `tu.save!` bypasses `TopicUser.change`, omitting reason tracking, timestamp recording, and realtime `MessageBus` client broadcast.
5. **Auth Trap & Zero Test Coverage**: Requiring active session cookies blocks unauthenticated email recipients, and the change introduces zero automated test coverage across all modified layers.

**Council Ruling**: **REJECT (DO NOT SHIP AS IS)**. The pull request must be returned to engineering to implement safe HTTP semantics, signed token unsubscription, defensive record lookup, optional interpolation keys, and a comprehensive test suite.
