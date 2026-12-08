# Council Tie-Break — Session 20261115180738-review-pr, Round 1

## Task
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

## Current Draft
# Product Brief

### Problem Statement & Impact
Prior to this change, Sentry's GitHub integration setup permitted any authenticated Sentry user possessing a GitHub App `installation_id` to link that GitHub installation to their Sentry organization ([src/sentry/integrations/github/integration.py#L475-L482](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L475-L482)). An attacker discovering or guessing an active installation ID could hijack an external organization's GitHub App installation into an unauthorized Sentry tenant. This change aims to bind GitHub App installation linking to the specific GitHub identity that initiated the app installation.

### Solution & Scope
- **In Scope**:
  - Prepend an OAuth authorization step (`OAuthLoginView`) to the GitHub integration pipeline ([src/sentry/integrations/github/integration.py#L343-L440](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L343-L440)).
  - Capture and verify the authenticated GitHub user login against `integration.metadata["sender"]["login"]` recorded during installation webhooks ([src/sentry/integrations/github/integration.py#L500-L506](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L500-L506)).
  - Render a standardized error dialog upon authentication or verification failure ([src/sentry/integrations/github/integration.py#L129-L146](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L129-L146)).
- **Explicitly Out of Scope**:
  - Re-architecting multi-tenant or organization-wide GitHub App sharing across multiple Sentry orgs.
  - Adding GitHub Organization membership checks (e.g. allowing any GitHub org admin to complete linking).

### User Journeys & Jobs-to-be-Done
- **JTBD**: As a Sentry Organization Owner, I want to install and link our GitHub organization repositories to Sentry so that commits and alerts sync securely, without exposing our GitHub installation to hijacking by third parties.
- **Journey 1 (In-App)**: User initiates install from Sentry settings -> redirects to GitHub OAuth authorize -> completes OAuth -> redirects to GitHub App install -> completes install on GitHub -> returns to Sentry -> Sentry validates matching user -> integration activates.
- **Journey 2 (GitHub-Initiated)**: User installs GitHub App directly on GitHub -> redirected to Sentry org-picker (`pipeline_advancer.py#L40-L49`) -> selects Sentry org -> completes OAuth verification -> Sentry validates matching user -> integration activates.

### Success Metrics
- **North Star Metric**: 0% unauthorized GitHub installation hijackings.
- **Guardrail Metrics**:
  - GitHub integration setup success rate MUST remain >= 98.5% for legitimate installers.
  - Setup flow latency p95 MUST stay <= 3.5s (excluding external user interaction on github.com).
  - Integration error dialog rate due to sender mismatch MUST be tracked via `github.integration.setup_sender_mismatch`.

### Risks & Mitigations
- **Risk 1: Multi-Admin Lockout**: If Admin A installs the GitHub App on GitHub, Admin B cannot link it in Sentry even if both are owners of both organizations.
  - *Mitigation*: Surface explicit UI guidance indicating the specific GitHub handle required to complete setup.
- **Risk 2: Webhook Latency Race**: If the user redirect completes before GitHub's `installation.created` webhook arrives, `Integration.DoesNotExist` is encountered.
  - *Mitigation*: The pipeline MUST NOT bypass verification or fail silently when records are absent; it must poll or await record availability.

### Key Assumptions & Chief Architect Rulings
- **Assumption 1**: `integration.metadata["sender"]["login"]` is always present on valid GitHub App installation events via `InstallationEventWebhook` ([src/sentry/integrations/github/webhook.py#L201-L210](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/webhook.py#L201-L210)).
- **Architect Ruling 20261115-01**: The integration setup pipeline MUST reject unverified requests; shipping with pseudo-CSRF state tokens or silent bypass paths is prohibited.

---

# PRD

### Verified Baseline
- **Commit**: `c340b1595312e9f1e2d03fca2ad9988bc72bb236` (derived from `10cf8a43`).
- **Modified Files**:
  - `src/sentry/integrations/github/integration.py` (+159 lines, -38 lines)
  - `src/sentry/web/frontend/pipeline_advancer.py` (+4 lines, -7 lines)
  - `tests/sentry/integrations/github/test_integration.py` (+127 lines, -6 lines)
- **External Dependencies**: Django 4.2+, Requests / `sentry.http`, GitHub REST & Apps API.

### Functional Requirements
- **FR-1 (OAuth Gatekeeper)**: `GitHubIntegrationProvider.get_pipeline_views()` MUST return `[OAuthLoginView(), GitHubInstallation()]` ([src/sentry/integrations/github/integration.py#L343-L344](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L343-L344)).
  - *Given* a user starting GitHub integration setup, *When* `OAuthLoginView.dispatch` executes without `state` in `request.GET`, *Then* it MUST redirect to `GitHubIdentityProvider.get_oauth_authorize_url()`.
- **FR-2 (OAuth CSRF State Validation)**:
  - *Given* an OAuth callback from GitHub, *When* `request.GET.get("state")` does not match a cryptographically random, per-session state bound to the pipeline, *Then* the system MUST abort and render `error(request, org)`.
  - *Defect in PR*: PR uses `state = pipeline.signature` ([integration.py#L402](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L402)). `pipeline.signature` is a static MD5 hash of class names ([src/sentry/pipeline/base.py#L132-L134](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/pipeline/base.py#L132-L134)), providing 0 bits of per-session entropy and violating RFC 6749 §10.12.
- **FR-3 (Identity Token Exchange & Retrieval)**:
  - *Given* a valid OAuth authorization code, *When* exchanged with GitHub via `safe_urlopen`, *Then* the pipeline MUST query `/user` via `get_user_info()` and bind `github_authenticated_user` to pipeline state ([integration.py#L415-L439](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L415-L439)).
  - *Given* any HTTP or network failure during token exchange or user lookup, *When* an exception is raised, *Then* the view MUST catch the exception, log with context, and render a user-friendly error response instead of throwing HTTP 500.
- **FR-4 (Sender Identity Verification)**:
  - *Given* an existing `Integration` for `installation_id`, *When* `pipeline.fetch_state("github_authenticated_user")` does NOT match `integration.metadata.get("sender", {}).get("login")`, *Then* the pipeline MUST return `error(request, org)` ([integration.py#L500-L506](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L500-L506)).
  - *Defect in PR*: `integration.metadata["sender"]["login"]` crashes with `KeyError: 'sender'` if metadata lacks the sender key.
  - *Defect in PR*: Lines 481-482 (`except Integration.DoesNotExist: return pipeline.next_step()`) completely bypass sender verification if the webhook has not finished processing when the user returns.

### Non-Functional Requirements
- **Security**: OAuth `state` MUST be generated using `secrets.token_hex()` per session and validated with constant-time comparison, matching `sentry.identity.oauth2.OAuth2LoginView` ([src/sentry/identity/oauth2.py#L245](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/identity/oauth2.py#L245)).
- **Reliability & Availability**: Unhandled exceptions in HTTP calls MUST NOT cause HTTP 500 crashes; error budget impact MUST be 0.
- **Performance**: Additional OAuth round-trip MUST complete within <= 1,000ms latency envelope at p95.
- **Accessibility & i18n**: All error strings MUST be wrapped in `gettext_lazy` (`_()`) ([integration.py#L116-L118](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L116-L118)). Error modal MUST comply with WCAG 2.2 AA contrast standards.
- **Cost**: Zero incremental cloud infrastructure cost.

### Invariants & Architecture Compliance
- **Vertical Slice Boundaries (S-01 §2)**: GitHub integration components must remain self-contained within `src/sentry/integrations/github/`.
- **Pipeline Contract**: View transitions MUST advance monotonically via `pipeline.next_step()` or terminate via `pipeline.finish_pipeline()` / `error()`.

### Engineering Standards Compliance
- **00 Manifest §Guiding Principles & S-02 §3 (File Size Limits)**:
  - `src/sentry/integrations/github/integration.py` exceeds 250 lines (now 507 lines). This PR expands it by ~60 lines without adding the mandatory top-of-file exception comment or splitting `OAuthLoginView` into a dedicated file.
- **S-02 §1 (Single Responsibility & DRY)**:
  - `OAuthLoginView` reimplements token exchange logic already existing in `sentry.identity.oauth2.OAuth2CallbackView` ([src/sentry/identity/oauth2.py#L259-L350](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/identity/oauth2.py#L259-L350)), violating ISP and DRY.
- **S-02 §5 (Error Handling)**:
  - Network boundary calls `safe_urlopen` and `get_user_info` lack try/catch and structured logging.

### Standards & Compliance
- **OAuth 2.0 Compliance**: RFC 6749 §10.12 (CSRF mitigation). The current PR implementation is non-compliant.
- **Data Classification**: Access token handling is classified as Confidential Auth Credential; tokens MUST NOT be logged to Sentry or datadog telemetry.

### Test Plan
- **Repro & Unit Tests**:
  - `test_oauth_state_validation`: Verify random token state prevents CSRF replay.
  - `test_github_user_mismatch`: Verify sender mismatch renders `github-integration-failed.html` ([tests/sentry/integrations/github/test_integration.py#L399-L455](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/tests/sentry/integrations/github/test_integration.py#L399-L455)).
  - `test_missing_sender_metadata`: Verify graceful error when `integration.metadata` lacks `"sender"`.
  - `test_webhook_race_integration_does_not_exist`: Verify that an uncreated `Integration` does not bypass verification.
- **Regression Tests**:
  - `test_installation_not_found`: MUST restore original assertion testing GitHub API 404 ([test_integration.py#L379-L397](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/tests/sentry/integrations/github/test_integration.py#L379-L397)) instead of falsifying input with invalid state.

### Traceability
| Requirement | Component | Verification Test |
| :--- | :--- | :--- |
| FR-1 (OAuth Redirect) | `OAuthLoginView.dispatch` | `GitHubIntegrationTest.test_installation_flow` |
| FR-2 (CSRF State) | `OAuthLoginView.dispatch` | `GitHubIntegrationTest.test_oauth_state_invalid` |
| FR-3 (Token Exchange) | `OAuthLoginView.dispatch` | `GitHubIntegrationTest.test_installation_flow` |
| FR-4 (Sender Mismatch) | `GitHubInstallation.dispatch` | `GitHubIntegrationTest.test_github_user_mismatch` |

### Observability & Operability
- **Metrics**:
  - `github.oauth.started` (counter)
  - `github.oauth.completed` (counter)
  - `github.oauth.error` (counter, tag `error_type`)
  - `github.installation.sender_mismatch` (counter)
- **Runbook**: If `github.installation.sender_mismatch` spikes, inspect GitHub organization app permissions or notify users of multi-account linking constraints.

### Rollout, Flagging & Rollback
- **Rollout**: Gate pipeline changes behind feature flag `organizations:github-oauth-verification`.
- **Kill Switch**: Disabling flag reverts pipeline views to `[GitHubInstallation()]`.
- **Rollback**: Revert commit `c340b1595312e9f1e2d03fca2ad9988bc72bb236`. No database schema migrations were added.

### Dependencies & Supply Chain
- N/A: No new external packages or supply chain dependencies introduced in this diff.

### Unverified Claims
- **Claim 1**: `state = pipeline.signature` protects against CSRF.
  - *Verification Check*: Inspecting `src/sentry/pipeline/base.py#L132-L134` proves `pipeline.signature` is a deterministic static constant across all sessions, providing no CSRF protection.
- **Claim 2**: `test_installation_not_found` passes because 404 handling works.
  - *Verification Check*: Inspecting `tests/sentry/integrations/github/test_integration.py#L388-L395` proves the test passes solely due to an intentionally mismatched state string triggering an early abort before the 404 code path is ever reached.

---

# Executive Summary

The PR under review introduces identity verification to prevent GitHub App installation hijacking by requiring an OAuth authorization step before linking installations to a Sentry organization. While the intent is critical for security, **the implementation contains severe architectural and security defects and MUST NOT ship in its current state**:

1. **Pseudo-CSRF Vulnerability**: OAuth `state` validation relies on `pipeline.signature` ([integration.py#L402](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L402)), which is a static MD5 hash of class names ([base.py#L132-L134](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/pipeline/base.py#L132-L134)). It provides zero per-session entropy and violates RFC 6749.
2. **Race-Condition Security Bypass**: If the GitHub installation webhook is delayed, `Integration.DoesNotExist` at line 481 catches the exception and immediately invokes `pipeline.next_step()` ([integration.py#L481-L482](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L481-L482)), completely skipping the sender check and allowing the installation to link anyway.
3. **Production 500 Crashes**: `integration.metadata["sender"]["login"]` ([integration.py#L503](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L503)) raises an unhandled `KeyError` if `"sender"` metadata is missing. Additionally, unhandled HTTP exceptions in `safe_urlopen` and `get_user_info` cause 500 server errors.
4. **Mutilated Test Suite**: `test_installation_not_found` was altered to supply an invalid state token ([test_integration.py#L392](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/tests/sentry/integrations/github/test_integration.py#L392)), masking the real 404 test path.

**Council Lead Verdict**: Block merge. Require the developer to adopt proper session-bound `secrets.token_hex()` state, fix the `Integration.DoesNotExist` verification bypass, add defensive metadata checks, and restore original regression tests.


## Council Lead's Rationale
(The Lead recorded no separate rationale; see the draft.)

## Chief Engineer's Open Objections
VERDICT: RETHINK
OPEN OBJECTIONS: 8

1. **The OAuth `state` is a fixed value, so it gives no CSRF protection. Verified.** `integration.py:402` sends `state = pipeline.signature`, and `integration.py:413` checks the callback against the same value. `pipeline.signature` is `md5_text(*pipe_ids)` over the module and class names of the views (`src/sentry/pipeline/base.py:132-133`). It is the same for every user and every session. The tests hardcode it as `9cae5e88803f35ed7970fc131e6e65d3` (`tests/.../test_integration.py`, the hunks at +235 and +336), which shows anyone can predict it. An attacker can send a victim to `/extensions/github/setup/?code=<attacker code>&state=9cae5e88…`, and the victim's pipeline then stores the attacker's GitHub login as `github_authenticated_user` (login CSRF, RFC 6749 §10.12). The repository already has the correct pattern: `src/sentry/identity/oauth2.py:245` creates `secrets.token_hex()`, `:252` stores it with `bind_state("state", …)`, and `:325` compares it against `fetch_state("state")`. **Required change:** use that pattern. Update the tests so they read the state from the redirect `Location` instead of hardcoding the md5. Add a test where a wrong state renders the error. The Lead's "constant-time comparison" NFR goes further than the existing `oauth2.py:325`, which uses a plain `!=`. Keep it if you want, but it is not current repository practice.

2. **When no Integration exists yet, the identity check is skipped entirely. Verified.** At `integration.py:480-481`, `except Integration.DoesNotExist: return pipeline.next_step()` goes straight to `build_integration`. That function stores `sender` only when it is in the state (`:376-377`). I searched `src/sentry` for `"sender"` and found no `bind_state("sender"…)` anywhere in the pipeline. So if a user reaches setup before GitHub's `installation.created` webhook arrives, the installation is linked with no comparison at all, and the resulting Integration has no `sender`. The draft's fix, "MUST poll or await record availability", is not testable as written: it gives no bound, timeout or failure behaviour. **Required change:** decide in the PRD how a missing Integration is handled. My recommendation: in `OAuthLoginView`, use the user token that is already obtained to check that the authenticated user can access `installation_id` (GitHub `GET /user/installations`). That works whether or not the webhook has arrived. Pin it with `test_installation_before_webhook_requires_user_access`.

3. **Integrations without a `sender` crash with KeyError, and the draft does not say what should happen. Verified.** `integration.py:503` reads `integration.metadata["sender"]["login"]` without a guard. Integrations created through the pipeline path (objection 2, and every in-app install made before this change) have no `sender` key. The repository already treats a missing sender as normal: `src/sentry/integrations/github/installation.py:44` checks `if "sender" not in integration.metadata`. Re-linking one of those integrations after its OrganizationIntegration is deleted gives an HTTP 500. **Required change:** the FR must state the outcome: either reject with `error()`, or fall back to the access check from objection 2. Rejecting outright would lock legitimate users out of pre-existing integrations. Add a test for each case.

4. **Network failures at the GitHub boundary give HTTP 500s, and the one handler that exists swallows errors without logging. Verified.** `get_user_info` calls `resp.raise_for_status()` (`src/sentry/identity/github/provider.py:16`), and nothing around it at `integration.py:432` catches the error. `safe_urlopen` at `:421` is outside the `try`. The `except Exception: payload = {}` at `:425-426` hides the cause and logs nothing, which breaks 02 Coding Practices §5 (errors handled at system boundaries and logged with context). When `code` is missing, `None` is posted to GitHub (`:417`). **Required change:** catch request and HTTP errors around both calls and log the operation name without the token. Return `error()` early when `code` is missing or GitHub returns an `error` parameter. Add tests for a failed token exchange, a `/user` 401, and a missing code.

5. **The check compares the mutable `login` instead of the stable `id`. Verified.** The webhook stores both `sender.id` and `sender.login` (`webhook.py:205-206`). `integration.py:501-503` compares only `login`, with exact case. GitHub logins can be renamed and later taken by someone else. A rename locks out the real installer, and a reclaimed login lets a different person pass the check. **Required change:** compare `authenticated_user_info["id"]` with `metadata["sender"]["id"]`, and bind the id in `OAuthLoginView`.

6. **The 404 regression test was emptied. Verified (I confirm the Lead's claim).** `test_installation_not_found` now sends state `ddd023d8…`, which does not match. It fails at the state check (`integration.py:413`), never reaches `build_integration`'s 404 branch (`:355-356`), and no longer asserts "The GitHub installation could not be found." That branch is still reachable through the `DoesNotExist` path. Beyond objections 1-5, the diff has no test for the inactive-integration path (`:497-498`). **Required change:** restore the 404 assertion using a valid state, and add the tests listed in objections 1-5.

7. **The draft adds scope the diff doesn't show, and some of it is unmeasurable.** The Operator asked for no invented scope. The diff contains no feature flag `organizations:github-oauth-verification`, no metrics (`github.oauth.*`, `github.integration.setup_sender_mismatch`), no 98.5% success / 3.5s / 1,000ms targets and no WCAG work. None of these names how it would be measured or where the baseline comes from. The kill switch also has an undocumented side effect: switching views changes `pipeline.signature`, so every in-flight pipeline fails `is_valid()` (`base.py:146-151`). **Required change:** move these under "Recommended follow-ups", or keep them only with a named measurement source. Otherwise drop them.

8. **Factual errors in the draft's Verified Baseline. Verified.** `git diff --numstat HEAD~1 HEAD` gives integration.py +118/−41 (draft says +159/−38) and the test file +125/−2 (draft says +127/−6). The "Assumption 1" that `sender` is always present is only true for integrations created by the webhook. It is false for pipeline-created ones (objection 3). **Required change:** fix the numbers and restate Assumption 1.

Notes (not objections):
- `redirect_uri` is put into the authorize URL without URL-encoding (`integration.py:407`). `urlencode` should be used, as in `oauth2.py:249`.
- `integration.py` is 507 lines with no top-of-file justification (02 Coding Practices §3). Moving `OAuthLoginView` and `error()` into their own module would fix it. This is a review trigger, not a blocker.
- GitHub Enterprise overrides `get_pipeline_views` (`github_enterprise/integration.py:334`), so this change does not affect it.
- `installation.py:56` already returns `sender` to the org picker for a limited time (`INSTALLATION_EXPOSURE_MAX_TIME`). Showing the required GitHub handle (draft Risk 1) would not expose anything new.

Not checked:
- I did not run the test suite, linters or mypy. This checkout is read-only and I did not set up Postgres or Redis, so none of the test behaviour above has been run here.
- I did not trace the `integration-installation` org-picker view beyond its URL name (`web/urls.py:666`).
- I could not verify from this repository GitHub's actual OAuth response format, its webhook delivery timing, or whether `/user/installations` meets the need in objection 2.
- I did not review the frontend that consumes `github-integration-failed.html`.

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.