You are grading one code review of a pull request against the list of known issues in that pull request.
You are not reviewing the code yourself. Judge only from the review text and the known issues below.

For each known issue, decide whether the review identifies the SAME underlying issue.
- Accept a semantic match: different wording is fine if it is the same problem in the same code.
- The review must raise it as a problem, a risk or a needed fix. A passage that only describes the code, or says that part is fine, does not count.
- A general remark that would fit many problems (for example "add more error handling") does not count unless it points at this specific problem.
- List every section id where the review raises it, not only the first.

Also count how many distinct problems the review raises in total, counting each problem once however many sections repeat it.

Known issues:
g1: BlockedEmail.should_block_email? method has side effects during a read operation - it updates statistics even when just checking if an email should be blocked. This could cause race conditions in concurrent environments and makes the method name misleading.
g2: The regex pattern @(#{domains}) in email_in_restriction_setting? method only matches domain suffixes, not full domains with proper boundary anchoring. An attacker can register evil.example.com to bypass a whitelist entry for example.com.
g3: The case-sensitive email lookup in `BlockedEmail.should_block?` creates a bypass risk, allowing 'User@Example.com' to bypass a block on 'user@example.com'. This can lead to unauthorized access to blocked users.

The review, in labelled sections:
=== S1 (blocking finding) ===
1. **`lib/validators/email_validator.rb:13` and `app/models/blocked_email.rb:11-18`: the block statistics are wrong, and most of the time they are lost.** `should_block?` writes `match_count` and `last_match_at` from inside validation.
   - In Rails 3.2, `save` and `save!` run validation inside a transaction and roll it back when validation fails. So whenever a blocked email is rejected during `save`, the counter update is undone.
   - Signup still records a count only because `UsersController#create` calls `user.valid?` (`app/controllers/users_controller.rb:166`), which runs outside any transaction, before it calls `user.save` (`:170`).
   - The result:
     - A rejected `:block` signup adds 1.
     - An allowed `:do_nothing` signup adds 2, because both `valid?` and the committed `save` count it.
     - Rejections through `User.create_for_email`'s `save!` (`app/models/user.rb:103`, used by invite redemption) and through the email-change confirmation in `EmailToken.confirm`, which calls `save!` inside `User.transaction` (`app/models/email_token.rb:44-52`), add 0.
   - **Fix:** take the stat update out of validation. Make `should_block?` a pure query, and record the match separately, either outside the transaction or once in the controller. Or count it in a way that survives the rollback and only once per attempt.

=== S2 (blocking finding) ===
2. **`app/models/blocked_email.rb:12`: the lookup is an exact, case-sensitive match on unnormalized input, so the block is easy to get around.**
   - `User.new_from_params` assigns `params[:email]` as typed (`app/models/user.rb:87`), and `BlockedEmail` stores whatever it is given.
   - So `Bad@Spammers.org` or ` bad@spammers.org` gets past a block on `bad@spammers.org`.
   - **Fix:** normalize on both sides. Run `Email.downcase(...).strip` in a `BlockedEmail` `before_validation` and in `should_block?`, or compare with `lower(email)`. Add specs for both cases.

=== S3 (blocking finding) ===
3. **`spec/components/validators/email_validator_spec.rb`: the specs never check that blocking actually stops a user.**
   - `should_block?` is stubbed in every example. Nothing checks the real path: `User` validation → `EmailValidator` → a `BlockedEmail` row → the user is invalid with the `user.email.blocked` message.
   - Nothing covers the new `errors` and `values` keys in the `UsersController#create` JSON (`app/controllers/users_controller.rb:198-199`), which the JS now relies on (`create_account_controller.js:274`).
   - The whitelist/blacklist logic that moved into `EmailValidator` has no validator-level spec; only the existing `spec/models/user_spec.rb:488-525` covers it, through `User`.
   - The stat-counting bug in item 1 slips through because `blocked_email_spec.rb` only calls `should_block?` directly, outside any transaction.
   - **Fix:** add a `User` model spec with a real `BlockedEmail` row, a controller spec for the failure JSON, and a spec that checks `match_count` after `UsersController#create` or `user.save`.

=== S4 (non-blocking finding) ===
1. **`app/assets/javascripts/discourse/controllers/create_account_controller.js:69-73`:** a rejected email shows the generic `user.email.invalid` message rather than the server's reason ("is not allowed"). Also, line 274 adds the email to `rejectedEmails` for any email error, including "has already been taken", so the user is told the address is "invalid", which is misleading. Show the server's message instead (`result.errors.email`).

=== S5 (non-blocking finding) ===
2. **`create_account_controller.js:17`:** `rejectedEmails: Em.A([])` is defined on the prototype, so every instance shares one array, and it is never cleared. Rejected emails stay in it for the whole page session, even after the admin removes the block. Set it up in `init`, or reset it when the modal opens.

=== S6 (non-blocking finding) ===
3. **`create_account_controller.js:69`:** the comparison is exact, so typing the same address with different case or spacing gets past the client-side check. This one is cosmetic because the server re-checks.

=== S7 (non-blocking finding) ===
4. **`lib/validators/email_validator.rb:13`:** the block check is skipped whenever the email already has an error (for example presence or uniqueness, which run first per `app/models/user.rb:46-47`), so those attempts are not counted. It also uses `and` in place of `&&`. Make it clear whether that skip is intended.

=== S8 (non-blocking finding) ===
5. **Invite flow:** nothing checks an invite's email against `BlockedEmail` when the invite is created (`app/models/invite.rb`). An invite to a blocked address therefore fails late, when `User.create_for_email` calls `save!` (`app/models/user.rb:103`) and raises `ActiveRecord::RecordInvalid`.

=== S9 (non-blocking finding) ===
6. **`app/models/blocked_email.rb:5` vs `db/migrate/20130724201552_create_blocked_emails.rb:4`:** the model does not validate `action_type` against `actions`. An out-of-range integer (for example 3) would be stored and treated as "not block" without any warning.

=== S10 (non-blocking finding) ===
7. **`config/locales/server.en.yml:734`:** `user.email.blocked` exists only in the English locale. Other locales will fall back, or show a missing-translation string if fallbacks are off.

=== S11 (non-blocking finding) ===
8. **`lib/validators/email_validator.rb:24`:** the file is missing its final newline.


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
