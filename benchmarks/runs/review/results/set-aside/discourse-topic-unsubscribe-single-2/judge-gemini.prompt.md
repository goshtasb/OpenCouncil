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
=== S1 (blocking finding) ===
1. **`app/controllers/topics_controller.rb:105-113`: crash when the user has no `TopicUser` row.** `TopicUser.find_by(...)` can return `nil`, and then `tu.notification_level` raises `NoMethodError`, which shows up as a 500. Any logged-in user without a row hits this: for example, someone opening a forwarded email link, or a topic they never visited or were never emailed about. Fix: handle `nil` and change the level through `TopicUser.change(current_user.id, params[:topic_id], notification_level: ...)`.

=== S2 (blocking finding) ===
2. **`app/controllers/topics_controller.rb:105-113`: `tu.save!` skips the existing update path.** `TopicUser.change` (`app/models/topic_user.rb:77`) publishes `notification_level_change` on MessageBus (`topic_user.rb:113`). Saving directly skips that, so the user's other open tabs keep showing the old level. It also leaves `notifications_reason_id` unchanged, so the stated reason no longer matches the new level. Use `TopicUser.change`.

=== S3 (blocking finding) ===
3. **`app/controllers/topics_controller.rb:98-116`, `config/routes.rb` (new `get ... unsubscribe` routes): a plain GET changes data, and does it again on every load.** Each request lowers the level one step: Watching/Tracking goes to Regular, then Regular goes to Muted. A page reload, a second click on the email link, or a link scanner or prefetcher in the mail client (one may be logged in through cookies) will mute the topic, which the user didn't ask for. Any page can also trigger the change for a logged-in user with something like `<img src=".../t/x/123/unsubscribe">`, because a GET has no CSRF check. Fix: make the change idempotent by setting a fixed target level instead of stepping down. Better still, do it through a POST/PUT behind a confirmation, or a signed token.

=== S4 (blocking finding) ===
4. **`config/locales/client.en.yml` (`stop_notifications`) and `controllers/topic-unsubscribe.js.es6:6`: the page text is wrong.**
   - It says "You will stop receiving notifications". When the old level was Watching or Tracking, the code only drops to Regular (`topics_controller.rb:107-108`), and Regular still notifies on mentions and replies.
   - It says "will" when the change has already happened on the server.
   - It's also wrong in-app: the Ember route (`routes/topic-unsubscribe.js.es6:6`) only calls `PostStream.loadTopicView`, so navigating to that URL inside the app changes nothing.

   Make the text describe what actually happened, and make the client route hit the endpoint (or POST).

=== S5 (blocking finding) ===
5. **No tests for the new behaviour.**
   - `spec/components/email/message_builder_spec.rb:171` only passes the new `unsubscribe_url` argument. Nothing asserts that the link appears in the HTML or text body.
   - There are no controller specs for `TopicsController#unsubscribe`: logged out, no row, Watching→Regular, Regular→Muted, slug redirect, private topic.
   - There are no specs for `Topic#unsubscribe_url` (`app/models/topic.rb:719`), and no mailer spec checks the link in `user_notifications`.

=== S6 (non-blocking finding) ===
1. **`lib/email/message_builder.rb:107`:** the `List-Unsubscribe` header still points to `user_preferences_url` and not to the new per-topic URL. This may be intended, but it's inconsistent with the new link.

=== S7 (non-blocking finding) ===
2. **`app/mailers/rejection_mailer.rb:6-12`:** `DISALLOWED_TEMPLATE_ARGS` doesn't include the new reserved key `:unsubscribe_url`.

=== S8 (non-blocking finding) ===
3. **`config/locales/server.en.yml` `unsubscribe_link`:** only the English string gained the per-topic sentence. Other locales (`server.da.yml:716`, `server.cs.yml:769`, and so on) keep the old one-line text, so non-English emails get no per-topic link.

=== S9 (non-blocking finding) ===
4. **`topics_controller.rb:102`:** a 301 (permanent, cacheable) redirect on an endpoint that changes data. Use 302.

=== S10 (non-blocking finding) ===
5. **Typo `stopNotificiationsText`** in `controllers/topic-unsubscribe.js.es6:5` and `templates/topic/unsubscribe.hbs:3`. It's consistent so it works, but rename it. The `{{{ }}}` triple-stache output depends on `fancyTitle` already being escaped.

=== S11 (non-blocking finding) ===
6. **`controllers/topic-unsubscribe.js.es6:9`:** the module has no trailing `;` after `})` (style only).

=== S12 (non-blocking finding) ===
7. **`config/routes.rb`:** the `post_number: /\d+/` constraint was silently removed from both `summary` routes. Those routes have no `:post_number` segment, so it's harmless, but the change has nothing to do with this feature.

=== S13 (non-blocking finding) ===
8. **Unrelated reformatting** in `topic_user.rb`, `topic-from-params.js.es6`, `notification.html.erb` and `message_builder.rb` makes the diff harder to review. The `.tracking` scope indentation in `topic_user.rb:10-12` is now misaligned.

=== S14 (non-blocking finding) ===
9. **Not checked:** what a logged-out user sees after clicking the email link (`ensure_logged_in` now covers `:unsubscribe`). I did not confirm that they come back to the unsubscribe URL after logging in.

Checked and found fine: Ember's resolver finds `templates/topic/unsubscribe.hbs` for the `topicUnsubscribe` route (`decamelize`, then the `_`→`/` lookup in `resolver.js.es6:158`). `Topic#url` returns an absolute URL (`topic.rb:704`), so the link in the email is not relative.


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
