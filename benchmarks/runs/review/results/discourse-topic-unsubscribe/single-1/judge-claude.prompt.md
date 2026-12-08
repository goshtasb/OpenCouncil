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
1. **`app/controllers/topics_controller.rb:105-107`: the endpoint crashes when the user has no TopicUser row.** `TopicUser.find_by(...)` can return `nil`, and then `tu.notification_level` raises `NoMethodError`, which gives a 500 error. This case is real: users get notification emails for topics they have never opened, for example after being mentioned. The code already expects a missing row: `app/services/post_alerter.rb:22` and `:105` both use `TopicUser.get(...).try(:notification_level)`. **Fix:** when the row is missing, create or update it with `TopicUser.change(current_user.id, topic_id, notification_level: ...)` and treat a missing row as `regular`.

=== S2 (blocking finding) ===
2. **`config/routes.rb:440-441` and `app/controllers/topics_controller.rb:98-115`: a GET request changes the user's settings.**
   - **Cross-site request forgery (CSRF):** a plain GET changes the setting. Any outside page or email can include `<img src="https://site/t/x/123/unsubscribe">` and silently lower a logged-in user's level on any topic they can see.
   - **Repeat visits keep lowering the level:** watching or tracking goes to regular on the first visit, then regular goes to muted on the next one. Reloading the page, opening the email link twice, or a browser prefetch will therefore mute the topic. The page text "You will stop receiving notifications" is only accurate on the first visit.
   - **Fix:** make the GET only show a confirmation page, and do the change in a POST/PUT that checks the CSRF token. Or set a fixed target level (for example, always `regular` when the user is above regular) so repeating the request changes nothing.

=== S3 (blocking finding) ===
3. **No tests for the new behaviour.** The only spec change is adding an `unsubscribe_url:` argument at `spec/components/email/message_builder_spec.rb:172`, and it never checks that the link appears in the output. Nothing tests:
   - `TopicsController#unsubscribe`: the level changes, the slug redirect, the logged-out case, and the missing-TopicUser crash in item 1.
   - `Topic#unsubscribe_url` (`app/models/topic.rb:719`).
   - That `UserNotifications` (`app/mailers/user_notifications.rb:295`) passes the URL and that it shows up in the HTML and text bodies (`lib/email/message_builder.rb:67`, `:90`).

=== S4 (non-blocking finding) ===
1. **`config/locales/server.en.yml:1852-1855`:** only the English string has the new per-topic link. 40 other `server.*.yml` locales still define `unsubscribe_link` without `%{unsubscribe_url}`, so non-English users never see the feature.

=== S5 (non-blocking finding) ===
2. **`lib/email/message_builder.rb:67`, `:90`:** the `unsubscribe_link` string now needs `%{unsubscribe_url}`. Today the only caller that sets `add_unsubscribe_link: true` (`user_notifications.rb:294`) passes it, but any future caller that leaves it out will raise `I18n::MissingInterpolationArgument`. Consider a fallback or a separate i18n key.

=== S6 (non-blocking finding) ===
3. **`spec/components/email/message_builder_spec.rb:172`:** the spec passes a relative URL, `/t/1234/unsubscribe`. In production, `Topic#url` is absolute (`app/models/topic.rb:704`), so the fixture doesn't match real input.

=== S7 (non-blocking finding) ===
4. **`app/mailers/rejection_mailer.rb:6-12`:** `:unsubscribe_url` is now a reserved template argument but is not in `DISALLOWED_TEMPLATE_ARGS`.

=== S8 (non-blocking finding) ===
5. **`lib/email/message_builder.rb:106-107`:** the `List-Unsubscribe` header still points to user preferences, not the per-topic URL.

=== S9 (non-blocking finding) ===
6. **`config/routes.rb:439`, `:442`:** the `post_number: /\d+/` constraint was removed from both summary routes without being mentioned. Those routes have no `:post_number` segment, so it probably did nothing, but it's an unrelated change bundled in.

=== S10 (non-blocking finding) ===
7. **`app/assets/javascripts/discourse/routes/topic-unsubscribe.js.es6:6`:** the Ember route fetches `/t/:id.json` through `loadTopicView`. That only hits the unsubscribe endpoint on a full page load, which consumes the server's preloaded data. If a user reaches `/t/:slug/:id/unsubscribe` by navigating inside the app, nothing is unsubscribed, yet the page still says notifications will stop.

=== S11 (non-blocking finding) ===
8. **Typo:** `stopNotificiationsText` in `controllers/topic-unsubscribe.js.es6:5` and `templates/topic/unsubscribe.hbs:3`. The controller file is also missing a trailing semicolon (line 9).

=== S12 (non-blocking finding) ===
9. **`app/models/topic_user.rb:10`:** the reformatted indentation of the `.where` chain is misaligned, and the formatting-only churn in `topic_user.rb`, `notification.html.erb` and `message_builder.rb` makes the change harder to review.


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
