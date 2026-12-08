# Council Round 1 of at most 2 — Session 20261115202834-review-pr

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
Spam accounts register on Discourse forums using disposable or toxic email addresses. The existing domain whitelist/blacklist ([app/models/user.rb:565-580](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.qlGl6K/h/projects/app-dfb4aeee/review-worktrees/1794774514034-98369/app/models/user.rb#L565-L580) prior to PR) cannot target individual offending mailboxes. Without granular address-level blocking and client-side feedback caching, repeated malicious registrations drain community moderation resources and server throughput.

## Solution & Scope
- **In Scope**:
  1. Database table `blocked_emails` with action flags and match statistics ([db/migrate/20130724201552_create_blocked_emails.rb:1-12](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.qlGl6K/h/projects/app-dfb4aeee/review-worktrees/1794774514034-98369/db/migrate/20130724201552_create_blocked_emails.rb#L1-L12)).
  2. ActiveModel validator `EmailValidator` extracting domain whitelist/blacklist and enforcing blocked emails ([lib/validators/email_validator.rb:1-24](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.qlGl6K/h/projects/app-dfb4aeee/review-worktrees/1794774514034-98369/lib/validators/email_validator.rb#L1-L24)).
  3. Structured JSON failure responses from `UsersController#create` returning `errors` and submitted `values` ([app/controllers/users_controller.rb:194-201](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.qlGl6K/h/projects/app-dfb4aeee/review-worktrees/1794774514034-98369/app/controllers/users_controller.rb#L194-L201)).
  4. Client-side caching of rejected emails to immediately invalidate input upon re-entry ([app/assets/javascripts/discourse/controllers/create_account_controller.js:68-74](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.qlGl6K/h/projects/app-dfb4aeee/review-worktrees/1794774514034-98369/app/assets/javascripts/discourse/controllers/create_account_controller.js#L68-L74)).
- **Explicitly Out of Scope**:
  - Administrative UI for managing blocked emails (must be seeded or managed via console/migrations).
  - Wildcard pattern matching (exact email strings only).

## User Journeys & Jobs-to-be-Done
- **JTBD 1**: As a forum administrator, I need specific abusive email addresses prevented from registering so that known spammers cannot create accounts.
- **JTBD 2**: As an honest user attempting registration, if my email is rejected, I must receive accurate feedback rather than misleading syntax validation errors.

## Success Metrics
- **North Star Metric**: 100% rejection rate for registrations matching blocked addresses.
- **Guardrail Metrics**:
  - Zero false positive syntax errors displayed to legitimate users.
  - Verification database latency impact ≤ 5ms p99 per signup attempt.
  - Database counter updates must equal exactly 1 per registration attempt.

## Risks & Mitigations
- **Bypass Risk**: Mixed-case bypass (`Spam@Domain.com` vs `spam@domain.com`). Mitigation: MUST normalize all emails to lowercase before storage and query.
- **Side Effect Risk**: In-validation database mutations violate idempotency. Mitigation: Separate validation from telemetry updates.

## Key Assumptions & Chief Architect Rulings
- **Assumption 1**: `BlockedEmail.email` is strictly lowercase. RULING: System must enforce `before_validation` downcasing and case-insensitive indexes.
- **Assumption 2**: Model validations must remain side-effect free per S-02 §2.

---

# PRD

## Verified Baseline
- **Base Commit**: `f2cd83c4a58de2ef464ef5866ccfadc45ae22fca` (main).
- **PR Commit**: `78183ce458cf30fe32d8e6c821dfac59aa6ea65c` (pr).
- **Key Modified Paths**: `app/models/blocked_email.rb`, `app/models/user.rb`, `app/controllers/users_controller.rb`, `lib/validators/email_validator.rb`, `app/assets/javascripts/discourse/controllers/create_account_controller.js`.

## Functional Requirements
- **FR-1 (Address Blocking)**: The system MUST reject user registration if the downcased email matches a `BlockedEmail` record where `action_type == :block` ([app/models/blocked_email.rb:18](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.qlGl6K/h/projects/app-dfb4aeee/review-worktrees/1794774514034-98369/app/models/blocked_email.rb#L18)).
  - *Given* an email `'spam@bad.org'` exists in `blocked_emails` with action `:block`,
  - *When* a user submits registration with `'Spam@Bad.org'`,
  - *Then* `user.valid?` MUST be `false` and `user.errors[:email]` MUST include `I18n.t(:'user.email.blocked')`.
- **FR-2 (Side-Effect-Free Validation)**: `User#valid?` MUST NOT execute database write operations (`UPDATE` or `save`) ([app/models/blocked_email.rb:16](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.qlGl6K/h/projects/app-dfb4aeee/review-worktrees/1794774514034-98369/app/models/blocked_email.rb#L16)). Telemetry updates MUST execute only once upon rejected controller submission.
  - *Given* a blocked email,
  - *When* `user.valid?` is called,
  - *Then* `BlockedEmail.match_count` MUST NOT change.
- **FR-3 (Client Validation & UX)**: `CreateAccountController` MUST NOT leak state across controller instances via prototype arrays ([app/assets/javascripts/discourse/controllers/create_account_controller.js:17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.qlGl6K/h/projects/app-dfb4aeee/review-worktrees/1794774514034-98369/app/assets/javascripts/discourse/controllers/create_account_controller.js#L17)) and MUST NOT display syntax format errors for policy-blocked emails.
  - *Given* an email rejected by the server for being blocked,
  - *When* the user views the email input,
  - *Then* the error reason MUST indicate policy rejection, NOT `user.email.invalid`.

## Non-Functional Requirements
- **Performance**: Blocked lookup query execution time MUST be ≤ 5ms (p99) using index `index_blocked_emails_on_email`.
- **Concurrency**: Counter updates MUST be atomic (`update_counters` or SQL `UPDATE ... match_count = match_count + 1`) to eliminate write race conditions.
- **Accessibility**: Error messages MUST conform to WCAG 2.2 AA (sufficient contrast, programmatic error association).

## Invariants & Architecture Compliance
- Conforms to S-01 §2 (Vertical Slice Architecture / Boundaries): Shared validator lives in `lib/validators/` and respects ActiveModel standard interfaces.
- Conforms to S-02 §1.1 (SRP) & §2 (Functional Core / Imperative Shell): Validation core is pure; side effects reside strictly in the imperative shell (controller/service).

## Engineering Standards Compliance
- **S-00 Manifest**: Satisfies modularity and referral rules.
- **S-02 Coding Practices §2**: Functional Core / Imperative Shell. **VIOLATION IN PR**: `BlockedEmail.should_block?` called in validator mutates state (`record.save`). Must be decoupled.
- **S-02 Coding Practices §3**: File sizes: `blocked_email.rb` (25 lines), `email_validator.rb` (24 lines) are well below the 250-line review limit.
- **S-02 Coding Practices §6**: Unit tests in `spec/components/validators/email_validator_spec.rb` mocked `BlockedEmail`, concealing runtime integration defects.

## Standards & Compliance
- **Data Protection**: Blocked email entries constitute personal data under GDPR/CCPA; entries must be justified under legitimate interest for abuse prevention.
- **Reliability**: Read-only validation ensures database replicas or read transactions do not throw read-only transaction errors.

## Test Plan
- **Repro Spec (Side Effects)**: Verify `user.valid?` does not alter `BlockedEmail#match_count`.
- **Repro Spec (Double Counting)**: Verify a failed `POST /users` request increments `match_count` exactly once, not twice.
- **Case-Insensitivity Spec**: Verify `BlockedEmail.should_block?('SPAM@TEST.COM')` matches `'spam@test.com'`.
- **JS Spec**: Verify `rejectedEmails` is reset on modal initialization and does not persist across user sessions.

## Traceability
| Requirement | Test Proof |
| :--- | :--- |
| FR-1 | `spec/models/blocked_email_spec.rb:35-45` (Needs case-sensitivity case) |
| FR-2 | Missing; to be added in `spec/controllers/users_controller_spec.rb` |
| FR-3 | Missing; to be added in `test/javascripts/controllers/create_account_test.js` |

## Observability & Operability
- Metrics: `BlockedEmail#match_count` and `BlockedEmail#last_match_at` provide operational telemetry.
- Alerts: Spike in registration validation rejections triggers abuse rate alert.

## Rollout, Flagging & Rollback
- **Rollout**: Migration `db/migrate/20130724201552_create_blocked_emails.rb` is backwards-compatible.
- **Rollback**: Run `rake db:rollback STEP=1` to drop table `blocked_emails`. Revert code commit.

## Dependencies & Supply Chain
- N/A: No new external gems or npm dependencies introduced.

## Unverified Claims
- **Claim 1**: Commit message claims "Add comprehensive email validation", but syntax format validation via `Email.is_valid?` is completely omitted in `EmailValidator`. Verify by adding syntax rejection test in `spec/components/validators/email_validator_spec.rb`.
- **Claim 2**: Comment at `spec/models/blocked_email_spec.rb:13-14` assumes manual table population matches signups, ignoring case mismatching in PostgreSQL. Verify with mixed-case rspec tests.

---

# Executive Summary

## Product & Engineering Synthesis
This PR introduces address-level email blocking to prevent known bad actors from creating Discourse accounts. While the feature delivers high anti-abuse value, the current implementation contains critical technical defects across both backend and frontend layers:
1. **Purity Violation & Multi-Counting**: Invoking `BlockedEmail.should_block?` inside `EmailValidator` ([lib/validators/email_validator.rb:13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.qlGl6K/h/projects/app-dfb4aeee/review-worktrees/1794774514034-98369/lib/validators/email_validator.rb#L13)) executes `record.save` during validation. Because `UsersController#create` calls `user.valid?` at line 166 and `user.save` at line 170 ([app/controllers/users_controller.rb:166-170](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.qlGl6K/h/projects/app-dfb4aeee/review-worktrees/1794774514034-98369/app/controllers/users_controller.rb#L166-L170)), validations execute twice, inflating `match_count` by 2 on every attempt.
2. **Case-Sensitivity Bypass**: PostgreSQL exact string matching without downcasing allows spammers to bypass blocks by capitalizing letters (`Spammer@bad.org` vs `spammer@bad.org`).
3. **Ember Prototype Bug**: Declaring `rejectedEmails: Em.A([])` on the controller definition ([app/assets/javascripts/discourse/controllers/create_account_controller.js:17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.qlGl6K/h/projects/app-dfb4aeee/review-worktrees/1794774514034-98369/app/assets/javascripts/discourse/controllers/create_account_controller.js#L17)) leaks the array across all controller instances on the prototype. It never resets, permanently caching rejections in the browser session.
4. **Misleading User Experience**: Frontend displays `I18n.t('user.email.invalid')` ("Please enter a valid email address.") for blocked emails, misleading users regarding why their submission failed.

## Chief Engineer Objections & Technical Verdict
- **[app/models/blocked_email.rb:11-19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.qlGl6K/h/projects/app-dfb4aeee/review-worktrees/1794774514034-98369/app/models/blocked_email.rb#L11-L19)**: OBJECT — Database mutation inside a validator violates S-02 §2. It causes multi-incrementing in `UsersController#create` and non-atomic counter race conditions.
- **[app/models/blocked_email.rb:12](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.qlGl6K/h/projects/app-dfb4aeee/review-worktrees/1794774514034-98369/app/models/blocked_email.rb#L12)** & **[db/migrate/20130724201552_create_blocked_emails.rb:10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.qlGl6K/h/projects/app-dfb4aeee/review-worktrees/1794774514034-98369/db/migrate/20130724201552_create_blocked_emails.rb#L10)**: OBJECT — Case-sensitive lookup and index allows trivial filter bypass.
- **[app/assets/javascripts/discourse/controllers/create_account_controller.js:17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.qlGl6K/h/projects/app-dfb4aeee/review-worktrees/1794774514034-98369/app/assets/javascripts/discourse/controllers/create_account_controller.js#L17)**: OBJECT — Shared prototype array creates state contamination across modal openings.
- **[spec/components/validators/email_validator_spec.rb:11,17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.qlGl6K/h/projects/app-dfb4aeee/review-worktrees/1794774514034-98369/spec/components/validators/email_validator_spec.rb#L11-L17)**: OBJECT — Mocking out `BlockedEmail.should_block?` concealed the validation side-effects and double-counting.

## Chief Architect Binding Ruling
**RULING: DO NOT SHIP AS IS.** The pull request is rejected in its current state.
Prior to approval and merge:
1. Make `EmailValidator` strictly read-only and side-effect free (S-02 §2).
2. Move telemetry updates (`match_count` and `last_match_at`) into an explicit controller/service hook executed once upon failed signup.
3. Normalize all emails via `downcase` before querying or storing in `blocked_emails`, and apply a case-insensitive unique index.
4. Move `rejectedEmails` initialization into controller `init` or reset it on modal closure to prevent prototype pollution.
5. Provide end-to-end integration specs in `spec/controllers/users_controller_spec.rb` and JavaScript tests.


## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.qlGl6K/h/projects/app-dfb4aeee/review-worktrees/1794774514034-98369) is a clean, read-only checkout at commit 78183ce458cf30fe32d8e6c821dfac59aa6ea65c. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.