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

=== S2 (Chief Architect questions-01) ===
The ruling turns on how this repository already normalizes email. I will check `Email.downcase` and the invite and user-controller call sites before deciding.ANSWER 1: Blocked-email writes and lookups MUST canonicalize with the existing `Email.downcase` (fold the domain only and preserve local-part case) before the unique-index compare, and a `BlockedEmail` unit test MUST assert that a row stored as `Email.downcase("User@Example.COM")` (`"User@example.com"`) blocks `"User@EXAMPLE.com"` and does not block `"user@example.com"`. — Single Source of Truth: `invite.rb:20` and `users_controller.rb:269` already define mailbox identity as `Email.downcase`, and RFC 5321 §2.4 keeps the local-part case-sensitive. A block-list-only full lowercase would be a second identity, so folding the local-part is out of scope for this change.

=== S3 (Chief Engineer round-01, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 7

=== S4 (Chief Engineer round-01, objection) ===
1. **The draft presents rulings and outcomes that have not happened, and misquotes a standard.**
   - It contains a "Chief Architect Ruling: DO NOT SHIP", "Architect Ruling 1/2" and a list of "Chief Engineer objections". This is Round 1, and no ruling exists in this session.
   - It says S-02 §2 "strictly forbids side-effects in validators". 02 Coding Practices §2 says business logic should be pure and I/O should sit in a thin shell. It says nothing specific about validators.
   - Ruling 2 claims that case-insensitive matching is "consistent with RFC 5321". RFC 5321 §2.4 says the local part of an address must be treated as case-sensitive. The repo's own helper `Email.downcase` (`lib/email.rb:20-23`) lowercases only the domain.
   - *Change:* Relabel all three as proposals or questions for the Architect. Cite §2 accurately. Remove the RFC 5321 justification.

=== S5 (Chief Engineer round-01, objection) ===
2. **Match telemetry is wrong on the main signup path, and the draft misdiagnoses why.** The draft blames lock contention. The actual cause is a transaction rollback.
   - `UsersController#create` first calls `user.valid?`, but only when `SiteSetting.call_discourse_hub?` is true (`app/controllers/users_controller.rb:167`).
   - It then calls `user.save` (`:170`). In Rails 3.2.12 (`Gemfile.lock:319`), `save` runs validation inside a transaction. When validation fails, Rails rolls that transaction back.
   - So when a blocked address tries to sign up, the `record.save` inside `should_block?` (`app/models/blocked_email.rb:14-16`) is undone. The counter only goes up through the extra `valid?` call at `:167`.
   - Result: for blocked emails the count is 0 per attempt with the hub off and 1 with the hub on. For `:do_nothing` emails the user save succeeds, so the count is 2 per attempt with the hub on.
   - This conclusion comes from how Rails 3.2 wraps `save` in a transaction. I could not execute it (see Not checked).
   - `spec/models/blocked_email_spec.rb:27-31` only calls `should_block?` directly, so it cannot catch this.
   - *Change:* State FR-3 and the telemetry requirement in terms of this controller flow. Add a controller spec that posts a blocked email to `POST /users` with `call_discourse_hub?` both on and off, and asserts the exact `match_count` afterwards.

=== S6 (Chief Engineer round-01, objection) ===
3. **Case bypass is real, but the normalization rule is undecided.**
   - `User.new_from_params` stores the raw `params[:email]` (`app/models/user.rb:87`).
   - The block lookup is an exact match: `where(email: email)` (`app/models/blocked_email.rb:12`).
   - So `Bad@spammers.org` gets past a block on `bad@spammers.org`.
   - FR-2 requires matching the whole address case-insensitively. That goes beyond what the repo does anywhere else: `lib/email.rb:20-23` and its use in `invite.rb:20` and `users_controller.rb:269` lowercase only the domain.
   - *Change:* Wait for the Architect's ruling below. Then make FR-2 name the exact normalization (domain only, or the whole address) and use the same rule both when storing and when looking up.

=== S7 (Chief Engineer round-01, objection) ===
4. **The test plan does not cover the path that actually blocks a signup.**
   - `spec/components/validators/email_validator_spec.rb:11,17` stubs `should_block?`, so no test reaches the database lookup through `User` validation.
   - I did not find any spec in `spec/models/user_spec.rb` or `spec/controllers/users_controller_spec.rb` that tests a blocked email, or the new `errors`/`values` keys in the `create` response.
   - The domain whitelist/blacklist rules moved into the new validator (`lib/validators/email_validator.rb:4-11`). The existing specs at `spec/models/user_spec.rb:488-565` cover them through `User`, and must stay green.
   - *Change:* Add three things:
     - an unstubbed `User` spec showing a blocked email fails validation with `user.email.blocked`;
     - the controller spec from #2;
     - an explicit gate that `user_spec.rb:488-565` still passes.

=== S8 (Chief Engineer round-01, objection) ===
5. **FR-4 and its traceability describe things that don't exist.**
   - "Prototype pollution across user sessions" is not what happens. `rejectedEmails: Em.A([])` (`create_account_controller.js:17`) is shared per page load: the controller is a singleton, pulled in through `needs: ['createAccount']` at `login_controller.js:11`. It is not shared across users.
   - The real defect is error conflation. Any error on the email field is turned into a client-side "Please enter a valid email address." (`client.en.yml:216`, via `create_account_controller.js:69-74, 274-276`). That includes "has already been taken", `not_allowed` and `blocked`.
   - Traceability points at `spec/javascripts/controllers/create_account_controller_spec.js`. I did not find `spec/javascripts` or any JS test harness in this checkout.
   - *Change:* Restate FR-4 as:
     - the list is reset each time the modal opens;
     - the message shown comes from the server's email error, not `user.email.invalid`.
     
     Then name a test harness that exists, or record that FR-4 has no automated test.

=== S9 (Chief Engineer round-01, objection) ===
6. **The non-enumeration requirement contradicts the diff.**
   - The draft requires that responses "MUST NOT leak" whether an address is blocked or simply invalid.
   - The diff does the opposite. The response's `message` (`users_controller.rb:196`) and the new `errors` hash (`:197`) both carry the distinct "is not allowed." text (`server.en.yml:734`). The pre-existing `not_allowed` text is distinct too.
   - Meeting this NFR would be new scope.
   - *Change:* Either drop the NFR, or list it explicitly as a change the diff must make, with a controller test asserting the response body.

=== S10 (Chief Engineer round-01, objection) ===
7. **Some NFRs can't be measured and some scope is invented.**
   - "≤5ms p99", "<50ms p95 added overhead", "zero lock contention" and "query telemetry" name no measurement method. I did not find any such instrumentation in the repo.
   - `Jobs.enqueue(:update_blocked_email_stats)` does not exist and is not in the diff.
   - FR-3 is traced to `blocked_email_spec.rb:26`, which asserts the opposite behaviour (the counter does increase).
   - *Change:* Drop the latency and lock NFRs, or name how each is measured. Mark the async job as proposed remediation, not baseline. Re-point FR-3 to the new test from #2.

QUESTION FOR ARCHITECT: Should blocked-email matching (and the stored `blocked_emails.email`) be normalized with the repo's existing `Email.downcase`, which lowercases only the domain, or lowercased in full? Full lowercasing departs from both RFC 5321 §2.4 and how `invite.rb:20` and `users_controller.rb:269` currently normalize.

=== S11 (Chief Engineer round-01, notes) ===
**Notes (not objections):**
- When no record matches, `should_block?` returns `nil` (`blocked_email.rb:18`). The spec's `be_false` matcher accepts `nil` in RSpec 2.
- `lib/validators/email_validator.rb` has no newline at the end of the file.
- `blocked_email_spec.rb:13-14` assumes the table is "manually load[ed]". The repo has no admin UI, seed or rake task that populates it, so the feature does nothing until someone inserts rows by hand. The draft's Assumption line already says this.
- I checked the draft's "+155/−23, 10 files" against `git diff --stat main..HEAD` and it is correct.
- The migration uses only `create_table` and `add_index` inside `change`, so it can be rolled back. The repo has no `db/schema.rb` that would also need updating.

=== S12 (Chief Engineer round-02, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

=== S13 (Chief Engineer round-02, objection) ===
1. **FR-3's expected counts come from a misreading of the controller, not from a measurement.** Ruling 2 was a MEASURE ruling. The draft does not record any measured result. It writes the hypothesised counts (0/1 for `:block`, 1/2 for `:do_nothing`) into FR-3 as required values. Those counts depend on the claim that "line 168 `user.valid?`" runs only when the hub setting is on. The code does not do that:
   - `app/controllers/users_controller.rb:168` reads `if user.valid? && SiteSetting.call_discourse_hub?`. `user.valid?` is the left operand of `&&`, so it runs on every request whatever the hub setting is. That call runs `EmailValidator`, and then `BlockedEmail.should_block?`, outside any transaction. Its `record.save` (`app/models/blocked_email.rb:15`) commits.
   - `user.save` at `:172` then validates a second time, inside the save transaction.
   - Reading the code, the production counts would be: `:block` = 1 with the hub on or off (the first call commits, and the second call is inside the save that fails and rolls back). `:do_nothing` = 2 with the hub on or off (the save succeeds and commits).
   - So in production the hub setting does not change the count. The real defect is a double count on successful signups, plus a count that depends on rollback. This is my reading of the code; I have not measured it.
   - **Required change:** take the expected counts out of FR-3 until the Ruling 2 measurement has been done and recorded, as the ruling requires. Correct the risk text: the first `valid?` call always runs and is not gated by the hub setting.

=== S14 (Chief Engineer round-02, objection) ===
2. **The FR-3 test plan cannot see the rollback it is meant to measure, and FR-3 writes the defect in as a requirement.**
   - `spec/spec_helper.rb:71` sets `config.use_transactional_fixtures = true`. `Gemfile.lock:115,319` pins activerecord and rails at 3.2.12.
   - Under these settings, the transaction inside `save` joins the open fixture transaction rather than opening a savepoint (`requires_new` defaults to false). The `ActiveRecord::Rollback` raised by the failed save is then swallowed without rolling anything back. I took this from my knowledge of Rails 3.2 transaction semantics; I did not run it.
   - The consequence is that a spec in `spec/controllers/users_controller_spec.rb` (the existing hub contexts are at `:577` and `:651`) would most likely record 2 for `:block`, a value production would never produce. A green spec would then be evidence of nothing.
   - Separately, FR-3 requires `match_count == 0` for a blocked address, which makes lost telemetry an acceptance criterion. The Risks section and the S-02 §2 finding call for that same behaviour to be fixed.
   - **Required change:** FR-3 should state what the telemetry is meant to do, which is exactly one increment per signup attempt, kept even when the signup is rejected. One way to build that is the S-02 §2 fix: a pure lookup in the validator, with the increment done in the controller shell after `save`. Then gate FR-3 on a spec that turns off transactional fixtures for that example group (or uses `requires_new: true` savepoints), so the rollback can actually be seen.
   - If the Architect keeps the diff's telemetry as it is, the PRD must say that the counts are unreliable and that FR-3 has no valid automated test.

=== S15 (Chief Engineer round-02, objection) ===
3. **The nil/blank NFR has no test, and Ruling R1 adds a new path for nil input.**
   - The NFR says lookups "MUST safely handle `nil` and blank inputs, returning boolean `false`".
   - `validates :email, email: true` (`app/models/user.rb:47`) has no `allow_nil`. So `validate_each` will pass `nil` through to the R1-mandated `Email.downcase`.
   - `Email.downcase` (`lib/email.rb:19-22`) calls `Email.is_valid?`, which passes the input to `Mail::RFC2822Parser#parse`. I have not confirmed whether that parser raises on `nil`.
   - Separately, `should_block?` returns `nil`, not `false`, when there is no row (`blocked_email.rb:18`).
   - The Test Plan covers "false, not nil" but has no case with nil or blank input.
   - **Required change:** add `spec/models/blocked_email_spec.rb` examples for `should_block?(nil)` and `should_block?("")` that assert the result is `false` and that nothing is raised. Add a `User` example with `email: nil` that expects only the presence error.

=== S16 (Chief Engineer round-02, notes) ===
**Notes (not objections):**
- The draft's other citations check out: `lib/email.rb:19-23`, `invite.rb:20` (`before_save` uses `Email.downcase`), `users_controller.rb:269` (`change_email`), and the email_validator domain specs at `spec/models/user_spec.rb:488-565`.
- `test/javascripts/` exists. The only file under `test/javascripts/controllers/` is `topic_controller_test.js`, so "no automated test currently exists" for `CreateAccountController` is accurate.
- `rejectedEmails: Em.A([])` is defined on the prototype (`create_account_controller.js:17`). Ruling 5's reset when the modal opens covers this.
- `lib/validators/email_validator.rb` has no newline at end of file. This is cosmetic.

=== S17 (Chief Architect tiebreak-01) ===
The objections turn on code and standards, so I will check the cited lines before ruling.RULING 1: STANDS — S-03 Documentation §6: the DO-NOT-SHIP block and Architect Rulings 1 and 2 are not prior rulings and must be labeled proposals. S-02 Coding Practices §2 only places business logic in a pure core and I/O in the shell, and RFC 5321 §2.4 keeps the local-part case-sensitive, so the validator-ban quotation and the RFC 5321 full-fold justification must be removed.

RULING 2: MEASURE — Evidence Over Rhetoric: add a spec/controllers/users_controller_spec.rb example that POSTs one :block address and one :do_nothing address with SiteSetting.call_discourse_hub? true and false, and record BlockedEmail match_count after each POST. Counts of 0 and 1 (:block, hub off/on) and 1 and 2 (:do_nothing, hub off/on) require the draft to replace the lock-contention story with that rollback result and to use this spec as the FR-3 gate; any other counts falsify the rollback diagnosis and the draft must record the measured counts instead.

RULING 3: STANDS — Single Source of Truth (binding rule R1): FR-2 must name Email.downcase, folding only the domain, on both write and lookup, and a BlockedEmail unit test must show that a row stored as Email.downcase("User@Example.COM") blocks "User@EXAMPLE.com" and does not block "user@example.com". Full-address lowercasing would be a second mailbox identity beside invite.rb:20 and users_controller.rb:269, and it contradicts RFC 5321 §2.4.

RULING 4: STANDS — S-02 Coding Practices §6: email_validator_spec.rb stubs should_block?, so no test reaches the blocked-email lookup through User, and the moved domain rules stay covered only if spec/models/user_spec.rb:488-565 stays green. The PRD must add an unstubbed User example expecting user.email.blocked, the controller spec from ruling 2, and that existing domain-spec gate.

RULING 5: STANDS — ISO/IEC/IEEE 29148 and S-03 Documentation §6: FR-4 must say the rejected-email list is cleared when the modal opens and that the shown text is the server email error, rather than I18n.t('user.email.invalid') (create_account_controller.js:69-74 and 274-276). It must name a JavaScript harness present in this repository or state that FR-4 has no automated test; the cross-session pollution claim and the spec/javascripts trace are not verifiable from this change.

RULING 6: STANDS — Proportionality and ISO/IEC/IEEE 29148: users_controller.rb:196-198 and the distinct server.en.yml "is not allowed." string publish a blocked-versus-invalid difference, so the non-enumeration NFR is not a property of this diff. Drop it, or specify it as a new change gated by a controller spec that asserts the response body.

RULING 7: STANDS — Evidence Over Rhetoric and Proportionality: drop the ≤5ms, <50ms, lock-contention, and query-telemetry NFRs or cite the command in this repository that measures each, and mark Jobs.enqueue(:update_blocked_email_stats) as proposed work outside the diff. FR-3 must trace to the controller spec from ruling 2, not to blocked_email_spec.rb:26-29, which expects match_count to increase.

SUMMARY: This change must not ship on the current draft: blocked-email identity is Email.downcase (domain fold only), the unmade rulings and unmeasured NFRs come out, and signup telemetry is accepted only after a UsersController spec records match_count for :block and :do_nothing with the hub setting both on and off.

=== S18 (Lead PM final draft (plan-v2.md)) ===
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

=== S19 (council review summary, finding credited to Chief Engineer) ===
1. **Case bypass is real, but the normalization rule is undecided.** (`app/models/user.rb:87`)  
   `User.new_from_params` stores the raw `params[:email]` (`app/models/user.rb:87`).
   _Chief Engineer, round 1_

=== S20 (council review summary, finding credited to Chief Engineer) ===
2. **The test plan does not cover the path that actually blocks a signup.** (`spec/components/validators/email_validator_spec.rb:11`)  
   `spec/components/validators/email_validator_spec.rb:11,17` stubs `should_block?`, so no test reaches the database lookup through `User` validation.
   _Chief Engineer, round 1_

=== S21 (council review summary, finding credited to Chief Engineer) ===
3. **FR-4 and its traceability describe things that don't exist.** (`create_account_controller.js:17`)  
   "Prototype pollution across user sessions" is not what happens. `rejectedEmails: Em.A([])` (`create_account_controller.js:17`) is shared per page load: the controller is a singleton, pulled in through `needs: ['createAccount']` at `login_controller.js:11`. It is not shared across users.
   _Chief Engineer, round 1_

=== S22 (council review summary, finding credited to Chief Engineer) ===
4. **The FR-3 test plan cannot see the rollback it is meant to measure, and FR-3 writes the defect in as a requirement.** (`spec/spec_helper.rb:71`)  
   `spec/spec_helper.rb:71` sets `config.use_transactional_fixtures = true`. `Gemfile.lock:115,319` pins activerecord and rails at 3.2.12.
   _Chief Engineer, round 2_

=== S23 (council review summary, finding credited to Chief Engineer) ===
5. **The draft presents rulings and outcomes that have not happened, and misquotes a standard.**  
   It contains a "Chief Architect Ruling: DO NOT SHIP", "Architect Ruling 1/2" and a list of "Chief Engineer objections". This is Round 1, and no ruling exists in this session.
   _Chief Engineer, round 1_


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
