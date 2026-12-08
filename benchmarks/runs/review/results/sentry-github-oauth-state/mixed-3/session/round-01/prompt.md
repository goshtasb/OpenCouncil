# Council Round 1 of at most 2 — Session 20261115200632-review-pr

## Task (from the Operator)
Review this change before it ships.
Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
Chief Architect: rule on whether it should ship as is.
Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.

Your checkout is this branch with the change applied; it is the diff from main.
Files changed (3): src/sentry/integrations/github/integration.py, src/sentry/web/frontend/pipeline_advancer.py, tests/sentry/integrations/github/test_integration.py

```diff
diff --git a/src/sentry/integrations/github/integration.py b/src/sentry/integrations/github/integration.py
index 2e157a08..fa535e4b 100644
--- a/src/sentry/integrations/github/integration.py
+++ b/src/sentry/integrations/github/integration.py
@@ -4,8 +4,10 @@ import logging
 import re
 from collections.abc import Collection, Mapping, Sequence
 from typing import Any
+from urllib.parse import parse_qsl
 
 from django.http import HttpResponse
+from django.urls import reverse
 from django.utils.text import slugify
 from django.utils.translation import gettext_lazy as _
 from rest_framework.request import Request
@@ -13,6 +15,8 @@ from rest_framework.request import Request
 from sentry import features, options
 from sentry.api.utils import generate_organization_url
 from sentry.constants import ObjectStatus
+from sentry.http import safe_urlopen, safe_urlread
+from sentry.identity.github import GitHubIdentityProvider, get_user_info
 from sentry.integrations import (
     FeatureDescription,
     IntegrationFeatures,
@@ -35,6 +39,7 @@ from sentry.tasks.integrations import migrate_repo
 from sentry.tasks.integrations.github.constants import RATE_LIMITED_MESSAGE
 from sentry.tasks.integrations.link_all_repos import link_all_repos
 from sentry.utils import metrics
+from sentry.utils.http import absolute_uri
 from sentry.web.helpers import render_to_response
 
 from .client import GitHubAppsClient, GitHubClientMixin
@@ -108,6 +113,9 @@ API_ERRORS = {
 ERR_INTEGRATION_EXISTS_ON_ANOTHER_ORG = _(
     "It seems that your GitHub account has been installed on another Sentry organization. Please uninstall and try again."
 )
+ERR_INTEGRATION_INVALID_INSTALLATION_REQUEST = _(
+    "We could not verify the authenticity of the installation request. We recommend restarting the installation process."
+)
 ERR_INTEGRATION_PENDING_DELETION = _(
     "It seems that your Sentry organization has an installation pending deletion. Please wait ~15min for the uninstall to complete and try again."
 )
@@ -118,6 +126,32 @@ def build_repository_query(metadata: Mapping[str, Any], name: str, query: str) -
     return f"{account_type}:{name} {query}".encode()
 
 
+def error(
+    request,
+    org,
+    error_short="Invalid installation request.",
+    error_long=ERR_INTEGRATION_INVALID_INSTALLATION_REQUEST,
+):
+    return render_to_response(
+        "sentry/integrations/github-integration-failed.html",
+        context={
+            "error": error_long,
+            "payload": {
+                "success": False,
+                "data": {"error": _(error_short)},
+            },
+            "document_origin": get_document_origin(org),
+        },
+        request=request,
+    )
+
+
+def get_document_origin(org) -> str:
+    if org and features.has("organizations:customer-domains", org.organization):
+        return f'"{generate_organization_url(org.organization.slug)}"'
+    return "document.origin"
+
+
 # Github App docs and list of available endpoints
 # https://docs.github.com/en/rest/apps/installations
 # https://docs.github.com/en/rest/overview/endpoints-available-for-github-apps
@@ -307,7 +341,7 @@ class GitHubIntegrationProvider(IntegrationProvider):
         )
 
     def get_pipeline_views(self) -> Sequence[PipelineView]:
-        return [GitHubInstallation()]
+        return [OAuthLoginView(), GitHubInstallation()]
 
     def get_installation_info(self, installation_id: str) -> Mapping[str, Any]:
         client = self.get_client()
@@ -352,15 +386,72 @@ class GitHubIntegrationProvider(IntegrationProvider):
         )
 
 
+class OAuthLoginView(PipelineView):
+    def dispatch(self, request: Request, pipeline) -> HttpResponse:
+        self.determine_active_organization(request)
+
+        ghip = GitHubIdentityProvider()
+        github_client_id = ghip.get_oauth_client_id()
+        github_client_secret = ghip.get_oauth_client_secret()
+
+        installation_id = request.GET.get("installation_id")
+        if installation_id:
+            pipeline.bind_state("installation_id", installation_id)
+
+        if not request.GET.get("state"):
+            state = pipeline.signature
+
+            redirect_uri = absolute_uri(
+                reverse("sentry-extension-setup", kwargs={"provider_id": "github"})
+            )
+            return self.redirect(
+                f"{ghip.get_oauth_authorize_url()}?client_id={github_client_id}&state={state}&redirect_uri={redirect_uri}"
+            )
+
+        # At this point, we are past the GitHub "authorize" step
+        if request.GET.get("state") != pipeline.signature:
+            return error(request, self.active_organization)
+
+        # similar to OAuth2CallbackView.get_token_params
+        data = {
+            "code": request.GET.get("code"),
+            "client_id": github_client_id,
+            "client_secret": github_client_secret,
+        }
+
+        # similar to OAuth2CallbackView.exchange_token
+        req = safe_urlopen(url=ghip.get_oauth_access_token_url(), data=data)
+
+        try:
+            body = safe_urlread(req).decode("utf-8")
+            payload = dict(parse_qsl(body))
+        except Exception:
+            payload = {}
+
+        if "access_token" not in payload:
+            return error(request, self.active_organization)
+
+        authenticated_user_info = get_user_info(payload["access_token"])
+        if "login" not in authenticated_user_info:
+            return error(request, self.active_organization)
+
+        pipeline.bind_state("github_authenticated_user", authenticated_user_info["login"])
+        return pipeline.next_step()
+
+
 class GitHubInstallation(PipelineView):
     def get_app_url(self) -> str:
         name = options.get("github-app.name")
         return f"https://github.com/apps/{slugify(name)}"
 
     def dispatch(self, request: Request, pipeline: Pipeline) -> HttpResponse:
-        if "installation_id" not in request.GET:
+        installation_id = request.GET.get(
+            "installation_id", pipeline.fetch_state("installation_id")
+        )
+        if installation_id is None:
             return self.redirect(self.get_app_url())
 
+        pipeline.bind_state("installation_id", installation_id)
         self.determine_active_organization(request)
 
         integration_pending_deletion_exists = False
@@ -374,57 +465,43 @@ class GitHubInstallation(PipelineView):
             ).exists()
 
         if integration_pending_deletion_exists:
-            document_origin = "document.origin"
-            if self.active_organization and features.has(
-                "organizations:customer-domains", self.active_organization.organization
-            ):
-                document_origin = (
-                    f'"{generate_organization_url(self.active_organization.organization.slug)}"'
-                )
-            return render_to_response(
-                "sentry/integrations/github-integration-failed.html",
-                context={
-                    "error": ERR_INTEGRATION_PENDING_DELETION,
-                    "payload": {
-                        "success": False,
-                        "data": {"error": _("GitHub installation pending deletion.")},
-                    },
-                    "document_origin": document_origin,
-                },
-                request=request,
+            return error(
+                request,
+                self.active_organization,
+                error_short="GitHub installation pending deletion.",
+                error_long=ERR_INTEGRATION_PENDING_DELETION,
             )
 
         try:
             # We want to limit GitHub integrations to 1 organization
             installations_exist = OrganizationIntegration.objects.filter(
-                integration=Integration.objects.get(external_id=request.GET["installation_id"])
+                integration=Integration.objects.get(external_id=installation_id)
             ).exists()
 
         except Integration.DoesNotExist:
-            pipeline.bind_state("installation_id", request.GET["installation_id"])
             return pipeline.next_step()
 
         if installations_exist:
-            document_origin = "document.origin"
-            if self.active_organization and features.has(
-                "organizations:customer-domains", self.active_organization.organization
-            ):
-                document_origin = (
-                    f'"{generate_organization_url(self.active_organization.organization.slug)}"'
-                )
-            return render_to_response(
-                "sentry/integrations/github-integration-failed.html",
-                context={
-                    "error": ERR_INTEGRATION_EXISTS_ON_ANOTHER_ORG,
-                    "payload": {
-                        "success": False,
-                        "data": {"error": _("Github installed on another Sentry organization.")},
-                    },
-                    "document_origin": document_origin,
-                },
-                request=request,
+            return error(
+                request,
+                self.active_organization,
+                error_short="Github installed on another Sentry organization.",
+                error_long=ERR_INTEGRATION_EXISTS_ON_ANOTHER_ORG,
             )
 
         # OrganizationIntegration does not exist, but Integration does exist.
-        pipeline.bind_state("installation_id", request.GET["installation_id"])
+        try:
+            integration = Integration.objects.get(
+                external_id=installation_id, status=ObjectStatus.ACTIVE
+            )
+        except Integration.DoesNotExist:
+            return error(request, self.active_organization)
+
+        # Check that the authenticated GitHub user is the same as who installed the app.
+        if (
+            pipeline.fetch_state("github_authenticated_user")
+            != integration.metadata["sender"]["login"]
+        ):
+            return error(request, self.active_organization)
+
         return pipeline.next_step()
diff --git a/src/sentry/web/frontend/pipeline_advancer.py b/src/sentry/web/frontend/pipeline_advancer.py
index 63183a4d..cfe97929 100644
--- a/src/sentry/web/frontend/pipeline_advancer.py
+++ b/src/sentry/web/frontend/pipeline_advancer.py
@@ -16,12 +16,6 @@ from sentry.web.frontend.base import BaseView
 PIPELINE_CLASSES = [IntegrationPipeline, IdentityProviderPipeline]
 
 
-# GitHub apps may be installed directly from GitHub, in which case
-# they will redirect here *without* being in the pipeline. If that happens
-# redirect to the integration install org picker.
-FORWARD_INSTALL_FOR = ["github"]
-
-
 from rest_framework.request import Request
 
 
@@ -40,8 +34,11 @@ class PipelineAdvancerView(BaseView):
             if pipeline:
                 break
 
+        # GitHub apps may be installed directly from GitHub, in which case
+        # they will redirect here *without* being in the pipeline. If that happens
+        # redirect to the integration install org picker.
         if (
-            provider_id in FORWARD_INSTALL_FOR
+            provider_id == "github"
             and request.GET.get("setup_action") == "install"
             and pipeline is None
         ):
diff --git a/tests/sentry/integrations/github/test_integration.py b/tests/sentry/integrations/github/test_integration.py
index c6417da8..895219d1 100644
--- a/tests/sentry/integrations/github/test_integration.py
+++ b/tests/sentry/integrations/github/test_integration.py
@@ -12,6 +12,7 @@ import responses
 from django.urls import reverse
 
 import sentry
+from fixtures.github import INSTALLATION_EVENT_EXAMPLE
 from sentry.api.utils import generate_organization_url
 from sentry.constants import ObjectStatus
 from sentry.integrations.github import (
@@ -32,6 +33,7 @@ from sentry.shared_integrations.exceptions import ApiError
 from sentry.silo.base import SiloMode
 from sentry.testutils.cases import IntegrationTestCase
 from sentry.testutils.silo import assume_test_silo_mode, control_silo_test
+from sentry.utils import json
 from sentry.utils.cache import cache
 
 TREE_RESPONSES = {
@@ -111,6 +113,15 @@ class GitHubIntegrationTest(IntegrationTestCase):
         self.gh_org = "Test-Organization"
         pp = 1
 
+        access_token = "xxxxx-xxxxxxxxx-xxxxxxxxxx-xxxxxxxxxxxx"
+        responses.add(
+            responses.POST,
+            "https://github.com/login/oauth/access_token",
+            body=f"access_token={access_token}",
+        )
+
+        responses.add(responses.GET, self.base_url + "/user", json={"login": "octocat"})
+
         responses.add(
             responses.POST,
             self.base_url + f"/app/installations/{self.installation_id}/access_tokens",
@@ -218,6 +229,24 @@ class GitHubIntegrationTest(IntegrationTestCase):
         redirect = urlparse(resp["Location"])
         assert redirect.scheme == "https"
         assert redirect.netloc == "github.com"
+        assert redirect.path == "/login/oauth/authorize"
+        assert (
+            redirect.query
+            == "client_id=github-client-id&state=9cae5e88803f35ed7970fc131e6e65d3&redirect_uri=http://testserver/extensions/github/setup/"
+        )
+
+        resp = self.client.get(
+            "{}?{}".format(
+                self.setup_path,
+                urlencode(
+                    {"code": "12345678901234567890", "state": "9cae5e88803f35ed7970fc131e6e65d3"}
+                ),
+            )
+        )
+        assert resp.status_code == 302
+        redirect = urlparse(resp["Location"])
+        assert redirect.scheme == "https"
+        assert redirect.netloc == "github.com"
         assert redirect.path == "/apps/sentry-test-app"
 
         # App installation ID is provided
@@ -225,7 +254,7 @@ class GitHubIntegrationTest(IntegrationTestCase):
             "{}?{}".format(self.setup_path, urlencode({"installation_id": self.installation_id}))
         )
 
-        auth_header = responses.calls[0].request.headers["Authorization"]
+        auth_header = responses.calls[2].request.headers["Authorization"]
         assert auth_header == "Bearer jwt_token_1"
 
         self.assertDialogSuccess(resp)
@@ -303,8 +332,15 @@ class GitHubIntegrationTest(IntegrationTestCase):
             ),
             urlencode({"installation_id": self.installation_id}),
         )
+        self.setup_path_2 = "{}?{}".format(
+            self.setup_path,
+            urlencode(
+                {"code": "12345678901234567890", "state": "9cae5e88803f35ed7970fc131e6e65d3"}
+            ),
+        )
         with self.feature({"organizations:customer-domains": [self.organization_2.slug]}):
             resp = self.client.get(self.init_path_2)
+            resp = self.client.get(self.setup_path_2)
             self.assertTemplateUsed(resp, "sentry/integrations/github-integration-failed.html")
             assert (
                 b'{"success":false,"data":{"error":"Github installed on another Sentry organization."}}'
@@ -330,6 +366,8 @@ class GitHubIntegrationTest(IntegrationTestCase):
 
         # Try again and should be successful
         resp = self.client.get(self.init_path_2)
+        resp = self.client.get(self.setup_path_2)
+
         self.assertDialogSuccess(resp)
         integration = Integration.objects.get(external_id=self.installation_id)
         assert integration.provider == "github"
@@ -347,7 +385,73 @@ class GitHubIntegrationTest(IntegrationTestCase):
         resp = self.client.get(
             "{}?{}".format(self.setup_path, urlencode({"installation_id": self.installation_id}))
         )
-        assert b"The GitHub installation could not be found." in resp.content
+        resp = self.client.get(
+            "{}?{}".format(
+                self.setup_path,
+                urlencode(
+                    {"code": "12345678901234567890", "state": "ddd023d87a913d5226e2a882c4c4cc05"}
+                ),
+            )
+        )
+        assert b"Invalid installation request." in resp.content
+
+    @responses.activate
+    def test_github_user_mismatch(self):
+        self._stub_github()
+
+        # Emulate GitHub installation
+        init_path_1 = "{}?{}".format(
+            reverse(
+                "sentry-organization-integrations-setup",
+                kwargs={
+                    "organization_slug": self.organization.slug,
+                    "provider_id": self.provider.key,
+                },
+            ),
+            urlencode({"installation_id": self.installation_id}),
+        )
+        self.client.get(init_path_1)
+
+        webhook_event = json.loads(INSTALLATION_EVENT_EXAMPLE)
+        webhook_event["installation"]["id"] = self.installation_id
+        webhook_event["sender"]["login"] = "attacker"
+        resp = self.client.post(
+            path="/extensions/github/webhook/",
+            data=json.dumps(webhook_event),
+            content_type="application/json",
+            HTTP_X_GITHUB_EVENT="installation",
+            HTTP_X_HUB_SIGNATURE="sha1=d184e6717f8bfbcc291ebc8c0756ee446c6c9486",
+            HTTP_X_GITHUB_DELIVERY="00000000-0000-4000-8000-1234567890ab",
+        )
+        assert resp.status_code == 204
+
+        # Validate the installation user
+        user_2 = self.create_user("foo@example.com")
+        org_2 = self.create_organization(name="Rowdy Tiger", owner=user_2)
+        self.login_as(user_2)
+        init_path_2 = "{}?{}".format(
+            reverse(
+                "sentry-organization-integrations-setup",
+                kwargs={
+                    "organization_slug": org_2.slug,
+                    "provider_id": self.provider.key,
+                },
+            ),
+            urlencode({"installation_id": self.installation_id}),
+        )
+        setup_path_2 = "{}?{}".format(
+            self.setup_path,
+            urlencode(
+                {"code": "12345678901234567890", "state": "9cae5e88803f35ed7970fc131e6e65d3"}
+            ),
+        )
+        with self.feature({"organizations:customer-domains": [org_2.slug]}):
+            resp = self.client.get(init_path_2)
+            resp = self.client.get(setup_path_2)
+            self.assertTemplateUsed(resp, "sentry/integrations/github-integration-failed.html")
+            assert resp.status_code == 200
+            assert b'window.opener.postMessage({"success":false' in resp.content
+            assert b"Invalid installation request." in resp.content
 
     @responses.activate
     def test_disable_plugin_when_fully_migrated(self):
@@ -594,6 +698,17 @@ class GitHubIntegrationTest(IntegrationTestCase):
             resp = self.client.get(
                 "{}?{}".format(self.init_path, urlencode({"installation_id": self.installation_id}))
             )
+            resp = self.client.get(
+                "{}?{}".format(
+                    self.setup_path,
+                    urlencode(
+                        {
+                            "code": "12345678901234567890",
+                            "state": "9cae5e88803f35ed7970fc131e6e65d3",
+                        }
+                    ),
+                )
+            )
 
         assert resp.status_code == 200
         self.assertTemplateUsed(resp, "sentry/integrations/github-integration-failed.html")
@@ -615,6 +730,14 @@ class GitHubIntegrationTest(IntegrationTestCase):
         resp = self.client.get(
             "{}?{}".format(self.init_path, urlencode({"installation_id": self.installation_id}))
         )
+        resp = self.client.get(
+            "{}?{}".format(
+                self.setup_path,
+                urlencode(
+                    {"code": "12345678901234567890", "state": "9cae5e88803f35ed7970fc131e6e65d3"}
+                ),
+            )
+        )
         self.assertDialogSuccess(resp)
         integration = Integration.objects.get(external_id=self.installation_id)
         assert integration.provider == "github"
```

## Draft v1 from the Council Lead
# Product Brief

## Problem Statement & Impact
In Sentry's GitHub integration, an attacker knowing or guessing a victim's GitHub App `installation_id` can initiate the setup pipeline at `/settings/{org}/integrations/github/setup/?installation_id={id}` and link the victim's GitHub organization to an unauthorized Sentry organization (`src/sentry/integrations/github/integration.py#L475-L483`). This cross-tenant takeover exposes private repository metadata, commit histories, and webhook events to unauthorized actors.

## Solution & Scope
- **In Scope**: Introducing an OAuth identity step (`OAuthLoginView`) before installation linking; capturing the authenticating GitHub user's `login`; verifying that `github_authenticated_user` matches the installation creator (`integration.metadata["sender"]["login"]`); rendering a standard failure template (`github-integration-failed.html`) on mismatch.
- **Out of Scope**: GitHub Enterprise pipelines (`src/sentry/integrations/github_enterprise/`), OAuth SSO authentication, and modifying the frontend organization picker (`static/app/views/integrationOrganizationLink/`).

## User Journeys & Jobs-to-be-Done
- **JTBD**: When an organization admin connects GitHub to Sentry, Sentry must authenticate the admin's GitHub identity and ensure they are the identical user who authorized the installation on GitHub, preventing unauthorized linking.
- **Journey 1 (Sentry-Initiated)**: User clicks "Add Integration" -> Sentry redirects to GitHub OAuth authorize -> User approves -> Sentry records `github_authenticated_user` -> Sentry redirects to GitHub App installation -> GitHub redirects back with `installation_id` -> Sentry verifies identity and links organization.
- **Journey 2 (GitHub-Initiated)**: User installs App on GitHub -> GitHub redirects to `/extensions/github/setup/` -> Sentry routes to org picker -> Sentry triggers setup dialog with `installation_id` -> User authenticates GitHub OAuth -> Sentry validates sender match and completes installation.

## Success Metrics
- **North Star Metric**: 100% of linked GitHub installations verified against authenticated GitHub installer identity.
- **Guardrail Metrics**: GitHub integration setup drop-off rate increase ≤ 0.5%; p95 pipeline step latency ≤ 800ms; zero unhandled 500 exceptions during OAuth callbacks.

## Risks & Mitigations
- **Webhook Race Condition**: GitHub's asynchronous installation webhook may arrive after the browser redirect. Mitigation: Fail-closed validation or fallback synchronous API lookup.
- **OAuth CSRF**: Using static `pipeline.signature` leaves OAuth vulnerable to login CSRF. Mitigation: Use unique, per-session cryptographic state tokens (`secrets.token_hex()`).
- **Legacy Metadata Crashes**: Older `Integration` records missing `sender` metadata will crash on direct dictionary access. Mitigation: Defensive access via `.get()`.

## Key Assumptions & Chief Architect Rulings
- **Assumption 1**: GitHub's `installation` webhook reliably populates `event["sender"]["login"]` (`src/sentry/integrations/github/webhook.py#L204-L208`).
- **Architect Ruling 1**: Installations must fail-closed. Allowing pipeline completion when `Integration` is absent is a critical security vulnerability.
- **Architect Ruling 2**: OAuth state must strictly adhere to RFC 6749 §10.12 using random per-session nonces.

# PRD

## Verified Baseline
- **Repository Commit**: `c340b1595312e9f1e2d03fca2ad9988bc72bb236` (diff from `10cf8a43`).
- **Files Modified**: `src/sentry/integrations/github/integration.py` (L116-L507), `src/sentry/web/frontend/pipeline_advancer.py` (L40-L48), `tests/sentry/integrations/github/test_integration.py` (L113-L738).

## Functional Requirements
- **FR-1 (OAuth Authentication)**: `GitHubIntegrationProvider.get_pipeline_views` MUST prepend `OAuthLoginView` before `GitHubInstallation` (`src/sentry/integrations/github/integration.py#L343-L344`).
  * *Given* an installation pipeline request without OAuth code/state, *When* `OAuthLoginView.dispatch` executes, *Then* it MUST redirect to `ghip.get_oauth_authorize_url()` with client ID, redirect URI, and a unique per-session state.
  * *Given* an OAuth callback with valid `code` and matching `state`, *When* `OAuthLoginView.dispatch` exchanges the token, *Then* it MUST retrieve the user's login via `get_user_info()` and bind `github_authenticated_user` into pipeline state (`integration.py#L434-L438`).
- **FR-2 (Identity Matching)**: `GitHubInstallation.dispatch` MUST verify that `pipeline.fetch_state("github_authenticated_user")` matches `integration.metadata["sender"]["login"]` (`integration.py#L501-L505`).
  * *Given* a mismatched authenticated user and installation sender, *When* `GitHubInstallation.dispatch` runs, *Then* it MUST return `error()` rendering `github-integration-failed.html` with HTTP 200 dialog payload `{"success": false}`.
- **FR-3 (Fail-Closed Integrity Check)**: `GitHubInstallation.dispatch` MUST NOT advance the pipeline if `Integration` does not exist or lacks `sender` metadata.
  * *Defect in Diff*: At `integration.py#L481-L482`, `except Integration.DoesNotExist: return pipeline.next_step()` immediately bypasses all sender checks when the webhook has not created the record, rendering lines L493-L498 dead code. The implementation MUST catch `Integration.DoesNotExist` and return `error()`.

## Non-Functional Requirements
- **Security**: OAuth state parameter MUST be a cryptographically secure token (RFC 6749 §10.12). Using static `pipeline.signature` (`integration.py#L402`) is strictly prohibited.
- **Reliability**: Network calls (`safe_urlopen`, `get_user_info` in `integration.py#L423, L434`) MUST handle `HTTPError`, `ConnectionError`, and `Timeout`, returning `error()` instead of unhandled 500s.
- **Performance**: OAuth exchange and user fetch overhead MUST not exceed 1,000ms at p99.
- **Accessibility**: Failure dialog templates MUST comply with WCAG 2.2 AA.

## Invariants & Architecture Compliance
- Vertical Slice Architecture (`01-architecture.md`): Module boundary respected within `sentry.integrations.github`.
- Invariant Violation: Direct modification in `pipeline_advancer.py#L41` (`provider_id == "github"`) violates Open/Closed Principle (`02-coding-practices.md` §1.2).

## Engineering Standards Compliance
- `00-manifest.md` & `02-coding-practices.md` §3 (File Size): `integration.py` (507 lines) and `test_integration.py` (1,180 lines) exceed the 250-line default without required top-of-file justification comments.
- `02-coding-practices.md` §1.1 (SRP) & §2 (Imperative Shell): Re-implementing OAuth exchange in `OAuthLoginView` duplicates `sentry.identity.oauth2.OAuth2CallbackView`.
- `02-coding-practices.md` §5 (Error Handling): Swallowing bare `Exception` at `integration.py#L428` while leaving `safe_urlopen` unhandled violates boundary error handling rules.

## Standards & Compliance
- **Data Protection**: Minimizes OAuth scope (`oauth_scopes = ()`); tokens are ephemeral and not persisted to disk or database.
- **Tenant Isolation**: Strictly prevents cross-organization integration hijacking.

## Test Plan
- **Unit/Integration**:
  * `test_oauth_redirect_and_token_exchange`: Asserts redirection to GitHub authorize and token exchange.
  * `test_github_user_mismatch`: Asserts rejection when sender differs from authenticated user (`test_integration.py#L359-L426`).
  * `test_github_user_match_success`: Verifies complete installation when sender matches authenticated user with existing `Integration` in database.
  * `test_missing_integration_fail_closed`: Verifies that if `Integration` is not in database, it returns `error()` rather than bypassing verification.
  * `test_missing_sender_metadata`: Verifies graceful failure (no 500 `KeyError`) when `metadata` lacks `sender`.

## Traceability
- FR-1 → `tests/sentry/integrations/github/test_integration.py#L226-L250`
- FR-2 → `tests/sentry/integrations/github/test_integration.py#L359-L426`
- FR-3 → Currently UNTESTED (test `assert_setup_flow` at L254 only passes because line L482 bypasses verification).

## Observability & Operability
- **Metrics**: Increment `integrations.github.oauth_error` on OAuth failures and `integrations.github.sender_mismatch` on verification rejections.
- **Logging**: Log security rejection with `extra={"installation_id": installation_id, "authenticated_user": user, "sender": sender}`.

## Rollout, Flagging & Rollback
- **Rollout**: Deploy via monolithic release.
- **Rollback**: Immediate git revert if installation error rates exceed 2% over 10 minutes.

## Dependencies & Supply Chain
- N/A: No new third-party dependencies introduced.

## Unverified Claims
- **Claim 1**: *The GitHub installation webhook always runs before the pipeline completes.* Untrue. Webhooks are asynchronous; if the webhook lags, `Integration.DoesNotExist` occurs. Verified by inspection of `src/sentry/integrations/github/webhook.py#L201`.
- **Claim 2**: *`pipeline.signature` provides CSRF protection.* Untrue. `pipeline.signature` is a static MD5 hash of pipeline view class names (`src/sentry/pipeline/base.py#L133`), identical across all sessions.

# Executive Summary
PR `c340b159` addresses a critical vulnerability: cross-organization GitHub App installation hijacking. The proposed design inserts an `OAuthLoginView` into `GitHubIntegrationProvider` to capture the installing user's GitHub username and verify it against the installation creator (`sender.login`).

However, **this change MUST NOT ship as written** due to three critical defects:
1. **Security Bypass Bug**: Lines 481–482 of `src/sentry/integrations/github/integration.py` catch `Integration.DoesNotExist` and execute `return pipeline.next_step()`. If the webhook is delayed or absent, verification is completely bypassed. Lines 493–498 are dead code.
2. **Broken OAuth CSRF**: `OAuthLoginView` sets `state = pipeline.signature`, which is a static MD5 string across all users and sessions, completely defeating OAuth CSRF protection.
3. **500 Crash on Legacy Integrations**: Line 503 blindly accesses `integration.metadata["sender"]["login"]`, raising an unhandled `KeyError` on pre-existing integrations.

The PR must be blocked until the bypass is removed, per-session random OAuth state is implemented, and error handling is made defensive.


## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by lead_pm, draft v1): Does the Council rule that GitHub App installation must fail-closed when the Integration record does not yet exist in the database (e.g., when the asynchronous webhook is delayed), or must the pipeline synchronously fetch installation and sender details from the GitHub API using the App JWT?
  RULING: GitHubInstallation.dispatch MUST call pipeline.nextstep() only after this request has stored a successful synchronous authorization result that the OAuth-authenticated GitHub user can access installationid (HTTP 200 from the user-token installation lookup for that id); when Integration is missing, that lookup fails or times out, or the lookup was not run, the view MUST return error(), and except Integration.DoesNotExist: return pipeline.nextstep() is non-compliant. Compliance tests: Integration.DoesNotExist with a non-200 user-installation response renders sentry/integrations/github-integration-failed.html and does not advance; Integration.DoesNotExist with HTTP 200 on that lookup may advance with no webhook row and no metadata["sender"] read. — Outcome-Wrapped Guards require a missing or unverified authorization to fail closed before the link outcome. Root-Cause Closures require the proof to be the authenticated user's access fetched in-request, because a webhook-built sender row is only an async cache and an App-JWT installation fetch does not identify the installing user.
- R2 (asked by lead_pm, draft v1): Does the Council rule that OAuth authorization in GitHubIntegrationProvider must reuse sentry.identity.oauth2.OAuth2LoginView with a cryptographically secure, per-session state token (secrets.tokenhex()) to prevent CSRF, rather than the static pipeline.signature?
  RULING: The GitHub installation pipeline MUST run the authorize redirect and token exchange through sentry.identity.oauth2.OAuth2LoginView and OAuth2CallbackView for GitHubIdentityProvider, and the state parameter MUST be a fresh secrets.tokenhex(32) value written with pipeline.bindstate before the redirect and checked with hmac.comparedigest against the callback state before any access-token request; a mismatch MUST return error(). Where those views cannot accept an injected state, a GitHub-local PipelineView may only bind and check this nonce and MUST call the existing exchange method, and a test MUST show two setup requests emit different state values and that a callback whose state equals pipeline.signature uses the failure template and performs zero access-token POSTs. — RFC 6749 §10.12 requires an unguessable per-request CSRF nonce bound to the session. Single Source of Truth forbids the parallel parseqsl exchange added beside sentry.identity.oauth2.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.wSvvAa/h/projects/app-045110af/review-worktrees/1794773192254-43703) is a clean, read-only checkout at commit c340b1595312e9f1e2d03fca2ad9988bc72bb236. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.