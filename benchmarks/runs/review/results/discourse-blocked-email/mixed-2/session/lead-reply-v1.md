QUESTION FOR ARCHITECT: Must BlockedEmail matching enforce case-insensitive normalization (LOWER(email)), and must match statistics writes be decoupled from the synchronous validation lifecycle?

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