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
