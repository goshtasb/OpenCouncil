# Response to Objections

1. **Objection 1 & Ruling 1 (STANDS — Fabricated Architect Ruling / `action_type` DB Default)**: Adopted. Removed the database-default requirement on `blocked_emails.action_type`. `db/migrate/20130724201552_create_blocked_emails.rb:5` keeps `action_type` as `null: false` with no schema default so raw SQL inserts omitting `action_type` fail closed, and `BlockedEmail#set_defaults` (`app/models/blocked_email.rb:3,21-23`) remains the only default (`BlockedEmail.actions[:block]`, `1`). Updated `## Key Assumptions & Chief Architect Rulings` to record only verified assumptions and actual Round 1 rulings (R1, Rulings 1–6).
2. **Objection 2, Ruling 2 (MEASURE — `UsersController#change_email` & `EmailToken.confirm`) & R1**: Measured and adopted. Reading `app/controllers/users_controller.rb:265-296` and `app/models/email_token.rb:37-60` confirms that `UsersController#change_email` (`:265-286`) creates an `EmailToken` (`:276`) and enqueues `:authorize_email` (`:277-283`) without invoking `EmailValidator`. When the confirmation link is visited, `UsersController#authorize_email` (`:288-296`) calls `EmailToken.confirm(params[:token])` (`app/models/email_token.rb:37-60`), which assigns `user.email = email_token.email` (`:52`) and calls `user.save!` (`:53`) inside `User.transaction` (`:45`). Because `email_changed?` is `true` (`app/models/user.rb:47`), `EmailValidator` runs, raises `ActiveRecord::RecordInvalid`, rolls back the transaction, and is rescued at `app/models/email_token.rb:57`, returning `nil` and rendering generic `I18n.t('change_email.error')` (`users_controller.rb:293`). Problem #3 is restated accordingly; per R1 and Ruling 2, `UsersController#change_email` (`app/controllers/users_controller.rb:265-286`) is recorded as a separate tracked defect outside this PRD's scope, no FR edits `change_email`, and no section claims confirmation mail is blocked.
3. **Objection 3 & Ruling 3 (STANDS — Unmeasurable Latency NFR-1)**: Adopted. Replaced `p99 < 5ms` in NFR-1 with checkable structural requirements: the unique index `index_blocked_emails_on_email` (`db/migrate/20130724201552_create_blocked_emails.rb:10`) exists, and lookups use equality on `blocked_emails.email`.
4. **Objection 4 & Ruling 4 (STANDS — Atomic Counter Update & Strict Boolean)**: Adopted. Updated FR-1 to require a single SQL update `BlockedEmail.where(id: record.id).update_all(["match_count = match_count + 1, last_match_at = ?", Time.zone.now])`, a strict boolean return (`true`/`false`, never `nil`), deliberate full-address `strip.downcase` normalization (including local part before `@`, unlike `Email.downcase` in `lib/email.rb:19-22`), and a stale-row concurrency test in `spec/models/blocked_email_spec.rb` asserting `match_count` increases by `2` when a stale row is incremented elsewhere before calling `should_block?`.
5. **Objection 5 & Ruling 5 (STANDS — Side-Effect-Free Validator Lookup & Single Counter Increment in `UsersController#create`)**: Adopted. Updated FR-1, FR-2, and FR-3 so `EmailValidator#validate_each` (`lib/validators/email_validator.rb:13`) calls side-effect-free `BlockedEmail.blocks?(value)` only when `record.errors[attribute].blank?`, and `UsersController#create` (`app/controllers/users_controller.rb:168-200`) invokes `BlockedEmail.should_block?(user.email)` once per request when a `BlockedEmail` row matches, tested in `spec/controllers/users_controller_spec.rb` with `SiteSetting.call_discourse_hub?` set to `true` (`match_count` `+1`) and assertions on `errors` and `values`.
6. **Objection 6 & Ruling 6 (STANDS — `CreateAccountController` Server Error Reason & Per-Instance `rejectedEmails`)**: Adopted. Updated FR-4 so `Discourse.CreateAccountController` (`app/assets/javascripts/discourse/controllers/create_account_controller.js:17,69-74,274-276`) initializes `rejectedEmails` inside `init` (preventing shared prototype state across instances), stores and displays `result.errors.email[0]` as `emailValidation.reason`, defines reset as a newly constructed controller having an empty `rejectedEmails` collection, and tests `reason`, `failed: true`, and two-instance isolation in `test/javascripts/controllers/create_account_controller_test.js`.
7. **R1 & Chief Engineer Notes (Domain Regex End-Anchor & Trailing Newline)**: Adopted. FR-2 requires `EmailValidator#email_in_restriction_setting?` (`lib/validators/email_validator.rb:18-22`) to end-anchor the domain with `\z` (`Regexp.new("@(#{domains})\\z", true)`), tested in `spec/components/validators/email_validator_spec.rb` against `user@allowed.com.evil.com` when `email_domains_whitelist` is `'allowed.com'`, and requires a trailing newline at `lib/validators/email_validator.rb:24`.

=== REVISED DOCUMENT ===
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