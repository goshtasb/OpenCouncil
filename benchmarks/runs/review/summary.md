# Mixed council vs one agent on real pull requests: results

```
date: 2026-11-15 10:02 PST
open-council-cli: 0.3.2
benchmark commit: 534258bd40abca140daa954dce81f2a943fa709d
arms: mixed single
lead (mixed): gemini-3.8-flash-high
engineer: opus
architect (mixed): grok-4.7
solo side seats: sonnet
judges: claude (claude = opus, gemini = gemini-4-argon-high)
pre-registered lead (mixed): gemini-4-argon-high
```

## Deviations from the pre-registration

- 2026-11-15 10:02 PST: Lead PM (mixed arm) is gemini-3.8-flash-high for runs from now on; the pre-registered gemini-4-argon-high did not answer (gemini-4-argon-high: error: Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 151h30m21s. AGY_ERROR: {"short_error":"RESOURCE_EXHAUSTED (code 429): Individual quota reached. Ple). Mixed runs are reported separately by Lead PM model.
- 2026-11-15 10:02 PST: the Gemini cross-check judge (gemini-4-argon-high) did not answer, so runs judged from now on have no Gemini cross-check until it does; it judges them when a later session reaches it.

Check of runs judged before the checkout fix: 3 of 23 judged runs kept; 20 set aside to re-run. Make logs with a failed tree check: none. (details in results/kept-check.txt).

18 judged runs, 42 not scored yet (errors, timeouts, usage limits or judge failures; the same command re-runs those, and they never count as misses).

## Known issues found (primary: core issues, Claude Opus judge)

| Task | Core issues | mixed (per run) | single (per run) |
| --- | --- | --- | --- |
| sentry-audit-log-pagination | 4 | - | 3 |
| sentry-github-oauth-state | 3 | 2 | 2 |
| grafana-anonymous-device-limit | 5 | 2 | 3 |
| grafana-authz-caching | 3 | 3 | - |
| keycloak-idp-login-cache | 2 | 1 | 1 |
| keycloak-authz-crypto-provider | 3 | 2 | 3 |
| discourse-topic-unsubscribe | 1 | 1 | 1 |
| discourse-blocked-email | 3 | 2 | 2 |
| calcom-async-appstore-import | 1 | - | 1 |
| calcom-2fa-backup-codes | 4 | 1 | 3, 3 |
| **All** | | **14/24 (58%)** | **22/30 (73%)** |

- mixed 14/24 (58%) vs single 22/30 (73%). Known issues mixed found more often: 0; single more often: 4; same: 17. Sign test two-sided p = 0.125

## Mixed arm by Lead PM model

The Lead PM model changed during the batch (see Deviations). Each line compares only that model's mixed runs with the single agent's runs on the same tasks, pooled over the known issues both were scored on, so a model that ran only some tasks is not set against the single agent's whole set. gemini-4-argon-high is the pre-registered model. The pooled mixed line above mixes both models; these are the comparable figures.

- **Lead PM gemini-4-argon-high (pre-registered)**, 1 run: mixed@gemini-4-argon-high 1/4 (25%) vs single 6/8 (75%). Known issues mixed@gemini-4-argon-high found more often: 0; single more often: 2; same: 2. Sign test two-sided p = 0.500
- **Lead PM gemini-3.8-flash-high**, 7 runs: mixed@gemini-3.8-flash-high 10/17 (59%) vs single 12/17 (71%). Known issues mixed@gemini-3.8-flash-high found more often: 0; single more often: 2; same: 15. Sign test two-sided p = 0.500

## Secondary measures

| Measure | mixed | single |
| --- | --- | --- |
| High or Critical issues found | 8/9 (89%) | 12/13 (92%) |
| Core issues raised as blocking | 11/24 (46%) | 11/30 (37%) |
| All known issues, any category | 17/27 (63%) | 27/35 (77%) |
| Core issues found, Gemini judge | 2/4 (50%) | 6/8 (75%) |
| Median distinct problems raised | 15.5 | 13 |
| Known issues found / problems raised | 13% | 21% |
| Median review length (characters) | 48618 | 5286.5 |

- Gemini judge: mixed 2/4 (50%) vs single 6/8 (75%). Known issues mixed found more often: 0; single more often: 1; same: 3. Sign test two-sided p = 1.000
- The two judges agree on 14 of 15 (run, known issue) decisions (93%).

## Which seat raised the issues the council found (Claude judge, core issues)

| Arm | Found | Lead PM first draft | Chief Engineer | Chief Architect | Only Lead PM or Chief Architect |
| --- | --- | --- | --- | --- | --- |
| mixed | 14 | 13 | 13 | 10 | 1 |

In the mixed arm the Lead PM is Gemini and the Chief Architect is Grok, so the last column counts issues no Claude seat raised. A final draft that only repeats an earlier objection is not counted as the Lead PM raising it, and the findings list of the review the user is shown counts for the seat it credits only when no round raised the issue.

## Time and cost

| Arm | Runs | Median time | Claude cost per run (API price) | Median Claude tokens | Gemini calls per run | Grok calls per run |
| --- | --- | --- | --- | --- | --- | --- |
| mixed | 8 | 17.0 min | $1.32 | 879796.5 | 2.0 | 1.9 |
| single | 10 | 1.3 min | $0.52 | 286864.5 | 0.0 | 0.0 |

Claude cost is the API-price figure Claude Code reports for each call; on a plan nothing is billed per call. Gemini and Grok report no cost, so only their call counts are shown. Judge calls are not included.

Models seen in the calls: claude-opus-5-5, gemini:gemini-3.8-flash-high, grok:grok-4.7, gemini:gemini-4-argon-high

## Not scored yet

- sentry-audit-log-pagination mixed run 1: ERROR: exit 1: Timed out
- sentry-audit-log-pagination mixed run 2: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- sentry-audit-log-pagination mixed run 3: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- sentry-audit-log-pagination single run 2: ERROR: exit 1: 
- sentry-audit-log-pagination single run 3: ERROR: exit 1: 
- sentry-github-oauth-state mixed run 2: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- sentry-github-oauth-state mixed run 3: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- sentry-github-oauth-state single run 2: ERROR: exit 1: 
- sentry-github-oauth-state single run 3: ERROR: exit 1: 
- grafana-anonymous-device-limit mixed run 2: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- grafana-anonymous-device-limit mixed run 3: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- grafana-anonymous-device-limit single run 2: ERROR: exit 1: 
- grafana-anonymous-device-limit single run 3: ERROR: exit 1: 
- grafana-authz-caching mixed run 2: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- grafana-authz-caching mixed run 3: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- grafana-authz-caching single run 1: ERROR: checkout failed: fatal: failed to copy file to '/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T//cb.mX2uNQ/app/.git/objects/2b/ff0f47cc5b4aed0b915d49d672aaab35
- grafana-authz-caching single run 2: ERROR: exit 1: 
- grafana-authz-caching single run 3: ERROR: exit 1: 
- keycloak-idp-login-cache mixed run 2: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- keycloak-idp-login-cache mixed run 3: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- keycloak-idp-login-cache single run 2: ERROR: exit 1: 
- keycloak-idp-login-cache single run 3: JUDGE-ERROR: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- keycloak-authz-crypto-provider mixed run 2: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- keycloak-authz-crypto-provider mixed run 3: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- keycloak-authz-crypto-provider single run 2: ERROR: exit 1: 
- keycloak-authz-crypto-provider single run 3: ERROR: exit 1: 
- discourse-topic-unsubscribe mixed run 2: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- discourse-topic-unsubscribe mixed run 3: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- discourse-topic-unsubscribe single run 2: ERROR: exit 1: 
- discourse-topic-unsubscribe single run 3: ERROR: exit 1: 
- discourse-blocked-email mixed run 2: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- discourse-blocked-email mixed run 3: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- discourse-blocked-email single run 2: ERROR: exit 1: 
- discourse-blocked-email single run 3: ERROR: exit 1: 
- calcom-async-appstore-import mixed run 1: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- calcom-async-appstore-import mixed run 2: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- calcom-async-appstore-import mixed run 3: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- calcom-async-appstore-import single run 2: ERROR: exit 1: 
- calcom-async-appstore-import single run 3: ERROR: exit 1: 
- calcom-2fa-backup-codes mixed run 1: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- calcom-2fa-backup-codes mixed run 3: ERROR: exit 1: You've hit your weekly limit · resets 10am (America/Los_Angeles)
- calcom-2fa-backup-codes single run 3: ERROR: exit 1: 

## Every run

Each line lists the known issues the Claude judge found, with the judge's quote, for checking by hand.

- **calcom-2fa-backup-codes mixed 2 (Lead PM gemini-4-argon-high): 1/4 core** (14.5 min, $1.26)
  - g1 [Low, not core] in S1, S13: "Rename default export in `apps/web/components/auth/BackupCode.tsx:7` from `TwoFactor` to `BackupCode`."
  - g4 [High] in S4, S9, S12, S13, S15: "two concurrent logins with the same code both find it (index ≠ −1) and both succeed."
- **calcom-2fa-backup-codes single 1: 3/4 core** (1.8 min, $0.66)
  - g1 [Low, not core] in S12: "the default export is named `TwoFactor` (copy-paste)"
  - g3 [Medium] in S4: "Codes are compared case-sensitively."
  - g4 [High] in S5: "two simultaneous logins can both use the same code"
  - g5 [Low] in S10: "The blob URL is also never revoked when the modal closes."
- **calcom-2fa-backup-codes single 2: 3/4 core** (1.7 min, $0.63)
  - g1 [Low, not core] in S10: "It is exported as `TwoFactor`, which is misleading in stack traces and devtools."
  - g3 [Medium] in S7: "matching is case-sensitive and input isn't type-checked"
  - g4 [High] in S2: "Two requests sent at the same time with the same code both pass."
  - g5 [Low] in S12: "The blob URL is never revoked when the modal closes or unmounts."
- **calcom-async-appstore-import single 1: 1/1 core** (1.1 min, $0.44)
  - g1 [Low, not core] in S1: "if any app module throws while it loads, its promise is stored with nothing to catch the error"
  - g2 [Critical] in S2, S4: "With `forEach(async …)`, that error is now an unhandled promise rejection that nothing logs or handles"
- **discourse-blocked-email mixed 1 (Lead PM gemini-3.8-flash-high): 2/3 core** (15.5 min, $1.01)
  - g1 [Medium] in S1, S5, S13, S14, S18: "`BlockedEmail.should_block?` updates `match_count` and `last_match_at` via `record.save` inside `validate_each`. In-memory validation (`user.valid?`) is not ide"
  - g3 [Critical] in S1, S2, S6, S10, S17, S18, S19: "So `Bad@spammers.org` gets past a block on `bad@spammers.org`."
- **discourse-blocked-email single 1: 2/3 core** (1.1 min, $0.37)
  - g1 [Medium] in S1: "Make `should_block?` a pure query, and record the match separately"
  - g3 [Critical] in S2: "the lookup is an exact, case-sensitive match on unnormalized input, so the block is easy to get around"
- **discourse-topic-unsubscribe mixed 1 (Lead PM gemini-3.8-flash-high): 1/1 core** (15.6 min, $1.17)
  - g1 [High] in S1, S4, S21: "Calling `TopicUser.find_by` without checking for `nil` causes a fatal `NoMethodError: undefined method 'notification_level' for nil:NilClass`"
  - g2 [Low, not core] in S1, S8, S20, S21: "The Ember controller property name MUST be corrected from `stopNotificiationsText` to `stopNotificationsText`"
- **discourse-topic-unsubscribe single 1: 1/1 core** (1.2 min, $0.45)
  - g1 [High] in S1, S3: "`TopicUser.find_by(...)` can return `nil`, and then `tu.notification_level` raises `NoMethodError`"
  - g2 [Low, not core] in S11: "**Typo:** `stopNotificiationsText`"
- **grafana-anonymous-device-limit mixed 1 (Lead PM gemini-3.8-flash-high): 2/5 core** (19.6 min, $1.24)
  - g1 [High] in S1, S3, S10, S14, S19, S24, S25, S29: "N new devices arriving at the same time can all read `count < limit` and all insert."
  - g5 [High] in S1, S5, S24, S25, S26: "calls `a.localCache.SetDefault(key, …)` before `CreateOrUpdateDevice` runs"
- **grafana-anonymous-device-limit single 1: 3/5 core** (1.2 min, $0.42)
  - g1 [High] in S5: "Concurrent first requests from new devices can all pass the check, so the limit can be exceeded."
  - g2 [Medium] in S6: "It used to run in a goroutine with a 2-minute timeout and panic recovery. Now every uncached anonymous request waits on a COUNT plus an INSERT/UPDATE"
  - g5 [High] in S2: "`tagDeviceUI` calls `a.localCache.SetDefault(key, …)` before `CreateOrUpdateDevice`. When the store returns `ErrDeviceLimitReached`, the cache key is already se"
- **grafana-authz-caching mixed 1 (Lead PM gemini-3.8-flash-high): 3/3 core** (16.0 min, $1.25)
  - g1 [High] in S1, S4, S16, S17, S19: "A warm `permCache` that does not grant still calls `getIdentityPermissions` and runs SQL, while a cached allow returns immediately, so this change refreshes onl"
  - g2 [Low] in S1, S3, S16, S17, S18: "seeds `permCache` with `{"dashboards:uid:dash1": false}`. The comment says this "allows access", but it does not."
  - g3 [Medium] in S1, S5, S16, S17, S20: "The key at `cache.go:30-32` joins `name` and `parent` with `_`. Grafana UIDs allow `_`"
- **keycloak-authz-crypto-provider mixed 1 (Lead PM gemini-3.8-flash-high): 2/3 core** (22.6 min, $1.61)
  - g1 [High] in S1: "*Unverified*: Returns SUN provider, breaking `BouncyIntegration.PROVIDER`."
  - g2 [Low] in S1, S13, S20: "Discarded `ASN1Encoder.create().write(...)` calls inside `concatenatedRSToASN1DER`."
  - g4 [Low, not core] in S1, S2, S10, S19, S20, S23: "`int order();` lacks a default implementation, causing `AbstractMethodError` for external custom providers."
- **keycloak-authz-crypto-provider single 1: 3/3 core** (1.5 min, $0.57)
  - g1 [High] in S9: "`getBouncyCastleProvider()` returns the default KeyStore provider (for example SUN)."
  - g2 [Low] in S5: "Two `ASN1Encoder.create().write(...)` calls build objects and throw them away. This is dead code; remove it."
  - g3 [Medium] in S8: "An indefinite length (`0x80`) returns -1. ... In `readSequence` (`:57`) it quietly produces an empty list."
  - g4 [Low, not core] in S4: "`int order();` is added as an abstract method on a public SPI interface. Every CryptoProvider implemented outside this repository will stop compiling or loading"
- **keycloak-idp-login-cache mixed 1 (Lead PM gemini-3.8-flash-high): 1/2 core** (24.6 min, $1.93)
  - g2 [Medium] in S1, S7, S12, S18, S19, S21: "register `testRealm().identityProviders().get("alias")::remove`, which targets an IdP literally named "alias"."
- **keycloak-idp-login-cache single 1: 1/2 core** (2.2 min, $0.78)
  - g2 [Medium] in S3: "register `testRealm().identityProviders().get("alias")::remove` with the literal string `"alias"`"
- **sentry-audit-log-pagination single 1: 3/4 core** (1.1 min, $0.41)
  - g1 [High] in S2: "Django querysets also don't support negative indexing, so `queryset[-N:...]` raises an unhandled error and returns a 500, not data."
  - g2 [High] in S5: "If the user is not a superuser and has no member record, `.has_global_access` raises `AttributeError`."
  - g3 [High] in S1: "`get_item_key` calls `math.floor`/`math.ceil` on a `datetime` object, which raises `TypeError`."
- **sentry-github-oauth-state mixed 1 (Lead PM gemini-3.8-flash-high): 2/3 core** (18.1 min, $1.12)
  - g2 [Medium] in S1, S3, S18, S19, S20: "The OAuth `state` is a fixed value, so it gives no CSRF protection."
  - g3 [High] in S1, S5, S10, S18, S19, S22: "Integrations without a `sender` crash with KeyError"
- **sentry-github-oauth-state single 1: 2/3 core** (1.5 min, $0.45)
  - g2 [Medium] in S1: "the OAuth `state` is a fixed value anyone can work out, so it gives no CSRF protection"
  - g3 [High] in S2: "`integration.metadata["sender"]["login"]` raises a `KeyError` (500) when the Integration was created through the Sentry pipeline"

## Preflight

```
== Preflight 2026-11-15 10:01 PST
open-council-cli 0.3.2, node v26.10.0, Darwin arm64
benchmark: 534258b 2026-11-15
-- Claude Code: 2.1.325 (Claude Code)
   opus -> claude-opus-5-5 (answered: ok)
-- Antigravity (Gemini): 1.5.9
   gemini-4-argon-high -> no answer: error: Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 151h30m21s. AGY_ERROR: {"short_error":"RESOURCE_EXHAUSTED (code 429): Individual quota reached. Ple
   Lead PM gemini-3.8-flash-high in plan mode -> answered
   DEVIATION: the pre-registered Lead PM gemini-4-argon-high did not answer, so new mixed runs use gemini-3.8-flash-high.
-- Grok: grok 1.0.60 (01a8e1c591c0) [stable]
   keeping grok-4.7 from the batch's first run
   grok-4.7 with tools off -> answered
   ✔ lead_pm (antigravity, model gemini-3.8-flash-high): OK, on your Google login (Antigravity takes no API key)
   ✔ chief_engineer (claude-code, model opus): OK, on your Claude login (run `claude` once to sign in)
   ✔ chief_architect (grok-cli, model grok-4.7): OK, on your Grok login
   ✔ Every seat answers. Next: council backlog add "<task>" then council open <slug> --item 001
-- Gemini judge gemini-4-argon-high did not answer (error: Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 151h29m37s. AGY_ERROR: {"short_error":"RESOURCE_EXHAUSTED (code 429): Individual quota reached. Ple), so it is skipped for this session; runs are scored by the Claude judge only.

Seats:
  mixed  = Lead PM gemini-3.8-flash-high (Antigravity), Chief Engineer opus (Claude Code), Chief Architect grok-4.7 (Grok, tools off)
  single = one Claude Code agent on opus, plan mode, same review instructions
Judges: claude (Claude opus is the pre-registered one)
```
