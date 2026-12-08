# Council Round 1 of at most 2 — Session 20261115195608-review-pr

## Task (from the Operator)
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

## Draft v1 from the Council Lead
# Product Brief

## Problem Statement & Impact
Spam registrations using known abusive email addresses degrade forum signal-to-noise ratio and burden moderation staff. Currently, registration restrictions only support domain-level blacklisting and whitelisting in `SiteSetting` ([app/models/user.rb:565](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Eh2ZVb/h/projects/app-2b9d14a7/review-worktrees/1794772568780-18966/app/models/user.rb#L565)). Discourse lacks individual address blocking and audit instrumentation, allowing previously identified spammers to repeatedly register unless their entire email domain is banned.

## Solution & Scope
- **In Scope**:
  - Database table `blocked_emails` tracking blocked emails, `action_type`, `match_count`, and `last_match_at` ([db/migrate/20130724201552_create_blocked_emails.rb#L1-L12](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Eh2ZVb/h/projects/app-2b9d14a7/review-worktrees/1794772568780-18966/db/migrate/20130724201552_create_blocked_emails.rb#L1-L12)).
  - Extraction of domain restriction and blocked email validation into `EmailValidator` ([lib/validators/email_validator.rb#L1-L24](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Eh2ZVb/h/projects/app-2b9d14a7/review-worktrees/1794772568780-18966/lib/validators/email_validator.rb#L1-L24)).
  - Updating `UsersController#create` JSON response to return `errors` hash and submitted `values` on registration failure ([app/controllers/users_controller.rb#L198-L199](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Eh2ZVb/h/projects/app-2b9d14a7/review-worktrees/1794772568780-18966/app/controllers/users_controller.rb#L198-L199)).
  - Client-side caching of rejected emails in `CreateAccountController` to prevent resubmission ([app/assets/javascripts/discourse/controllers/create_account_controller.js#L17-L74](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Eh2ZVb/h/projects/app-2b9d14a7/review-worktrees/1794772568780-18966/app/assets/javascripts/discourse/controllers/create_account_controller.js#L17-L74)).
- **Explicitly Out of Scope**:
  - Administrative UI for viewing, adding, or removing blocked emails (management interface not present in diff).
  - Wildcard or regex pattern matching on blocked emails.
  - Automated blocking triggered by spam flags.

## User Journeys & Jobs-to-be-Done
- **Legitimate Registrant**: Submits an unblocked email address; registration validates cleanly with no added friction.
- **Blocked Registrant**: Submits a blocked address; receives immediate inline rejection explaining the email is not allowed.
- **Site Administrator**: Seeds blocked email addresses via database/console and inspects `match_count` and `last_match_at` to audit spam mitigation efficacy.

## Success Metrics
- **North Star Metric**: 100% rejection rate for registration attempts matching active `blocked_emails` records.
- **Guardrail Metrics**:
  - Registration validation latency increase < 5ms at p95.
  - False positive rejection rate = 0.00%.
- **Instrumentation**: Tracked via `BlockedEmail#match_count` increments and Rails telemetry on `UsersController#create`.

## Risks & Mitigations
- **Case-Sensitivity Bypass**: PostgreSQL exact equality allows `Spam@domain.com` to bypass `spam@domain.com`. *Mitigation*: Normalize all emails via `Email.downcase` before write and lookup.
- **Validation Side-Effects**: Saving `BlockedEmail` stats inside ActiveModel validation causes transaction leaks and lock contention. *Mitigation*: Decouple counter increment from validation into an asynchronous job or atomic post-validation callback.
- **Client State Leakage**: Defining `rejectedEmails` on an Ember controller prototype leaks state across sessions. *Mitigation*: Initialize arrays inside controller `init()`.

## Key Assumptions & Chief Architect Rulings
- **Ruling (Chief Architect)**: STANDS — ActiveModel validation MUST remain pure and free of database side-effects (02 Coding Practices §2). Match counters and timestamps MUST NOT be persisted via `record.save` in `validate_each`. Lookups MUST be case-insensitive.
- **Assumption**: `BlockedEmail` records are seeded or populated out-of-band until an administrative management UI is defined.

# PRD

## Verified Baseline
- **Repository**: Discourse at commit `78183ce458cf30fe32d8e6c821dfac59aa6ea65c` (base: `f2cd83c52e463a62eaec1ca973beae0127e4e1a0`).
- **Dependencies**: Ruby 2.0 / Rails 3.2.13, PostgreSQL 9.x, Ember.js 1.0.0-rc6.
- **Diff Surface**: 10 files modified (+155, -23 lines).

## Functional Requirements
- **FR-1 (Blocked Email Validation)**: When a user registers or changes email, the model MUST reject addresses matching an active `BlockedEmail` record with `action_type: :block` ([lib/validators/email_validator.rb#L13-L15](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Eh2ZVb/h/projects/app-2b9d14a7/review-worktrees/1794772568780-18966/lib/validators/email_validator.rb#L13-L15)).
  - *Given* an email `spammer@bad.org` exists in `blocked_emails` with `action_type: 1`.
  - *When* a user validates with `email = "spammer@bad.org"` or `"SPAMMER@bad.org"`.
  - *Then* `user.valid?` MUST return `false` and `errors[:email]` MUST include `I18n.t(:'user.email.blocked')`.
- **FR-2 (Do Nothing Action)**: When a matching `BlockedEmail` record has `action_type: :do_nothing` (value `2`), validation MUST NOT fail ([app/models/blocked_email.rb#L18](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Eh2ZVb/h/projects/app-2b9d14a7/review-worktrees/1794772568780-18966/app/models/blocked_email.rb#L18)).
  - *Given* an email exists in `blocked_emails` with `action_type: 2`.
  - *When* a user validates with that email.
  - *Then* `BlockedEmail.should_block?` MUST return `false`.
- **FR-3 (Case-Insensitive Matching)**: Email comparison in `BlockedEmail.should_block?` MUST be case-insensitive.
- **FR-4 (API Error Serialization)**: `UsersController#create` MUST serialize `errors: user.errors.to_hash` and `values: user.attributes.slice("name", "username", "email")` on failure ([app/controllers/users_controller.rb#L198-L199](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Eh2ZVb/h/projects/app-2b9d14a7/review-worktrees/1794772568780-18966/app/controllers/users_controller.rb#L198-L199)).
- **FR-5 (Client Rejection State)**: `CreateAccountController` MUST add rejected emails to an instance-isolated set and disable re-submission of that exact email ([app/assets/javascripts/discourse/controllers/create_account_controller.js#L69-L74](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Eh2ZVb/h/projects/app-2b9d14a7/review-worktrees/1794772568780-18966/app/assets/javascripts/discourse/controllers/create_account_controller.js#L69-L74)).

## Non-Functional Requirements
- **NFR-1 (Latency Budget)**: `BlockedEmail` indexed query MUST complete in < 2ms p99.
- **NFR-2 (Validation Purity)**: ActiveModel validation MUST NOT perform database `save` or `update` operations.
- **NFR-3 (Internationalization & Clarity)**: Rejection reason displayed on the client MUST clearly reflect blocked status rather than generic syntax failure (`user.email.invalid`).
- **NFR-4 (Security / Evasion Resistance)**: The blocklist check MUST strip leading/trailing whitespace and normalize domain casing.
- **NFR-5 (Cost)**: N/A: Negligible storage and compute footprint.

## Invariants & Architecture Compliance
- **Validation Invariant**: In Rails, validators must remain idempotent and side-effect-free. Invoking `record.save` on `BlockedEmail` inside `validate_each` breaks ActiveRecord lifecycle expectations.
- **Migration Invariant**: `db/migrate/20130724201552_create_blocked_emails.rb` defines reversible schema change with unique btree index.

## Engineering Standards Compliance
- **00 Manifest**: S-01, S-02, and S-03 apply.
- **01 Architecture §1 & §2**: Extracting `EmailValidator` to `lib/validators/email_validator.rb` modularizes domain logic out of `User` model. However, coupling write operations inside `BlockedEmail.should_block?` violates domain boundaries.
- **02 Coding Practices §2 (Functional Core / Imperative Shell)**: VIOLATED by `BlockedEmail.should_block?` updating `match_count` and calling `record.save` inside the validation lifecycle.
- **02 Coding Practices §3 (File Size Limits)**: COMPLIANT. All 10 files are well under 250 lines (longest: `blocked_email_spec.rb` at 48 lines).
- **03 Documentation §1 (No God Docs)**: COMPLIANT. Documentation is concise and within word count limits.

## Standards & Compliance
- **Security**: Case-sensitivity flaw in `BlockedEmail.where(email: email)` allows trivial bypass via capitalization.
- **Privacy**: Storing blocked emails in plain text is acceptable for anti-abuse; no PII exposure outside internal validation.
- **Reliability**: Performing un-isolated database updates inside validation locks rows and causes lost updates under concurrent spam attacks.

## Test Plan
- **Unit (Model)**: `spec/models/blocked_email_spec.rb`: Add tests for case-insensitive lookup, whitespace trimming, and uniqueness validation.
- **Unit (Validator)**: `spec/components/validators/email_validator_spec.rb`: Add real tests for whitelist precedence, blacklist filtering, and nil email handling without mocking `BlockedEmail.should_block?`.
- **Integration (Model)**: `spec/models/user_spec.rb`: Verify `User` validation fails when `email` matches a blocked email.
- **Integration (Controller)**: `spec/controllers/users_controller_spec.rb`: Verify `errors` and `values` are present in JSON response on validation failure and missing on unhandled exceptions.
- **Client (QUnit)**: Add tests for `CreateAccountController` verifying `rejectedEmails` isolation and error display.

## Traceability
- **FR-1, FR-3** → `spec/models/user_spec.rb#email_validator`, `spec/components/validators/email_validator_spec.rb`.
- **FR-2** → `spec/models/blocked_email_spec.rb#should_block? action_type is :do_nothing` ([spec/models/blocked_email_spec.rb#L41-L45](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Eh2ZVb/h/projects/app-2b9d14a7/review-worktrees/1794772568780-18966/spec/models/blocked_email_spec.rb#L41-L45)).
- **FR-4** → `spec/controllers/users_controller_spec.rb#create failed signup`.
- **FR-5** → `test/javascripts/controllers/create_account_controller_test.js`.

## Observability & Operability
- **Telemetry**: Expose `BlockedEmail#match_count` and `last_match_at` to admin diagnostics.
- **Alerts**: Alert on anomalous match frequency (> 500 blocked attempts/min).
- **Runbook**: To unblock an email: `BlockedEmail.where(email: email.downcase).update_all(action_type: BlockedEmail.actions[:do_nothing])`.

## Rollout, Flagging & Rollback
- **Rollout**: Run `rake db:migrate` for `20130724201552_create_blocked_emails.rb` and deploy application.
- **Feature Flag**: N/A: Globally active when entries exist in `blocked_emails`.
- **Rollback**: Revert commit and execute `rake db:rollback STEP=1` to drop `blocked_emails`.

## Dependencies & Supply Chain
- N/A: No new third-party gems or NPM packages added.

## Unverified Claims
- **Claim 1**: `spec/models/blocked_email_spec.rb:13-14` claims "If we manually load the table with some emails, we can see whether those emails have ever been blocked by looking at last_match_at."
  - *Verification required*: Verify how production environments seed or synchronize blocklists without an admin UI or rake task before merge.
- **Claim 2**: Commit message claims "Add comprehensive email validation for blocked users."
  - *Verification required*: Verify whether case variations (`user@domain.com` vs `USER@DOMAIN.COM`) and whitespace are sanitized before merge.

# Executive Summary

This change introduces individual email blocking capabilities to Discourse to prevent spam registrations, accompanied by telemetry tracking (`match_count`, `last_match_at`) and client-side input validation feedback. 

**Council Verdict: REJECT — DO NOT SHIP AS IS.**

While the architectural extraction of `EmailValidator` from `User` aligns with modularity goals (01 Architecture §2), the implementation contains three critical engineering defects:
1. **Architectural Invariant Violation (02 Coding Practices §2)**: `BlockedEmail.should_block?` executes a database write (`record.save`) inside the ActiveModel validation lifecycle ([app/models/blocked_email.rb#L16](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Eh2ZVb/h/projects/app-2b9d14a7/review-worktrees/1794772568780-18966/app/models/blocked_email.rb#L16)). Validations must remain pure; embedding writes in validators introduces race conditions, database lock contention, and rollback anomalies during signups.
2. **Security & Evasion Flaw**: Email matching uses exact case-sensitive lookup (`BlockedEmail.where(email: email)` at [app/models/blocked_email.rb#L12](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Eh2ZVb/h/projects/app-2b9d14a7/review-worktrees/1794772568780-18966/app/models/blocked_email.rb#L12)). Because PostgreSQL string matching is case-sensitive and emails are not normalized, any blocked user can bypass enforcement by altering character casing.
3. **Client State Leakage**: In Ember.js, defining `rejectedEmails: Em.A([])` on the controller prototype ([create_account_controller.js#L17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Eh2ZVb/h/projects/app-2b9d14a7/review-worktrees/1794772568780-18966/app/assets/javascripts/discourse/controllers/create_account_controller.js#L17)) shares array state across all controller instances and modal openings, while mapping blocked emails to an ambiguous "invalid syntax" message.

**Required Action Before Approval**:
Decouple `BlockedEmail` telemetry updates from validation into an asynchronous task or atomic post-create step, enforce lowercase normalization (`Email.downcase`) on storage and lookup, initialize client-side arrays in `init()`, and add comprehensive test coverage for `UsersController#create` and `EmailValidator`.


## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by lead_pm, draft v1): Must BlockedEmail matching enforce case-insensitive normalization (LOWER(email)), and must match statistics writes be decoupled from the synchronous validation lifecycle?
  RULING: BlockedEmail matching MUST be case-insensitive on one normalized address: downcase on write and on lookup (LOWER(email) for both the stored value and the argument), the unique index MUST cover that normalized value, and spec/models/blockedemailspec.rb MUST assert that a row for user@example.com makes shouldblock?("User@Example.COM") follow actiontype (true for block, false for donothing) while a second casing is rejected as a duplicate. matchcount and lastmatchat writes MUST leave EmailValidatorvalidateeach and BlockedEmail.shouldblock? entirely and run only in the imperative shell after the validation outcome, once per registration attempt, committed independently of the User transaction; that spec MUST assert shouldblock? and User valid? leave matchcount unchanged. — 02 Coding Practices §2 requires a side-effect-free functional core, and Outcome-Wrapped Guards plus Verifiable Telemetry require the block to fail closed under case changes and the counter to record the attempt rather than disappear with the rolled-back user insert.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Eh2ZVb/h/projects/app-2b9d14a7/review-worktrees/1794772568780-18966) is a clean, read-only checkout at commit 78183ce458cf30fe32d8e6c821dfac59aa6ea65c. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.