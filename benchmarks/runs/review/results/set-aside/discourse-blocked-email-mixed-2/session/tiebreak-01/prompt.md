# Council Tie-Break — Session 20261115025214-review-pr, Round 1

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

## Current Draft
# Product Brief

## Executive Summary
This change extracts user email domain restriction logic (`email_domains_whitelist` and `email_domains_blacklist`) from `User` into a reusable `EmailValidator`, introduces a `BlockedEmail` model and `blocked_emails` table to block specific email addresses and record match statistics (`match_count`, `last_match_at`), returns structured validation `errors` and attribute `values` from `UsersController#create` on signup failure, and updates `Discourse.CreateAccountController` to mark server-rejected emails as invalid in the signup modal.

## Problem Statement & Impact
Previously, Discourse only restricted registration by domain-wide settings (`SiteSetting.email_domains_whitelist` and `SiteSetting.email_domains_blacklist` in `app/models/user.rb:568-584`) and did not block specific abusive email addresses or return field-level email error state to the signup modal (`app/controllers/users_controller.rb:194-197`, `app/assets/javascripts/discourse/controllers/create_account_controller.js:58-96`). However, as implemented in commit `e5f2689dbccc43df20b894e2dbd32e7b671bacdc`, the diff introduces critical defects:
1. **Case-sensitive & unnormalized lookup bypass**: `BlockedEmail.should_block?` (`app/models/blocked_email.rb:12`) queries `BlockedEmail.where(email: email).first` without normalizing case or whitespace, allowing trivial bypass (e.g., `Bad@SpamClub.com`).
2. **Database writes inside validation**: `BlockedEmail.should_block?` (`app/models/blocked_email.rb:11-18`) mutates `match_count` and `last_match_at` during `EmailValidator#validate_each` (`lib/validators/email_validator.rb:13`). When `SiteSetting.call_discourse_hub?` is enabled, `UsersController#create` (`app/controllers/users_controller.rb:168-172`) calls `user.valid?` and then `user.save`, double-incrementing `match_count` for `:do_nothing` records and risking lost updates under concurrency.
3. **Unvalidated email change dispatch**: `UsersController#change_email` (`app/controllers/users_controller.rb:265-286`) does not invoke `EmailValidator` before creating an `EmailToken` and enqueuing `:authorize_email` jobs to blocked addresses.
4. **Client prototype state & misleading error**: `CreateAccountController` (`app/assets/javascripts/discourse/controllers/create_account_controller.js:17,69-74`) defines `rejectedEmails: Em.A([])` on the class prototype and displays `I18n.t('user.email.invalid')` ("Please enter a valid email address.") instead of the server rejection reason.

## Solution & Scope
**Prioritization (WSJF)**: High cost of delay (spam account prevention and broken validation semantics) with small job size across 10 files justifies immediate remediation before merge.
- **In Scope**:
  - `BlockedEmail` persistence, normalization, atomic hit tracking, and `:block` / `:do_nothing` actions (`db/migrate/20130724201552_create_blocked_emails.rb`, `app/models/blocked_email.rb`).
  - `EmailValidator` domain whitelist/blacklist and `BlockedEmail` checks (`lib/validators/email_validator.rb`, `app/models/user.rb`, `config/locales/server.en.yml`).
  - `UsersController#create` failure JSON (`errors`, `values`) and `CreateAccountController` rejected-email feedback (`app/controllers/users_controller.rb`, `app/assets/javascripts/discourse/controllers/create_account_controller.js`).
  - Unit and controller specs (`spec/models/blocked_email_spec.rb`, `spec/components/validators/email_validator_spec.rb`, `spec/controllers/users_controller_spec.rb`, `test/javascripts/`).
- **Out of Scope**:
  - Admin UI or CRUD endpoints for `BlockedEmail` (not present in diff).
  - Retroactive invalidation of existing `User` records when `email_changed?` is false (`app/models/user.rb:47`).

## User Journeys & Jobs-to-be-Done
1. **New Registrant**: When submitting the signup form (`CreateAccountController#createAccount`), if the email is blocked, domain-restricted, or taken, the server rejects creation and the form immediately flags the email field until edited.
2. **Site Administrator / System**: When a registration or email update uses an address in `blocked_emails`, the system increments `match_count`, updates `last_match_at`, and blocks the change if `action_type == BlockedEmail.actions[:block]`.

## Success Metrics
- **North Star Metric**: 100% of signup/email-change attempts matching a `BlockedEmail` with `action_type = :block` are rejected (measured via `blocked_emails.match_count` and `last_match_at`).
- **Guardrail Metrics**: 0% regression in valid user signup success rate; 0 double-increments of `match_count` per request when `SiteSetting.call_discourse_hub?` is enabled.

## Risks & Mitigations
- **Case/Whitespace Bypass Risk**: Normalize emails (`strip.downcase`) before saving and querying in `BlockedEmail` and `EmailValidator`.
- **Regex Prefix-Match Risk**: `Regexp.new("@(#{domains})", true)` in `lib/validators/email_validator.rb:20` lacks an end anchor (`$`), matching `@whitelist.com.evil.com`; anchor regex with `\\z` or `$`.
- **Prototype Mutation Risk**: Initialize or reset `rejectedEmails` per controller instance/modal lifecycle in `create_account_controller.js`.

## Key Assumptions & Chief Architect Rulings
- Assume `BlockedEmail` rows are populated via Rails console/ActiveRecord or SQL prior to admin UI implementation; therefore DB column `action_type` requires a schema-level default (`1`) matching `BlockedEmail.actions[:block]`.

# PRD

## Verified Baseline
- **Commit**: `e5f2689dbccc43df20b894e2dbd32e7b671bacdc` (diff against `main` `138eeacd00fad7e6efb57b2bb21fbf97088167b8`).
- **Changed Files (10)**: `app/assets/javascripts/discourse/controllers/create_account_controller.js`, `app/controllers/users_controller.rb`, `app/models/blocked_email.rb`, `app/models/user.rb`, `config/locales/server.en.yml`, `db/migrate/20130724201552_create_blocked_emails.rb`, `lib/validators/email_validator.rb`, `spec/components/validators/email_validator_spec.rb`, `spec/fabricators/blocked_email_fabricator.rb`, `spec/models/blocked_email_spec.rb`.

## Functional Requirements
- **FR-1 (`BlockedEmail` Schema & Model)**: `db/migrate/20130724201552_create_blocked_emails.rb:1-12` and `app/models/blocked_email.rb:1-25` MUST define `blocked_emails` with unique index on `email`, default `action_type` to `BlockedEmail.actions[:block]` (`1`) in both ActiveRecord (`before_validation`) and DB migration, validate inclusion of `action_type` in `BlockedEmail.actions.values`, and normalize `email` (`strip.downcase`) before validation and in `should_block?(email)`.
  - *Given* a `BlockedEmail` with `email: 'block@spamfromhome.org'` and `action_type: BlockedEmail.actions[:block]`, *When* `BlockedEmail.should_block?(' BLOCK@spamfromhome.org ')` is called, *Then* it MUST atomically increment `match_count` by 1, set `last_match_at` to `Time.zone.now`, and return `true` (and `false`, not `nil`, when no record matches).
- **FR-2 (`EmailValidator` & `User` Validation)**: `lib/validators/email_validator.rb:1-24` and `app/models/user.rb:46-47` MUST validate `email` when `email_changed?` is true against `SiteSetting.email_domains_whitelist`, `SiteSetting.email_domains_blacklist` (anchored to end of domain), and `BlockedEmail.should_block?(value)` only when `record.errors[attribute].blank?` and `value.present?`.
  - *Given* a `User` with a changed email matching a `:block` `BlockedEmail`, *When* validated, *Then* `user.errors[:email]` MUST include `I18n.t(:'user.email.blocked')` (`"is not allowed."`).
- **FR-3 (`UsersController#create` Error Payload)**: `app/controllers/users_controller.rb:195-200` MUST return `errors: user.errors.to_hash` and `values: user.attributes.slice("name", "username", "email")` when `user.save` fails, and MUST NOT execute `BlockedEmail.should_block?` twice during a single `create` action when `SiteSetting.call_discourse_hub?` is true (`app/controllers/users_controller.rb:168-172`).
  - *Given* an invalid signup request, *When* `POST /users` fails validation, *Then* the JSON response MUST include `success: false`, `message`, `errors`, and `values` containing only `"name"`, `"username"`, and `"email"`.
- **FR-4 (`CreateAccountController` Rejected Emails)**: `app/assets/javascripts/discourse/controllers/create_account_controller.js:17,69-74,96,274-276` MUST track server-rejected emails in `rejectedEmails`, re-evaluate `emailValidation` (`property('accountEmail', 'rejectedEmails.@each')`), and fail validation when `accountEmail` is in `rejectedEmails`.
  - *Given* `POST /users` returns `errors.email` and `values.email`, *When* the promise resolves in `CreateAccountController#createAccount`, *Then* `values.email` MUST be pushed to `rejectedEmails` and `emailValidation.failed` MUST be `true`.

## Non-Functional Requirements
- **NFR-1 (Performance)**: `BlockedEmail.should_block?` lookup MUST use the unique B-tree index `index_blocked_emails_on_email` (`db/migrate/20130724201552_create_blocked_emails.rb:10`) with p99 query latency < 5ms.
- **NFR-2 (Security & Privacy)**: `UsersController#create` error `values` (`app/controllers/users_controller.rb:199`) MUST slice only `("name", "username", "email")` and NEVER expose `password_hash`, `salt`, or `auth_token`.
- **NFR-3 (Accessibility & i18n)**: All error strings MUST resolve through `I18n.t` (`config/locales/server.en.yml:734`, `config/locales/client.en.yml:216`) and render via `{{inputTip}}` (`app/assets/javascripts/discourse/templates/modal/create_account.js.handlebars:22`).

## Unverified Claims
- **Manual DB Loading Claim (`spec/models/blocked_email_spec.rb:13-14`)**: Comment claims `"If we manually load the table with some emails, we can see whether those emails have ever been blocked by looking at last_match_at."`
  - *Check required before merge*: Verify migration `db/migrate/20130724201552_create_blocked_emails.rb:5` sets a DB default on `action_type` so raw SQL inserts without `action_type` do not fail `NOT NULL` constraints.
- **Commit Message Claim (`e5f2689dbccc43df20b894e2dbd32e7b671bacdc`)**: Commit message claims `"Add comprehensive email validation for blocked users"`.
  - *Check required before merge*: Verify `BlockedEmail` normalizes case/whitespace and `UsersController#change_email` (`app/controllers/users_controller.rb:265-286`) validates against `EmailValidator` before sending confirmation emails.

## Invariants & Architecture Compliance
- Existing users with unchanged emails (`email_changed? == false`, `app/models/user.rb:47`) MUST remain valid even if their email or domain is later blocked (`spec/models/user_spec.rb:522-526`).
- `EmailValidator` resides in `lib/validators/email_validator.rb`, autoloaded via `config/application.rb:36`.

## Engineering Standards Compliance
- **00 Manifest**: Full-stack feature touching DB, model, validator, controller, and Ember controller; S-01, S-02, and S-03 apply.
- **01 Architecture §2**: Validator logic is isolated in `lib/validators/email_validator.rb`; persistence in `app/models/blocked_email.rb`.
- **02 Coding Practices §1.1 & §2 (SRP & Functional Core / Imperative Shell)**: `BlockedEmail.should_block?` violates Functional Core by mutating DB state inside ActiveModel validation; side effects and domain regex checks must be isolated cleanly.
- **02 Coding Practices §3 (File-Size Limits)**: New files are ≤48 lines (`blocked_email.rb` 25L, `email_validator.rb` 24L, specs 23L/48L), well within the 250-line limit; touched legacy files (`user.rb` 657L, `users_controller.rb` 414L, `create_account_controller.js` 288L) are net-reduced or minimally modified.
- **02 Coding Practices §6 (Testing)**: Unit specs must cover `EmailValidator`, `BlockedEmail`, `UsersController#create`, and `CreateAccountController`.
- **03 Documentation §5**: Inline comments must explain *why*, not unverified external workflows.

## Standards & Compliance
- **Privacy/Data Minimization**: `blocked_emails` stores only the blocked email string, integer `action_type`, `match_count`, and timestamps.
- **Rollback Safety**: Migration `CreateBlockedEmails` (`db/migrate/20130724201552_create_blocked_emails.rb`) uses reversible `change` (`create_table` / `add_index`).

## Test Plan
- **Unit (`spec/models/blocked_email_spec.rb`)**: Verify default `action_type`, `nil` initial `last_match_at`, case-insensitive `should_block?` returning boolean `true`/`false`, and `match_count`/`last_match_at` updates under `Timecop.freeze`.
- **Unit (`spec/components/validators/email_validator_spec.rb`, `spec/models/user_spec.rb`)**: Verify whitelist, blacklist, blocked email error addition, and short-circuiting (`BlockedEmail.should_block?` not called when domain validation already failed).
- **Controller (`spec/controllers/users_controller_spec.rb`)**: Verify failed `POST /users` returns `errors` hash and `values` slice (`name`, `username`, `email`), and single `match_count` increment when `call_discourse_hub?` is true.
- **Frontend (`test/javascripts/controllers/create_account_controller_test.js`)**: Verify `rejectedEmails` marks `emailValidation.failed == true` on rejected email and resets cleanly.

## Traceability
| Requirement | Verification Test |
| :--- | :--- |
| FR-1 (`BlockedEmail` model & schema) | `spec/models/blocked_email_spec.rb` |
| FR-2 (`EmailValidator` & `User`) | `spec/components/validators/email_validator_spec.rb`, `spec/models/user_spec.rb` |
| FR-3 (`UsersController#create` JSON) | `spec/controllers/users_controller_spec.rb` |
| FR-4 (`CreateAccountController`) | `test/javascripts/controllers/create_account_controller_test.js` |

## Observability & Operability
- `blocked_emails.match_count` and `blocked_emails.last_match_at` (`app/models/blocked_email.rb:14-15`) provide built-in DB telemetry on blocked signup attempts.

## Rollout, Flagging & Rollback
- **Rollout**: Run `rake db:migrate` to create `blocked_emails`; feature is inert until rows are inserted into `blocked_emails` (`action_type = 2` (`:do_nothing`) supports shadow/audit mode before `:block`).
- **Rollback**: Set `action_type = 2` (`:do_nothing`) on `blocked_emails` rows to disable blocking immediately without code deploy, or revert commit `e5f2689dbccc43df20b894e2dbd32e7b671bacdc` and run `rake db:rollback`.

## Dependencies & Supply Chain
N/A: No new gems, JS libraries, or external dependencies are added (`Gemfile` and `Gemfile.lock` unchanged).

# Executive Summary
This change extracts email domain restrictions into `EmailValidator`, adds `BlockedEmail` to block specific addresses with hit counters, and wires server email errors into `CreateAccountController`. Before shipping, the patch must fix case-sensitive `BlockedEmail` lookups (`app/models/blocked_email.rb:12`), double-counting during `UsersController#create` validation (`app/controllers/users_controller.rb:168-172`), missing `UsersController#create` and QUnit tests, and prototype-shared `rejectedEmails` state (`app/assets/javascripts/discourse/controllers/create_account_controller.js:17`).


## Council Lead's Rationale
(The Lead recorded no separate rationale; see the draft.)

## Chief Engineer's Open Objections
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

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): Some defects sit in code that this diff moves verbatim or leaves untouched: the domain regex with no end anchor (lib/validators/emailvalidator.rb:19-20, copied unchanged from the old Useremailinrestrictionsetting?), and changeemail sending mail before validating (2). Are fixes for these in scope for this change, or tracked separately? FR-2's "anchored to end of domain" and the draft's changeemail requirement depend on the answer. The Operator asked for no scope beyond what the diff shows.
  RULING: The missing end anchor is in scope for this change and blocks ship: emailinrestrictionsetting? in lib/validators/emailvalidator.rb MUST end-anchor the domain (\z), and spec/components/validators/emailvalidatorspec.rb MUST fail a match of user@allowed.com.evil.com when the setting is allowed.com. UsersControllerchangeemail stays out of this PRD: do not add a requirement or edit that action; record userscontroller.rb:265-286 as a separate tracked defect, and do not claim this change blocks email changes or confirmation mail. — The regex is in lines this diff adds, so a verbatim move from Useremailinrestrictionsetting? does not grandfather it (Root-Cause Closures; Operator scope is the diff, and these lines are in it). changeemail is outside the diff, so implementing it here would expand scope, while dropping the finding would waive a defect the review charter forbids.

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.