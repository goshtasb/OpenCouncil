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

## Problem Statement & Impact
Users receiving Discourse email notifications for high-traffic topics currently lack a direct, single-topic unsubscribe mechanism. Users must navigate to user preferences (`/my/preferences`) to manage global email volume or manually locate the topic on the web to alter notification tracking. This causes notification fatigue, increased spam complaints, and user churn. The change attempts to introduce a per-topic unsubscribe URL in notification emails.

## Solution & Scope
- **In Scope**:
  - Generation of topic-specific unsubscribe URLs in notification emails (`app/mailers/user_notifications.rb:295`, `app/models/topic.rb:719-721`).
  - An unsubscribe landing route and controller action to downgrade or mute notifications (`app/controllers/topics_controller.rb:98-116`, `config/routes.rb:440-441`).
  - An Ember client route, view, template, and controller to display unsubscription confirmation and allow immediate notification level adjustment (`app/assets/javascripts/discourse/routes/topic-unsubscribe.js.es6`, `templates/topic/unsubscribe.hbs`).
- **Explicitly Out of Scope**:
  - Global mailing list preference overhauls.
  - Multi-topic batch unsubscription.
  - Changes to category-level default notification tracking.

## User Journeys & Jobs-to-be-Done
- **JTBD**: When I receive notification emails about a topic I am no longer interested in, I want to click a link directly in the email to stop notifications for that topic immediately, without navigating complex user preference menus.
- **User Journey**:
  1. User receives notification email containing: "To stop receiving notifications about this particular topic, click here."
  2. User clicks link and navigates to the unsubscribe endpoint.
  3. System updates topic notification level to prevent further emails.
  4. Client displays confirmation and presents a dropdown button to adjust preferences if desired.

## Success Metrics
- **North Star**: 40% reduction in email notification spam-flag rate from topic emails within 30 days post-launch.
- **Guardrail Metrics**:
  - Zero unintended unsubscriptions triggered by automated email link scanners (monitored via prefetch telemetry).
  - Unsubscribe endpoint 5xx error rate < 0.01% (baseline: 0%).
  - Zero regression in email delivery throughput (>100 msgs/sec background queue).

## Risks & Mitigations
- **State Mutation on GET (High)**: Email security crawlers (e.g., Mimecast, Google pre-fetch) trigger GET requests automatically, mutating user settings without consent. *Mitigation*: Require POST confirmation or use a dedicated confirmation landing page.
- **Auth Barrier (High)**: `topics_controller.rb:28` requires `ensure_logged_in`. Users clicking from mobile mail clients without an active session fail to unsubscribe. *Mitigation*: Secure tokenized URL.
- **Data Corruption / 500 Errors (High)**: `TopicUser.find_by` returning `nil` causes `NoMethodError` on `nil.notification_level`. *Mitigation*: Null-safe record handling via `TopicUser.change`.

## Key Assumptions & Chief Architect Rulings
- **Assumption 1**: Unsubscribing should mute notifications or downgrade to regular. *Ruling pending from Architect*.
- **Assumption 2**: Users clicking from email have active session cookies. *Rejected by Chief Engineer*: mail clients frequently open sandboxed webviews without cookies.

---

# PRD

## Verified Baseline
- **Commit**: `b59002bdb8e5c2c21c3608ab47d3d6d971ed1b8d`
- **Touched Files**: 18 files across backend controllers, models, mailers, client Ember routes, controllers, templates, styles, and locales.
- **Dependencies**: Rails 4.x / Ruby 4.0.6, Ember.js SPA, MessageBus.

## Functional Requirements
- **FR-1**: Email Notification Link:
  - When a topic notification email is dispatched, the system MUST include a valid `unsubscribe_url` in both HTML and text email parts (`app/mailers/user_notifications.rb:295`).
- **FR-2**: Controller Handling & Idempotency:
  - Given an authenticated user visiting the unsubscribe URL:
    - If `TopicUser` does not exist, the controller MUST gracefully create or initialize it using `TopicUser.change` rather than failing with a 500 error (`app/controllers/topics_controller.rb:105`).
    - The action MUST NOT mutate database state via HTTP GET requests (`config/routes.rb:440-441`, RFC 7231 §4.2.1).
- **FR-3**: Accurate State Transition:
  - If a user requests unsubscription from a topic, the notification level MUST be updated to `muted` (level 0) or explicit target state, rather than conditionally toggling between `regular` and `muted` upon reload (`app/controllers/topics_controller.rb:107-111`).
- **FR-4**: Client Presentation & Security:
  - The client view MUST escape user-provided topic titles in `topic-unsubscribe.hbs:3` using standard `{{title}}` binding instead of raw triple-staches `{{{stopNotificiationsText}}}` to prevent XSS.
  - The Ember controller property name MUST be corrected from `stopNotificiationsText` to `stopNotificationsText` (`app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6:5`).

## Non-Functional Requirements
- **Performance**: P95 latency for unsubscribe endpoint < 50ms under 50 req/sec load.
- **Security**: Must be immune to CSRF. GET endpoints MUST be safe and idempotent. Raw HTML interpolation of user content is prohibited.
- **Reliability & SLO**: Error budget burn rate 0%. Zero `NoMethodError` exceptions.
- **Accessibility**: Topic notification dropdown button MUST meet WCAG 2.2 AA contrast and keyboard accessibility.
- **Internationalization**: All user strings MUST use I18n keys without failing when interpolation tokens are absent (`config/locales/server.en.yml:1852-1855`).

## Invariants & Architecture Compliance
- Changes MUST adhere to Vertical Slice Architecture (S-01 §1) and modular boundaries.
- Cross-domain state changes MUST publish to `MessageBus` (`app/models/topic_user.rb:113`) to ensure active browser tabs remain synchronized.

## Engineering Standards Compliance
- **S-00 Manifest**: Followed; modular compliance applied.
- **S-01 Architecture §2.2 & §2.3**: Direct manipulation of `tu.save!` violates encapsulation. Must use `TopicUser.change` public API.
- **S-02 Coding Practices §1.1 (SRP)**: Formatting churn in `topic_user.rb:7-12` and `topic-from-params.js.es6:2-45` violates SRP and must be reverted.
- **S-02 Coding Practices §2 (Functional Core / Imperative Shell)**: Business logic in `topics_controller.rb:107-111` must be extracted into a testable domain method on `TopicUser`.
- **S-02 Coding Practices §3 (File Size Limits)**: All touched files remain under the 250-line limit.
- **S-02 Coding Practices §5 (Error Handling)**: Guard against `nil` `TopicUser` instances.
- **S-02 Coding Practices §6 (Testing Expectations)**: Complete lack of controller and integration tests violates testing standards.
- **S-03 Documentation §1**: Documentation concise and under 250 lines.

## Standards & Compliance
- Complies with RFC 7231 (HTTP Semantics) regarding safe methods, RFC 2119 for requirement levels, and OWASP Top 10 A01/A03 (Access Control and Injection).

## Test Plan
- **Repro Test 1**: Invoke `get :unsubscribe, topic_id: topic.id` when no `TopicUser` record exists. Verify 200 response and record creation (currently fails with 500 `NoMethodError`).
- **Repro Test 2**: Build an email via `Email::MessageBuilder` with `add_unsubscribe_link: true` but without `unsubscribe_url`. Verify no `I18n::MissingInterpolationArgument` error occurs.
- **Automated Regression Suite**: Unit tests in `spec/controllers/topics_controller_spec.rb`, model tests in `spec/models/topic_user_spec.rb`, and QUnit acceptance tests in `test/javascripts/routes/topic-unsubscribe-test.js.es6`.

## Traceability
- FR-1 → `spec/mailers/user_notifications_spec.rb:266`
- FR-2 → `spec/controllers/topics_controller_spec.rb:test_nil_topic_user_unsubscribe`
- FR-3 → `spec/models/topic_user_spec.rb:test_unsubscribe_notification_level`
- FR-4 → `test/javascripts/routes/topic-unsubscribe-test.js.es6`

## Observability & Operability
- Emit log events on `topic_unsubscribe` with `user_id`, `topic_id`, and `previous_level`.
- Prometheus metrics: `discourse_topic_unsubscribes_total{status="success|failure"}`.
- Alert: Fire if 5xx on unsubscribe route > 1% over 5 minutes.

## Rollout, Flagging & Rollback
- Deploy behind site setting `enable_per_topic_unsubscribe` (default: false).
- Rollback: Disable site setting immediately if error rates spike. Code revert is cleanly isolated to topic routes and mailer templates.

## Dependencies & Supply Chain
- `N/A: No new external libraries or packages added.`

## Unverified Claims
- Claim: Email clients and spam filters will not prefetch and activate GET-based unsubscriptions. *Verification Required*: Verify prefetch behavior against RFC 7231 with automated integration tests.
- Claim: In-app Ember SPA route handles unsubscription. *Verification Required*: Verify that Ember route `/t/:slug/:id/unsubscribe` triggers controller unsubscription (currently calls `PostStream.loadTopicView` fetching `/t/:id.json`, leaving DB unmutated).

---

# Executive Summary

### Plain-Language Summary
This change introduces a per-topic unsubscribe option in email notifications to allow users to opt out of individual discussions without disabling all forum communications.

### Chief Engineer Audit & Objections
The change is **critically defective and unsafe to deploy** based on empirical codebase evidence:
1. **Application Crash (`app/controllers/topics_controller.rb:105, 107`)**: Calling `TopicUser.find_by` without checking for `nil` causes a fatal `NoMethodError: undefined method 'notification_level' for nil:NilClass` whenever a user has no prior interaction record.
2. **State Mutation on GET (`config/routes.rb:440-441`, `topics_controller.rb:113`)**: The implementation mutates data on HTTP GET, violating RFC 7231 §4.2.1. Web crawlers and automated email security pre-fetchers will involuntarily unsubscribe or mute users without interaction.
3. **Flawed Business Logic (`topics_controller.rb:107-111`)**: The logic downgrades watching/tracking to `regular` (level 1), meaning the user *continues to receive reply and mention notifications*, directly contradicting the UI claim. Successive visits toggle the level to `muted` (level 0).
4. **Client-Side Bypass & Typo (`topic-unsubscribe.js.es6:5`, `topic-unsubscribe.hbs:3`, `app-route-map.js.es6:13`)**: In-app transitions trigger `PostStream.loadTopicView` which hits `TopicsController#show`, bypassing `TopicsController#unsubscribe` entirely. The code also introduces typos (`stopNotificiationsText`) and uses unescaped triple-stache HTML rendering (`{{{ }}}`).
5. **Mailer Regression (`config/locales/server.en.yml:1855`, `lib/email/message_builder.rb:67`)**: Modifying `unsubscribe_link` to require `%{unsubscribe_url}` breaks any email built with `add_unsubscribe_link: true` lacking that key, raising `I18n::MissingInterpolationArgument`.
6. **Zero Test Coverage (`spec/components/email/message_builder_spec.rb:171`)**: No tests exist for the controller action, route, or failure cases.

### Chief Architect Ruling & Recommendation
**VERDICT: REJECT / BLOCK MERGE.**
Do not ship this PR in its current state. The engineering council requires the developer to:
1. Make unsubscription safe (POST/confirmation or signed token).
2. Use `TopicUser.change` with nil guards.
3. Fix I18n backward compatibility in `MessageBuilder`.
4. Fix Ember controller typos and remove triple-stache interpolation.
5. Provide comprehensive automated specs proving stability before re-review.

=== S2 (Chief Architect questions-01) ===
The ruling has to be checkable against the existing unsubscribe-key pattern, so I will confirm whether that pattern is actually in this tree before I bind the rule.ANSWER 1: Per-topic unsubscribe MUST authorize with a server-signed capability token binding user_id, topic_id, the unsubscribe action, and an exp claim, and MUST apply that action with no login session; TOPIC_UNSUBSCRIBE_TOKEN_TTL MUST be a named constant of at most 90 days, the token MUST stay valid for repeated use until exp, and every accepted POST MUST set TopicUser.notification_level to TopicUser.notification_levels[:muted] and return success. GET and HEAD MUST leave notification_level unchanged and MAY render only a confirmation; POST is the only method that may write; a missing, altered, or expired token MUST fail closed with no write, proved by a request spec (logged-out valid POST writes muted, a second POST stays successful, GET writes nothing, expired token writes nothing). Reuse the verifier printed by `rg -n "DigestUnsubscribeKey" app lib` when that command matches; when it prints nothing, add one MessageVerifier for this action. — RFC 7231 §4.2.1 and least privilege: a mail client has no session, so the signature is the authorization, and a reusable expiring token stays idempotent when a prefetcher or a retry submits the POST twice (Outcome-Wrapped Guards, reversibility).

=== S3 (Chief Architect questions-02) ===
ANSWER 1: Per-topic unsubscribe MUST add one ActiveSupport::MessageVerifier whose signed payload is user_id, topic_id, action "topic_unsubscribe", and exp, with TOPICUNSUBSCRIBETOKENTTL a named constant of at most 90 days; DigestUnsubscribeKey and its table MUST stay unchanged, proved by `git diff main` listing no migration or model edit for that key and by the R1 request spec (logged-out valid POST sets notification_level to muted, a second POST stays successful, GET and HEAD write nothing, and a missing, altered, or expired token writes nothing). — DigestUnsubscribeKey is a user-only stored random key, so giving it topic and expiry is a schema change on a different capability and still is not a signature; a dedicated verifier is the stateless capability R1 requires and leaves digest unsubscribe reversible (least privilege, Single Source of Truth, simplicity).

=== S4 (Chief Engineer round-01, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 8

I checked the draft against the code at `b59002b`. These defects in the diff are confirmed in the code and should stay in the PRD:
- **Crash when no TopicUser exists:** `TopicUser.find_by` can return nil at `app/controllers/topics_controller.rb:105`, and the next line calls `.notification_level` on it.
- **Writes on GET:** the routes at `config/routes.rb:440-441` are GET, and the action calls `tu.save!` at `topics_controller.rb:113`.
- **Toggles instead of muting:** levels are `muted:0, regular:1` (`app/models/topic_user.rb:20`). Watching or tracking drops to regular, and a second visit drops to muted.
- **Login required:** `:unsubscribe` was added to the `ensure_logged_in` list, which starts at `topics_controller.rb:8`.
- **Ember route never calls the action:** `routes/topic-unsubscribe.js.es6:6` calls `PostStream.loadTopicView`, which loads the normal topic view, not the unsubscribe action.
- **No controller, route or client tests** were added.

=== S5 (Chief Engineer round-01, objection) ===
1. **The draft still contradicts binding Ruling R1.**
   - FR-2 says "Given an authenticated user", but R1 says no login session.
   - FR-3 allows "`muted` (level 0) or explicit target state", but R1 says every accepted POST sets `muted`.
   - Assumption 1 still says "Ruling pending".
   - The Executive Summary offers "POST/confirmation *or* signed token", but R1 requires both.
   - **Change:** rewrite FR-2 and FR-3 as R1's four acceptance cases:
     - a logged-out POST with a valid token writes `muted`;
     - a second POST still returns success;
     - GET and HEAD write nothing;
     - an altered or expired token fails closed with no write.
   - Also add the named constant `TOPIC_UNSUBSCRIBE_TOKEN_TTL` (at most 90 days).

=== S6 (Chief Engineer round-01, objection) ===
2. **R1's "reuse the verifier" clause can't be met with what the search finds.**
   - `rg -n "DigestUnsubscribeKey" app lib` does match (`app/models/digest_unsubscribe_key.rb:1`, `app/controllers/email_controller.rb:13,31`). That triggers the "reuse" branch.
   - That model is not a verifier, though. It stores a random DB key (`SecureRandom.hex(32)`, `digest_unsubscribe_key.rb:18`) tied only to a user (`:7`). It has no topic, no action and no exp claim.
   - A scheduled job deletes these keys after 2 months (`app/jobs/scheduled/clean_up_digest_keys.rb:7`).
   - Reusing it cannot produce a token bound to userid, topicid, action and exp. Adding a MessageVerifier would go against the literal "reuse" branch.
   - QUESTION FOR ARCHITECT: `rg` matches `DigestUnsubscribeKey`, but it is a user-only random DB key with no topic, action or exp binding. Should per-topic unsubscribe (a) add a new `MessageVerifier` for this action, or (b) extend `DigestUnsubscribeKey` with `topic_id` and `expires_at` columns? Option (b) is a schema change that needs expand-contract.

=== S7 (Chief Engineer round-01, objection) ===
3. **The file-size claim is false, and it decides where the new code goes.**
   - The draft says "All touched files remain under the 250-line limit". `wc -l` shows `topics_controller.rb` 544, `topic.rb` 1045, `topic_user.rb` 355, `user_notifications.rb` 316. None of them has the justification line that 02 Coding Practices §3 requires.
   - **Change:** fix the claim. Require the token logic and the decision about the resulting level to live in a new small file (a pure function, per 02 Coding Practices §2) with its own unit tests, so `topics_controller.rb` doesn't grow.

=== S8 (Chief Engineer round-01, objection) ===
4. **FR-4's XSS premise is wrong as written.**
   - `Topic#fancy_title` already HTML-escapes the title at `app/models/topic.rb:264`.
   - Rendering `fancyTitle` with triple braces is the existing pattern (`templates/topic.hbs:38`, `components/header-extra-info.hbs:11`).
   - Switching to a `{{title}}` binding as the draft requires would double-escape entities.
   - **Change:** replace the binding requirement with a test. A topic titled `<script>x</script>` must render as text on the unsubscribe page. Keep the typo fix (`stopNotificiationsText`).

=== S9 (Chief Engineer round-01, objection) ===
5. **The mailer contract change is hidden, and the draft overstates it.**
   - The only in-repo sender with `add_unsubscribe_link: true` already passes `unsubscribe_url` (`app/mailers/user_notifications.rb:294-295`), so "breaks any email" doesn't apply to any current in-repo caller.
   - However, the diff also edited `spec/components/email/message_builder_spec.rb:172` to add `unsubscribe_url`, which hides the new required key. Any builder call without it hits a missing `%{unsubscribe_url}` in `server.en.yml:1852-1855`. I didn't run this. I'm relying on the documented default of i18n 0.7.0 (`Gemfile.lock:126`), which raises on a missing interpolation key.
   - **Change:** FR-1 should say:
     - the link carries the R1 token;
     - it opens the GET confirmation page;
     - when `unsubscribe_url` is absent, the builder leaves out the per-topic sentence.
   - Pin this with a spec that leaves out `unsubscribe_url`, plus a spec that checks the token URL appears in both the text and HTML parts.

=== S10 (Chief Engineer round-01, objection) ===
6. **The draft adds scope the diff doesn't show, with no way to measure it.**
   - The diff contains none of these: the site setting `enable_per_topic_unsubscribe`, the Prometheus metric (`grep prometheus Gemfile.lock` finds nothing), the "40% spam-flag" goal, "P95 < 50ms at 50 req/s", the ">100 msgs/sec" guardrail, the WCAG 2.2 requirement, and the "prefetch telemetry".
   - None of them names a measurement method that exists in this repo.
   - **Change:** remove them, or give each one a named way to measure it. The Operator said not to invent scope.

=== S11 (Chief Engineer round-01, objection) ===
7. **The traceability section points at tests that don't exist or don't prove the requirement.**
   - FR-1 maps to `spec/mailers/user_notifications_spec.rb:266`, which only asserts `has_key(:add_unsubscribe_link)` and says nothing about `unsubscribe_url`.
   - `test_nil_topic_user_unsubscribe` and `test_unsubscribe_notification_level` don't exist, and `test/javascripts/routes/topic-unsubscribe-test.js.es6` doesn't exist either.
   - The repo has no `spec/requests/` directory (Rails 4.1.10, `Gemfile.lock:241`). The specs R1 requires would go in `spec/controllers/` or `spec/integration/`.
   - **Change:** label these as tests to be written, give them real paths, and map each FR to the specific assertion that proves it.

=== S12 (Chief Engineer round-01, objection) ===
8. **There's no requirement for the POST path itself: the client and CSRF.**
   - Under R1, GET only shows a confirmation, so something has to send the POST.
   - The Ember route (`topic-unsubscribe.js.es6:4-10`) only reads topic data, and the template (`unsubscribe.hbs`) has no button that submits the change.
   - A logged-out POST from a mail-client webview has to pass `protect_from_forgery`. I did not check `ApplicationController` here.
   - **Change:** add an FR for the confirmation page's POST form, including how it handles CSRF. Either it embeds a CSRF token, or a documented skip is justified by the signed token. Add a test for a logged-out POST that has no session cookie.
   - The write must go through `TopicUser.change` so the MessageBus update fires (`topic_user.rb:112-113`). `tu.save!` skips it.

=== S13 (Chief Engineer round-01, notes) ===
## Notes (not objections)
- **Wrong baseline facts:**
  - The draft says "Ruby 4.0.6", but the repo doesn't name a Ruby version: there's no `.ruby-version` and no `ruby` line in the Gemfile.
  - The draft cites `ensure_logged_in` at `topics_controller.rb:28`. The filter starts at `:8`; line 28 is just the list entry.
- **Header still global:** the List-Unsubscribe header still points to user preferences (`lib/email/message_builder.rb:107`).
- **Unrelated changes:**
  - The diff drops the `post_number: /\d+/` constraint from the summary routes in `config/routes.rb` without saying why.
  - The formatting changes in `topic_user.rb` and `topic-from-params.js.es6` are unrelated churn. That's a commit-hygiene issue, not a defect.

## Not checked
- I did not run RSpec, QUnit, the linters or rubocop. That needs a database and a JS toolchain I didn't set up in this read-only checkout.
- `ApplicationController` CSRF settings.
- Whether the Ember resolver actually finds the `topic/unsubscribe` template (I saw the slash/dash fallback at `ember/resolver.js.es6:56-62` but didn't trace it).
- Whether `PostStream.loadTopicView` reads preloaded data.
- How non-English `unsubscribe_link` strings fall back, and whether any plugin builds these emails without `unsubscribe_url`.

=== S14 (Chief Engineer round-02, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 4

Draft v2 takes on all eight Round-1 rulings, and I confirmed the facts it relies on. `TopicUser.change` creates a missing row and publishes to MessageBus (`app/models/topic_user.rb:97-114`). `fancy_title` already HTML-escapes the title (`app/models/topic.rb:264`). The touched files have these line counts: `topics_controller.rb` 544, `topic.rb` 1045, `topic_user.rb` 355, `user_notifications.rb` 316 (`wc -l`). Only `user_notifications.rb:294` passes `add_unsubscribe_link: true`; `rejection_mailer.rb:9` only lists that key as disallowed. These four gaps remain, and each changes what gets built or tested:

=== S15 (Chief Engineer round-02, objection) ===
1. **The logged-out GET confirmation fails for private messages and private categories, and the page's only control requires a login.**
   - The diff's route calls `PostStream.loadTopicView` (`routes/topic-unsubscribe.js.es6:6`), which goes through the topic JSON endpoint to `TopicView.new`. For a logged-out request, `check_and_raise_exceptions` raises `Discourse::NotLoggedIn` on private messages and `ensure_can_see!` fails on private categories (`lib/topic_view.rb:404-411`). Notification emails go out for exactly these topics.
   - The `{{topic-notifications-button}}` in `templates/topic/unsubscribe.hbs:6` posts to `t/:topic_id/notifications` (`config/routes.rb:473`). That route is behind `ensure_logged_in` (`topics_controller.rb:8,18`).
   - So FR-2 ("GET with a valid token MUST render a confirmation page…") cannot pass for these topics.
   - **Change:** FR-2 must say the confirmation's title and form come from the topic ID in the verified token, without TopicView or Guardian. For example, a Rails-rendered view or a new token-authorized JSON endpoint. Remove the notifications dropdown from the logged-out page, or show it only when `current_user` matches the token's user. Add a request spec for a logged-out GET on a private-message topic that returns 200 and writes nothing.

=== S16 (Chief Engineer round-02, objection) ===
2. **FR-1 can't be built on this Rails version.**
   - FR-1 specifies `TopicUnsubscribeVerifier.generate(..., expires_at: TOPIC_UNSUBSCRIBE_TOKEN_TTL)`. The checkout runs Rails 4.1.10 (`Gemfile.lock:241`, as the draft cites), and `ActiveSupport::MessageVerifier#generate` takes no expiry option in that version; the option only exists in later Rails versions.
   - `rg -i MessageVerifier app lib` found no existing verifier to reuse.
   - **Change:**
     - Store `exp` (an epoch integer) inside the signed payload `[user_id, topic_id, "topic_unsubscribe", exp]`.
     - Compare it in `lib/topic_unsubscribe_token.rb` against an injected `now:` argument (Deterministic Tests), and reject any action string other than `"topic_unsubscribe"`.
     - Use a key derived from `secret_key_base` (`config/initializers/secret_token.rb:14`) with a purpose string, not the raw secret.
     - The expired-token spec must set the time through that `now:` argument, not by waiting or relying on the wall clock.

=== S17 (Chief Engineer round-02, objection) ===
3. **The redirect and routes lose the token, and the POST routes are undefined.**
   - The diff's `unsubscribe` action sends a 301 to `@topic_view.topic.unsubscribe_url` when the slug doesn't match (`topics_controller.rb:101-102` in the diff). That URL comes from `Topic#url` and has no query string, so `?token=` is dropped. Slugs change when a title is edited, so links in older emails would break.
   - FR-3 names only `POST /t/:topic_id/unsubscribe`, while FR-2 serves both GET forms, and `config/routes.rb` in the diff adds GET routes only.
   - **Change:**
     - FR-2: either don't redirect on a slug mismatch (the token's topic ID is the authority) or keep the token in the redirect.
     - FR-1: build the email URL from the topic ID without the slug.
     - FR-3: list the exact POST route(s).
     - Add a spec where the slug in the URL is stale and the token still reaches a confirmation page that works.

=== S18 (Chief Engineer round-02, objection) ===
4. **Traceability doesn't cover what Rulings 1, 4 and 8 require.**
   - **HEAD:** Ruling 1 requires that HEAD writes nothing; the Test Plan only tests GET. Add a HEAD request spec.
   - **Title escaping:** Ruling 4 requires that a title of `<script>x</script>` renders as text *on the unsubscribe page*. The planned `spec/models/topic_spec.rb` test only exercises `fancy_title`. Test the rendered page instead: a request spec for a server-rendered view, or a QUnit test under `test/javascripts/` (which exists) for the Ember template.
   - **Form and rename:** the `stopNotificationsText` rename and the POST form in FR-4 have no test mapped to them.
   - **Mailer link:** `unsubscribe_url` is interpolated into a Markdown link that `PrettyText.cook` processes (`lib/email/message_builder.rb:67`). The "both parts" spec must assert the real signed token appears in both the text part and the HTML `href`, with no Markdown corruption from characters like `-`, `_` or `=`.
   - **Logging:** Observability promises a `topic_unsubscribe` log with `success`, `invalid_token` and `expired_token` statuses, but no test covers it. Either add one, or reduce the promise to standard Rails request logs.

=== S19 (Chief Engineer round-02, notes) ===
**Notes (not objections):**
- The Performance NFR ("avoids database lookups for invalid tokens") names no measurement. Restate it as a requirement a spec can check, such as "no `TopicUser` query on invalid signature", or drop it.
- `TopicUser.change` rescues `RecordNotUnique` silently (`topic_user.rb:116-118`). A race would drop the write but still return success. A repeated POST recovers, so this is acceptable under R1's idempotency rule.
- I did not run the Ruby or JS suites. This checkout is read-only and I did not set up a database, so every "test passes" claim above is still to be shown.

=== S20 (Chief Architect tiebreak-01) ===
RULING 1: STANDS — Binding R1 requires a login-free POST that sets `TopicUser.notification_levels[:muted]` on every accept, with GET and HEAD leaving that level unchanged. Rewrite FR-2 and FR-3 to R1's cases (logged-out valid POST writes muted, a second POST still succeeds, GET and HEAD write nothing, a missing, altered, or expired token writes nothing) and name `TOPIC_UNSUBSCRIBE_TOKEN_TTL` at at most 90 days (RFC 7231 §4.2.1, Outcome-Wrapped Guards, 02 Coding Practices §4.2).
RULING 2: STANDS — `DigestUnsubscribeKey` is a stored user-only random key, so it cannot carry userid, topicid, action, and exp, and binding R2 leaves that model and its table unchanged (least privilege, Single Source of Truth). The PRD must add one `ActiveSupport::MessageVerifier` whose payload is userid, topicid, action "topicunsubscribe", and exp.
RULING 3: STANDS — The under-250 claim is false: the diff's line numbers place `topics_controller.rb` past 497, `topic.rb` past 716, and `user_notifications.rb` past 307, with no justification comment (02 Coding Practices §3). Token verification and the muted-level decision must live in a new pure function with unit tests so those files do not grow (02 Coding Practices §2); this change does not split the existing files (proportionality).
RULING 4: STANDS — FR-4 must require that a topic titled `<script>x</script>` renders as text on the unsubscribe page, proved by a test, because a `{{title}}` binding double-escapes an already-escaped `fancy_title` (OWASP injection, ISO/IEC/IEEE 29148). Keep the `stopNotificiationsText` rename.
RULING 5: STANDS — `unsubscribe_link` now requires `%{unsubscribe_url}`, and the spec edit that always passes that key hides every `add_unsubscribe_link: true` caller that omits it (02 Coding Practices §6, Open/Closed). FR-1 must put the R1 token on a GET confirmation URL, omit the per-topic sentence when `unsubscribe_url` is absent, and pin both with text-part and HTML-part specs.
RULING 6: STANDS — The site setting, Prometheus metric, 40% spam-flag goal, P95 and throughput numbers, WCAG 2.2 gate, and prefetch telemetry appear nowhere in the diff and name no measurement this repository can run (task scope limit, proportionality). Remove them from the brief and the PRD.
RULING 7: STANDS — Traceability must map each FR to an assertion that proves it; the cited `user_notifications_spec.rb:266` check only sees `add_unsubscribe_link`, and the other three paths are tests still to be written (02 Coding Practices §6, ISO/IEC/IEEE 29148). Place the R1 cases in `spec/controllers` or `spec/integration`, the suites this Rails 4.1 app already loads.
RULING 8: STANDS — R1 makes POST the only write and GET a confirmation, while `unsubscribe.hbs` has no POST form and `tu.save!` skips the MessageBus publish inside `TopicUser.change` (Single Source of Truth, Verifiable Telemetry). The confirmation form must POST the signed token with no session cookie, set muted only through `TopicUser.change`, and skip `verify_authenticity_token` for this action only after the verifier fails closed, proved by that logged-out request spec (OWASP CSRF, R1, least privilege).
SUMMARY: The PRD must follow R1 and R2: a new MessageVerifier, a login-free idempotent POST that only mutes through TopicUser.change, a GET/HEAD confirmation that does not write, backward-compatible email copy, real specs, and no invented scope.

=== S21 (Lead PM final draft (plan-v2.md)) ===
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

=== S22 (council review summary, finding credited to Chief Engineer) ===
1. **FR-4's XSS premise is wrong as written.** (`app/models/topic.rb:264`)  
   `Topic#fancy_title` already HTML-escapes the title at `app/models/topic.rb:264`.
   _Chief Engineer, round 1_

=== S23 (council review summary, finding credited to Chief Engineer) ===
2. **The mailer contract change is hidden, and the draft overstates it.** (`app/mailers/user_notifications.rb:294-295`)  
   The only in-repo sender with `add_unsubscribe_link: true` already passes `unsubscribe_url` (`app/mailers/user_notifications.rb:294-295`), so "breaks any email" doesn't apply to any current in-repo caller.
   _Chief Engineer, round 1_

=== S24 (council review summary, finding credited to Chief Engineer) ===
3. **The traceability section points at tests that don't exist or don't prove the requirement.** (`spec/mailers/user_notifications_spec.rb:266`)  
   FR-1 maps to `spec/mailers/user_notifications_spec.rb:266`, which only asserts `has_key(:add_unsubscribe_link)` and says nothing about `unsubscribe_url`.
   _Chief Engineer, round 1_

=== S25 (council review summary, finding credited to Chief Engineer) ===
4. **R1's "reuse the verifier" clause can't be met with what the search finds.** (`app/models/digest_unsubscribe_key.rb:1`)  
   `rg -n "DigestUnsubscribeKey" app lib` does match (`app/models/digest_unsubscribe_key.rb:1`, `app/controllers/email_controller.rb:13,31`). That triggers the "reuse" branch.
   _Chief Engineer, round 1_

=== S26 (council review summary, finding credited to Chief Engineer) ===
5. **The logged-out GET confirmation fails for private messages and private categories, and the page's only control requires a login.** (`lib/topic_view.rb:404-411`)  
   The diff's route calls `PostStream.loadTopicView` (`routes/topic-unsubscribe.js.es6:6`), which goes through the topic JSON endpoint to `TopicView.new`. For a logged-out request, `check_and_raise_exceptions` raises `Discourse::NotLoggedIn` on private messages and `ensure_can_see!` fails on private categories (`lib/topic_view.rb:404-411`). Notification emails go out for exactly these topics.
   _Chief Engineer, round 2_


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
