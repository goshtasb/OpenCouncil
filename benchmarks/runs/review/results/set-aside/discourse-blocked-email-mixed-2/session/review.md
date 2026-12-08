## Council review: review-pr

Outcome: **STALLED** after 2 rounds: the seats did not all sign off, so it would not ship as is (quick profile, base `e5f2689`).

### What the council found

1. **Problem #3 (`change_email`) is wrong as stated.** (`app/controllers/users_controller.rb:265-286`)  
   It is true that `UsersController#change_email` (`app/controllers/users_controller.rb:265-286`) creates an `EmailToken` and queues the `:authorize_email` job without validating the address.
   _Chief Engineer, round 1_

2. **FR-1 says "atomically increment" but doesn't say how, so there's no test for it.** (`app/models/blocked_email.rb:12-16`)  
   Today the code reads the row, increments the count in Ruby, and saves (`app/models/blocked_email.rb:12-16`). That loses updates when two requests overlap.
   _Chief Engineer, round 1_

3. **FR-3 forbids the double count but doesn't say how to prevent it.** (`users_controller.rb:168`)  
   I confirmed the double count: `user.valid?` (`users_controller.rb:168`) and then `user.save` (`:172`) each run every validation. So when `call_discourse_hub?` is true, `should_block?` writes twice.
   _Chief Engineer, round 1_

4. **FR-4 doesn't fix the misleading message the draft itself flags, and "resets cleanly" is undefined.** (`app/models/user.rb:46`)  
   Every email error the server returns, including "has already been taken" from the uniqueness check (`app/models/user.rb:46`), gets pushed into `rejectedEmails` (`create_account_controller.js:274-276`). The field then shows `user.email.invalid`, which reads "Please enter a valid email address." (`config/locales/client.en.yml:216`).
   _Chief Engineer, round 1_

5. **FR-1/NFR-1: normalizing only in Ruby misses manually loaded rows, which the diff itself says are expected.** (`spec/models/blocked_email_spec.rb:13-14`)  
   `spec/models/blocked_email_spec.rb:13-14` says: "If we manually load the table with some emails…".
   _Chief Engineer, round 2_

### Every round

<details>
<summary>Chief Engineer, round 1: SHIP WITH CHANGES</summary>

```markdown
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 6

I checked the diff against the code at `e5f2689`. Most of the draft's defect list holds up. One claim is materially wrong (#2), one item is labelled as an Architect ruling when no ruling exists (#1), and several requirements can't be tested as written (#3–#6).

1. **A "Chief Architect Ruling" that doesn't exist.**
   - The section "Key Assumptions & Chief Architect Rulings" requires a database default on `action_type`. No Architect ruling exists for this session.
   - The comment it relies on (`spec/models/blocked_email_spec.rb:13-14`) only says that `last_match_at` shows whether a manually loaded email was ever matched. It says nothing about inserting rows without `action_type`.
   - As the migration stands (`db/migrate/20130724201552_create_blocked_emails.rb:5`, `null: false`, no default), any insert that bypasses ActiveRecord must supply `action_type`. The only default is the model callback (`app/models/blocked_email.rb:3,21-23`).
   - **Fix:** rename the section "Assumptions". Either remove the database-default requirement or move it into FR-1 as an explicit migration change with a test that inserts by raw SQL without `action_type` and expects it to succeed.

2. **Problem #3 (`change_email`) is wrong as stated.**
   - It is true that `UsersController#change_email` (`app/controllers/users_controller.rb:265-286`) creates an `EmailToken` and queues the `:authorize_email` job without validating the address.
   - But the change is still rejected later. When the link is clicked, `EmailToken.confirm` sets `user.email = email_token.email` and calls `user.save!` (`app/models/email_token.rb:52-53`). That runs `EmailValidator`, because the email has changed. The resulting `RecordInvalid` is caught (`:57`), so `confirm` returns nil and the user sees `change_email.error` (`users_controller.rb:288-294`).
   - The real defect is narrower: a confirmation email is still sent to the blocked address, the user gets a generic error, and `match_count` only increases when the link is clicked.
   - **Fix:** restate Problem #3 that way. Whether to add a check before sending is a scope question for the Architect (below); this diff doesn't touch `change_email`.

3. **NFR-1 ("p99 < 5ms") has no way to be measured.** I found no benchmark harness or latency metric for this lookup in the repo.
   - **Fix:** replace it with structural checks: a unique index on `blocked_emails.email` exists (migration `:10`), and the lookup query uses equality on that column. Or name the tool and environment that would measure p99.

4. **FR-1 says "atomically increment" but doesn't say how, so there's no test for it.** Today the code reads the row, increments the count in Ruby, and saves (`app/models/blocked_email.rb:12-16`). That loses updates when two requests overlap.
   - **Fix:** require an increment done in the database, e.g. `where(id: record.id).update_all(["match_count = match_count + 1, last_match_at = ?", Time.zone.now])`.
   - Add a test that loads a stale copy of the row, bumps the count once by another route, calls `should_block?`, and expects the count to have gone up by 2.
   - Also specify that the return value is a strict boolean. Today it returns `nil` when there is no record, because of `record && ...` on `:18`.

5. **FR-3 forbids the double count but doesn't say how to prevent it.**
   - I confirmed the double count: `user.valid?` (`users_controller.rb:168`) and then `user.save` (`:172`) each run every validation. So when `call_discourse_hub?` is true, `should_block?` writes twice.
   - The guard on `:168` is needed so the hub registration only happens for a valid user, so dropping it isn't an option.
   - **Fix:** the PRD has to choose a design. My recommendation: split `BlockedEmail` into a lookup with no side effects, which the validator calls, and a separate counting step called once per request. That also removes the 02 Coding Practices §2 problem the draft already cites.
   - Test: in `spec/controllers/users_controller_spec.rb`, set `SiteSetting.call_discourse_hub?` to true, stub `DiscourseHub.register_nickname`, post a blocked email, and expect `match_count` to rise by exactly 1.
   - Also add the missing failure-path assertions on the JSON keys `errors` and `values`. The existing "failed signup" examples only check that `success` is not true (around spec lines 471-480).

6. **FR-4 doesn't fix the misleading message the draft itself flags, and "resets cleanly" is undefined.**
   - Every email error the server returns, including "has already been taken" from the uniqueness check (`app/models/user.rb:46`), gets pushed into `rejectedEmails` (`create_account_controller.js:274-276`). The field then shows `user.email.invalid`, which reads "Please enter a valid email address." (`config/locales/client.en.yml:216`).
   - **Fix:** FR-4 must say which reason the field shows. I recommend the server's `errors.email[0]`.
   - It must also say when `rejectedEmails` is cleared. As written, the array defined at `:17` lives on the class and keeps its contents for the whole page session.
   - Only then can the planned `test/javascripts/controllers/create_account_controller_test.js` assert anything. That directory exists; it currently contains only `topic_controller_test.js`.

QUESTION FOR ARCHITECT: Some defects sit in code that this diff moves verbatim or leaves untouched: the domain regex with no end anchor (`lib/validators/email_validator.rb:19-20`, copied unchanged from the old `User#email_in_restriction_setting?`), and `change_email` sending mail before validating (#2). Are fixes for these in scope for this change, or tracked separately? FR-2's "anchored to end of domain" and the draft's `change_email` requirement depend on the answer. The Operator asked for no scope beyond what the diff shows.

**Notes (not objections):**
- What I verified:
  - The enum values are `block = 1` and `do_nothing = 2` (`lib/enum.rb:17`), so the draft's rollback step ("set `action_type = 2`") is correct. Rows set that way still update the counters.
  - `values` is sliced to `name`, `username` and `email` (`users_controller.rb:199`), as NFR-2 requires.
  - `lib/validators/` is autoloaded (`config/application.rb:36`).
  - The existing domain-list specs in `spec/models/user_spec.rb:488-530` still cover the moved logic.
- FR-1's `strip.downcase` lowercases the part of the address before the `@`. Existing code only lowercases the domain (`lib/email.rb:19-22`), and signup stores the raw input (`app/models/user.rb:87`). That's acceptable for matching against the block list, but the PRD should say it is deliberate.
- `lib/validators/email_validator.rb` has no newline at the end of the file.

**Not checked:**
- I ran no tests, linters or migrations. The machine has Ruby 4.0.6, the lockfile pins Rails 3.2.12, and there is no `vendor/bundle`, so the suite can't run here. The behaviour above comes from reading the code, not from runs.
- I did not run the QUnit/Ember tests.
- I did not look for other callers that save a `User` with a changed email (admin tools, invites, `User.create_for_email` at `user.rb:93`) and would now pick up the block-list check and the counter writes.
- I did not check locales other than `en`.
```

</details>

<details>
<summary>Lead PM: what changed in v2</summary>

```markdown
# Response to Objections

1. **Objection 1 & Ruling 1 (STANDS — Fabricated Architect Ruling / `action_type` DB Default)**: Adopted. Removed the database-default requirement on `blocked_emails.action_type`. `db/migrate/20130724201552_create_blocked_emails.rb:5` keeps `action_type` as `null: false` with no schema default so raw SQL inserts omitting `action_type` fail closed, and `BlockedEmail#set_defaults` (`app/models/blocked_email.rb:3,21-23`) remains the only default (`BlockedEmail.actions[:block]`, `1`). Updated `## Key Assumptions & Chief Architect Rulings` to record only verified assumptions and actual Round 1 rulings (R1, Rulings 1–6).
2. **Objection 2, Ruling 2 (MEASURE — `UsersController#change_email` & `EmailToken.confirm`) & R1**: Measured and adopted. Reading `app/controllers/users_controller.rb:265-296` and `app/models/email_token.rb:37-60` confirms that `UsersController#change_email` (`:265-286`) creates an `EmailToken` (`:276`) and enqueues `:authorize_email` (`:277-283`) without invoking `EmailValidator`. When the confirmation link is visited, `UsersController#authorize_email` (`:288-296`) calls `EmailToken.confirm(params[:token])` (`app/models/email_token.rb:37-60`), which assigns `user.email = email_token.email` (`:52`) and calls `user.save!` (`:53`) inside `User.transaction` (`:45`). Because `email_changed?` is `true` (`app/models/user.rb:47`), `EmailValidator` runs, raises `ActiveRecord::RecordInvalid`, rolls back the transaction, and is rescued at `app/models/email_token.rb:57`, returning `nil` and rendering generic `I18n.t('change_email.error')` (`users_controller.rb:293`). Problem #3 is restated accordingly; per R1 and Ruling 2, `UsersController#change_email` (`app/controllers/users_controller.rb:265-286`) is recorded as a separate tracked defect outside this PRD's scope, no FR edits `change_email`, and no section claims confirmation mail is blocked.
3. **Objection 3 & Ruling 3 (STANDS — Unmeasurable Latency NFR-1)**: Adopted. Replaced `p99 < 5ms` in NFR-1 with checkable structural requirements: the unique index `index_blocked_emails_on_email` (`db/migrate/20130724201552_create_blocked_emails.rb:10`) exists, and lookups use equality on `blocked_emails.email`.
4. **Objection 4 & Ruling 4 (STANDS — Atomic Counter Update & Strict Boolean)**: Adopted. Updated FR-1 to require a single SQL update `BlockedEmail.where(id: record.id).update_all(["match_count = match_count + 1, last_match_at = ?", Time.zone.now])`, a strict boolean return (`true`/`false`, never `nil`), deliberate full-address `strip.downcase` normalization (including local part before `@`, unlike `Email.downcase` in `lib/email.rb:19-22`), and a stale-row concurrency test in `spec/models/blocked_email_spec.rb` asserting `match_count` increases by `2` when a stale row is incremented elsewhere before calling `should_block?`.
5. **Objection 5 & Ruling 5 (STANDS — Side-Effect-Free Validator Lookup & Single Counter Increment in `UsersController#create`)**: Adopted. Updated FR-1, FR-2, and FR-3 so `EmailValidator#validate_each` (`lib/validators/email_validator.rb:13`) calls side-effect-free `BlockedEmail.blocks?(value)` only when `record.errors[attribute].blank?`, and `UsersController#create` (`app/controllers/users_controller.rb:168-200`) invokes `BlockedEmail.should_block?(user.email)` once per request when a `BlockedEmail` row matches, tested in `spec/controllers/users_controller_spec.rb` with `SiteSetting.call_discourse_hub?` set to `true` (`match_count` `+1`) and assertions on `errors` and `values`.
6. **Objection 6 & Ruling 6 (STANDS — `CreateAccountController` Server Error Reason & Per-Instance `rejectedEmails`)**: Adopted. Updated FR-4 so `Discourse.CreateAccountController` (`app/assets/javascripts/discourse/controllers/create_account_controller.js:17,69-74,274-276`) initializes `rejectedEmails` inside `init` (preventing shared prototype state across instances), stores and displays `result.errors.email[0]` as `emailValidation.reason`, defines reset as a newly constructed controller having an empty `rejectedEmails` collection, and tests `reason`, `failed: true`, and two-instance isolation in `test/javascripts/controllers/create_account_controller_test.js`.
7. **R1 & Chief Engineer Notes (Domain Regex End-Anchor & Trailing Newline)**: Adopted. FR-2 requires `EmailValidator#email_in_restriction_setting?` (`lib/validators/email_validator.rb:18-22`) to end-anchor the domain with `\z` (`Regexp.new("@(#{domains})\\z", true)`), tested in `spec/components/validators/email_validator_spec.rb` against `user@allowed.com.evil.com` when `email_domains_whitelist` is `'allowed.com'`, and requires a trailing newline at `lib/validators/email_validator.rb:24`.
```

</details>

<details>
<summary>Chief Engineer, round 2: SHIP WITH CHANGES</summary>

```markdown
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
```

</details>

<details>
<summary>Stalled: last draft and open objections</summary>

````markdown
# Council stalled: partial result for session 20261115025214-review-pr

> This document is NOT signed off and NOT approved. No seat agreed to it; `council approve` will refuse it.
> It is the last draft the council produced plus the objections and concerns still open against it, so the
> work spent is not lost: fix the task statement or the draft and open a new session.

- Reason: No unanimous zero-concern sign-off after 2 rounds (max_rounds 2, sign-off revisions 1); nothing was presented to the Operator.
- Rounds completed: 2
- Latest draft: plan-v2.md

## Task

Review this change before it ships.
Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
Chief Architect: rule on whether it should ship as is.
Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.

Your checkout is this branch with the change applied; it is the diff from main.
Files changed (10): app/assets/javascripts/discourse/controllers/create_account_controller.js, app/controllers/users_controller.rb, app/models/blocked_email.rb, app/models/user.rb, config/locales/server.en.yml, db/migrate/20130724201552_create_blocked_emails.rb, lib/validators/email_validator.rb, spec/components/validators/email_validator_spec.rb, spec/fabricators/blocked_email_fabricator.rb, spec/models/blocked_email_spec.rb

```diff
diff --git a/app/assets/javascripts/discourse/controllers/create_account_controller.js b/app/assets/javascripts/discourse/controllers/create_account_controller.js
index 6ec6c8f..7f48f71 100644
--- a/app/assets/javascripts/discourse/controllers/create_account_controller.js
+++ b/app/assets/javascripts/discourse/controllers/create_account_controller.js
@@ -14,6 +14,7 @@ Discourse.CreateAccountController = Discourse.Controller.extend(Discourse.ModalF
   accountPasswordConfirm: 0,
   accountChallenge: 0,
   formSubmitted: false,
+  rejectedEmails: Em.A([]),
 
   submitDisabled: function() {
     if (this.get('formSubmitted')) return true;
@@ -64,6 +65,14 @@ Discourse.CreateAccountController = Discourse.Controller.extend(Discourse.ModalF
     }
 
     email = this.get("accountEmail");
+
+    if (this.get('rejectedEmails').contains(email)) {
+      return Discourse.InputValidation.create({
+        failed: true,
+        reason: I18n.t('user.email.invalid')
+      });
+    }
+
     if ((this.get('authOptions.email') === email) && this.get('authOptions.email_valid')) {
       return Discourse.InputValidation.create({
         ok: true,
@@ -84,7 +93,7 @@ Discourse.CreateAccountController = Discourse.Controller.extend(Discourse.ModalF
       failed: true,
       reason: I18n.t('user.email.invalid')
     });
-  }.property('accountEmail'),
+  }.property('accountEmail', 'rejectedEmails.@each'),
 
   usernameMatch: function() {
     if (this.usernameNeedsToBeValidatedWithEmail()) {
@@ -262,6 +271,9 @@ Discourse.CreateAccountController = Discourse.Controller.extend(Discourse.ModalF
         createAccountController.set('complete', true);
       } else {
         createAccountController.flash(result.message || I18n.t('create_account.failed'), 'error');
+        if (result.errors && result.errors.email && result.values) {
+          createAccountController.get('rejectedEmails').pushObject(result.values.email);
+        }
         createAccountController.set('formSubmitted', false);
       }
       if (result.active) {
diff --git a/app/controllers/users_controller.rb b/app/controllers/users_controller.rb
index 69c028e..168ab56 100644
--- a/app/controllers/users_controller.rb
+++ b/app/controllers/users_controller.rb
@@ -194,7 +194,9 @@ class UsersController < ApplicationController
     else
       render json: {
         success: false,
-        message: I18n.t("login.errors", errors: user.errors.full_messages.join("\n"))
+        message: I18n.t("login.errors", errors: user.errors.full_messages.join("\n")),
+        errors: user.errors.to_hash,
+        values: user.attributes.slice("name", "username", "email")
       }
     end
   rescue ActiveRecord::StatementInvalid
diff --git a/app/models/blocked_email.rb b/app/models/blocked_email.rb
new file mode 100644
index 0000000..6bc8a48
--- /dev/null
+++ b/app/models/blocked_email.rb
@@ -0,0 +1,25 @@
+class BlockedEmail < ActiveRecord::Base
+
+  before_validation :set_defaults
+
+  validates :email, presence: true, uniqueness: true
+
+  def self.actions
+    @actions ||= Enum.new(:block, :do_nothing)
+  end
+
+  def self.should_block?(email)
+    record = BlockedEmail.where(email: email).first
+    if record
+      record.match_count += 1
+      record.last_match_at = Time.zone.now
+      record.save
+    end
+    record && record.action_type == actions[:block]
+  end
+
+  def set_defaults
+    self.action_type ||= BlockedEmail.actions[:block]
+  end
+
+end
diff --git a/app/models/user.rb b/app/models/user.rb
index c8b7f1e..f4f5d9f 100644
--- a/app/models/user.rb
+++ b/app/models/user.rb
@@ -42,10 +42,9 @@ class User < ActiveRecord::Base
   has_one :user_search_data
 
   validates_presence_of :username
-  validates_presence_of :email
-  validates_uniqueness_of :email
   validate :username_validator
-  validate :email_validator, if: :email_changed?
+  validates :email, presence: true, uniqueness: true
+  validates :email, email: true, if: :email_changed?
   validate :password_validator
 
   before_save :cook
@@ -565,24 +564,6 @@ class User < ActiveRecord::Base
     end
   end
 
-  def email_validator
-    if (setting = SiteSetting.email_domains_whitelist).present?
-      unless email_in_restriction_setting?(setting)
-        errors.add(:email, I18n.t(:'user.email.not_allowed'))
-      end
-    elsif (setting = SiteSetting.email_domains_blacklist).present?
-      if email_in_restriction_setting?(setting)
-        errors.add(:email, I18n.t(:'user.email.not_allowed'))
-      end
-    end
-  end
-
-  def email_in_restriction_setting?(setting)
-    domains = setting.gsub('.', '\.')
-    regexp = Regexp.new("@(#{domains})", true)
-    self.email =~ regexp
-  end
-
   def password_validator
     if (@raw_password && @raw_password.length < 6) || (@password_required && !@raw_password)
       errors.add(:password, "must be 6 letters or longer")
diff --git a/config/locales/server.en.yml b/config/locales/server.en.yml
index 356e0e7..6ce5772 100644
--- a/config/locales/server.en.yml
+++ b/config/locales/server.en.yml
@@ -731,6 +731,7 @@ en:
       must_begin_with_alphanumeric: "must begin with a letter or number"
     email:
       not_allowed: "is not allowed from that email provider. Please use another email address."
+      blocked: "is not allowed."
 
   invite_mailer:
     subject_template: "[%{site_name}] %{invitee_name} invited you to join a discussion on %{site_name}"
diff --git a/db/migrate/20130724201552_create_blocked_emails.rb b/db/migrate/20130724201552_create_blocked_emails.rb
new file mode 100644
index 0000000..2c669e3
--- /dev/null
+++ b/db/migrate/20130724201552_create_blocked_emails.rb
@@ -0,0 +1,12 @@
+class CreateBlockedEmails < ActiveRecord::Migration
+  def change
+    create_table :blocked_emails do |t|
+      t.string :email, null: false
+      t.integer :action_type, null: false
+      t.integer :match_count, null: false, default: 0
+      t.datetime :last_match_at
+      t.timestamps
+    end
+    add_index :blocked_emails, :email, unique: true
+  end
+end
diff --git a/lib/validators/email_validator.rb b/lib/validators/email_validator.rb
new file mode 100644
index 0000000..c2e4284
--- /dev/null
+++ b/lib/validators/email_validator.rb
@@ -0,0 +1,24 @@
+class EmailValidator < ActiveModel::EachValidator
+
+  def validate_each(record, attribute, value)
+    if (setting = SiteSetting.email_domains_whitelist).present?
+      unless email_in_restriction_setting?(setting, value)
+        record.errors.add(attribute, I18n.t(:'user.email.not_allowed'))
+      end
+    elsif (setting = SiteSetting.email_domains_blacklist).present?
+      if email_in_restriction_setting?(setting, value)
+        record.errors.add(attribute, I18n.t(:'user.email.not_allowed'))
+      end
+    end
+    if record.errors[attribute].blank? and BlockedEmail.should_block?(value)
+      record.errors.add(attribute, I18n.t(:'user.email.blocked'))
+    end
+  end
+
+  def email_in_restriction_setting?(setting, value)
+    domains = setting.gsub('.', '\.')
+    regexp = Regexp.new("@(#{domains})", true)
+    value =~ regexp
+  end
+
+end
\ No newline at end of file
diff --git a/spec/components/validators/email_validator_spec.rb b/spec/components/validators/email_validator_spec.rb
new file mode 100644
index 0000000..2591a1e
--- /dev/null
+++ b/spec/components/validators/email_validator_spec.rb
@@ -0,0 +1,23 @@
+require 'spec_helper'
+
+describe EmailValidator do
+
+  let(:record) { Fabricate.build(:user, email: "bad@spamclub.com") }
+  let(:validator) { described_class.new({attributes: :email}) }
+  subject(:validate) { validator.validate_each(record,:email,record.email) }
+
+  context "blocked email" do
+    it "doesn't add an error when email doesn't match a blocked email" do
+      BlockedEmail.stubs(:should_block?).with(record.email).returns(false)
+      validate
+      record.errors[:email].should_not be_present
+    end
+
+    it "adds an error when email matches a blocked email" do
+      BlockedEmail.stubs(:should_block?).with(record.email).returns(true)
+      validate
+      record.errors[:email].should be_present
+    end
+  end
+
+end
diff --git a/spec/fabricators/blocked_email_fabricator.rb b/spec/fabricators/blocked_email_fabricator.rb
new file mode 100644
index 0000000..7e93250
--- /dev/null
+++ b/spec/fabricators/blocked_email_fabricator.rb
@@ -0,0 +1,4 @@
+Fabricator(:blocked_email) do
+  email { sequence(:email) { |n| "bad#{n}@spammers.org" } }
+  action_type BlockedEmail.actions[:block]
+end
diff --git a/spec/models/blocked_email_spec.rb b/spec/models/blocked_email_spec.rb
new file mode 100644
index 0000000..d1a6fe8
--- /dev/null
+++ b/spec/models/blocked_email_spec.rb
@@ -0,0 +1,48 @@
+require 'spec_helper'
+
+describe BlockedEmail do
+
+  let(:email) { 'block@spamfromhome.org' }
+
+  describe "new record" do
+    it "sets a default action_type" do
+      BlockedEmail.create(email: email).action_type.should == BlockedEmail.actions[:block]
+    end
+
+    it "last_match_at is null" do
+      # If we manually load the table with some emails, we can see whether those emails
+      # have ever been blocked by looking at last_match_at.
+      BlockedEmail.create(email: email).last_match_at.should be_nil
+    end
+  end
+
+  describe "#should_block?" do
+    subject { BlockedEmail.should_block?(email) }
+
+    it "returns false if a record with the email doesn't exist" do
+      subject.should be_false
+    end
+
+    shared_examples "when a BlockedEmail record matches" do
+      it "updates statistics" do
+        Timecop.freeze(Time.zone.now) do
+          expect { subject }.to change { blocked_email.reload.match_count }.by(1)
+          blocked_email.last_match_at.should be_within_one_second_of(Time.zone.now)
+        end
+      end
+    end
+
+    context "action_type is :block" do
+      let!(:blocked_email) { Fabricate(:blocked_email, email: email, action_type: BlockedEmail.actions[:block]) }
+      it { should be_true }
+      include_examples "when a BlockedEmail record matches"
+    end
+
+    context "action_type is :do_nothing" do
+      let!(:blocked_email) { Fabricate(:blocked_email, email: email, action_type: BlockedEmail.actions[:do_nothing]) }
+      it { should be_false }
+      include_examples "when a BlockedEmail record matches"
+    end
+  end
+
+end
```

## Chief Engineer's reply to v2 (open objections)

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

## Last draft (plan-v2, not approved)

# Product Brief

## Executive Summary
This change extracts email domain restrictions (`email_domains_whitelist` and `email_domains_blacklist`) from `User` into `EmailValidator`, adds `BlockedEmail` (`blocked_emails` table) to block specific addresses and track match statistics (`match_count`, `last_match_at`), returns structured `errors` and `values` from `UsersController#create` on signup failure, and updates `Discourse.CreateAccountController` to display server-rejected email errors in the signup modal.

## Problem Statement & Impact
Previously, Discourse restricted emails only by domain settings (`app/models/user.rb:568-584`) and returned only a flattened error string on signup failure (`app/controllers/users_controller.rb:194-197`). Commit `e5f2689dbccc43df20b894e2dbd32e7b671bacdc` adds address-level blocking and client feedback, but contains five defects:
1. **Case/whitespace bypass & lost updates in `BlockedEmail`**: `BlockedEmail.should_block?` (`app/models/blocked_email.rb:11-19`) queries `where(email: email)` without normalizing case or whitespace, performs a non-atomic read-modify-write on `match_count` (`:14-16`), and returns `nil` instead of `false` when no record matches (`:18`).
2. **Double counter writes during `UsersController#create`**: `EmailValidator#validate_each` (`lib/validators/email_validator.rb:13`) mutates the database during validation. When `SiteSetting.call_discourse_hub?` is true, `UsersController#create` calls `user.valid?` (`app/controllers/users_controller.rb:168`) and `user.save` (`:172`), incrementing `match_count` twice per signup request.
3. **Unanchored domain regex in `EmailValidator`**: `EmailValidator#email_in_restriction_setting?` (`lib/validators/email_validator.rb:19-20`) builds `Regexp.new("@(#{domains})", true)` without an end anchor (`\z`), allowing `user@allowed.com.evil.com` to match `allowed.com`.
4. **Confirmation mail sent before validation in `UsersController#change_email` (tracked separately)**: `UsersController#change_email` (`app/controllers/users_controller.rb:265-286`) creates an `EmailToken` (`:276`) and enqueues `:authorize_email` (`:277-283`) without running `EmailValidator`; rejection only happens when the confirmation link runs `EmailToken.confirm` (`app/models/email_token.rb:52-57`), where `user.save!` fails validation, rolls back, and renders generic `I18n.t('change_email.error')` (`users_controller.rb:293`).
5. **Prototype-shared `rejectedEmails` & wrong error reason**: `CreateAccountController` (`app/assets/javascripts/discourse/controllers/create_account_controller.js:17,69-74,274-276`) defines `rejectedEmails: Em.A([])` on the class prototype and displays `I18n.t('user.email.invalid')` ("Please enter a valid email address.") instead of `result.errors.email[0]`.

## Solution & Scope
**Prioritization (WSJF)**: High cost of delay (spam signup bypass, lost/double counter updates, and broken signup feedback) across 10 touched files requires fixing in-diff defects before merge.
- **In Scope**:
  - `BlockedEmail` normalization (`strip.downcase`), side-effect-free `blocks?(email)` lookup, and single-query atomic `should_block?(email)` counter update (`db/migrate/20130724201552_create_blocked_emails.rb`, `app/models/blocked_email.rb`).
  - `EmailValidator` end-anchored domain regex (`\z`) and side-effect-free `BlockedEmail.blocks?` check (`lib/validators/email_validator.rb`, `app/models/user.rb`, `config/locales/server.en.yml`).
  - Single counter update and failure JSON (`errors`, `values`) in `UsersController#create` (`app/controllers/users_controller.rb`).
  - Per-instance `rejectedEmails` initialization in `init` and displaying `errors.email[0]` in `CreateAccountController` (`app/assets/javascripts/discourse/controllers/create_account_controller.js`).
  - RSpec and QUnit test suites (`spec/models/blocked_email_spec.rb`, `spec/components/validators/email_validator_spec.rb`, `spec/controllers/users_controller_spec.rb`, `test/javascripts/controllers/create_account_controller_test.js`).
- **Out of Scope**:
  - Editing `UsersController#change_email` (`app/controllers/users_controller.rb:265-286`), tracked separately per Chief Architect Ruling R1.
  - Admin UI or CRUD endpoints for `BlockedEmail`.
  - Validating existing `User` records when `email_changed?` is false (`app/models/user.rb:47`).

## User Journeys & Jobs-to-be-Done
1. **New Registrant**: When submitting the signup form (`CreateAccountController#createAccount`), if the email is blocked, domain-restricted, or already taken, `POST /users` rejects creation and the email field immediately displays the server's `errors.email[0]` message until the email is edited.
2. **Site Administrator / System**: When a signup request in `UsersController#create` matches a `BlockedEmail` record, the system atomically increments `match_count` once, updates `last_match_at`, and rejects signup when `action_type == BlockedEmail.actions[:block]`.

## Success Metrics
- **North Star Metric**: 100% of `UsersController#create` signup attempts and `User` saves with `email_changed? == true` matching a `:block` `BlockedEmail` (case-insensitively) are rejected, measured via `blocked_emails.match_count` and `last_match_at`.
- **Guardrail Metrics**: 0 double-increments of `match_count` per `UsersController#create` request when `SiteSetting.call_discourse_hub?` is true; 0 subdomain prefix bypasses on `email_domains_whitelist`.

## Risks & Mitigations
- **Case/Whitespace & Subdomain Bypass Risk**: Normalize `BlockedEmail` addresses with `strip.downcase` and anchor domain regex with `\z`.
- **Concurrency & Double-Counting Risk**: Separate pure validation lookup (`BlockedEmail.blocks?`) from atomic SQL increment (`update_all`) executed once in `UsersController#create`.
- **Cross-Instance UI State Leak Risk**: Initialize `rejectedEmails` inside `CreateAccountController#init`.

## Key Assumptions & Chief Architect Rulings
- **Ruling 1 (`action_type` Default)**: `db/migrate/20130724201552_create_blocked_emails.rb:5` keeps `action_type` as `null: false` with no DB column default so raw SQL inserts omitting `action_type` fail closed; `BlockedEmail#set_defaults` (`app/models/blocked_email.rb:3,21-23`) is the sole default (`BlockedEmail.actions[:block]`, `1`).
- **Ruling 2 & R1 (Scope of Domain Anchor vs. `change_email`)**: End-anchoring `EmailValidator#email_in_restriction_setting?` (`lib/validators/email_validator.rb:19-20`) with `\z` is in scope and blocks ship; `UsersController#change_email` (`app/controllers/users_controller.rb:265-286`) is out of scope and tracked as a separate defect.
- **Rulings 3–6**: NFR-1 uses structural index/query checks; `BlockedEmail` uses a side-effect-free lookup in `EmailValidator` and one atomic SQL `match_count = match_count + 1` update in `UsersController#create`; `CreateAccountController` initializes `rejectedEmails` in `init` and displays `errors.email[0]`.

# PRD

## Verified Baseline
- **Commit**: `e5f2689dbccc43df20b894e2dbd32e7b671bacdc` (diff against `main` `138eeacd00fad7e6efb57b2bb21fbf97088167b8`, 10 changed files).

## Functional Requirements
- **FR-1 (`BlockedEmail` Schema & Model)**: `db/migrate/20130724201552_create_blocked_emails.rb:1-12` and `app/models/blocked_email.rb:1-25` MUST define `blocked_emails` with `null: false` (no DB default) on `action_type`, unique index on `email`, default `action_type` to `BlockedEmail.actions[:block]` (`1`) in `before_validation :set_defaults`, and normalize `email` via `strip.downcase` before validation and in lookups (deliberately lowercasing both local part and domain for blocklist matching, unlike `Email.downcase` at `lib/email.rb:19-22`). `BlockedEmail.blocks?(email)` MUST perform a side-effect-free equality lookup on normalized `email` and return a strict boolean (`true`/`false`). `BlockedEmail.should_block?(email)` MUST look up the normalized `email`, execute `BlockedEmail.where(id: record.id).update_all(["match_count = match_count + 1, last_match_at = ?", Time.zone.now])` when found, and return a strict boolean (`true` if `record.action_type == actions[:block]`, `false` otherwise, never `nil`).
  - *Given* a `BlockedEmail` with `email: 'block@spamfromhome.org'` and a stale in-memory copy where another process has incremented `match_count` by 1, *When* `BlockedEmail.should_block?(' BLOCK@spamfromhome.org ')` is called, *Then* `match_count` in the database MUST have increased by 2, `last_match_at` MUST be updated, and it MUST return `true` (and strict `false` when no record matches).
- **FR-2 (`EmailValidator` & `User` Validation)**: `lib/validators/email_validator.rb:1-24` (with trailing newline) and `app/models/user.rb:46-47` MUST validate `email` when `email_changed?` is true against `SiteSetting.email_domains_whitelist` and `SiteSetting.email_domains_blacklist` using `Regexp.new("@(#{domains})\\z", true)`, and when `record.errors[attribute].blank?` and `BlockedEmail.blocks?(value)` is true, add `I18n.t(:'user.email.blocked')` (`"is not allowed."`, `config/locales/server.en.yml:734`) without mutating database state.
  - *Given* `SiteSetting.email_domains_whitelist = 'allowed.com'`, *When* `EmailValidator` validates `'user@allowed.com.evil.com'`, *Then* `record.errors[:email]` MUST include `I18n.t(:'user.email.not_allowed')`.
- **FR-3 (`UsersController#create` Counter & Error Payload)**: `app/controllers/users_controller.rb:157-201` MUST invoke `BlockedEmail.should_block?(user.email)` at most once per `create` request when a `BlockedEmail` row matches the submitted address (preventing double increments when `SiteSetting.call_discourse_hub?` is true at `:168-172`), and when `user.save` fails (`:194-200`), MUST render JSON with `success: false`, `message`, `errors: user.errors.to_hash`, and `values: user.attributes.slice("name", "username", "email")`.
  - *Given* `SiteSetting.call_discourse_hub?` is `true` and a `:block` `BlockedEmail` matches `params[:email]`, *When* `POST /users` executes, *Then* `blocked_email.reload.match_count` MUST increment by 1 and the JSON response MUST include `errors["email"]` and `values` with keys `"name"`, `"username"`, and `"email"`.
- **FR-4 (`CreateAccountController` Rejected Emails)**: `app/assets/javascripts/discourse/controllers/create_account_controller.js:17,69-74,96,274-276` MUST initialize `rejectedEmails` inside `init` so controller instances do not share state (defining reset as a newly constructed controller having an empty `rejectedEmails`), record the rejected email and server reason `result.errors.email[0]` when `POST /users` returns `result.errors.email` and `result.values.email`, and return `Discourse.InputValidation.create({ failed: true, reason: <errors.email[0]> })` from `emailValidation` when `accountEmail` matches.
  - *Given* `POST /users` fails with `errors: { email: ["is not allowed."] }` and `values: { email: "bad@spam.com" }`, *When* `createAccount` resolves, *Then* `emailValidation.failed` MUST be `true`, `emailValidation.reason` MUST equal `"is not allowed."`, and a newly constructed `Discourse.CreateAccountController.create()` MUST have an empty `rejectedEmails` list.

## Non-Functional Requirements
- **NFR-1 (Performance / Indexing)**: `db/migrate/20130724201552_create_blocked_emails.rb:10` MUST define a unique index on `blocked_emails.email`, and `BlockedEmail.blocks?` / `BlockedEmail.should_block?` MUST query equality on `blocked_emails.email`.
- **NFR-2 (Security & Privacy)**: `UsersController#create` (`app/controllers/users_controller.rb:199`) MUST slice only `("name", "username", "email")` and never expose `password_hash`, `salt`, or `auth_token`.
- **NFR-3 (Accessibility & i18n)**: Server errors MUST use `I18n.t` (`config/locales/server.en.yml:733-734`) and render in `CreateAccountController` via `{{inputTip validation=emailValidation}}` (`app/assets/javascripts/discourse/templates/modal/create_account.js.handlebars:22`).

## Unverified Claims
- **Manual DB Loading Comment (`spec/models/blocked_email_spec.rb:13-14`)**: Claims manual table loads can inspect `last_match_at` to see if emails were ever blocked.
  - *Check before merge*: `spec/models/blocked_email_spec.rb:12-16` verifies `last_match_at` defaults to `nil`; raw SQL loaders must supply `action_type` because `db/migrate/20130724201552_create_blocked_emails.rb:5` is `null: false` without a DB default.
- **Commit Message (`e5f2689dbccc43df20b894e2dbd32e7b671bacdc`)**: Claims `"Add comprehensive email validation for blocked users"`.
  - *Check before merge*: Verify `BlockedEmail` normalizes case/whitespace and `EmailValidator` end-anchors domains (`\z`); note that `UsersController#change_email` (`app/controllers/users_controller.rb:265-286`) still sends confirmation mail before `EmailToken.confirm` (`app/models/email_token.rb:52-57`) rejects the change.

## Invariants & Architecture Compliance
- Existing `User` records with `email_changed? == false` (`app/models/user.rb:47`) MUST remain valid even if their email or domain is later blocked (`spec/models/user_spec.rb:522-526`).

## Engineering Standards Compliance
- **00 Manifest & 01 Architecture §2**: Full-stack change isolating validation in `lib/validators/email_validator.rb` and persistence in `app/models/blocked_email.rb`.
- **02 Coding Practices §1.1 & §2 (SRP & Functional Core / Imperative Shell)**: `EmailValidator` calls pure `BlockedEmail.blocks?` (Functional Core), while `UsersController#create` performs the single `BlockedEmail.should_block?` counter write (Imperative Shell).
- **02 Coding Practices §3 & §6 (File Size & Testing)**: New files are ≤48 lines (limit 250); unit, controller, and QUnit tests cover all changed paths.
- **03 Documentation §5**: Comments explain rationale without asserting unverified external behavior.

## Standards & Compliance
- **Rollback Safety**: `db/migrate/20130724201552_create_blocked_emails.rb` uses reversible `change`.

## Test Plan
- **Model (`spec/models/blocked_email_spec.rb`)**: Test default `action_type`, `nil` `last_match_at`, case/whitespace normalization, `blocks?` purity, `should_block?` strict boolean return (`false` when missing), and stale-row atomic `+2` increment.
- **Validator (`spec/components/validators/email_validator_spec.rb`, `spec/models/user_spec.rb`)**: Test `BlockedEmail.blocks?` error addition, short-circuiting when domain check fails, and rejection of `user@allowed.com.evil.com` when `email_domains_whitelist` is `'allowed.com'`.
- **Controller (`spec/controllers/users_controller_spec.rb`)**: Test failed `POST /users` JSON keys `errors` and `values` (`name`, `username`, `email`), and single `match_count` increment (`+1`) when `SiteSetting.call_discourse_hub?` is `true`.
- **Frontend (`test/javascripts/controllers/create_account_controller_test.js`)**: Test `emailValidation.failed === true`, `emailValidation.reason === errors.email[0]`, and `rejectedEmails` isolation between two controller instances.

## Traceability
| Requirement | Verification Test |
| :--- | :--- |
| FR-1 (`BlockedEmail` model & atomic counter) | `spec/models/blocked_email_spec.rb` |
| FR-2 (`EmailValidator` `\z` anchor & pure lookup) | `spec/components/validators/email_validator_spec.rb`, `spec/models/user_spec.rb` |
| FR-3 (`UsersController#create` single count & JSON) | `spec/controllers/users_controller_spec.rb` |
| FR-4 (`CreateAccountController` reason & `init`) | `test/javascripts/controllers/create_account_controller_test.js` |

## Observability & Operability
- `blocked_emails.match_count` and `blocked_emails.last_match_at` track signup match frequency and recency.

## Rollout, Flagging & Rollback
- **Rollout**: Run `rake db:migrate`; rows with `action_type = 2` (`:do_nothing`) record hits without blocking before switching to `action_type = 1` (`:block`).
- **Rollback**: Update `blocked_emails` rows to `action_type = 2` (`:do_nothing`), or revert commit `e5f2689dbccc43df20b894e2dbd32e7b671bacdc` and run `rake db:rollback`.

## Dependencies & Supply Chain
N/A: No new gems or JavaScript dependencies are introduced (`Gemfile` and `Gemfile.lock` are unchanged).

# Executive Summary
This change introduces `BlockedEmail`, `EmailValidator`, and signup modal error handling for rejected emails, but cannot ship as-is. Before merge, it must normalize `BlockedEmail` lookups (`strip.downcase`), end-anchor `EmailValidator` domain regexes with `\z` (`lib/validators/email_validator.rb:20`), decouple pure validation (`BlockedEmail.blocks?`) from a single atomic SQL counter increment (`update_all`) in `UsersController#create` (`app/controllers/users_controller.rb:168-172`), initialize `rejectedEmails` per `CreateAccountController` instance in `init` while displaying `errors.email[0]` (`app/assets/javascripts/discourse/controllers/create_account_controller.js:17,72`), and add the missing RSpec and QUnit tests.
````

</details>


<details><summary>The task</summary>

> Review this change before it ships.
> Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
> Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
> Chief Architect: rule on whether it should ship as is.
> Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.
>
> Your checkout is this branch with the change applied; it is the diff from main.
> Files changed (10): app/assets/javascripts/discourse/controllers/create_account_controller.js, app/controllers/users_controller.rb, app/models/blocked_email.rb, app/models/user.rb, config/locales/server.en.yml, db/migrate/20130724201552_create_blocked_emails.rb, lib/validators/email_validator.rb, spec/components/validators/email_validator_spec.rb, spec/fabricators/blocked_email_fabricator.rb, spec/models/blocked_email_spec.rb
>
> ```diff
> diff --git a/app/assets/javascripts/discourse/controllers/create_account_controller.js b/app/assets/javascripts/discourse/controllers/create_account_controller.js
> index 6ec6c8f..7f48f71 100644
> --- a/app/assets/javascripts/discourse/controllers/create_account_controller.js
> +++ b/app/assets/javascripts/discourse/controllers/create_account_controller.js
> @@ -14,6 +14,7 @@ Discourse.CreateAccountController = Discourse.Controller.extend(Discourse.ModalF
>    accountPasswordConfirm: 0,
>    accountChallenge: 0,
>    formSubmitted: false,
> +  rejectedEmails: Em.A([]),
>
>    submitDisabled: function() {
>      if (this.get('formSubmitted')) return true;
> @@ -64,6 +65,14 @@ Discourse.CreateAccountController = Discourse.Controller.extend(Discourse.ModalF
>      }
>
>      email = this.get("accountEmail");
> +
> +    if (this.get('rejectedEmails').contains(email)) {
> +      return Discourse.InputValidation.create({
> +        failed: true,
> +        reason: I18n.t('user.email.invalid')
> +      });
> +    }
> +
>      if ((this.get('authOptions.email') === email) && this.get('authOptions.email_valid')) {
>        return Discourse.InputValidation.create({
>          ok: true,
> @@ -84,7 +93,7 @@ Discourse.CreateAccountController = Discourse.Controller.extend(Discourse.ModalF
>        failed: true,
>        reason: I18n.t('user.email.invalid')
>      });
> -  }.property('accountEmail'),
> +  }.property('accountEmail', 'rejectedEmails.@each'),
>
>    usernameMatch: function() {
>      if (this.usernameNeedsToBeValidatedWithEmail()) {
> @@ -262,6 +271,9 @@ Discourse.CreateAccountController = Discourse.Controller.extend(Discourse.ModalF
>          createAccountController.set('complete', true);
>        } else {
>          createAccountController.flash(result.message || I18n.t('create_account.failed'), 'error');
> +        if (result.errors && result.errors.email && result.values) {
> +          createAccountController.get('rejectedEmails').pushObject(result.values.email);
> +        }
>          createAccountController.set('formSubmitted', false);
>        }
>        if (result.active) {
> diff --git a/app/controllers/users_controller.rb b/app/controllers/users_controller.rb
> index 69c028e..168ab56 100644
> --- a/app/controllers/users_controller.rb
> +++ b/app/controllers/users_controller.rb
> @@ -194,7 +194,9 @@ class UsersController < ApplicationController
>      else
>        render json: {
>          success: false,
> -        message: I18n.t("login.errors", errors: user.errors.full_messages.join("\n"))
> +        message: I18n.t("login.errors", errors: user.errors.full_messages.join("\n")),
> +        errors: user.errors.to_hash,
> +        values: user.attributes.slice("name", "username", "email")
>        }
>      end
>    rescue ActiveRecord::StatementInvalid
> diff --git a/app/models/blocked_email.rb b/app/models/blocked_email.rb
> new file mode 100644
> index 0000000..6bc8a48
> --- /dev/null
> +++ b/app/models/blocked_email.rb
> @@ -0,0 +1,25 @@
> +class BlockedEmail < ActiveRecord::Base
> +
> +  before_validation :set_defaults
> +
> +  validates :email, presence: true, uniqueness: true
> +
> +  def self.actions
> +    @actions ||= Enum.new(:block, :do_nothing)
> +  end
> +
> +  def self.should_block?(email)
> +    record = BlockedEmail.where(email: email).first
> +    if record
> +      record.match_count += 1
> +      record.last_match_at = Time.zone.now
> +      record.save
> +    end
> +    record && record.action_type == actions[:block]
> +  end
> +
> +  def set_defaults
> +    self.action_type ||= BlockedEmail.actions[:block]
> +  end
> +
> +end
> diff --git a/app/models/user.rb b/app/models/user.rb
> index c8b7f1e..f4f5d9f 100644
> --- a/app/models/user.rb
> +++ b/app/models/user.rb
> @@ -42,10 +42,9 @@ class User < ActiveRecord::Base
>    has_one :user_search_data
>
>    validates_presence_of :username
> -  validates_presence_of :email
> -  validates_uniqueness_of :email
>    validate :username_validator
> -  validate :email_validator, if: :email_changed?
> +  validates :email, presence: true, uniqueness: true
> +  validates :email, email: true, if: :email_changed?
>    validate :password_validator
>
>    before_save :cook
> @@ -565,24 +564,6 @@ class User < ActiveRecord::Base
>      end
>    end
>
> -  def email_validator
> -    if (setting = SiteSetting.email_domains_whitelist).present?
> -      unless email_in_restriction_setting?(setting)
> -        errors.add(:email, I18n.t(:'user.email.not_allowed'))
> -      end
> -    elsif (setting = SiteSetting.email_domains_blacklist).present?
> -      if email_in_restriction_setting?(setting)
> -        errors.add(:email, I18n.t(:'user.email.not_allowed'))
> -      end
> -    end
> -  end
> -
> -  def email_in_restriction_setting?(setting)
> -    domains = setting.gsub('.', '\.')
> -    regexp = Regexp.new("@(#{domains})", true)
> -    self.email =~ regexp
> -  end
> -
>    def password_validator
>      if (@raw_password && @raw_password.length < 6) || (@password_required && !@raw_password)
>        errors.add(:password, "must be 6 letters or longer")
> diff --git a/config/locales/server.en.yml b/config/locales/server.en.yml
> index 356e0e7..6ce5772 100644
> --- a/config/locales/server.en.yml
> +++ b/config/locales/server.en.yml
> @@ -731,6 +731,7 @@ en:
>        must_begin_with_alphanumeric: "must begin with a letter or number"
>      email:
>        not_allowed: "is not allowed from that email provider. Please use another email address."
> +      blocked: "is not allowed."
>
>    invite_mailer:
>      subject_template: "[%{site_name}] %{invitee_name} invited you to join a discussion on %{site_name}"
> diff --git a/db/migrate/20130724201552_create_blocked_emails.rb b/db/migrate/20130724201552_create_blocked_emails.rb
> new file mode 100644
> index 0000000..2c669e3
> --- /dev/null
> +++ b/db/migrate/20130724201552_create_blocked_emails.rb
> @@ -0,0 +1,12 @@
> +class CreateBlockedEmails < ActiveRecord::Migration
> +  def change
> +    create_table :blocked_emails do |t|
> +      t.string :email, null: false
> +      t.integer :action_type, null: false
> +      t.integer :match_count, null: false, default: 0
> +      t.datetime :last_match_at
> +      t.timestamps
> +    end
> +    add_index :blocked_emails, :email, unique: true
> +  end
> +end
> diff --git a/lib/validators/email_validator.rb b/lib/validators/email_validator.rb
> new file mode 100644
> index 0000000..c2e4284
> --- /dev/null
> +++ b/lib/validators/email_validator.rb
> @@ -0,0 +1,24 @@
> +class EmailValidator < ActiveModel::EachValidator
> +
> +  def validate_each(record, attribute, value)
> +    if (setting = SiteSetting.email_domains_whitelist).present?
> +      unless email_in_restriction_setting?(setting, value)
> +        record.errors.add(attribute, I18n.t(:'user.email.not_allowed'))
> +      end
> +    elsif (setting = SiteSetting.email_domains_blacklist).present?
> +      if email_in_restriction_setting?(setting, value)
> +        record.errors.add(attribute, I18n.t(:'user.email.not_allowed'))
> +      end
> +    end
> +    if record.errors[attribute].blank? and BlockedEmail.should_block?(value)
> +      record.errors.add(attribute, I18n.t(:'user.email.blocked'))
> +    end
> +  end
> +
> +  def email_in_restriction_setting?(setting, value)
> +    domains = setting.gsub('.', '\.')
> +    regexp = Regexp.new("@(#{domains})", true)
> +    value =~ regexp
> +  end
> +
> +end
> \ No newline at end of file
> diff --git a/spec/components/validators/email_validator_spec.rb b/spec/components/validators/email_validator_spec.rb
> new file mode 100644
> index 0000000..2591a1e
> --- /dev/null
> +++ b/spec/components/validators/email_validator_spec.rb
> @@ -0,0 +1,23 @@
> +require 'spec_helper'
> +
> +describe EmailValidator do
> +
> +  let(:record) { Fabricate.build(:user, email: "bad@spamclub.com") }
> +  let(:validator) { described_class.new({attributes: :email}) }
> +  subject(:validate) { validator.validate_each(record,:email,record.email) }
> +
> +  context "blocked email" do
> +    it "doesn't add an error when email doesn't match a blocked email" do
> +      BlockedEmail.stubs(:should_block?).with(record.email).returns(false)
> +      validate
> +      record.errors[:email].should_not be_present
> +    end
> +
> +    it "adds an error when email matches a blocked email" do
> +      BlockedEmail.stubs(:should_block?).with(record.email).returns(true)
> +      validate
> +      record.errors[:email].should be_present
> +    end
> +  end
> +
> +end
> diff --git a/spec/fabricators/blocked_email_fabricator.rb b/spec/fabricators/blocked_email_fabricator.rb
> new file mode 100644
> index 0000000..7e93250
> --- /dev/null
> +++ b/spec/fabricators/blocked_email_fabricator.rb
> @@ -0,0 +1,4 @@
> +Fabricator(:blocked_email) do
> +  email { sequence(:email) { |n| "bad#{n}@spammers.org" } }
> +  action_type BlockedEmail.actions[:block]
> +end
> diff --git a/spec/models/blocked_email_spec.rb b/spec/models/blocked_email_spec.rb
> new file mode 100644
> index 0000000..d1a6fe8
> --- /dev/null
> +++ b/spec/models/blocked_email_spec.rb
> @@ -0,0 +1,48 @@
> +require 'spec_helper'
> +
> +describe BlockedEmail do
> +
> +  let(:email) { 'block@spamfromhome.org' }
> +
> +  describe "new record" do
> +    it "sets a default action_type" do
> +      BlockedEmail.create(email: email).action_type.should == BlockedEmail.actions[:block]
> +    end
> +
> +    it "last_match_at is null" do
> +      # If we manually load the table with some emails, we can see whether those emails
> +      # have ever been blocked by looking at last_match_at.
> +      BlockedEmail.create(email: email).last_match_at.should be_nil
> +    end
> +  end
> +
> +  describe "#should_block?" do
> +    subject { BlockedEmail.should_block?(email) }
> +
> +    it "returns false if a record with the email doesn't exist" do
> +      subject.should be_false
> +    end
> +
> +    shared_examples "when a BlockedEmail record matches" do
> +      it "updates statistics" do
> +        Timecop.freeze(Time.zone.now) do
> +          expect { subject }.to change { blocked_email.reload.match_count }.by(1)
> +          blocked_email.last_match_at.should be_within_one_second_of(Time.zone.now)
> +        end
> +      end
> +    end
> +
> +    context "action_type is :block" do
> +      let!(:blocked_email) { Fabricate(:blocked_email, email: email, action_type: BlockedEmail.actions[:block]) }
> +      it { should be_true }
> +      include_examples "when a BlockedEmail record matches"
> +    end
> +
> +    context "action_type is :do_nothing" do
> +      let!(:blocked_email) { Fabricate(:blocked_email, email: email, action_type: BlockedEmail.actions[:do_nothing]) }
> +      it { should be_false }
> +      include_examples "when a BlockedEmail record matches"
> +    end
> +  end
> +
> +end
> ```

</details>

> I had three AI seats argue over my change before shipping it. First objection, from the Chief Engineer: "Problem #3 (change_email) is wrong as stated" (app/controllers/users_controller.rb:265-286). Try it on yours: npx open-council-cli review

<sub>Reviewed with <a href="https://github.com/goshtasb/OpenCouncil">Open Council</a>: <code>npx open-council-cli review</code></sub>
