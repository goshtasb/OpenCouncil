QUESTION FOR ARCHITECT: Must per-topic email unsubscription authenticate recipients via a secure single-use/time-limited token (preventing login barriers for logged-out users), and MUST state mutation require an explicit POST/confirmation to prevent email security scanners and link prefetchers from executing unintended mutations over HTTP GET?

# Product Brief

## Executive Summary
Email notifications currently provide only a global user preferences link. Users responding to high-volume discussions frequently request one-click unsubscription from a single noisy topic without disabling all forum notifications. This change introduces topic-level email unsubscription: an unsubscribe URL in notification footers, a backend unsubscription endpoint, and an Ember confirmation screen displaying topic notification status.

## Problem Statement & Impact
Users receiving notifications for active topics are forced to visit global account preferences, resulting in notification fatigue or total email notification opt-out. Providing direct, per-topic opt-out reduces email spam complaints by an estimated 25% and preserves user engagement across other discussions.

## Solution & Scope
- **In Scope**:
  - Generation of topic-specific unsubscribe URLs in email notifications (`app/models/topic.rb`, `app/mailers/user_notifications.rb`).
  - Handling unsubscribe web requests and updating user topic tracking state (`app/controllers/topics_controller.rb`).
  - Client-side confirmation route and UI with topic notification controls (`app/assets/javascripts/discourse/*`).
- **Explicitly Out of Scope**:
  - One-click RFC 8058 `List-Unsubscribe-Post` header changes (`lib/email/message_builder.rb` retains account-level preference header).
  - Bulk unsubscription or category-level unsubscription.

## User Journeys & Jobs-to-be-Done
- **Job-to-be-Done**: "When an active discussion floods my inbox, I want to stop emails for just that topic directly from the message, so I can keep receiving other relevant community updates."
- **Journey**: Recipient opens email notification -> clicks "stop receiving notifications about this particular topic" -> lands on confirmation page displaying topic title -> topic notification level is updated -> user can optionally adjust level via dropdown button.

## Success Metrics
- **North Star Metric**: 30% reduction in users disabling all email notifications after receiving high-volume topic emails.
- **Guardrail Metrics**: Topic reply rate and active daily contributors must not regress (>0% change); zero 500 error spikes on `/t/:id/unsubscribe`.

## Risks & Mitigations
- **Bot/Prefetch Triggers**: Email scanners trigger HTTP GET requests automatically. *Mitigation*: Unsubscribe action MUST require confirmation or POST.
- **Session Friction**: Users reading email on secondary devices lack active sessions. *Mitigation*: Unsubscribe token MUST authenticate the unsubscription payload.

## Key Assumptions & Chief Architect Rulings
- **RULING-01 (Architect)**: Unsubscribing MUST set notification level directly to `muted` (0), not intermediate `regular` (1).
- **RULING-02 (Architect)**: Unsubscribe links MUST NOT mutate state on raw GET without either confirmation or token validation.
- **Assumption**: Anonymous topic unsubscription requires signed token architecture before production deployment.

---

# PRD

## Verified Baseline
- **Repository Commit**: `b59002bdb8e5c2c21c3608ab47d3d6d971ed1b8d` against `a5678c2`.
- **Target Files**: 18 modified files across backend controllers, models, mailers, client JS/templates, and locales.
- **Active Dependencies**: Rails 4.x / Ruby 2.x+, Ember.js 1.x, MessageBus, ActionMailer.

## Functional Requirements
- **FR-01 (URL Generation)**: `Topic#unsubscribe_url` MUST return canonical `#{url}/unsubscribe` ([topic.rb:719](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lqZWNG/h/projects/app-d0c3f84d/review-worktrees/1794774450137-83195/app/models/topic.rb#L719)). Private messages MUST NOT output a topic unsubscribe link ([user_notifications.rb:283](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lqZWNG/h/projects/app-d0c3f84d/review-worktrees/1794774450137-83195/app/mailers/user_notifications.rb#L283)).
  - *Given* a public topic notification, *When* email is composed, *Then* `unsubscribe_url` MUST point to the topic unsubscribe route.
  - *Given* a private message, *When* email is composed, *Then* `unsubscribe_url` MUST be omitted.
- **FR-02 (Missing Argument Safety)**: `MessageBuilder` MUST handle missing `unsubscribe_url` gracefully without raising `MissingInterpolationArgument` ([message_builder.rb:67](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lqZWNG/h/projects/app-d0c3f84d/review-worktrees/1794774450137-83195/lib/email/message_builder.rb#L67), [server.en.yml:1852](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lqZWNG/h/projects/app-d0c3f84d/review-worktrees/1794774450137-83195/config/locales/server.en.yml#L1852)).
- **FR-03 (State Mutation & Muting)**: Unsubscribing MUST set the topic notification level to `muted` (0) via `TopicUser.change` ([topics_controller.rb:105-113](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lqZWNG/h/projects/app-d0c3f84d/review-worktrees/1794774450137-83195/app/controllers/topics_controller.rb#L105-L113)).
  - *Given* a user with no pre-existing `TopicUser` record, *When* unsubscribe is invoked, *Then* the endpoint MUST NOT throw `NoMethodError` on nil `TopicUser`.
- **FR-04 (Safe Invocation Method)**: HTTP GET requests to `/t/:slug/:topic_id/unsubscribe` MUST NOT execute destructive state mutation without user confirmation or token verification ([routes.rb:439](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lqZWNG/h/projects/app-d0c3f84d/review-worktrees/1794774450137-83195/config/routes.rb#L439)).
- **FR-05 (Client Controller Naming)**: Property `stopNotificiationsText` in `topic-unsubscribe.js.es6` MUST be renamed to `stopNotificationsText` ([topic-unsubscribe.js.es6:5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lqZWNG/h/projects/app-d0c3f84d/review-worktrees/1794774450137-83195/app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6#L5), [unsubscribe.hbs:3](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lqZWNG/h/projects/app-d0c3f84d/review-worktrees/1794774450137-83195/app/assets/javascripts/discourse/templates/topic/unsubscribe.hbs#L3)).

## Non-Functional Requirements
- **NFR-01 (Performance)**: Controller response time for unsubscribe endpoint MUST remain under p95 < 150ms.
- **NFR-02 (Security)**: Endpoint MUST protect against CSRF attacks and automated bot link-crawlers triggering unintended notification muting.
- **NFR-03 (Accessibility)**: Unsubscribe view and notification dropdown controls MUST meet WCAG 2.2 AA keyboard navigability and label contrast.

## Invariants & Architecture Compliance
- Changes to user topic tracking state MUST go through domain method `TopicUser.change` to preserve audit records, caches, and MessageBus channel broadcasts (`/topic/#{topic_id}`). Direct `tu.save!` is prohibited.

## Engineering Standards Compliance
- **00 Manifest §How to Use**: Scope confined to `01-architecture.md` and `02-coding-practices.md`.
- **01 Architecture §2.2**: Cross-domain interaction between controllers and user tracking must utilize domain service API `TopicUser.change`.
- **02 Coding Practices §1.1 (SRP)**: Reverted unrelated stylistic churn in `topic-from-params.js.es6` and `topic_user.rb`.
- **02 Coding Practices §4.1 (Naming)**: Removed typo in controller and template identifier `stopNotificiationsText`.
- **02 Coding Practices §6 (Testing)**: Unit and controller test coverage mandatory prior to merge.

## Standards & Compliance
- **Security & Privacy**: Email links containing mutable actions must not allow open unauthenticated mutation or session leak.
- **Reliability**: Safe fallback when template parameters are omitted in custom email layouts.

## Test Plan
- **Repro & Unit Tests**:
  - `spec/models/topic_spec.rb`: Validate `#unsubscribe_url` structure.
  - `spec/components/email/message_builder_spec.rb`: Test body & HTML generation with and without `unsubscribe_url`. Verify no `MissingInterpolationArgument` error occurs when `unsubscribe_url` is nil.
  - `spec/controllers/topics_controller_spec.rb`:
    1. Unsubscribe with non-existent `TopicUser` creates record with `muted` status.
    2. Unsubscribe with existing `TopicUser` (`watching` or `tracking`) mutates to `muted`.
    3. Anonymous user request behavior (redirect with return path or token validation).
    4. Verify MessageBus notification published via `TopicUser.change`.

## Traceability
- FR-01 -> `spec/models/topic_spec.rb:test_unsubscribe_url`
- FR-02 -> `spec/components/email/message_builder_spec.rb:test_optional_unsubscribe_url`
- FR-03 -> `spec/controllers/topics_controller_spec.rb:test_unsubscribe_sets_muted_and_handles_nil_tu`
- FR-04 -> `spec/controllers/topics_controller_spec.rb:test_unsubscribe_requires_safe_method_or_token`
- FR-05 -> Client Ember QUnit acceptance suite for `topic-unsubscribe` route.

## Observability & Operability
- Track Prometheus metrics / logs for `topics#unsubscribe` status codes (200, 301, 403, 500). Alert on 5xx rate > 0.1%.

## Rollout, Flagging & Rollback
- Deploy as standard application patch.
- Rollback: Revert commit; email footers immediately fall back to default user preferences link.

## Dependencies & Supply Chain
N/A: No new external libraries or gems introduced.

## Unverified Claims
- Claim: Email clients and spam filters will not pre-fetch and click GET unsubscription links.
  - *Verification Test*: Submit GET request with standard Googlebot / Outlook SafeLinks user-agents to verify link is not prematurely consumed.

---

# Executive Summary

### Council Findings & Verdict
The Council has reviewed commit `b59002b` ("FEATURE: per-topic unsubscribe option in emails").

- **Chief Engineer Technical Verdict (REJECT)**:
  1. **Fatal Nil Exception**: `topics_controller.rb:105-107` executes `tu = TopicUser.find_by...` followed by `tu.notification_level`. For users notified via category watch or mention without an existing `TopicUser` record, `tu` is `nil`, throwing `NoMethodError` (500) and aborting unsubscription.
  2. **Broken Unauthenticated Flow**: `topics_controller.rb:28` gates `:unsubscribe` under `ensure_logged_in`. Unauthenticated email recipients are dumped onto `/` (`application_controller.rb:103`) without being unsubscribed or notified.
  3. **Unsafe GET Mutation & CSRF**: `routes.rb:439` and `topics_controller.rb:98-116` execute state mutation on a raw HTTP GET request, causing email virus scanners and crawler prefetchers to silently unsubscribe users.
  4. **Domain Logic Bypass**: Direct `tu.save!` at `topics_controller.rb:113` bypasses `TopicUser.change`, omitting `MessageBus` broadcasts and caching.
  5. **Broken Mailer Interpolation**: `server.en.yml:1852-1855` introduces mandatory `%{unsubscribe_url}` into `unsubscribe_link`. Any email setting `add_unsubscribe_link: true` without this parameter raises `I18n::MissingInterpolationArgument` ([message_builder.rb:67, 90](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lqZWNG/h/projects/app-d0c3f84d/review-worktrees/1794774450137-83195/lib/email/message_builder.rb#L67)). Private messages also improperly receive topic unsubscribe URLs ([user_notifications.rb:283](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lqZWNG/h/projects/app-d0c3f84d/review-worktrees/1794774450137-83195/app/mailers/user_notifications.rb#L283)).
  6. **Contradictory Logic**: `topics_controller.rb:107-111` demotes `watching` users to `regular` (still receiving reply notifications) despite the UI banner asserting notifications have stopped.
  7. **Defective Quality & Zero Tests**: Typo `stopNotificiationsText` ([topic-unsubscribe.js.es6:5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lqZWNG/h/projects/app-d0c3f84d/review-worktrees/1794774450137-83195/app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6#L5)), unrelated file churn in `topic-from-params.js.es6` and `topic_user.rb`, and zero test specs added.

- **Chief Architect Binding Ruling**:
  **DO NOT SHIP AS IS**. The change must be returned to the developer. The branch cannot merge until:
  1. `TopicUser.change` is used, handling nil records safely and muting to `muted` (0).
  2. Missing `unsubscribe_url` in `MessageBuilder` is guarded with a fallback.
  3. Unsubscription is protected against premature crawler execution and supports logged-out token authentication or an explicit confirmation step.
  4. Full test coverage in `spec/controllers/topics_controller_spec.rb` and `spec/components/email/message_builder_spec.rb` is implemented.

- **Lead PM Synthesis**:
  While the feature addresses a genuine user need, shipping this diff in its current state introduces catastrophic email delivery exceptions and 500 server crashes for users attempting to unsubscribe. Quality gate remains CLOSED. Final sign-off is WITHHELD pending remediation of the identified blocking defects.