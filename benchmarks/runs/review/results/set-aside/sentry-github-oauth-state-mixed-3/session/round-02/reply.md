VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

I checked Draft v2 against checkout `431c41d4`. Most of its citations hold up:
- **Pipeline views:** `get_pipeline_views` at `integration.py:343-344`.
- **Unscoped lookups:** the lookups at `:478` and `:494` take no `provider` filter.
- **Missing sender:** `build_integration` only stores a sender when one is in state, at `:376-377`.
- **Fixed `state`:** `OAuthLoginView` sends `state = pipeline.signature` at `:402` and checks the same value at `:412`.
- **Unguarded calls:** `safe_urlopen` at `:423` and `get_user_info` at `:434` are outside the `try`.
- **Webhook sender:** the webhook stores both `sender.id` and `login` (`webhook.py:205-208`).
- **In-repo pattern:** the reference control exists at `identity/oauth2.py:245-254`, with the check at `:325`.
- **Subdomain:** the setup step reads `subdomain` back at `pipeline_advancer.py:54`.
- **Enterprise precedent:** the GitHub Enterprise `/user/installations` check is at `github_enterprise/integration.py:374-389`.
- **Session TTL:** sessions last 600 s (`session_store.py:8`).
- **Signature on deploy:** a changed pipeline signature makes in-flight sessions invalid (`pipeline/base.py:133,146-152`).
- **Token not saved:** `build_integration` copies only named keys (`integration.py:359-379`), so the access token in pipeline state is not written to `Integration.metadata`.

All nine Round 1 rulings and R1 are reflected in FR-2 to FR-4. Three gaps remain that would change what gets built or how it is tested.

1. **The webhook-driven tests can pass for the wrong reason (Test Plan items 3 and 5).**
   - `test_github_user_mismatch` (`tests/sentry/integrations/github/test_integration.py:399-455`) posts the webhook with a fixed `HTTP_X_HUB_SIGNATURE="sha1=d184e6717f8bfbcc291ebc8c0756ee446c6c9486"`.
   - The webhook recomputes an HMAC over the exact request body (`webhook.py:579-586`) and returns 401 if it doesn't match (`webhook.py:642-644`). The secret defaults to `""` (`options/defaults.py:478`).
   - Ruling 8 means these tests must now change `sender.id`. That changes the body, so the fixed signature no longer matches. The webhook then returns 401 and no `Integration` row is created.
   - The claim step then goes down the `Integration.DoesNotExist` path and is rejected by the `/user/installations` check, not by the sender-id comparison the test is meant to cover. For the allow-path test (`test_github_external_install_user_match`), it fails for a reason that has nothing to do with the code under test.
   - **Required change:**
     - Compute the signature in the test with `hmac.new(secret, body, sha1)`, after `options.set("github-app.webhook-secret", ...)`, as `test_webhooks.py:37` does.
     - Assert that `Integration.objects.filter(provider="github", external_id=self.installation_id, status=ACTIVE)` exists before the claim step.
     - Assert the logged `reason`, so a deny test proves which branch fired.

2. **The ownership check in FR-4.1 only reads the first page of results.**
   - GitHub paginates `GET /user/installations`. The default page size is 30; this comes from GitHub's API docs and is not pinned anywhere in this repository.
   - The precedent the draft mirrors, `github_enterprise/integration.py:375-389`, reads only `resp.json()["installations"]` from a single request.
   - If the target installation is past the first page, a genuine owner is refused with `user_installations_mismatch`. It fails safe, but it is wrong for the real owner.
   - **Required change:**
     - Request `per_page=100` and follow `Link: rel="next"` up to a fixed page limit (a named constant). Use a bounded timeout on each request.
     - If the limit is reached without a match, return `error()`.
     - Add a `responses` test where the matching id is on page 2. Add it to the Test Plan and trace it to FR-4.

3. **The draft never says which failure gets which reason code, so the logging tests can't be written as specified.**
   - FR-3 says only `error(..., reason=...)` and assigns no code to any failure.
   - The North Star signal lists `invalid_state`, `token_exchange_failed`, `user_info_failed`, `pending_deletion` and `inactive_integration`, but no FR uses any of them.
   - FR-4.3 sends an inactive integration to `sender_mismatch`, which contradicts the `inactive_integration` code.
   - Ruling 9 requires a "stable reason code, covered by a test", which needs a defined mapping.
   - **Required change:**
     - Add a table to FR-3 and FR-4 mapping each `error()` call site to exactly one code:
       - state mismatch → `invalid_state`
       - token exchange exception or missing `access_token` → `token_exchange_failed`
       - `/user` exception or missing `id` → `user_info_failed`
       - `:467` → `pending_deletion`
       - another org already holds the installation → `installed_on_another_org`
       - not ACTIVE → `inactive_integration`
       - id mismatch or missing id → `sender_mismatch`
       - any `/user/installations` failure → `user_installations_mismatch`
     - Make `reason` a required keyword of `error()`.
     - Make each test in Test Plan items 1–6 assert its code with `caplog` or a logger mock.

Notes (not objections):
- **UC-1 is still in the draft.** The response says it was removed. Tests against `responses` mocks can't confirm GitHub's real response format. The code fails safe either way (an empty payload goes to `error()`), so this is a wording fix only.
- **Possible product question for the Lead.** FR-4.3 rejects a legitimate admin of the same GitHub org who is not the original installer. Using the `/user/installations` check as a fallback on that branch would let them through; that is the Lead's call, not a defect.

Not checked:
- I did not run pytest, mypy, flake8 or pre-commit on this checkout. I am not claiming the current diff passes or fails.
- I did not verify that `sha1=d184e6…` matches the current fixture body. The 204 assertion at `test_integration.py:428` is unconfirmed here.
- `fixtures/github.py`, and other consumers of `GitHubIntegrationProvider.get_pipeline_views()` or `pipeline.signature` outside `src/sentry/integrations/github/` and `pipeline/base.py`.
- Frontend handling of the `github-integration-failed.html` `postMessage`.
- GitHub's real OAuth and `/user/installations` behaviour, which can't be verified from this repository.