VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 9

1. **Users who never reach the sender check are not verified at all, so the protection is fail-open.** At `src/sentry/integrations/github/integration.py:481-482`, if `Integration.DoesNotExist` is raised, the code calls `pipeline.next_step()` without any identity check. `build_integration` (`integration.py:351-356`) then fetches `/app/installations/{id}` with the app's JWT, and that call succeeds for any `installation_id` the app owns.
   - **Attack:** someone who holds a leaked or guessed `installation_id` and finishes setup before GitHub's `installation` webhook is processed (`webhook.py:201-210`) can claim the installation. The same applies if that webhook is never delivered.
   - **Unverified assumption:** the protection depends on GitHub delivering the webhook before the user returns. Nothing in this repository guarantees that order. The draft lists this only as UC-1, and FR-4 leaves the branch unspecified.
   - **Required:** FR-4 must say what happens on this branch, and a test must pin it. The options are (a) fail closed, or (b) check that the installation appears in `GET /user/installations` using the user's OAuth token. This repository already does (b) for Enterprise at `github_enterprise/integration.py:375`. See the question below.

2. **The OAuth `state` provides no CSRF protection.** `integration.py:402,412` uses `pipeline.signature` as the state. I recomputed `md5("…OAuthLoginView" + "…GitHubInstallation")` locally and got `9cae5e88803f35ed7970fc131e6e65d3`. That is a constant anyone can compute from the public source, and the tests hard-code it (`test_integration.py:235,242,338,445,707,737`).
   - The existing pattern in this repository is a random `secrets.token_hex()` value bound with `bind_state("state")` and compared with `fetch_state("state")` (`src/sentry/identity/oauth2.py:245-252,325`).
   - **Required:** FR-2/FR-3 must specify a random, bound state. The tests must read the state from the redirect `Location` instead of hard-coding it.

3. **Reinstalling after removing an org's integration crashes with `KeyError`.** Integrations built through the in-Sentry pipeline get `metadata["sender"]` only `if state.get("sender")` (`integration.py:376-377`), and the OAuth step never binds `sender`. So when an Integration still exists but its `OrganizationIntegration` has been deleted, `integration.metadata["sender"]["login"]` at `integration.py:503` raises a `KeyError`, which surfaces as a 500. The only test of this area deletes the whole `Integration` first (`test_integration.py:360-366`), so it never reaches this path.
   - **Required:** look the value up safely and fail closed with `error()`. Add a test for "Integration exists, no OrganizationIntegration, no sender".

4. **Failures from GitHub during the OAuth step surface as 500s.** Two calls are outside any `try`:
   - `safe_urlopen` at `integration.py:423`; only the read and parse are wrapped, at `:425-429`.
   - `get_user_info` at `:434`, which calls `resp.raise_for_status()` (`identity/github/provider.py:16`).

   **Required:** catch these at the boundary and return `error()` (02 Coding Practices §5). Add tests with `responses` returning a 5xx or a connection error for the token and `/user` calls.

5. **The legitimate external-install success path has no test.** No test covers "existing unclaimed Integration, `sender.login` matches the OAuth user → success". `test_github_user_mismatch` (`test_integration.py:399-455`) covers only the rejection. That leaves the main legitimate flow (direct install from GitHub, then claiming it in Sentry) unpinned. **Required:** add that test and trace it to FR-4.

6. **`test_installation_not_found` no longer tests what its name says, and the draft gets one fact about it wrong.** The test (`test_integration.py:379-396`) now reaches the state-mismatch branch, because `setUp` initializes the pipeline (`src/sentry/testutils/cases.py:1178-1193`). The 404 branch at `integration.py:354-356` is no longer covered. I agree with the draft's proposed fix.
   - **Correction:** the draft calls `ddd023d87a913d5226e2a882c4c4cc05` the "old pipeline MD5 signature". That is false. I computed the old single-view signature as `7ce269931fc4fc4298bcea1351535875`; `ddd023…` matches neither signature. The PRD must not state an origin for it.

7. **The lookups are not filtered by provider.** `Integration.objects.get(external_id=installation_id)` at `integration.py:478,494` does not filter by `provider`. If a different provider has an integration with the same `external_id`, this code could either block the install or check against the wrong record.
   - This lookup existed before the change, but the diff moves it into the security decision.
   - **Required:** filter with `provider=GitHubIntegrationProvider.key`, as the draft proposes, and add a test.

8. **The check compares `login`, which GitHub lets users rename.** At `integration.py:500-504` the code compares `login`. Both sides already have the stable numeric id: the webhook stores `sender.id` (`webhook.py:205`), and `/user` returns `id`. After an installer renames their account, someone who registers the old login would match. **Required:** FR-4 should compare `sender.id` with the `id` from `/user`.

9. **Several non-functional requirements and metrics in the draft cannot be tested or built as written.**
   - "p95 ≤ 3,000 ms" has no measurement source. Nothing in the diff records the latency of this step, and the draft itself cites a 30 s timeout.
   - "0 unauthorized bindings" has no detector.
   - The alert on "github-integration-failed.html responses" cannot be built: `error()` (`integration.py:129-146`) emits no log line or metric. The causes (state mismatch, token failure, user mismatch, inactive integration) all produce the same response.
   - "WCAG 2.2 AA" was not verified.
   - FR-5 traces to a `PipelineAdvancerView` test that does not exist. I searched `tests/` and `src/` for `setup_action` and found only `pipeline_advancer.py:42`.
   - **Required:** either add a logger or metric in `error()` with a reason code, plus a test for the advancer redirect, or remove these items from the PRD.

QUESTION FOR ARCHITECT: When `GitHubInstallation` finds no `Integration` row for the `installation_id` (`integration.py:481`), should setup (a) fail closed, (b) verify ownership through `GET /user/installations` with the user's OAuth token (mirroring `github_enterprise/integration.py:375`), or (c) stay fail-open as written?

Notes (not objections):
- The draft's subdomain finding is correct. `OAuthLoginView` never calls `bind_state("subdomain")`, unlike `identity/oauth2.py:254`. Fixing this is cheap and should be folded in with objection 2.
- `redirect_uri` and `state` are put into the authorize URL without URL-encoding (`integration.py:408`).
- `responses.calls[2]` at `test_integration.py:257` depends on call order and will break easily.
- `integration.py` is 507 lines and the test file is 1,112. Neither has the justification comment that 02 Coding Practices §3 asks for. Neither size is new to this diff.

Not checked:
- I did not run the test suite, linters or typecheck. The Sentry test harness needs Postgres and Redis, which I did not set up, so no pass/fail claim about the tests is made.
- I did not read the `fixtures.github.INSTALLATION_EVENT_EXAMPLE` payload, or how the webhook HMAC is set up in tests.
- I did not check GitHub's actual OAuth response format (UC-2), or the frontend that consumes `postMessage`.
- I did not check whether removing an org's GitHub integration in Sentry leaves the `Integration` row `ACTIVE`. Objection 3's "reinstall" scenario depends on that; the KeyError itself is established by inspecting the code.
- I did not check Enterprise or other callers of `PipelineAdvancerView` beyond the `provider_id == "github"` branch.