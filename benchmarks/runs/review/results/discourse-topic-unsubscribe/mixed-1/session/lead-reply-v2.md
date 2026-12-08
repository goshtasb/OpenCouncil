# Response to Objections

- **Objection 1 (R1 Contradiction & Token TTL)**: Adopted per Ruling 1. FR-2 and FR-3 are rewritten to R1's four acceptance cases: logged-out valid POST writes `muted`; repeated POST succeeds idempotently; GET and HEAD write nothing and render confirmation; missing, altered, or expired token fails closed with zero writes. Constant `TOPIC_UNSUBSCRIBE_TOKEN_TTL = 90.days` is added. Assumption 1 is updated with Rulings R1 and R2.
- **Objection 2 (DigestUnsubscribeKey Reuse vs Dedicated Verifier)**: Adopted per Ruling 2. Ruling R2 confirms `DigestUnsubscribeKey` is a database-backed, user-only key without topic, action, or expiry claims. It must remain untouched without schema migrations. Unsubscribe capability is authorized via a dedicated `ActiveSupport::MessageVerifier` signing `[user_id, topic_id, "topic_unsubscribe", expires_at]`.
- **Objection 3 (File-Size Claim & Pure Helper Extraction)**: Adopted per Ruling 3. False claim corrected: legacy files exceed 250 lines (`topics_controller.rb`: 544, `topic.rb`: 1045, `topic_user.rb`: 355, `user_notifications.rb`: 316) without justification comments. Per 02 Coding Practices §2 and §3, token logic and state resolution are placed in a new pure functional class (`lib/topic_unsubscribe_token.rb`, <100 lines) with unit tests to prevent legacy file bloat.
- **Objection 4 (fancy_title Escaping & XSS)**: Adopted per Ruling 4. Acknowledged that `Topic#fancy_title` (`topic.rb:264`) already HTML-escapes via `ERB::Util.html_escape`. Triple staches `{{{stopNotificationsText}}}` are retained to prevent double-escaping entities. FR-4 is updated to require a test verifying a topic titled `<script>x</script>` renders safely as text. Typo `stopNotificiationsText` is renamed to `stopNotificationsText`.
- **Objection 5 (Mailer Backward Compatibility)**: Adopted per Ruling 5. Rewrote FR-1 and `MessageBuilder` requirements: when `unsubscribe_url` is absent, the per-topic sentence is omitted, preventing `I18n::MissingInterpolationArgument` in i18n 0.7.0. When present, the link carries the signed token. Added test requirements verifying text and HTML parts with and without `unsubscribe_url`.
- **Objection 6 (Invented Scope & Telemetry Removal)**: Adopted per Ruling 6. Removed all fabricated scope: site setting `enable_per_topic_unsubscribe`, Prometheus metrics, 40% spam-flag target, P95 < 50ms at 50 req/s, >100 msgs/s throughput guardrail, WCAG 2.2 gate, and prefetch telemetry. Metrics and observability are scoped strictly to existing Rails logging and standard test suites.
- **Objection 7 (Traceability Paths & Assertions)**: Adopted per Ruling 7. Fixed traceability mappings to explicitly identify tests to be written in existing suites (`spec/controllers/topics_controller_spec.rb`, `spec/components/email/message_builder_spec.rb`), mapping each FR to a concrete assertion.
- **Objection 8 (POST Path, Confirmation Form & CSRF)**: Adopted per Ruling 8. GET renders an unauthenticated confirmation page with a form that submits via POST carrying the signed token. The POST action verifies the token, skips `verify_authenticity_token` exclusively for this token-authorized action, and mutates state strictly through `TopicUser.change` so `MessageBus.publish` executes.

=== REVISED DOCUMENT ===

# Product Brief

## Problem Statement & Impact
Users receiving Discourse email notifications for high-traffic topics lack a single-topic unsubscribe mechanism. Currently, users must visit global preferences (`/my/preferences`) or locate the topic in-browser while authenticated. This causes notification fatigue and email spam complaints.

## Solution & Scope
- **In Scope**:
  - Generation of stateless signed unsubscribe capability tokens in topic emails via `TopicUnsubscribeVerifier`.
  - Read-only GET confirmation page displaying the topic title and an unsubscribe confirmation form.
  - Login-free POST action setting `TopicUser.notification_levels[:muted]` via `TopicUser.change`.
  - Backward-compatible email templates that gracefully handle missing `unsubscribe_url`.
- **Explicitly Out of Scope**:
  - Modifying `DigestUnsubscribeKey` schema or cleanup jobs (per Ruling R2).
  - Global user preference or category notification changes.
  - Adding unrequested site settings or third-party telemetry exporters.

## User Journeys & Jobs-to-be-Done
- **JTBD**: When I receive notification emails for a topic I no longer follow, I want to click an unsubscribe link and confirm unsubscription without logging in, so that I stop receiving emails for that topic immediately and automated crawlers cannot mute it unintentionally.
- **User Journey**:
  1. User receives notification email with a per-topic unsubscribe link.
  2. User clicks link; browser sends HTTP GET to `/t/:topic_id/unsubscribe?token=...`.
  3. Server verifies token format (read-only) and renders a confirmation page with topic title and an "Unsubscribe" button.
  4. User clicks "Unsubscribe"; client issues HTTP POST with the signed token.
  5. Server validates token, updates topic level to `muted` via `TopicUser.change`, and displays confirmation.

## Success Metrics
- **North Star**: 100% success rate for valid, unauthenticated topic unsubscription POST requests.
- **Guardrail Metrics**:
  - Zero state mutations on HTTP GET/HEAD requests.
  - Zero unhandled `NoMethodError` or `I18n::MissingInterpolationArgument` exceptions.
  - Zero regressions in existing notification email generation.

## Risks & Mitigations
- **Crawler Auto-Muting**: Web prefetchers trigger GET requests automatically. *Mitigation*: Strictly enforce RFC 7231 §4.2.1; GET/HEAD are read-only; mutation requires POST.
- **Authentication Barrier in Mail Clients**: Embedded webviews lack active login sessions. *Mitigation*: Authorize unsubscription via stateless cryptographic tokens (`ActiveSupport::MessageVerifier`).
- **CSRF Failure on Logged-Out POST**: Rails `protect_from_forgery` rejects unauthenticated POSTs. *Mitigation*: Exempt the action from session CSRF verification only after verifying the signed token.
- **Mailer Interpolation Failure**: Callers omitting `unsubscribe_url` crash `I18n.t`. *Mitigation*: Conditionally append the topic unsubscribe text only when `unsubscribe_url` is present.

## Key Assumptions & Chief Architect Rulings
- **Ruling R1**: Unsubscribe authorizes via a server-signed capability token (`user_id`, `topic_id`, `"topic_unsubscribe"`, `exp`) with `TOPIC_UNSUBSCRIBE_TOKEN_TTL <= 90.days`. Login sessions are not required. Accepted POST sets `TopicUser.notification_levels[:muted]`. GET/HEAD write nothing. Expired or tampered tokens fail closed.
- **Ruling R2**: Add a dedicated `ActiveSupport::MessageVerifier`. `DigestUnsubscribeKey` and its table remain unchanged.

---

# PRD

## Verified Baseline
- **Commit**: `b59002bdb8e5c2c21c3608ab47d3d6d971ed1b8d`
- **Touched Files**: 18 files across backend controllers, models, mailers, Ember assets, and locales.
- **Framework & Dependencies**: Rails 4.1.10 (`Gemfile.lock:241`), Ember.js SPA, MessageBus.

## Functional Requirements
- **FR-1: Token Generation & Mailer Compatibility**:
  - The system MUST generate an unsubscribe URL containing a signed token: `TopicUnsubscribeVerifier.generate(user.id, post.topic_id, expires_at: TOPIC_UNSUBSCRIBE_TOKEN_TTL)`.
  - `TOPIC_UNSUBSCRIBE_TOKEN_TTL` MUST be a named constant set to at most 90 days (`lib/topic_unsubscribe_token.rb`).
  - When `unsubscribe_url` is provided, `Email::MessageBuilder` MUST include the topic unsubscribe line in both text and HTML parts (`lib/email/message_builder.rb:67,82`).
  - When `unsubscribe_url` is nil or absent, `Email::MessageBuilder` MUST omit the topic unsubscribe sentence and MUST NOT raise `I18n::MissingInterpolationArgument`.
- **FR-2: Safe GET Confirmation Endpoint**:
  - `GET /t/:topic_id/unsubscribe` and `GET /t/:slug/:topic_id/unsubscribe` MUST be safe and idempotent (RFC 7231 §4.2.1).
  - GET and HEAD requests MUST NOT modify `TopicUser.notification_level` or any database record.
  - GET requests with a valid token MUST render a confirmation page containing an HTML form that submits via POST with the signed token.
- **FR-3: Unauthenticated POST Execution & Idempotency**:
  - `POST /t/:topic_id/unsubscribe` MUST authorize solely via the signed capability token and MUST NOT require an active session (`skip_before_filter :ensure_logged_in`).
  - The action MUST skip `verify_authenticity_token` only when authorized by a valid signed token.
  - Given a valid, non-expired token:
    1. The controller MUST update the topic notification level to `TopicUser.notification_levels[:muted]` via `TopicUser.change(user_id, topic_id, notification_level: TopicUser.notification_levels[:muted])`.
    2. If no `TopicUser` record exists, `TopicUser.change` MUST create it at `muted` without raising `NoMethodError`.
    3. `MessageBus.publish` MUST be invoked with the level change.
    4. A repeated POST with the same valid token MUST succeed and maintain `muted` (idempotent).
  - Given an altered, missing, or expired token, the request MUST fail closed with HTTP 403 and perform zero database writes.
- **FR-4: Client Security & Correctness**:
  - Topic title on the unsubscribe landing page MUST render safely as text without double-escaping already-escaped HTML from `Topic#fancy_title`.
  - Ember controller property typo `stopNotificiationsText` in `app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6:5` MUST be renamed to `stopNotificationsText`.
  - Ember template `unsubscribe.hbs` MUST include a form/button triggering the unauthenticated POST.

## Non-Functional Requirements
- **Security**: Cryptographic signing via `ActiveSupport::MessageVerifier` using `Rails.application.config.secret_key_base`. Token payload explicitly scopes action (`topic_unsubscribe`), user, topic, and expiration. Safe GET prevents crawler tampering.
- **Reliability**: Zero `NoMethodError` exceptions on missing `TopicUser` records. Zero `I18n::MissingInterpolationArgument` exceptions.
- **Performance**: Stateless signature verification avoids database lookups for invalid tokens.
- **Maintainability**: Token verification and payload extraction isolated in `lib/topic_unsubscribe_token.rb` (<100 lines).

## Invariants & Architecture Compliance
- State changes MUST flow through the domain API `TopicUser.change` (`app/models/topic_user.rb:113`) to guarantee cache invalidation and MessageBus publishing. Raw `tu.save!` is prohibited.
- `DigestUnsubscribeKey` model and schema remain untouched (Ruling R2).

## Engineering Standards Compliance
- **S-00 Manifest**: Followed; applicable standards identified.
- **S-01 Architecture §2.2 & §2.3**: Unsubscribe logic uses public domain method `TopicUser.change`.
- **S-02 Coding Practices §1.1 (SRP)**: Revert unrelated formatting churn in `topic_user.rb:7-12` and `topic-from-params.js.es6:2-45`, and restore `post_number` constraint in `config/routes.rb:439`.
- **S-02 Coding Practices §2 (Functional Core / Imperative Shell)**: Token signing and verification logic isolated into pure functions in `lib/topic_unsubscribe_token.rb`.
- **S-02 Coding Practices §3 (File Size Limits)**: Touched files `topics_controller.rb` (544 lines), `topic.rb` (1045 lines), `topic_user.rb` (355 lines), and `user_notifications.rb` (316 lines) exceed 250 lines. New token logic lives in `lib/topic_unsubscribe_token.rb` (<100 lines) to avoid expanding legacy files. Existing files are not split (proportionality).
- **S-02 Coding Practices §5 (Error Handling)**: Fails closed on invalid or expired tokens with HTTP 403.
- **S-02 Coding Practices §6 (Testing Expectations)**: All requirements covered by automated RSpec tests.
- **S-03 Documentation §1**: Specification strictly adheres to focused, non-monolithic documentation limits.

## Standards & Compliance
- **RFC 7231 §4.2.1**: GET and HEAD methods are strictly read-only.
- **OWASP Top 10 (CSRF & Access Control)**: Mutation requires POST; authorization is cryptographically bound to action, user, topic, and expiration.

## Test Plan
- **Backend Controller Specs** (to be written in `spec/controllers/topics_controller_spec.rb`):
  1. `test_get_unsubscribe_does_not_mutate_state`: Verifies GET renders confirmation and leaves `TopicUser.notification_level` unchanged.
  2. `test_logged_out_post_with_valid_token_mutes_topic`: Verifies unauthenticated POST with valid token sets `notification_level` to `muted` (0) and publishes to MessageBus.
  3. `test_repeated_post_is_idempotent`: Verifies second POST with same token returns 200 and leaves level at `muted`.
  4. `test_post_creates_missing_topic_user`: Verifies POST when no `TopicUser` exists creates record with `muted` level without error.
  5. `test_post_with_expired_or_invalid_token_fails_closed`: Verifies POST with expired (>90 days) or tampered token returns 403 and does not alter database.
- **Mailer & MessageBuilder Specs** (to be written in `spec/components/email/message_builder_spec.rb`):
  1. `test_builder_omits_topic_unsubscribe_sentence_when_url_missing`: Verifies no missing interpolation error and per-topic copy is omitted when `unsubscribe_url` is absent.
  2. `test_builder_includes_topic_unsubscribe_in_both_parts`: Verifies signed URL appears in both text and HTML parts when provided.
- **Title Escaping Spec** (in `spec/models/topic_spec.rb`):
  1. `test_fancy_title_escapes_script_tags`: Verifies topic titled `<script>x</script>` renders escaped entities.

## Traceability
- FR-1 → `spec/components/email/message_builder_spec.rb:test_builder_omits_topic_unsubscribe_sentence_when_url_missing` and `test_builder_includes_topic_unsubscribe_in_both_parts`
- FR-2 → `spec/controllers/topics_controller_spec.rb:test_get_unsubscribe_does_not_mutate_state`
- FR-3 (cases 1-3) → `spec/controllers/topics_controller_spec.rb:test_logged_out_post_with_valid_token_mutes_topic`, `test_repeated_post_is_idempotent`, `test_post_creates_missing_topic_user`
- FR-3 (cases 4-5) → `spec/controllers/topics_controller_spec.rb:test_post_with_expired_or_invalid_token_fails_closed`
- FR-4 → `spec/models/topic_spec.rb:test_fancy_title_escapes_script_tags`

## Observability & Operability
- Rails controller logs event `topic_unsubscribe` with status (`success`, `invalid_token`, `expired_token`).
- Standard Rails 5xx exception monitoring alerts on unexpected controller errors.

## Rollout, Flagging & Rollback
- Rollout: Standard deployment; no database migrations or schema alterations required.
- Rollback: Revert git commit cleanly. Existing `DigestUnsubscribeKey` records remain unaffected.

## Dependencies & Supply Chain
- `N/A: No new external gems required. Uses built-in ActiveSupport::MessageVerifier.`

## Unverified Claims
- `N/A: No external behaviors or out-of-repo guarantees assumed.`

---

# Executive Summary

### Plain-Language Summary
This feature introduces a per-topic unsubscribe link in notification emails. When clicked, users are presented with a confirmation page where they can mute notifications for that topic with a single click, without needing to log in. State mutations are restricted to HTTP POST requests authorized by cryptographic tokens to prevent automated email security scanners from altering user settings.

### Chief Engineer Audit & Objections
The original PR diff is critically defective and cannot ship as written:
1. **Application Crash (`topics_controller.rb:105,107`)**: Calling `.notification_level` on `nil` raises `NoMethodError` whenever a recipient has no prior `TopicUser` record.
2. **State Mutation on GET (`routes.rb:440-441`, `topics_controller.rb:113`)**: Action mutates preferences on HTTP GET, causing mail prefetch crawlers to involuntarily unsubscribe users.
3. **Flawed Notification Level Logic (`topics_controller.rb:107-111`)**: Toggles watching/tracking to `regular` (level 1), meaning users still receive reply notifications.
4. **Login Barrier (`topics_controller.rb:28`)**: Adds `:unsubscribe` to `ensure_logged_in`, breaking mobile email client webviews lacking cookies.
5. **Mailer Crash (`message_builder.rb:67`, `server.en.yml:1855`)**: Requires `%{unsubscribe_url}`, causing `I18n::MissingInterpolationArgument` on emails lacking the key.
6. **Ember SPA Disconnect (`topic-unsubscribe.js.es6:6`)**: In-app transitions call `PostStream.loadTopicView`, completely bypassing the unsubscription endpoint.
7. **Zero Test Coverage**: No controller, route, or client regression tests were provided.

### Chief Architect Ruling & Recommendation
**VERDICT: REJECT CURRENT DIFF / APPROVE REVISED SPECIFICATION (R1 & R2).**
The PR must not ship in its current state. The implementation must be rewritten to conform to this PRD:
1. Authorize via a dedicated `ActiveSupport::MessageVerifier` (`lib/topic_unsubscribe_token.rb`) binding user ID, topic ID, `"topic_unsubscribe"`, and `TOPIC_UNSUBSCRIBE_TOKEN_TTL <= 90.days`.
2. Restrict all state mutations exclusively to unauthenticated POST requests; keep GET and HEAD strictly read-only (RFC 7231 §4.2.1).
3. Update notification levels strictly to `TopicUser.notification_levels[:muted]` via `TopicUser.change`.
4. Ensure `Email::MessageBuilder` handles missing `unsubscribe_url` gracefully without raising interpolation exceptions.
5. Provide comprehensive automated specs in `spec/controllers/topics_controller_spec.rb` and `spec/components/email/message_builder_spec.rb` proving all R1 acceptance cases before merging.