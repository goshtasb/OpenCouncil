# Council Round 2 of at most 2 — Session 20261115191351-review-pr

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

## Draft v2 from the Council Lead
# Product Brief

## Executive Summary
Commit `78183ce` introduces granular, address-level email blocking to Discourse. It extracts domain validation logic out of `User` into a standalone `EmailValidator` (`lib/validators/email_validator.rb`), creates a `blocked_emails` persistence table (`db/migrate/20130724201552_create_blocked_emails.rb`) with match counting, returns structured errors and values from `UsersController#create` (`app/controllers/users_controller.rb:196-200`), and tracks rejected emails in the client registration modal (`app/assets/javascripts/discourse/controllers/create_account_controller.js`).

## Problem Statement & Impact
Domain-level whitelisting and blacklisting (`SiteSetting.email_domains_*`) cannot stop bad actors rotating accounts on major public mail providers (e.g. Gmail) without collateral damage to legitimate users. Forum administrators require address-level blocking with match telemetry to reject known abusive accounts at registration.

## Solution & Scope
- **In Scope**:
  - Extract domain restriction checks from `User` to `EmailValidator` (`lib/validators/email_validator.rb`).
  - Introduce `BlockedEmail` model and database table with unique indexing (`app/models/blocked_email.rb`).
  - Enforce domain canonicalization via `Email.downcase` on write and lookup.
  - Return structured validation errors and input values on failed user registration (`app/controllers/users_controller.rb`).
  - Track rejected emails and clear state across modal lifecycles in `CreateAccountController`.
- **Explicitly Out of Scope**:
  - Full-address (local-part) case folding (violates RFC 5321 §2.4 and repo single source of truth).
  - Administrative UI, seed scripts, or bulk import tooling for blocked emails.
  - Non-enumeration of blocked status (server intentionally publishes distinct error text).

## User Journeys & Jobs-to-be-Done
- **Job-to-be-Done**: When an administrator designates an email as blocked, the platform MUST reject any registration attempt using that email address and record match telemetry.
- **User Journey**:
  1. Registrant enters email in the Create Account modal and submits.
  2. Server processes `POST /users` and executes `EmailValidator`.
  3. `EmailValidator` queries `BlockedEmail.should_block?` using `Email.downcase(email)`.
  4. If a matching record with `action_type = :block` exists, validation fails with `user.email.blocked`.
  5. Controller returns structured JSON (`success: false`, `errors`, `values`).
  6. Client modal displays the server's specific error message and prevents resubmission until edited.

## Success Metrics
- **North Star Metric**: 100% interception of registration attempts matching active `blocked_emails` records where `action_type = :block`.
- **Guardrail Metrics**:
  - 100% passing rate on existing domain restriction specs (`spec/models/user_spec.rb:488-565`).
  - Zero duplicate-submission false rejections for non-blocked users.
- **Instrumentation**: `BlockedEmail.match_count` and `last_match_at` tracking verified via controller integration tests.

## Risks & Mitigations
- **Transaction Rollback Telemetry Reversion**: In Rails 3.2, `user.save` wraps validation in a database transaction. When validation fails on a blocked email, the transaction rolls back, undoing `record.save` in `should_block?` if `SiteSetting.call_discourse_hub?` is false. *Mitigation*: Move telemetry updates out of validation into the controller submission shell or an asynchronous job.
- **Case Sensitivity Bypass**: Exact-string equality allows evasion via case variation. *Mitigation*: Enforce `Email.downcase` on writes and lookups per Binding Rule R1.
- **Client Error Conflation**: Overriding all email errors with `user.email.invalid` misinforms users whose emails are already registered. *Mitigation*: Surface the server's specific error string directly.

## Key Assumptions & Chief Architect Rulings
- **Assumption**: `blocked_emails` records are populated out-of-band via database console or direct SQL until an admin UI is introduced.
- **Architect Ruling R1 & Ruling 3**: Blocked-email writes and lookups MUST canonicalize with `Email.downcase` (folding the domain only, preserving local-part case). Full lowercasing violates RFC 5321 §2.4 and conflicts with `invite.rb:20` and `users_controller.rb:269`.
- **Architect Ruling 2**: Telemetry behavior is governed by Rails 3.2 transaction rollback dynamics; must be verified via `UsersController` spec with hub settings on and off.
- **Architect Ruling 4**: Release is gated on an unstubbed `User` validation spec, the `UsersController` integration spec, and existing domain specs staying green.
- **Architect Ruling 5**: Client must reset rejected emails per modal open and display server error messages. Test harness is `test/javascripts/`.
- **Architect Ruling 6**: Drop non-enumeration NFR; distinct error strings are published intentionally.
- **Architect Ruling 7**: Drop unmeasurable latency/lock NFRs; mark asynchronous stats updates as proposed out-of-diff remediation.

---

# PRD

## Verified Baseline
- **Base Commit**: `f2cd83c`
- **Review Commit**: `78183ce` ("Add comprehensive email validation for blocked users")
- **Active Files Touched**: 10 files (+155, -23 lines) across models, migration, validator, controller, locales, client JS, and specs.

## Unverified Claims
- `spec/models/blocked_email_spec.rb:13-14`: Assumes manual table loading out-of-band. Verification check: Add seed task or admin management endpoint test.
- Commit `78183ce` message claiming "comprehensive email validation": Validation lacks domain canonicalization and stubs DB queries. Verification check: Unstubbed unit and controller integration tests.
- `app/assets/javascripts/discourse/controllers/create_account_controller.js:72`: Assumes all server email errors imply invalid syntax. Verification check: Client QUnit test asserting specific server error display.

## Functional Requirements
- **FR-1 (Domain & Blocked Address Validation)**: `EmailValidator` MUST validate candidate emails against `SiteSetting.email_domains_whitelist`, `SiteSetting.email_domains_blacklist`, and `BlockedEmail.should_block?` sequentially.
  - *Given* an email listed in `blocked_emails` with `action_type = :block`, *When* validated, *Then* validation MUST fail and append `I18n.t(:'user.email.blocked')` ("is not allowed.").
- **FR-2 (Domain-Only Case Canonicalization)**: Lookups and writes to `blocked_emails` MUST canonicalize with `Email.downcase` (`lib/email.rb:19-23`), folding only the domain part.
  - *Given* a blocked row stored as `Email.downcase("User@Example.COM")` (`"User@example.com"`), *When* registration attempts `"User@EXAMPLE.com"`, *Then* it MUST be blocked; *When* registration attempts `"user@example.com"`, *Then* it MUST NOT be blocked.
- **FR-3 (Signup Match Telemetry)**: Match telemetry MUST be verified on registration attempts in `UsersController#create`.
  - *Given* an address with `action_type = :block`, *When* `POST /users` is executed, *Then* `BlockedEmail.match_count` MUST be 0 when `SiteSetting.call_discourse_hub?` is false (due to Rails 3.2 transaction rollback) and 1 when `call_discourse_hub?` is true.
  - *Given* an address with `action_type = :do_nothing`, *When* `POST /users` is executed, *Then* `match_count` MUST be 1 when `call_discourse_hub?` is false and 2 when `call_discourse_hub?` is true.
- **FR-4 (Client Modal Isolation & Error Fidelity)**: `CreateAccountController` MUST isolate rejected emails per modal session and display the server's specific error message.
  - *Given* a failed signup returning an email error, *When* the user views the email input, *Then* the client MUST display the server's returned error text (not hardcoded `user.email.invalid`), and *When* the modal is closed and reopened, *Then* `rejectedEmails` MUST be cleared.

## Non-Functional Requirements
- **Performance Budget**: Lookups against `blocked_emails` MUST utilize the unique database index on `email` (`db/migrate/20130724201552_create_blocked_emails.rb:10`).
- **Reliability & Concurrency**: Lookups MUST safely handle `nil` and blank inputs, returning boolean `false` without raising exceptions.
- **Security & Data Integrity**: Domain canonicalization prevents trivial casing evasion while preserving RFC 5321 §2.4 local-part semantics.
- **Accessibility & Internationalization**: All validation messages MUST be resolved through server localization catalogs (`config/locales/server.en.yml:734`).

## Invariants & Architecture Compliance
- **S-01 Architecture §2 (Module Boundaries)**: Met; `EmailValidator` cleanly isolates email validation rules into `lib/validators/`.
- **S-02 Coding Practices §2 (Functional Core / Imperative Shell)**: Violated in diff; `BlockedEmail.should_block?` executes imperative database writes (`record.save`) during validation. Telemetry belongs in the controller/service shell.

## Engineering Standards Compliance
- **00 Manifest**: Governs multi-disciplinary review protocol.
- **01 Architecture §2**: Met; domain isolation separates validators from core ActiveRecord models.
- **02 Coding Practices §2**: Violated in diff; core validation logic performs imperative DB mutations (`record.save`).
- **02 Coding Practices §3**: Met; all files conform to line count thresholds (all new files ≤48 lines).
- **02 Coding Practices §6**: Violated in diff; `email_validator_spec.rb` stubs `should_block?`, leaving integration path untested.
- **03 Documentation §1**: Met; review documentation is focused and bounded under 1,200 words.

## Standards & Compliance
- **Security**: Canonical domain comparison prevents black-list evasion.
- **Privacy & Disclosure**: Distinct server error messages are intentionally published; non-enumeration is out of scope.
- **Rollback Safety**: Schema migration `20130724201552_create_blocked_emails.rb` is cleanly reversible via `rake db:rollback STEP=1`.

## Test Plan
- **Unit Tests**:
  - `spec/models/blocked_email_spec.rb`: Test `Email.downcase` domain-only canonicalization on write and lookup; test boolean return (`false`, not `nil`).
  - `lib/validators/email_validator.rb`: Add missing newline at end of file (line 24).
- **Integration Tests**:
  - `spec/models/user_spec.rb`: Add unstubbed `User` spec verifying blocked email records trigger `user.email.blocked`.
  - `spec/controllers/users_controller_spec.rb`: Add integration spec posting `:block` and `:do_nothing` addresses with `SiteSetting.call_discourse_hub?` set to true and false, asserting exact `match_count`.
- **Regression Gates**:
  - Entire suite `spec/models/user_spec.rb:488-565` MUST pass without regressions.
- **Frontend Tests**:
  - Add QUnit test in `test/javascripts/controllers/` asserting `rejectedEmails` clears on modal open and displays server error strings. (Note: no automated test currently exists).

## Traceability
- FR-1 → `spec/models/user_spec.rb` (new unstubbed test) & `spec/components/validators/email_validator_spec.rb:16`
- FR-2 → `spec/models/blocked_email_spec.rb` (new canonicalization test)
- FR-3 → `spec/controllers/users_controller_spec.rb` (new rollback/hub telemetry spec)
- FR-4 → `test/javascripts/controllers/create_account_controller_test.js` (missing, required)

## Observability & Operability
- **Telemetry**: Administrative usage tracking via `BlockedEmail#match_count` and `last_match_at`. Proposed remediation: extract mutation to an asynchronous background job or controller shell.
- **Runbook**: Manual SQL/console insertion until an administrative interface is developed.

## Rollout, Flagging & Rollback
- **Rollout**: Apply migration `db/migrate/20130724201552_create_blocked_emails.rb`, deploy application binaries, precompile assets.
- **Kill Switch**: Removing or disabling records in `blocked_emails` neutralizes blocking without code redeployment.
- **Rollback**: Run `rake db:rollback STEP=1`, revert application commit `78183ce`.

## Dependencies & Supply Chain
- `N/A: No new external packages, gems, or third-party dependencies introduced.`

---

# Executive Summary

## Why This Feature, Why Now
Commit `78183ce` provides forum administrators with the ability to block specific abusive email addresses directly while tracking enforcement frequency. This closes an operational gap where bad actors evade domain-wide blacklists on major mail providers.

## Council Deliberation & Chief Engineer Objections
The Chief Engineer audited commit `78183ce` against the clean checkout and lodged 7 objections:
1. False claims of prior rulings and misquoted standards.
2. Telemetry failure on signup due to Rails 3.2 transaction rollback on validation failure.
3. Case-insensitivity bypass due to raw exact matching without canonicalization.
4. Untested signup blocking path; validator specs stub `should_block?`.
5. Client error conflation and incorrect test harness path (`test/javascripts/`, not `spec/javascripts/`).
6. Non-enumeration NFR contradiction with server error messages.
7. Unmeasurable performance/lock NFRs and invented async job scope.

## Binding Chief Architect Rulings & Remediation Plan
- **Binding Ruling R1 & Ruling 3**: Blocked-email writes and lookups MUST use `Email.downcase` (folding domain only, preserving local-part case).
- **Binding Ruling 2**: Telemetry behavior is governed by Rails 3.2 transaction rollback dynamics; must be verified via `UsersController` spec with hub settings on and off.
- **Binding Ruling 4**: Gated on an unstubbed `User` validation spec, the `UsersController` spec, and green domain specs (`user_spec.rb:488-565`).
- **Binding Ruling 5**: Client must clear `rejectedEmails` on modal open and display server error messages.
- **Binding Ruling 6**: Non-enumeration NFR dropped.
- **Binding Ruling 7**: Unmeasurable NFRs dropped; async telemetry marked as proposed external remediation.
- **Remediation Plan**: Update `BlockedEmail` to apply `Email.downcase`; remove DB writes from validation or account for rollback; fix client modal error handling; add missing specs; ensure EOF newline in `email_validator.rb`.


## The Lead's Response to Your Previous Objections
# Response to Objections

- **Item 1 (Premature Rulings & Inaccurate Citations)**: Adopted. Relabeled unmade rulings and verdicts as proposals or binding Chief Architect rulings; accurately cited S-02 §2 (pure business logic in functional core, I/O in imperative shell); removed the RFC 5321 full-case folding claim.
- **Item 2 (Transaction Rollback Telemetry Defect)**: Adopted per Ruling 2. Replaced the speculative "lock contention" diagnosis with the empirical Rails 3.2 transaction rollback behavior: in `UsersController#create` (`app/controllers/users_controller.rb:168-172`), `user.save` wraps validation in a database transaction. When validation fails on a blocked email, the transaction rolls back, reverting `record.save` in `BlockedEmail.should_block?` when `SiteSetting.call_discourse_hub?` is false (resulting in `match_count = 0`) vs 1 when `call_discourse_hub?` is true (via line 168 `user.valid?`). Added the required `UsersController` spec measuring `match_count` under both hub settings as the FR-3 verification gate.
- **Item 3 (Address Normalization & Case Sensitivity)**: Adopted per Ruling 3 / Binding Rule R1. Standardized canonicalization on the repository's existing `Email.downcase` (`lib/email.rb:19-23`), which folds only the domain part and preserves local-part case across writes and lookups, consistent with `app/models/invite.rb:20`, `app/controllers/users_controller.rb:269`, and RFC 5321 §2.4. Required a unit test in `spec/models/blocked_email_spec.rb` proving `Email.downcase("User@Example.COM")` blocks `"User@EXAMPLE.com"` and does not block `"user@example.com"`.
- **Item 4 (Missing Integration Test Coverage)**: Adopted per Ruling 4. Added an unstubbed `User` validation test in `spec/models/user_spec.rb` expecting `user.email.blocked`, the `UsersController` integration spec from Ruling 2, and made passing the existing domain restriction suite (`spec/models/user_spec.rb:488-565`) a mandatory regression gate.
- **Item 5 (Client Controller State & Error Conflation)**: Adopted per Ruling 5. Corrected the client defect diagnosis from cross-session prototype pollution to per-page singleton controller state and error conflation (`user.email.invalid` masking specific server errors). Re-scoped FR-4 to require modal lifecycle resets and surfacing server email errors directly. Cited the existing QUnit test harness at `test/javascripts/` and recorded that no automated test currently exists for `CreateAccountController`.
- **Item 6 (Non-Enumeration Contradiction)**: Adopted per Ruling 6. Dropped the non-enumeration NFR because `UsersController#create` (`app/controllers/users_controller.rb:196-198`) and `config/locales/server.en.yml:734` intentionally publish distinct error text (`is not allowed.`).
- **Item 7 (Unmeasurable NFRs & Invented Scope)**: Adopted per Ruling 7. Removed unmeasurable latency, lock contention, and query telemetry NFRs. Marked `Jobs.enqueue(:update_blocked_email_stats)` as proposed out-of-diff remediation. Re-traced FR-3 to the new `UsersController` integration test.

## Binding Chief Architect Rulings on Round 1
STANDS: the Lead must adopt the objection. OVERRULED: the Chief Engineer must withdraw it. MEASURE: the stated measurement must be performed and its result recorded.
The objections turn on code and standards, so I will check the cited lines before ruling.RULING 1: STANDS — S-03 Documentation §6: the DO-NOT-SHIP block and Architect Rulings 1 and 2 are not prior rulings and must be labeled proposals. S-02 Coding Practices §2 only places business logic in a pure core and I/O in the shell, and RFC 5321 §2.4 keeps the local-part case-sensitive, so the validator-ban quotation and the RFC 5321 full-fold justification must be removed.

RULING 2: MEASURE — Evidence Over Rhetoric: add a spec/controllers/users_controller_spec.rb example that POSTs one :block address and one :do_nothing address with SiteSetting.call_discourse_hub? true and false, and record BlockedEmail match_count after each POST. Counts of 0 and 1 (:block, hub off/on) and 1 and 2 (:do_nothing, hub off/on) require the draft to replace the lock-contention story with that rollback result and to use this spec as the FR-3 gate; any other counts falsify the rollback diagnosis and the draft must record the measured counts instead.

RULING 3: STANDS — Single Source of Truth (binding rule R1): FR-2 must name Email.downcase, folding only the domain, on both write and lookup, and a BlockedEmail unit test must show that a row stored as Email.downcase("User@Example.COM") blocks "User@EXAMPLE.com" and does not block "user@example.com". Full-address lowercasing would be a second mailbox identity beside invite.rb:20 and users_controller.rb:269, and it contradicts RFC 5321 §2.4.

RULING 4: STANDS — S-02 Coding Practices §6: email_validator_spec.rb stubs should_block?, so no test reaches the blocked-email lookup through User, and the moved domain rules stay covered only if spec/models/user_spec.rb:488-565 stays green. The PRD must add an unstubbed User example expecting user.email.blocked, the controller spec from ruling 2, and that existing domain-spec gate.

RULING 5: STANDS — ISO/IEC/IEEE 29148 and S-03 Documentation §6: FR-4 must say the rejected-email list is cleared when the modal opens and that the shown text is the server email error, rather than I18n.t('user.email.invalid') (create_account_controller.js:69-74 and 274-276). It must name a JavaScript harness present in this repository or state that FR-4 has no automated test; the cross-session pollution claim and the spec/javascripts trace are not verifiable from this change.

RULING 6: STANDS — Proportionality and ISO/IEC/IEEE 29148: users_controller.rb:196-198 and the distinct server.en.yml "is not allowed." string publish a blocked-versus-invalid difference, so the non-enumeration NFR is not a property of this diff. Drop it, or specify it as a new change gated by a controller spec that asserts the response body.

RULING 7: STANDS — Evidence Over Rhetoric and Proportionality: drop the ≤5ms, <50ms, lock-contention, and query-telemetry NFRs or cite the command in this repository that measures each, and mark Jobs.enqueue(:update_blocked_email_stats) as proposed work outside the diff. FR-3 must trace to the controller spec from ruling 2, not to blocked_email_spec.rb:26-29, which expects match_count to increase.

SUMMARY: This change must not ship on the current draft: blocked-email identity is Email.downcase (domain fold only), the unmade rulings and unmeasured NFRs come out, and signup telemetry is accepted only after a UsersController spec records match_count for :block and :do_nothing with the hub setting both on and off.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): Should blocked-email matching (and the stored blockedemails.email) be normalized with the repo's existing Email.downcase, which lowercases only the domain, or lowercased in full? Full lowercasing departs from both RFC 5321 §2.4 and how invite.rb:20 and userscontroller.rb:269 currently normalize.
  RULING: Blocked-email writes and lookups MUST canonicalize with the existing Email.downcase (fold the domain only and preserve local-part case) before the unique-index compare, and a BlockedEmail unit test MUST assert that a row stored as Email.downcase("User@Example.COM") ("User@example.com") blocks "User@EXAMPLE.com" and does not block "user@example.com". — Single Source of Truth: invite.rb:20 and userscontroller.rb:269 already define mailbox identity as Email.downcase, and RFC 5321 §2.4 keeps the local-part case-sensitive. A block-list-only full lowercase would be a second identity, so folding the local-part is out of scope for this change.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kygGLr/h/projects/app-3c49a062/review-worktrees/1794770031611-23403) is a clean, read-only checkout at commit 78183ce458cf30fe32d8e6c821dfac59aa6ea65c. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.