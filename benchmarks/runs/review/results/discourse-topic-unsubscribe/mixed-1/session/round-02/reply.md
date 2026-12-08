VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 4

Draft v2 takes on all eight Round-1 rulings, and I confirmed the facts it relies on. `TopicUser.change` creates a missing row and publishes to MessageBus (`app/models/topic_user.rb:97-114`). `fancy_title` already HTML-escapes the title (`app/models/topic.rb:264`). The touched files have these line counts: `topics_controller.rb` 544, `topic.rb` 1045, `topic_user.rb` 355, `user_notifications.rb` 316 (`wc -l`). Only `user_notifications.rb:294` passes `add_unsubscribe_link: true`; `rejection_mailer.rb:9` only lists that key as disallowed. These four gaps remain, and each changes what gets built or tested:

1. **The logged-out GET confirmation fails for private messages and private categories, and the page's only control requires a login.**
   - The diff's route calls `PostStream.loadTopicView` (`routes/topic-unsubscribe.js.es6:6`), which goes through the topic JSON endpoint to `TopicView.new`. For a logged-out request, `check_and_raise_exceptions` raises `Discourse::NotLoggedIn` on private messages and `ensure_can_see!` fails on private categories (`lib/topic_view.rb:404-411`). Notification emails go out for exactly these topics.
   - The `{{topic-notifications-button}}` in `templates/topic/unsubscribe.hbs:6` posts to `t/:topic_id/notifications` (`config/routes.rb:473`). That route is behind `ensure_logged_in` (`topics_controller.rb:8,18`).
   - So FR-2 ("GET with a valid token MUST render a confirmation page…") cannot pass for these topics.
   - **Change:** FR-2 must say the confirmation's title and form come from the topic ID in the verified token, without TopicView or Guardian. For example, a Rails-rendered view or a new token-authorized JSON endpoint. Remove the notifications dropdown from the logged-out page, or show it only when `current_user` matches the token's user. Add a request spec for a logged-out GET on a private-message topic that returns 200 and writes nothing.

2. **FR-1 can't be built on this Rails version.**
   - FR-1 specifies `TopicUnsubscribeVerifier.generate(..., expires_at: TOPIC_UNSUBSCRIBE_TOKEN_TTL)`. The checkout runs Rails 4.1.10 (`Gemfile.lock:241`, as the draft cites), and `ActiveSupport::MessageVerifier#generate` takes no expiry option in that version; the option only exists in later Rails versions.
   - `rg -i MessageVerifier app lib` found no existing verifier to reuse.
   - **Change:**
     - Store `exp` (an epoch integer) inside the signed payload `[user_id, topic_id, "topic_unsubscribe", exp]`.
     - Compare it in `lib/topic_unsubscribe_token.rb` against an injected `now:` argument (Deterministic Tests), and reject any action string other than `"topic_unsubscribe"`.
     - Use a key derived from `secret_key_base` (`config/initializers/secret_token.rb:14`) with a purpose string, not the raw secret.
     - The expired-token spec must set the time through that `now:` argument, not by waiting or relying on the wall clock.

3. **The redirect and routes lose the token, and the POST routes are undefined.**
   - The diff's `unsubscribe` action sends a 301 to `@topic_view.topic.unsubscribe_url` when the slug doesn't match (`topics_controller.rb:101-102` in the diff). That URL comes from `Topic#url` and has no query string, so `?token=` is dropped. Slugs change when a title is edited, so links in older emails would break.
   - FR-3 names only `POST /t/:topic_id/unsubscribe`, while FR-2 serves both GET forms, and `config/routes.rb` in the diff adds GET routes only.
   - **Change:**
     - FR-2: either don't redirect on a slug mismatch (the token's topic ID is the authority) or keep the token in the redirect.
     - FR-1: build the email URL from the topic ID without the slug.
     - FR-3: list the exact POST route(s).
     - Add a spec where the slug in the URL is stale and the token still reaches a confirmation page that works.

4. **Traceability doesn't cover what Rulings 1, 4 and 8 require.**
   - **HEAD:** Ruling 1 requires that HEAD writes nothing; the Test Plan only tests GET. Add a HEAD request spec.
   - **Title escaping:** Ruling 4 requires that a title of `<script>x</script>` renders as text *on the unsubscribe page*. The planned `spec/models/topic_spec.rb` test only exercises `fancy_title`. Test the rendered page instead: a request spec for a server-rendered view, or a QUnit test under `test/javascripts/` (which exists) for the Ember template.
   - **Form and rename:** the `stopNotificationsText` rename and the POST form in FR-4 have no test mapped to them.
   - **Mailer link:** `unsubscribe_url` is interpolated into a Markdown link that `PrettyText.cook` processes (`lib/email/message_builder.rb:67`). The "both parts" spec must assert the real signed token appears in both the text part and the HTML `href`, with no Markdown corruption from characters like `-`, `_` or `=`.
   - **Logging:** Observability promises a `topic_unsubscribe` log with `success`, `invalid_token` and `expired_token` statuses, but no test covers it. Either add one, or reduce the promise to standard Rails request logs.

**Notes (not objections):**
- The Performance NFR ("avoids database lookups for invalid tokens") names no measurement. Restate it as a requirement a spec can check, such as "no `TopicUser` query on invalid signature", or drop it.
- `TopicUser.change` rescues `RecordNotUnique` silently (`topic_user.rb:116-118`). A race would drop the write but still return success. A repeated POST recovers, so this is acceptable under R1's idempotency rule.
- I did not run the Ruby or JS suites. This checkout is read-only and I did not set up a database, so every "test passes" claim above is still to be shown.

**Not checked:**
- Ember internals: `PostStream.loadTopicView`, the `didTransition` behaviour of `showFooter`, and the `dropdown-button` title change's effect on other callers.
- SCSS rendering.
- Non-English locale files.
- Whether `muted` actually suppresses every email path for a topic (for example, mentions and private-message notifications in `PostAlerter`).
- `Email::Styles`.
- Running rspec, jshint or QUnit.