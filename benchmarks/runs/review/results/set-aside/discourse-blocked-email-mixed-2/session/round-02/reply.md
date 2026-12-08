VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 4

Draft v2 handles every Round 1 ruling (Rulings 1–6, R1). I checked these points against the code: `users_controller.rb:157-201` (`valid?` at :168, `save` at :172), `email_token.rb:37-60` (`email=` at :52, `save!` at :53, rescue at :57), `lib/email.rb:19-22`, the existing email specs at `spec/models/user_spec.rb:488-565`, and that `test/javascripts/controllers/` exists (it holds `topic_controller_test.js`). The four objections below are new problems that v2's own design introduces or leaves unclear.

1. **FR-1/FR-3: the required `strip.downcase` crashes on a nil email, so `POST /users` returns a 500.**
   - FR-3 has `UsersController#create` call `BlockedEmail.should_block?(user.email)`. If the request has no `email` param, `user.email` is nil, and FR-1's `strip.downcase` raises `NoMethodError`.
   - Neither rescue at `users_controller.rb:201-203` catches that. The client gets a 500 instead of the `success: false` / `errors` / `values` JSON that FR-3 promises.
   - The same crash can happen inside `EmailValidator`. `user.rb:47` has no `allow_nil`, and `ActiveModel::EachValidator` only skips nil when `allow_nil` is set. So an existing user whose email is set to nil reaches `BlockedEmail.blocks?(nil)`.
   - `BlockedEmail`'s own `before_validation` normalization also runs before `presence: true` (`blocked_email.rb:3,5`).
   - **Change:** FR-1 must make normalization nil-safe (for example `email.to_s.strip.downcase`, or an early `false` for blank input). Then:
     - `blocks?(nil)` and `should_block?(nil)` must return `false`.
     - `BlockedEmail.new(email: nil)` must be invalid with a presence error, not an exception.
     - Test plan: a `POST /users` with no `email` returns `success: false` JSON with `errors["email"]`, and one `blocked_email_spec` case for each nil path.

2. **FR-1/NFR-1: normalizing only in Ruby misses manually loaded rows, which the diff itself says are expected.**
   - `spec/models/blocked_email_spec.rb:13-14` says: "If we manually load the table with some emails…".
   - A raw-SQL insert skips the `before_validation` normalization. A row like `'Spammer@X.com'` would then never equal the lowercased lookup in `blocks?` or `should_block?`, so that address would never be blocked.
   - The unique index at `migration:10` is case-sensitive, so `'a@x.com'` and `'A@x.com'` can both exist.
   - Ruling 1 already set the fail-closed principle for raw inserts that omit `action_type`. The same reasoning applies here.
   - **Change:** add a DB CHECK constraint to the new migration (`email = lower(trim(email))`) so non-normalized raw inserts fail. Use `up`/`down`, or `reversible`, so `rake db:rollback` still works. Add a spec asserting that a raw `INSERT` of a mixed-case email raises `ActiveRecord::StatementInvalid`.
   - Keeping the equality lookup and the plain unique index then still satisfies NFR-1.

3. **FR-3: "at most once" contradicts its own acceptance test, and the call site is not fixed.**
   - FR-3 says `should_block?` is invoked "at most once", which allows zero calls. Its Given/When/Then requires `+1`.
   - FR-3 also doesn't say where the call goes. The `suspicious?` early return (:158), `valid?` (:168) and `save` (:172) give different counts depending on placement.
   - **Change:** "exactly once per `create` request that passes `suspicious?` (:158), placed before `user.valid?` (:168), whatever `call_discourse_hub?` is set to."
   - Test both `call_discourse_hub?` true and false (each gives `+1`).
   - Also test that a `:do_nothing` row gives `+1` and the signup succeeds.

4. **The North Star metric can't be measured the way it's written.**
   - It says "100% of `UsersController#create` attempts and `User` saves with `email_changed? == true`… are rejected, measured via `match_count`/`last_match_at`."
   - Under FR-3, only `create` increments `match_count`. Other `User` saves don't, including `EmailToken.confirm` at `email_token.rb:52-53`, which R1 put out of scope.
   - `match_count` counts matches, not rejections: `:do_nothing` rows increment it too.
   - There is also no denominator, so "100%" can't be computed.
   - **Change:** restate it as a test-verified invariant. Two specs pin it:
     - a `:block` row rejects `User#valid?` for case and whitespace variants;
     - `create` increments the counter by exactly 1.
   - Then either drop the claim about other save paths or label it as not instrumented.

**Notes (not objections):**
- In the controller, `should_block?`'s return value is unused; the controller calls it only for the counter. A name like `record_match!` would be clearer. This is optional.
- `user_spec.rb:554-558` ("email whitelist should not be used to validate existing records") stubs `email_domains_blacklist` instead of the whitelist. That's a pre-existing test bug outside this diff, worth tracking.
- The `"is not allowed."` reason in FR-4 has no subject when shown alone in the input tip. This is a UX choice for the Lead.

**Not checked:**
- I did not run RSpec, QUnit, migrations or linters. No test database is set up in this read-only checkout, so "existing tests green" is unverified.
- I did not check that this Ember version supports `Em.A().contains` and `@each`.
- I did not check `User` email write paths beyond those in `users_controller.rb` and `email_token.rb`.
- I did not check non-English locale files for the `user.email.blocked` key.
- I did not check what the DB adapter does with CHECK constraints across environments.