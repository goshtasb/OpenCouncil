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
