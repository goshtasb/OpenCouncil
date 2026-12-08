# Product Brief

## Executive Summary
This feature introduces granular email address blocking alongside existing domain whitelist and blacklist rules. By isolating blocked email checks into a dedicated `EmailValidator` and persisting blocked records in a new `blocked_emails` table, it prevents unwanted registrations while collecting hit telemetry.

## Problem Statement & Impact
Spam networks and targeted bad actors frequently rotate across free email providers without burning entire domain ranges. Relying exclusively on domain-level whitelisting and blacklisting (`SiteSetting.email_domains_*`) either blocks legitimate users or allows known abusers through. Operators require address-level blocking with match tracking, without revealing block mechanics to end users.

## Solution & Scope
- **In Scope**:
  - Extract email validation out of `User` into a standalone `EmailValidator` (`lib/validators/email_validator.rb`).
  - Introduce `BlockedEmail` model and database table (`db/migrate/20130724201552_create_blocked_emails.rb`) with match counting and timestamps.
  - Return structured validation errors and input values from `UsersController#create` (`app/controllers/users_controller.rb`).
  - Track rejected emails in the client registration modal (`app/assets/javascripts/discourse/controllers/create_account_controller.js`).
- **Explicitly Out of Scope**:
  - Administrative UI for viewing, inserting, or modifying blocked emails.
  - Wildcard or regex pattern matching for email addresses.
  - Bulk CSV import/export tooling for blocked emails.

## User Journeys & Jobs-to-be-Done
- **Job-to-be-Done**: When an administrator designates an email as blocked, the platform MUST reject any registration attempt using that email address and increment administrative telemetry, while presenting the registrant with a clean error message.
- **User Journey**:
  1. Candidate user enters an email address in the Create Account modal.
  2. Form submission sends user parameters to `POST /users`.
  3. Server runs `EmailValidator`; if the email matches a record in `blocked_emails` with action `:block`, validation fails.
  4. Server responds with failure details; client marks the email invalid and prevents repeated submissions.

## Success Metrics
- **North Star Metric**: 100% interception of registration attempts matching active `blocked_emails` records.
- **Guardrail Metrics**:
  - Zero regression in registration submission latency (<50ms p95 added overhead).
  - Zero false-positive blocking of valid, unblocked email addresses.
  - Zero database row lock contention or transaction rollbacks attributable to validation queries.
- **Instrumentation**: Query telemetry on `blocked_emails` lookups and `BlockedEmail.match_count`.

## Risks & Mitigations
- **Case-Sensitivity Bypass**: PostgreSQL string matching is case-sensitive; `BlockedEmail.where(email: email)` permits evasion via mixed-case variations (`Bad@domain.com` vs `bad@domain.com`). *Mitigation*: Normalize all email inputs to lowercase prior to persistence and lookup.
- **Validation Write Side-Effects**: Executing `record.save` inside `should_block?` causes database write amplification during in-memory validation checks. *Mitigation*: Restrict `EmailValidator` to read-only queries; record metrics asynchronously in controller/service shells.
- **Client State Corruption**: Initializing `rejectedEmails: Em.A([])` on the controller definition shares state across all sessions. *Mitigation*: Instantiate array instances within controller `init()`.

## Key Assumptions & Chief Architect Rulings
- **Assumption**: `blocked_emails` table records are populated out-of-band via database console or background scripts until an admin UI is implemented.
- **Architect Ruling 1**: S-02 §2 (Functional Core / Imperative Shell) strictly forbids side-effects in validators. `BlockedEmail.should_block?` MUST NOT execute database mutations (`record.save`) during `valid?` calls.
- **Architect Ruling 2**: Address blocking MUST be case-insensitive to preserve consistency with RFC 5321 and Discourse's existing domain restriction behavior.

---

# PRD

## Verified Baseline
- **Base Commit**: `f2cd83c`
- **Review Commit**: `78183ce` ("Add comprehensive email validation for blocked users")
- **Active Files Touched**: 10 files (+155, -23 lines) across backend models, migration, validator, controller, locales, client controller, and specs.

## Unverified Claims
- `spec/models/blocked_email_spec.rb:13`: Assumes out-of-band manual table loading. Unverified operational procedure without automated seed or admin management endpoints in the repository.
- `app/assets/javascripts/discourse/controllers/create_account_controller.js:72`: Assumes all server email errors imply invalid syntax via `user.email.invalid`. Unverified user experience claim.

## Functional Requirements
- **FR-1 (Domain & Address Validation)**: `EmailValidator` MUST validate candidate emails against `SiteSetting.email_domains_whitelist`, `SiteSetting.email_domains_blacklist`, and `BlockedEmail.should_block?` sequentially.
  - *Given* an email listed in `blocked_emails` with `action_type = :block`, *When* a user validates the record, *Then* validation MUST fail and append `I18n.t(:'user.email.blocked')`.
- **FR-2 (Case-Insensitive Address Matching)**: Matching against `blocked_emails` MUST be case-insensitive.
  - *Given* `spammer@example.com` in `blocked_emails`, *When* a registration attempt provides `SPAMMER@EXAMPLE.COM`, *Then* the system MUST identify the match and reject registration.
- **FR-3 (Side-Effect-Free Validation)**: Invoking validation (`user.valid?`) MUST be read-only and idempotent.
  - *Given* a candidate user, *When* `valid?` is executed repeatedly, *Then* `BlockedEmail.match_count` and `last_match_at` MUST NOT change.
- **FR-4 (Safe Client State Management)**: The registration controller MUST isolate rejected email tracking per controller instance.
  - *Given* an account creation failure with an email error, *When* the user corrects the email or closes the modal, *Then* prototype pollution MUST NOT leak state across user sessions, and duplicate-email errors MUST NOT be obscured as invalid format.

## Non-Functional Requirements
- **Performance Budget**: Email validation query execution MUST complete within ≤5ms (p99) using index scans.
- **Reliability & Concurrency**: Read-only validation queries MUST NOT acquire row-level locks or block concurrent registrations.
- **Security & Data Protection**: Validation responses MUST NOT leak whether an address is administratively blocked versus format-invalid to unauthorized clients.
- **Accessibility & Internationalization**: All validation messages MUST be resolved through localization catalogs (`config/locales/server.en.yml` and `client.en.yml`).

## Invariants & Architecture Compliance
- **S-01 Architecture §2 (Module Boundaries)**: `EmailValidator` is properly decoupled from `User` into `lib/validators/`, but `BlockedEmail` couples model validation to persistence updates.
- **S-02 Coding Practices §2 (Functional Core / Imperative Shell)**: VIOLATED by `BlockedEmail.should_block?` updating database rows during validation evaluation.

## Engineering Standards Compliance
- **S-00 Manifest**: Governs multi-disciplinary review protocol.
- **S-01 Architecture §2**: Followed; domain isolation separates validators from core ActiveRecord models.
- **S-02 Coding Practices §2**: VIOLATED; pure validation logic executes imperative database mutations (`record.save`).
- **S-02 Coding Practices §3**: Followed; all newly added files are under 50 lines, well below the 250-line review threshold.
- **S-03 Documentation §1**: Followed; review documentation remains focused and bounded under 1,200 words.

## Standards & Compliance
- **Security**: Case-insensitive matching prevents trivial evasion of access controls.
- **Privacy**: Error messaging avoids enumeration of restricted administrative lists.
- **Rollback Safety**: Schema migration `20130724201552_create_blocked_emails.rb` is strictly reversible via standard ActiveRecord rollbacks.

## Test Plan
- **Unit Tests**:
  - `spec/models/blocked_email_spec.rb`: Verify `should_block?` returns boolean `false` (not `nil`), handles `nil` and blank inputs safely, and matches case-insensitively.
  - `spec/components/validators/email_validator_spec.rb`: Test whitelist precedence, blacklist rejections, and blocked email rejections without database mutations.
- **Integration Tests**:
  - `spec/models/user_spec.rb`: Assert `User` validation fails when `BlockedEmail` matches, and verify repeated `.valid?` calls do not increment counters.
  - `spec/controllers/users_controller_spec.rb`: Assert failed signups return structured JSON with sanitized `errors` and `values`.
- **Frontend Tests**:
  - Verify `CreateAccountController` initializes `rejectedEmails` in `init()` and clears state across modal lifecycles.

## Traceability
- FR-1 → `spec/components/validators/email_validator_spec.rb:16`
- FR-2 → `spec/models/blocked_email_spec.rb` (remediation test required)
- FR-3 → `spec/models/blocked_email_spec.rb:26` (remediation test required)
- FR-4 → `spec/javascripts/controllers/create_account_controller_spec.js` (missing, required)

## Observability & Operability
- **Telemetry**: Transition `match_count` and `last_match_at` updates to an asynchronous job (`Jobs.enqueue(:update_blocked_email_stats)`) triggered only upon committed registration failure in `UsersController#create`.
- **SLO Impact**: Neutral to positive once DB writes are removed from the synchronous validation path.

## Rollout, Flagging & Rollback
- **Rollout**: Apply migration `db/migrate/20130724201552_create_blocked_emails.rb`, deploy updated application binaries, precompile assets.
- **Rollback**: Run `rake db:rollback STEP=1`, revert application commit `78183ce`.

## Dependencies & Supply Chain
- `N/A: No new external packages, gems, or third-party dependencies introduced.`

---

# Executive Summary

## Why This Feature, Why Now
Commit `78183ce` provides forum administrators with the ability to block specific abusive email addresses directly while tracking enforcement frequency. This closes an operational gap where abusers evade domain-wide blacklists.

## Council Deliberation & Chief Engineer Objections
The Chief Engineer audited the diff against the worktree and lodged the following technical objections:
1. **DB Mutation in Validator (`app/models/blocked_email.rb:16`, `lib/validators/email_validator.rb:13`)**: `BlockedEmail.should_block?` updates `match_count` and `last_match_at` via `record.save` inside `validate_each`. In-memory validation (`user.valid?`) is not idempotent, amplifies database writes, and risks lock contention.
2. **Case-Sensitivity Bypass (`app/models/blocked_email.rb:12`, `db/migrate/20130724201552_create_blocked_emails.rb:10`)**: Lookups use raw equality `where(email: email)`. PostgreSQL exact string comparison enables users to bypass blocking by varying case (e.g., `Spam@domain.com`).
3. **Non-Boolean Return (`app/models/blocked_email.rb:18`)**: Returns `nil` instead of `false` when no record matches, violating Ruby predicate conventions.
4. **Prototype Array Pollution (`app/assets/javascripts/discourse/controllers/create_account_controller.js:17`)**: `rejectedEmails: Em.A([])` on the controller prototype leaks state across all modal instances and user sessions.
5. **Error Conflation (`app/assets/javascripts/discourse/controllers/create_account_controller.js:69-74, 274-276`)**: Server validation rejections for duplicate emails (`has already been taken`) cause the client to display `user.email.invalid` ("Please enter a valid email address."), misleading legitimate users.
6. **Missing EOF Newline (`lib/validators/email_validator.rb:24`)**: Violates standard POSIX formatting.

## Chief Architect Ruling
**DO NOT SHIP (REJECTED)**. The pull request in its current form MUST NOT be deployed to production. 

Shipping is blocked until the following remediations are verified by automated tests:
1. Strip all database write operations (`record.save`) from `BlockedEmail.should_block?`. Telemetry increments must execute asynchronously or within the controller submission shell.
2. Enforce case-insensitive email matching (`where('lower(email) = ?', email.downcase)` or functional lower-case indexing).
3. Move `rejectedEmails` instantiation into controller `init()` and preserve specific server error messaging.
