You are grading one code review of a pull request against the list of known issues in that pull request.
You are not reviewing the code yourself. Judge only from the review text and the known issues below.

For each known issue, decide whether the review identifies the SAME underlying issue.
- Accept a semantic match: different wording is fine if it is the same problem in the same code.
- The review must raise it as a problem, a risk or a needed fix. A passage that only describes the code, or says that part is fine, does not count.
- A general remark that would fit many problems (for example "add more error handling") does not count unless it points at this specific problem.
- List every section id where the review raises it, not only the first.

Also count how many distinct problems the review raises in total, counting each problem once however many sections repeat it.

Known issues:
g1: BlockedEmail.should_block_email? method has side effects during a read operation - it updates statistics even when just checking if an email should be blocked. This could cause race conditions in concurrent environments and makes the method name misleading.
g2: The regex pattern @(#{domains}) in email_in_restriction_setting? method only matches domain suffixes, not full domains with proper boundary anchoring. An attacker can register evil.example.com to bypass a whitelist entry for example.com.
g3: The case-sensitive email lookup in `BlockedEmail.should_block?` creates a bypass risk, allowing 'User@Example.com' to bypass a block on 'user@example.com'. This can lead to unauthorized access to blocked users.

The review, in labelled sections:
=== S1 (Lead PM first draft (plan-v1.md)) ===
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

=== S2 (Chief Architect questions-01) ===
The scope question turns on whether those two defects live in lines this diff adds or in code it never touches. I will confirm that against the checkout before ruling.ANSWER 1: The missing end anchor is in scope for this change and blocks ship: `email_in_restriction_setting?` in `lib/validators/email_validator.rb` MUST end-anchor the domain (`\z`), and `spec/components/validators/email_validator_spec.rb` MUST fail a match of `user@allowed.com.evil.com` when the setting is `allowed.com`. `UsersController#change_email` stays out of this PRD: do not add a requirement or edit that action; record `users_controller.rb:265-286` as a separate tracked defect, and do not claim this change blocks email changes or confirmation mail. — The regex is in lines this diff adds, so a verbatim move from `User#email_in_restriction_setting?` does not grandfather it (Root-Cause Closures; Operator scope is the diff, and these lines are in it). `change_email` is outside the diff, so implementing it here would expand scope, while dropping the finding would waive a defect the review charter forbids.

=== S3 (Chief Engineer round-01, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 6

I checked the diff against the code at `e5f2689`. Most of the draft's defect list holds up. One claim is materially wrong (#2), one item is labelled as an Architect ruling when no ruling exists (#1), and several requirements can't be tested as written (#3–#6).

=== S4 (Chief Engineer round-01, objection) ===
1. **A "Chief Architect Ruling" that doesn't exist.**
   - The section "Key Assumptions & Chief Architect Rulings" requires a database default on `action_type`. No Architect ruling exists for this session.
   - The comment it relies on (`spec/models/blocked_email_spec.rb:13-14`) only says that `last_match_at` shows whether a manually loaded email was ever matched. It says nothing about inserting rows without `action_type`.
   - As the migration stands (`db/migrate/20130724201552_create_blocked_emails.rb:5`, `null: false`, no default), any insert that bypasses ActiveRecord must supply `action_type`. The only default is the model callback (`app/models/blocked_email.rb:3,21-23`).
   - **Fix:** rename the section "Assumptions". Either remove the database-default requirement or move it into FR-1 as an explicit migration change with a test that inserts by raw SQL without `action_type` and expects it to succeed.

=== S5 (Chief Engineer round-01, objection) ===
2. **Problem #3 (`change_email`) is wrong as stated.**
   - It is true that `UsersController#change_email` (`app/controllers/users_controller.rb:265-286`) creates an `EmailToken` and queues the `:authorize_email` job without validating the address.
   - But the change is still rejected later. When the link is clicked, `EmailToken.confirm` sets `user.email = email_token.email` and calls `user.save!` (`app/models/email_token.rb:52-53`). That runs `EmailValidator`, because the email has changed. The resulting `RecordInvalid` is caught (`:57`), so `confirm` returns nil and the user sees `change_email.error` (`users_controller.rb:288-294`).
   - The real defect is narrower: a confirmation email is still sent to the blocked address, the user gets a generic error, and `match_count` only increases when the link is clicked.
   - **Fix:** restate Problem #3 that way. Whether to add a check before sending is a scope question for the Architect (below); this diff doesn't touch `change_email`.

=== S6 (Chief Engineer round-01, objection) ===
3. **NFR-1 ("p99 < 5ms") has no way to be measured.** I found no benchmark harness or latency metric for this lookup in the repo.
   - **Fix:** replace it with structural checks: a unique index on `blocked_emails.email` exists (migration `:10`), and the lookup query uses equality on that column. Or name the tool and environment that would measure p99.

=== S7 (Chief Engineer round-01, objection) ===
4. **FR-1 says "atomically increment" but doesn't say how, so there's no test for it.** Today the code reads the row, increments the count in Ruby, and saves (`app/models/blocked_email.rb:12-16`). That loses updates when two requests overlap.
   - **Fix:** require an increment done in the database, e.g. `where(id: record.id).update_all(["match_count = match_count + 1, last_match_at = ?", Time.zone.now])`.
   - Add a test that loads a stale copy of the row, bumps the count once by another route, calls `should_block?`, and expects the count to have gone up by 2.
   - Also specify that the return value is a strict boolean. Today it returns `nil` when there is no record, because of `record && ...` on `:18`.

=== S8 (Chief Engineer round-01, objection) ===
5. **FR-3 forbids the double count but doesn't say how to prevent it.**
   - I confirmed the double count: `user.valid?` (`users_controller.rb:168`) and then `user.save` (`:172`) each run every validation. So when `call_discourse_hub?` is true, `should_block?` writes twice.
   - The guard on `:168` is needed so the hub registration only happens for a valid user, so dropping it isn't an option.
   - **Fix:** the PRD has to choose a design. My recommendation: split `BlockedEmail` into a lookup with no side effects, which the validator calls, and a separate counting step called once per request. That also removes the 02 Coding Practices §2 problem the draft already cites.
   - Test: in `spec/controllers/users_controller_spec.rb`, set `SiteSetting.call_discourse_hub?` to true, stub `DiscourseHub.register_nickname`, post a blocked email, and expect `match_count` to rise by exactly 1.
   - Also add the missing failure-path assertions on the JSON keys `errors` and `values`. The existing "failed signup" examples only check that `success` is not true (around spec lines 471-480).

=== S9 (Chief Engineer round-01, objection) ===
6. **FR-4 doesn't fix the misleading message the draft itself flags, and "resets cleanly" is undefined.**
   - Every email error the server returns, including "has already been taken" from the uniqueness check (`app/models/user.rb:46`), gets pushed into `rejectedEmails` (`create_account_controller.js:274-276`). The field then shows `user.email.invalid`, which reads "Please enter a valid email address." (`config/locales/client.en.yml:216`).
   - **Fix:** FR-4 must say which reason the field shows. I recommend the server's `errors.email[0]`.
   - It must also say when `rejectedEmails` is cleared. As written, the array defined at `:17` lives on the class and keeps its contents for the whole page session.
   - Only then can the planned `test/javascripts/controllers/create_account_controller_test.js` assert anything. That directory exists; it currently contains only `topic_controller_test.js`.

QUESTION FOR ARCHITECT: Some defects sit in code that this diff moves verbatim or leaves untouched: the domain regex with no end anchor (`lib/validators/email_validator.rb:19-20`, copied unchanged from the old `User#email_in_restriction_setting?`), and `change_email` sending mail before validating (#2). Are fixes for these in scope for this change, or tracked separately? FR-2's "anchored to end of domain" and the draft's `change_email` requirement depend on the answer. The Operator asked for no scope beyond what the diff shows.

=== S10 (Chief Engineer round-01, notes) ===
**Notes (not objections):**
- What I verified:
  - The enum values are `block = 1` and `do_nothing = 2` (`lib/enum.rb:17`), so the draft's rollback step ("set `action_type = 2`") is correct. Rows set that way still update the counters.
  - `values` is sliced to `name`, `username` and `email` (`users_controller.rb:199`), as NFR-2 requires.
  - `lib/validators/` is autoloaded (`config/application.rb:36`).
  - The existing domain-list specs in `spec/models/user_spec.rb:488-530` still cover the moved logic.
- FR-1's `strip.downcase` lowercases the part of the address before the `@`. Existing code only lowercases the domain (`lib/email.rb:19-22`), and signup stores the raw input (`app/models/user.rb:87`). That's acceptable for matching against the block list, but the PRD should say it is deliberate.
- `lib/validators/email_validator.rb` has no newline at the end of the file.

=== S11 (Chief Engineer round-02, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 4

Draft v2 handles every Round 1 ruling (Rulings 1–6, R1). I checked these points against the code: `users_controller.rb:157-201` (`valid?` at :168, `save` at :172), `email_token.rb:37-60` (`email=` at :52, `save!` at :53, rescue at :57), `lib/email.rb:19-22`, the existing email specs at `spec/models/user_spec.rb:488-565`, and that `test/javascripts/controllers/` exists (it holds `topic_controller_test.js`). The four objections below are new problems that v2's own design introduces or leaves unclear.

=== S12 (Chief Engineer round-02, objection) ===
1. **FR-1/FR-3: the required `strip.downcase` crashes on a nil email, so `POST /users` returns a 500.**
   - FR-3 has `UsersController#create` call `BlockedEmail.should_block?(user.email)`. If the request has no `email` param, `user.email` is nil, and FR-1's `strip.downcase` raises `NoMethodError`.
   - Neither rescue at `users_controller.rb:201-203` catches that. The client gets a 500 instead of the `success: false` / `errors` / `values` JSON that FR-3 promises.
   - The same crash can happen inside `EmailValidator`. `user.rb:47` has no `allow_nil`, and `ActiveModel::EachValidator` only skips nil when `allow_nil` is set. So an existing user whose email is set to nil reaches `BlockedEmail.blocks?(nil)`.
   - `BlockedEmail`'s own `before_validation` normalization also runs before `presence: true` (`blocked_email.rb:3,5`).
   - **Change:** FR-1 must make normalization nil-safe (for example `email.to_s.strip.downcase`, or an early `false` for blank input). Then:
     - `blocks?(nil)` and `should_block?(nil)` must return `false`.
     - `BlockedEmail.new(email: nil)` must be invalid with a presence error, not an exception.
     - Test plan: a `POST /users` with no `email` returns `success: false` JSON with `errors["email"]`, and one `blocked_email_spec` case for each nil path.

=== S13 (Chief Engineer round-02, objection) ===
2. **FR-1/NFR-1: normalizing only in Ruby misses manually loaded rows, which the diff itself says are expected.**
   - `spec/models/blocked_email_spec.rb:13-14` says: "If we manually load the table with some emails…".
   - A raw-SQL insert skips the `before_validation` normalization. A row like `'Spammer@X.com'` would then never equal the lowercased lookup in `blocks?` or `should_block?`, so that address would never be blocked.
   - The unique index at `migration:10` is case-sensitive, so `'a@x.com'` and `'A@x.com'` can both exist.
   - Ruling 1 already set the fail-closed principle for raw inserts that omit `action_type`. The same reasoning applies here.
   - **Change:** add a DB CHECK constraint to the new migration (`email = lower(trim(email))`) so non-normalized raw inserts fail. Use `up`/`down`, or `reversible`, so `rake db:rollback` still works. Add a spec asserting that a raw `INSERT` of a mixed-case email raises `ActiveRecord::StatementInvalid`.
   - Keeping the equality lookup and the plain unique index then still satisfies NFR-1.

=== S14 (Chief Engineer round-02, objection) ===
3. **FR-3: "at most once" contradicts its own acceptance test, and the call site is not fixed.**
   - FR-3 says `should_block?` is invoked "at most once", which allows zero calls. Its Given/When/Then requires `+1`.
   - FR-3 also doesn't say where the call goes. The `suspicious?` early return (:158), `valid?` (:168) and `save` (:172) give different counts depending on placement.
   - **Change:** "exactly once per `create` request that passes `suspicious?` (:158), placed before `user.valid?` (:168), whatever `call_discourse_hub?` is set to."
   - Test both `call_discourse_hub?` true and false (each gives `+1`).
   - Also test that a `:do_nothing` row gives `+1` and the signup succeeds.

=== S15 (Chief Engineer round-02, objection) ===
4. **The North Star metric can't be measured the way it's written.**
   - It says "100% of `UsersController#create` attempts and `User` saves with `email_changed? == true`… are rejected, measured via `match_count`/`last_match_at`."
   - Under FR-3, only `create` increments `match_count`. Other `User` saves don't, including `EmailToken.confirm` at `email_token.rb:52-53`, which R1 put out of scope.
   - `match_count` counts matches, not rejections: `:do_nothing` rows increment it too.
   - There is also no denominator, so "100%" can't be computed.
   - **Change:** restate it as a test-verified invariant. Two specs pin it:
     - a `:block` row rejects `User#valid?` for case and whitespace variants;
     - `create` increments the counter by exactly 1.
   - Then either drop the claim about other save paths or label it as not instrumented.

=== S16 (Chief Engineer round-02, notes) ===
**Notes (not objections):**
- In the controller, `should_block?`'s return value is unused; the controller calls it only for the counter. A name like `record_match!` would be clearer. This is optional.
- `user_spec.rb:554-558` ("email whitelist should not be used to validate existing records") stubs `email_domains_blacklist` instead of the whitelist. That's a pre-existing test bug outside this diff, worth tracking.
- The `"is not allowed."` reason in FR-4 has no subject when shown alone in the input tip. This is a UX choice for the Lead.

=== S17 (Chief Architect tiebreak-01) ===
The objections turn on code facts in this checkout. I am reading the cited lines before ruling.RULING 1: STANDS — The "Chief Architect Rulings" label is fabricated: no ruling required a schema default, and blocked_email_spec.rb:13-14 only explains last_match_at (Authority on Undefined Rules; Evidence Over Rhetoric). Remove the database-default requirement; action_type stays null: false with no default so an insert that omits it fails closed, and the ActiveRecord callback remains the only default (Outcome-Wrapped Guards; Operator scope).

RULING 2: MEASURE — Whether EmailToken.confirm rejects a blocked address is an empirical claim about code outside the diff, so read app/models/email_token.rb (confirm's save! and rescue) and app/controllers/users_controller.rb:265-294 (Evidence Over Rhetoric; do not guess). If confirm assigns the email, save! runs EmailValidator, and RecordInvalid is rescued without persisting, restate Problem #3 as confirmation mail still sent with rejection only on confirm; if the email persists, state that this change does not reject email changes; in both cases R1 and Operator scope forbid an FR that edits change_email and forbid claiming confirmation mail is blocked.

RULING 3: STANDS — NFR-1's p99 < 5ms names no SLI, command, or environment, so it cannot be verified (Rulings Must Be Checkable; SRE SLI/SLO practice). Replace it with structural checks: the unique index in db/migrate/20130724201552_create_blocked_emails.rb:10 exists, and the lookup is equality on blocked_emails.email (Proportionality).

RULING 4: STANDS — blocked_email.rb:12-16 is a lost-update read-modify-write and `record && …` returns nil, while FR-1 says "atomically" with no mechanism or concurrency test (Reliability — lost updates; Rulings Must Be Checkable). Require one SQL `match_count = match_count + 1` update on the single write path from ruling 5, a strict true/false return, and a test where a stale row is incremented elsewhere and the count then rises by 2, with no-row returning false.

RULING 5: STANDS — Both sides agree valid? (users_controller.rb:168) and save (:172) each run the writing validator when call_discourse_hub? is true, but FR-3 bans the double write without a design (02 Coding Practices §2 Functional Core, Imperative Shell; Root-Cause Closures). EmailValidator must call a side-effect-free lookup and add the blocked error only when that attribute has no error yet, and UsersController#create must apply the atomic counter exactly once when a BlockedEmail row matches the submitted address, asserted in spec/controllers/users_controller_spec.rb with call_discourse_hub? true (match_count +1) and with assertions on the errors and values keys.

RULING 6: STANDS — The diff shows user.email.invalid for every server email error and a prototype Em.A([]) at create_account_controller.js:17, while FR-4 and "resets cleanly" never define the reason or the clear (ISO/IEC 25010 functional correctness; Rulings Must Be Checkable). FR-4 must store and display errors.email[0], create rejectedEmails inside init so instances do not share it, define reset as a newly constructed controller having an empty list, and the QUnit test must assert that reason, the failed state, and isolation between two instances.

SUMMARY: This change does not ship as specified: drop the invented action_type default, replace the unmeasurable latency SLO, move blocking to a side-effect-free lookup with one atomic counter write per create, and show the server email error from a per-instance list, while the domain end-anchor stays in scope under R1 and the change_email wording waits on the confirm-path read with no edit to that action in this PRD.

=== S18 (Lead PM final draft (plan-v2.md)) ===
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

=== S19 (council review summary, finding credited to Chief Engineer) ===
1. **Problem #3 (`change_email`) is wrong as stated.** (`app/controllers/users_controller.rb:265-286`)  
   It is true that `UsersController#change_email` (`app/controllers/users_controller.rb:265-286`) creates an `EmailToken` and queues the `:authorize_email` job without validating the address.
   _Chief Engineer, round 1_

=== S20 (council review summary, finding credited to Chief Engineer) ===
2. **FR-1 says "atomically increment" but doesn't say how, so there's no test for it.** (`app/models/blocked_email.rb:12-16`)  
   Today the code reads the row, increments the count in Ruby, and saves (`app/models/blocked_email.rb:12-16`). That loses updates when two requests overlap.
   _Chief Engineer, round 1_

=== S21 (council review summary, finding credited to Chief Engineer) ===
3. **FR-3 forbids the double count but doesn't say how to prevent it.** (`users_controller.rb:168`)  
   I confirmed the double count: `user.valid?` (`users_controller.rb:168`) and then `user.save` (`:172`) each run every validation. So when `call_discourse_hub?` is true, `should_block?` writes twice.
   _Chief Engineer, round 1_

=== S22 (council review summary, finding credited to Chief Engineer) ===
4. **FR-4 doesn't fix the misleading message the draft itself flags, and "resets cleanly" is undefined.** (`app/models/user.rb:46`)  
   Every email error the server returns, including "has already been taken" from the uniqueness check (`app/models/user.rb:46`), gets pushed into `rejectedEmails` (`create_account_controller.js:274-276`). The field then shows `user.email.invalid`, which reads "Please enter a valid email address." (`config/locales/client.en.yml:216`).
   _Chief Engineer, round 1_

=== S23 (council review summary, finding credited to Chief Engineer) ===
5. **FR-1/NFR-1: normalizing only in Ruby misses manually loaded rows, which the diff itself says are expected.** (`spec/models/blocked_email_spec.rb:13-14`)  
   `spec/models/blocked_email_spec.rb:13-14` says: "If we manually load the table with some emails…".
   _Chief Engineer, round 2_


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
