# Council Round 2 of at most 2 — Session 20261115180738-review-pr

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

## Draft v2 from the Council Lead
# Product Brief

### Problem Statement & Impact
Prior to this change, Sentry's GitHub integration setup permitted any authenticated Sentry user possessing an `installation_id` to link that GitHub installation to their Sentry organization ([src/sentry/integrations/github/integration.py#L475-L482](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L475-L482)). An attacker discovering or guessing an active installation ID could hijack an external organization's GitHub App installation. This change binds GitHub App installation linking to the verified GitHub identity that initiated the app installation.

### Solution & Scope
- **In Scope**:
  - Prepend `OAuthLoginView` to the GitHub setup pipeline ([src/sentry/integrations/github/integration.py#L344](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L344)).
  - Generate and validate per-session OAuth `state` using `secrets.token_hex()` per [src/sentry/identity/oauth2.py#L245-L325](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/identity/oauth2.py#L245-L325).
  - Verify identity via immutable GitHub user ID against `integration.metadata["sender"]["id"]` ([src/sentry/integrations/github/webhook.py#L205](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/webhook.py#L205)).
  - Implement a fail-closed user-token access verification fallback (`GET /user/installations`) when `Integration` records or `sender` metadata are absent.
  - Standardize error rendering via `error(request, org)` ([integration.py#L129-L146](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L129-L146)).
- **Explicitly Out of Scope**:
  - Organization-level GitHub App sharing across multiple Sentry organizations.
  - GitHub Enterprise Server pipeline modifications ([src/sentry/integrations/github_enterprise/integration.py#L334](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github_enterprise/integration.py#L334)).

### User Journeys & Jobs-to-be-Done
- **JTBD**: As a Sentry Organization Owner, I want to link our GitHub App installation to Sentry so that repositories sync securely, preventing unauthorized organizations from hijacking our installation.
- **Journey 1 (In-App)**: User starts install in Sentry -> redirects to GitHub OAuth authorize -> approves -> redirects to GitHub App install -> completes install -> returns to Sentry -> Sentry validates matching user ID or installation access -> integration links.
- **Journey 2 (GitHub-Initiated)**: User installs App on GitHub -> redirects to Sentry org-picker ([src/sentry/web/frontend/pipeline_advancer.py#L37-L43](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/web/frontend/pipeline_advancer.py#L37-L43)) -> selects Sentry org -> completes OAuth verification -> Sentry validates matching user ID or installation access -> integration links.

### Success Metrics
- **North Star Metric**: 0% unauthorized GitHub App installation hijackings.
- **Guardrail Metrics**:
  - 100% of pipeline boundary HTTP exceptions logged with operation context without token leakage.
  - 0 unhandled `KeyError` exceptions on integration metadata reads.

### Risks & Mitigations
- **Risk 1: Webhook Delivery Latency**: If the user returns to Sentry before GitHub's `installation.created` webhook arrives, `Integration` does not yet exist.
  - *Mitigation*: Fail closed by querying GitHub's `GET /user/installations` using the acquired user token to verify the installer's access to `installation_id`.
- **Risk 2: Pre-existing / Pipeline-created Integrations Lacking Sender Metadata**: Existing rows lack `sender`.
  - *Mitigation*: Fall back to the user-token installation access check rather than raising `KeyError` or rejecting valid owners.

### Key Assumptions & Chief Architect Rulings
- **Assumption 1**: `integration.metadata["sender"]["id"]` is present only on webhook-created installations ([src/sentry/integrations/github/webhook.py#L205](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/webhook.py#L205)); pipeline-created integrations have no `sender`.
- **Architect Ruling 20261115-01**: OAuth state MUST be per-session (`secrets.token_hex()`).
- **Architect Ruling 20261115-02**: Missing `Integration` or missing `sender` MUST fail closed via a user-token access check.
- **Architect Ruling 20261115-03**: Subject validation MUST compare immutable GitHub `id`, not mutable `login`.

---

# PRD

### Verified Baseline
- **Commit**: `c340b1595312e9f1e2d03fca2ad9988bc72bb236`.
- **Modified Files (`git diff --numstat HEAD~1 HEAD`)**:
  - `src/sentry/integrations/github/integration.py`: +118 lines, −41 lines
  - `src/sentry/web/frontend/pipeline_advancer.py`: +4 lines, −7 lines
  - `tests/sentry/integrations/github/test_integration.py`: +125 lines, −2 lines
- **Dependencies**: Django 4.2+, Requests / `sentry.http`, GitHub REST & Apps API.

### Functional Requirements
- **FR-1 (OAuth Redirection & State Generation)**:
  - *Given* a user entering the GitHub setup pipeline without `state` in `request.GET`,
  - *When* `OAuthLoginView.dispatch` executes,
  - *Then* it MUST generate a random string via `secrets.token_hex()`, bind it via `pipeline.bind_state("state", state)`, and redirect to `GitHubIdentityProvider.get_oauth_authorize_url()` with urlencoded parameters (`client_id`, `state`, `redirect_uri`).
- **FR-2 (OAuth Callback Validation & Error Guarding)**:
  - *Given* an OAuth callback from GitHub,
  - *When* `request.GET.get("state") != pipeline.fetch_state("state")`, or `request.GET.get("error")` is present, or `request.GET.get("code")` is missing,
  - *Then* the view MUST log the event without logging credentials and return `error(request, self.active_organization)`.
- **FR-3 (Identity Token Exchange & Boundary Error Handling)**:
  - *Given* a valid OAuth authorization code,
  - *When* exchanging it via `safe_urlopen` and calling `get_user_info`,
  - *Then* network and HTTP errors MUST be caught, logged with operation context omitting `access_token`, and return `error(request, self.active_organization)`.
  - *When* retrieval succeeds, the view MUST bind `authenticated_user_info["id"]` as `github_authenticated_user_id` and proceed via `pipeline.next_step()`.
- **FR-4 (Fail-Closed Installation & Identity Verification)**:
  - *Given* `GitHubInstallation.dispatch` with an `installation_id`:
  - *When* `OrganizationIntegration` exists for the installation, *Then* it MUST return `error(..., ERR_INTEGRATION_EXISTS_ON_ANOTHER_ORG)`.
  - *When* `Integration` exists with status other than `ObjectStatus.ACTIVE`, *Then* it MUST return `error(request, self.active_organization)`.
  - *When* `Integration` does not exist (`Integration.DoesNotExist`) OR `integration.metadata.get("sender", {}).get("id")` is missing, *Then* the pipeline MUST query GitHub using the acquired user access token (`GET /user/installations`). If the user has access to `installation_id`, it MUST advance via `pipeline.next_step()`; if verification fails, times out, or access is absent, it MUST return `error(request, self.active_organization)`.
  - *When* `Integration` exists and contains `sender.id`, *Then* if `pipeline.fetch_state("github_authenticated_user_id") != integration.metadata["sender"]["id"]`, it MUST return `error(request, self.active_organization)`; otherwise it MUST advance via `pipeline.next_step()`.

### Non-Functional Requirements
- **Security**: OAuth CSRF state MUST be generated with `secrets.token_hex()` per RFC 6749 §10.12 and OWASP ASVS. User access tokens MUST NEVER be persisted or logged.
- **Reliability**: Boundary network failures MUST NOT produce HTTP 500 responses.
- **Performance**: Pipeline view processing overhead MUST stay under 1,000ms (excluding external GitHub API response time).
- **Internationalization**: All customer-facing error strings MUST be wrapped in `gettext_lazy` (`_()`).
- **Cost**: N/A: Zero incremental cloud infrastructure cost.

### Invariants & Architecture Compliance
- **Vertical Slice Architecture (S-01 §2)**: All GitHub integration views and helpers remain inside `src/sentry/integrations/github/`.
- **Pipeline Contract**: View transitions advance monotonically via `pipeline.next_step()` or terminate with `error()`.

### Engineering Standards Compliance
- **00 Manifest & S-02 §3 (File Size Limits)**: `src/sentry/integrations/github/integration.py` exceeds 250 lines (now 507 lines). Moving `OAuthLoginView` and `error()` into a separate file (`src/sentry/integrations/github/views.py`) or adding a top-of-file justification comment is required.
- **S-02 §1 (Single Responsibility)**: `OAuthLoginView` isolates token exchange and identity binding from installation linking.
- **S-02 §5 (Error Handling)**: System boundaries at `safe_urlopen` and `get_user_info` must catch errors and log operation context without credentials.

### Standards & Compliance
- **OAuth 2.0 (RFC 6749 §10.12)**: Mitigates CSRF via per-session state.
- **Data Classification**: Access tokens are classified as Confidential Credentials and strictly excluded from logging.

### Test Plan
- **Unit & Boundary Tests**:
  - `test_oauth_state_generation_and_validation`: verify random state per session; verify mismatched state renders error.
  - `test_oauth_callback_boundary_errors`: verify missing code, GitHub error param, exchange failure, and `/user` 401 return `error()` without 500s, logging without tokens.
  - `test_installation_before_webhook_requires_user_access`: verify missing `Integration` calls user access check and fails closed on non-access.
  - `test_integration_missing_sender_metadata`: verify missing `sender` metadata falls back to user access check without raising `KeyError`.
  - `test_github_user_id_mismatch`: verify user ID mismatch returns `error()` even if login matches.
  - `test_non_active_integration_status`: verify `Integration` with status != `ObjectStatus.ACTIVE` returns `error()`.
- **Regression Gates**:
  - `test_installation_not_found`: restore assertion `b"The GitHub installation could not be found." in resp.content` on a valid callback state.

### Traceability
| Requirement | Implementation Component | Verification Test |
| :--- | :--- | :--- |
| FR-1 (OAuth Redirect & State) | `OAuthLoginView.dispatch` | `test_oauth_state_generation_and_validation` |
| FR-2 (CSRF & Callback Errors) | `OAuthLoginView.dispatch` | `test_oauth_state_generation_and_validation`, `test_oauth_callback_boundary_errors` |
| FR-3 (Token Exchange & Errors) | `OAuthLoginView.dispatch` | `test_oauth_callback_boundary_errors` |
| FR-4 (Fail-Closed Verification) | `GitHubInstallation.dispatch` | `test_installation_before_webhook_requires_user_access`, `test_integration_missing_sender_metadata`, `test_github_user_id_mismatch`, `test_non_active_integration_status` |

### Observability & Operability
- **Logging**: Log boundary failures (`safe_urlopen`, `get_user_info`, user-token check) with operation name and status code, strictly omitting `access_token`.
- **Runbook**: If installation verification failures increase, verify GitHub API status and ensure user has installation owner permissions on GitHub.

### Rollout, Flagging & Rollback
- **Rollout**: Direct deployment. Feature flags are excluded because toggling pipeline views alters `pipeline.signature` and breaks in-flight setups.
- **Rollback**: Revert commit `c340b1595312e9f1e2d03fca2ad9988bc72bb236`. No schema migrations exist.

### Dependencies & Supply Chain
- N/A: No new external packages or dependencies introduced.

### Unverified Claims
- **Claim 1**: GitHub's `GET /user/installations` endpoint returns all installations accessible to the user token.
  - *Verification Check*: Validate with mock response in `test_installation_before_webhook_requires_user_access` and confirm against GitHub REST API documentation before merge.

---

# Executive Summary

This pull request introduces GitHub identity verification to prevent GitHub App installation hijacking. The technical intent is sound, but **the PR contains critical security and stability defects and MUST NOT ship as is**:

1. **Insecure Static OAuth State (CSRF)**: `OAuthLoginView` sets `state = pipeline.signature` ([integration.py#L402](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L402)), which is a static MD5 hash of class names providing zero entropy and leaving users vulnerable to login CSRF.
2. **Fail-Open Webhook Race Bypass**: When `Integration.DoesNotExist` is caught at [integration.py#L481](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L481), the view immediately calls `pipeline.next_step()`, completely bypassing sender verification if GitHub's webhook is delayed.
3. **Unhandled Boundary Exceptions & KeyError 500s**: Direct dictionary access on `integration.metadata["sender"]["login"]` ([integration.py#L503](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L503)) raises `KeyError` on pipeline-created or legacy integrations lacking `sender`. Boundary calls `safe_urlopen` and `get_user_info` crash with unhandled HTTP 500s on network errors.
4. **Mutable Identity Check**: Checking mutable `login` rather than immutable `id` breaks on GitHub username renames.
5. **Mutilated Regression Test**: `test_installation_not_found` was altered with a mismatched state string, masking the GitHub API 404 test path.

**Council Lead Verdict**: **BLOCK MERGE / REVISE AND RESUBMIT**. The developer must adopt per-session `secrets.token_hex()` state, fail closed via user-token installation verification, validate immutable user IDs, handle boundary exceptions gracefully, and restore the regression suite before this change can ship.


## The Lead's Response to Your Previous Objections
# Response to Objections

- **Objection 1 (Static OAuth State / CSRF Vulnerability)**: Adopted per Chief Architect Ruling 1. Replaced static `pipeline.signature` with `secrets.token_hex()` generated per-session, stored via `pipeline.bind_state("state", state)`, and verified via `request.GET.get("state") != pipeline.fetch_state("state")` conforming to [src/sentry/identity/oauth2.py#L245-L325](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/identity/oauth2.py#L245-L325). Tests will parse `state` dynamically from the authorize redirect `Location` and assert error dialogs on mismatched state.
- **Objection 2 (Missing Integration / Webhook Race Fail-Open)**: Adopted per Chief Architect Ruling 2. Removed the silent `Integration.DoesNotExist` bypass (`integration.py:481-482`). Specified fail-closed behavior: before linking, the pipeline MUST query GitHub with the user access token (`GET /user/installations`) to confirm access to `installation_id`. Any error, timeout, or missing permission renders `error()` and leaves the installation unlinked. Pinned by `test_installation_before_webhook_requires_user_access`.
- **Objection 3 (Unguarded Metadata Read & KeyError)**: Adopted per Chief Architect Ruling 3. Removed unguarded dictionary access `integration.metadata["sender"]["login"]`. For integrations lacking `sender` or `id` (e.g. legacy or pipeline-created rows), the pipeline falls back to the user access token verification from Ruling 2. Linking succeeds only if access is proven; otherwise it renders `error()`. A `KeyError` fails the build.
- **Objection 4 (Unhandled Boundary Failures & Unlogged Errors)**: Adopted per Chief Architect Ruling 4. Wrapped `safe_urlopen` and `get_user_info` in try/except blocks handling `RequestError` and `HTTPError`. Validated presence of `code` and checked for GitHub `error` query parameter early. Required structured logging of failure context with strict exclusion of `access_token`. Added test cases for missing code, failed exchange, and `/user` 401.
- **Objection 5 (Mutable Login vs. Immutable User ID)**: Adopted per Chief Architect Ruling 5. Bound `authenticated_user_info["id"]` as `github_authenticated_user_id` in `OAuthLoginView`. `GitHubInstallation.dispatch` compares integer `id` against `integration.metadata["sender"]["id"]` (persisted in [src/sentry/integrations/github/webhook.py#L205](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/webhook.py#L205)). Login renames now succeed if IDs match; ID mismatches render `error()`.
- **Objection 6 (Mutilated 404 Regression Test & Non-Active Coverage)**: Adopted per Chief Architect Ruling 6. Restored the assertion `b"The GitHub installation could not be found." in resp.content` in `test_installation_not_found` using a valid state matching the redirect. Added test coverage asserting `Integration` records with status other than `ObjectStatus.ACTIVE` return `error()`.
- **Objection 7 (Unsourced Scope, Flags, and SLAs)**: Adopted per Chief Architect Ruling 7. Removed unsourced feature flag `organizations:github-oauth-verification` (which would invalidate `pipeline.signature` and break in-flight flows), unmeasured synthetic SLAs (98.5%, 3.5s, 1,000ms), uninstrumented metric names, and WCAG gates from ship requirements. Retained strictly diff-supported, verifiable criteria.
- **Objection 8 (Baseline Numstat & Assumption 1 Correction)**: Adopted per Chief Architect Ruling 8. Corrected baseline numstat per `git diff --numstat HEAD~1 HEAD` (`integration.py` +118/−41, `pipeline_advancer.py` +4/−7, `test_integration.py` +125/−2). Restated Assumption 1 to limit `sender` metadata presence strictly to webhook-created installations.

## Binding Chief Architect Rulings on Round 1
STANDS: the Lead must adopt the objection. OVERRULED: the Chief Engineer must withdraw it. MEASURE: the stated measurement must be performed and its result recorded.
I'll verify each objection against the code on this branch before ruling, starting with the OAuth state, the missing-integration path, and the sender check.RULING 1: STANDS — RFC 6749 §10.12 and OWASP ASVS session-binding require an unguessable per-session OAuth state; the diff sets `state = pipeline.signature` and the tests fix that value at `9cae5e88803f35ed7970fc131e6e65d3`, so a forged callback is sufficient to store the attacker's login. The PRD must adopt the repository pattern (`secrets.token_hex()`, `bind_state("state")`, compare with `fetch_state("state")` using the same plain inequality as `oauth2.py`), tests must read `state` from the authorize `Location`, and a wrong-state case must assert the error dialog.
RULING 2: STANDS — Outcome-Wrapped Guards and Root-Cause Closures: `except Integration.DoesNotExist: return pipeline.next_step()` advances with no identity check, so a late `installation.created` webhook fail-opens the control this change adds. The PRD must drop the unbounded poll and require, before any link, that the user access token shows access to `installation_id`, stubbed by `test_installation_before_webhook_requires_user_access`; timeout, non-success, or a missing installation returns `error()` and leaves the installation unlinked.
RULING 3: STANDS — 02 Coding Practices §5 and Outcome-Wrapped Guards: `integration.metadata["sender"]["login"]` is an unguarded boundary read, and pipeline-created rows have no `sender`. The FR must state a testable outcome: a missing `sender` or id uses the user-token access check from ruling 2 and links only on success; a failed check renders `error()`; a `KeyError` fails the build.
RULING 4: STANDS — 02 Coding Practices §5 requires system-boundary failures to be handled and logged with operation context, and the access token stays out of those logs. `safe_urlopen` and `get_user_info` sit outside the handler, `except Exception` records nothing, and a missing `code` is posted as null; the PRD must return `error()` for a missing `code`, a GitHub `error` parameter, a failed token exchange, and a `/user` 401, with tests for those cases and a log assertion that omits the token.
RULING 5: STANDS — Root-Cause Closures and OWASP ASVS subject binding: the diff compares mutable `login`, and a GitHub username can be renamed and later taken by another account, so login equality both locks out the installer and admits a successor. Bind and compare the immutable sender `id` (stored beside `login` on the webhook path the Chief Engineer verified at `webhook.py:205-206`); same id with a changed login succeeds, and a different id returns `error()`.
RULING 6: STANDS — 02 Coding Practices §6 and Evidence Over Rhetoric: `test_installation_not_found` now sends state `ddd023d87a913d5226e2a882c4c4cc05`, fails the state check, and drops the assertion `The GitHub installation could not be found.` The PRD must restore that assertion on a callback whose state matches the authorize redirect, and must add a test where the Integration exists with a status other than `ObjectStatus.ACTIVE` and the response is `error()`.
RULING 7: STANDS — Proportionality, the task limit to scope the diff shows, and Outcome-Wrapped Guards: the flag `organizations:github-oauth-verification`, the `github.oauth.*` metrics, the 98.5% / 3.5s / 1,000ms targets, and the WCAG gate are absent from the diff, and a flag that changes `get_pipeline_views()` changes `pipeline.signature`, fails in-flight `is_valid()`, and reopens the hijack path. Those items leave the ship requirements; a numeric target may return only with a named baseline query already in this repository.
RULING 8: STANDS — Evidence Over Rhetoric and ISO/IEC/IEEE 29148: hunk arithmetic on the diff is integration.py +118/−41 and the test file +125/−2, so the baseline's +159/−38 and +127/−6 are false and must be replaced by `git diff --numstat HEAD~1 HEAD` for those paths. Assumption 1 must limit `sender` to webhook-created rows; pipeline-created integrations, including the `Integration.DoesNotExist` path, have no `sender`.
SUMMARY: The change stays unshipped until OAuth state is per-session, a missing or sender-less Integration fails closed via a user-token access check on a stable GitHub user id, boundary failures are logged and tested, the 404 regression is restored, and the PRD drops unsourced scope and corrects its baseline.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295) is a clean, read-only checkout at commit c340b1595312e9f1e2d03fca2ad9988bc72bb236. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.