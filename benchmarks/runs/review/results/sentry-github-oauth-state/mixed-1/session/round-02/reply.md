VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 4

Status: I checked the v2 draft against the checkout and finished the reply below. Draft v2 takes on Rulings 1–6 and 8. I confirmed these points myself:
- `oauth2.py:245,252,325` uses `secrets.token_hex()`, `bind_state("state")` and `fetch_state("state")`.
- `webhook.py:202-208` stores `sender.id` and `sender.login`.
- `integration.py:376-377` copies `sender` only when the state carries it.
- `pipeline/base.py:132-133` builds the signature as an MD5 of view class paths.
- `git diff --numstat HEAD~1 HEAD` gives 118/41, 4/7 and 125/2.
- `integration.py` has 507 lines (`wc -l`).

Four problems still change what gets built or how it is tested.

1. **The Security requirement and FR-4 contradict each other on storing the user token.** The NFR says "User access tokens MUST NEVER be persisted or logged." But FR-4 needs that token inside `GitHubInstallation.dispatch` to call `GET /user/installations`. That runs on a later HTTP request than `OAuthLoginView`. In Journey 1 the `installation_id` doesn't exist until after OAuth finishes, so the check can't move into the OAuth step. The only state shared across those requests is the pipeline store. That store is `PipelineSessionStore(RedisSessionStore)` (`src/sentry/pipeline/store.py:4`) with `EXPIRATION_TTL = 10 * 60` (`src/sentry/utils/session_store.py:8`), so the token has to sit in Redis. The repository already does this: GitHub Enterprise reads `state["identity"]["data"]["access_token"]` from pipeline state (`src/sentry/integrations/github_enterprise/integration.py:393-394`) and uses it for `/user/installations` (`:374-388`). As written, the PRD can't be built.
   - *Change:* reword the NFR. The token MAY be bound to pipeline state (Redis, 600 s TTL). It MUST NOT be logged, MUST NOT be written to `Integration`, `OrganizationIntegration` or `Identity` metadata, and SHOULD be cleared from state once the check runs.
   - *Test:* assert the final `Integration.metadata` holds no `access_token`.

2. **Items Ruling 7 removed are still in the draft.** The Lead's response says the "1,000ms" target was removed, but the NFR list still has "Pipeline view processing overhead MUST stay under 1,000ms", with no measurement and no baseline query. Two success metrics also have no way to be measured from this repository:
   - "0% unauthorized GitHub App installation hijackings"
   - "100% of pipeline boundary HTTP exceptions logged"

   Ruling 7 lets a numeric target back in only with a named baseline query already in the repo.
   - *Change:* delete the Performance NFR. Restate the metrics as test-backed gates: "every FR-2/FR-3/FR-4 failure case renders `error()` with no 500 and logs no token, pinned by the Test Plan tests".

3. **"Claim 1" (`GET /user/installations` returns every installation) is unverified, and the only precedent in the repo reads just one page.** The GHE precedent (`github_enterprise/integration.py:374-388`) reads `["installations"]` from one response and ignores pagination. I can't confirm from this repo that page one always contains the target installation. If it doesn't, a valid installer who can see many installations gets wrongly blocked. The check still fails closed, but it rejects people who should get through.
   - *Change:* FR-4 must say how pagination is handled — follow `Link` `rel="next"` up to a stated page cap, or use `per_page=100` with a cap — and fail closed when the cap is hit.
   - *Test:* `test_installation_before_webhook_requires_user_access` adds a case where the target ID is only on page 2.

4. **The Test Plan doesn't list the existing tests that the new fail-closed path breaks.** Every existing test that reaches the `Integration.DoesNotExist` branch will now make an extra `/user/installations` call. With no stub for it, the call fails closed and the test fails. The affected tests are:
   - the basic flow test, which asserts `responses.calls[2]` — its call index shifts
   - the reinstall / "installed on another org" tests
   - the customer-domains test
   - `test_installation_not_found`

   The restored "The GitHub installation could not be found." assertion only appears if that test's access-check stub *contains* the installation ID. Otherwise the check returns `error()` before `build_integration` reaches the 404 at `integration.py:351-356`.
   - *Change:* the Test Plan lists those tests and requires each to stub `GET https://api.github.com/user/installations` with the installation ID present. The `responses.calls[...]` index assertion should find the call by URL instead of by position.

**Notes (not objections):**
- The S-02 §3 file-size choice (split out into `views.py` or add a justification comment) is left open in the draft. Either option is fine.
- In the Problem Statement, the "prior to this change" citation points at line numbers after the change. That's cosmetic.

**Not checked:**
- I did not run the test suite, linters or typecheck. Sentry tests need Postgres and Redis, which I didn't start in this read-only checkout.
- I did not check GitHub's live API pagination behaviour.
- I did not read the other test files under `tests/sentry/integrations/github/` beyond grep, and did not read `tests/sentry/web/frontend/` pipeline advancer tests.
- I did not check frontend callers of `github-integration-failed.html`.