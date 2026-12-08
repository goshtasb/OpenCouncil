VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 8

I checked the draft against the code at `b59002b`. These defects in the diff are confirmed in the code and should stay in the PRD:
- **Crash when no TopicUser exists:** `TopicUser.find_by` can return nil at `app/controllers/topics_controller.rb:105`, and the next line calls `.notification_level` on it.
- **Writes on GET:** the routes at `config/routes.rb:440-441` are GET, and the action calls `tu.save!` at `topics_controller.rb:113`.
- **Toggles instead of muting:** levels are `muted:0, regular:1` (`app/models/topic_user.rb:20`). Watching or tracking drops to regular, and a second visit drops to muted.
- **Login required:** `:unsubscribe` was added to the `ensure_logged_in` list, which starts at `topics_controller.rb:8`.
- **Ember route never calls the action:** `routes/topic-unsubscribe.js.es6:6` calls `PostStream.loadTopicView`, which loads the normal topic view, not the unsubscribe action.
- **No controller, route or client tests** were added.

## Objections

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

2. **R1's "reuse the verifier" clause can't be met with what the search finds.**
   - `rg -n "DigestUnsubscribeKey" app lib` does match (`app/models/digest_unsubscribe_key.rb:1`, `app/controllers/email_controller.rb:13,31`). That triggers the "reuse" branch.
   - That model is not a verifier, though. It stores a random DB key (`SecureRandom.hex(32)`, `digest_unsubscribe_key.rb:18`) tied only to a user (`:7`). It has no topic, no action and no exp claim.
   - A scheduled job deletes these keys after 2 months (`app/jobs/scheduled/clean_up_digest_keys.rb:7`).
   - Reusing it cannot produce a token bound to userid, topicid, action and exp. Adding a MessageVerifier would go against the literal "reuse" branch.
   - QUESTION FOR ARCHITECT: `rg` matches `DigestUnsubscribeKey`, but it is a user-only random DB key with no topic, action or exp binding. Should per-topic unsubscribe (a) add a new `MessageVerifier` for this action, or (b) extend `DigestUnsubscribeKey` with `topic_id` and `expires_at` columns? Option (b) is a schema change that needs expand-contract.

3. **The file-size claim is false, and it decides where the new code goes.**
   - The draft says "All touched files remain under the 250-line limit". `wc -l` shows `topics_controller.rb` 544, `topic.rb` 1045, `topic_user.rb` 355, `user_notifications.rb` 316. None of them has the justification line that 02 Coding Practices §3 requires.
   - **Change:** fix the claim. Require the token logic and the decision about the resulting level to live in a new small file (a pure function, per 02 Coding Practices §2) with its own unit tests, so `topics_controller.rb` doesn't grow.

4. **FR-4's XSS premise is wrong as written.**
   - `Topic#fancy_title` already HTML-escapes the title at `app/models/topic.rb:264`.
   - Rendering `fancyTitle` with triple braces is the existing pattern (`templates/topic.hbs:38`, `components/header-extra-info.hbs:11`).
   - Switching to a `{{title}}` binding as the draft requires would double-escape entities.
   - **Change:** replace the binding requirement with a test. A topic titled `<script>x</script>` must render as text on the unsubscribe page. Keep the typo fix (`stopNotificiationsText`).

5. **The mailer contract change is hidden, and the draft overstates it.**
   - The only in-repo sender with `add_unsubscribe_link: true` already passes `unsubscribe_url` (`app/mailers/user_notifications.rb:294-295`), so "breaks any email" doesn't apply to any current in-repo caller.
   - However, the diff also edited `spec/components/email/message_builder_spec.rb:172` to add `unsubscribe_url`, which hides the new required key. Any builder call without it hits a missing `%{unsubscribe_url}` in `server.en.yml:1852-1855`. I didn't run this. I'm relying on the documented default of i18n 0.7.0 (`Gemfile.lock:126`), which raises on a missing interpolation key.
   - **Change:** FR-1 should say:
     - the link carries the R1 token;
     - it opens the GET confirmation page;
     - when `unsubscribe_url` is absent, the builder leaves out the per-topic sentence.
   - Pin this with a spec that leaves out `unsubscribe_url`, plus a spec that checks the token URL appears in both the text and HTML parts.

6. **The draft adds scope the diff doesn't show, with no way to measure it.**
   - The diff contains none of these: the site setting `enable_per_topic_unsubscribe`, the Prometheus metric (`grep prometheus Gemfile.lock` finds nothing), the "40% spam-flag" goal, "P95 < 50ms at 50 req/s", the ">100 msgs/sec" guardrail, the WCAG 2.2 requirement, and the "prefetch telemetry".
   - None of them names a measurement method that exists in this repo.
   - **Change:** remove them, or give each one a named way to measure it. The Operator said not to invent scope.

7. **The traceability section points at tests that don't exist or don't prove the requirement.**
   - FR-1 maps to `spec/mailers/user_notifications_spec.rb:266`, which only asserts `has_key(:add_unsubscribe_link)` and says nothing about `unsubscribe_url`.
   - `test_nil_topic_user_unsubscribe` and `test_unsubscribe_notification_level` don't exist, and `test/javascripts/routes/topic-unsubscribe-test.js.es6` doesn't exist either.
   - The repo has no `spec/requests/` directory (Rails 4.1.10, `Gemfile.lock:241`). The specs R1 requires would go in `spec/controllers/` or `spec/integration/`.
   - **Change:** label these as tests to be written, give them real paths, and map each FR to the specific assertion that proves it.

8. **There's no requirement for the POST path itself: the client and CSRF.**
   - Under R1, GET only shows a confirmation, so something has to send the POST.
   - The Ember route (`topic-unsubscribe.js.es6:4-10`) only reads topic data, and the template (`unsubscribe.hbs`) has no button that submits the change.
   - A logged-out POST from a mail-client webview has to pass `protect_from_forgery`. I did not check `ApplicationController` here.
   - **Change:** add an FR for the confirmation page's POST form, including how it handles CSRF. Either it embeds a CSRF token, or a documented skip is justified by the signed token. Add a test for a logged-out POST that has no session cookie.
   - The write must go through `TopicUser.change` so the MessageBus update fires (`topic_user.rb:112-113`). `tu.save!` skips it.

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