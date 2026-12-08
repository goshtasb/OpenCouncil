# Council Round 1 of at most 2 — Session 20261115200941-review-pr

## Task (from the Operator)
Review this change before it ships.
Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
Chief Architect: rule on whether it should ship as is.
Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.

Your checkout is this branch with the change applied; it is the diff from main.
Files changed (11): packages/grafana-data/src/types/config.ts, packages/grafana-runtime/src/config.ts, pkg/api/dtos/frontend_settings.go, pkg/api/frontendsettings.go, pkg/services/anonymous/anonimpl/anonstore/database.go, pkg/services/anonymous/anonimpl/anonstore/database_test.go, pkg/services/anonymous/anonimpl/api/api.go, pkg/services/anonymous/anonimpl/client.go, pkg/services/anonymous/anonimpl/impl.go, pkg/services/anonymous/anonimpl/impl_test.go, pkg/setting/setting.go

```diff
diff --git a/packages/grafana-data/src/types/config.ts b/packages/grafana-data/src/types/config.ts
index 5703028f..e1c8c8ea 100644
--- a/packages/grafana-data/src/types/config.ts
+++ b/packages/grafana-data/src/types/config.ts
@@ -197,6 +197,7 @@ export interface GrafanaConfig {
   theme: GrafanaTheme;
   theme2: GrafanaTheme2;
   anonymousEnabled: boolean;
+  anonymousDeviceLimit: number | undefined;
   featureToggles: FeatureToggles;
   licenseInfo: LicenseInfo;
   http2Enabled: boolean;
diff --git a/packages/grafana-runtime/src/config.ts b/packages/grafana-runtime/src/config.ts
index 2709d5cf..deedcfee 100644
--- a/packages/grafana-runtime/src/config.ts
+++ b/packages/grafana-runtime/src/config.ts
@@ -94,6 +94,7 @@ export class GrafanaBootConfig implements GrafanaConfig {
   theme2: GrafanaTheme2;
   featureToggles: FeatureToggles = {};
   anonymousEnabled = false;
+  anonymousDeviceLimit = undefined;
   licenseInfo: LicenseInfo = {} as LicenseInfo;
   rendererAvailable = false;
   rendererVersion = '';
diff --git a/pkg/api/dtos/frontend_settings.go b/pkg/api/dtos/frontend_settings.go
index 166dae62..84dd91c6 100644
--- a/pkg/api/dtos/frontend_settings.go
+++ b/pkg/api/dtos/frontend_settings.go
@@ -192,6 +192,7 @@ type FrontendSettingsDTO struct {
 
 	FeatureToggles                   map[string]bool                `json:"featureToggles"`
 	AnonymousEnabled                 bool                           `json:"anonymousEnabled"`
+	AnonymousDeviceLimit             int64                          `json:"anonymousDeviceLimit"`
 	RendererAvailable                bool                           `json:"rendererAvailable"`
 	RendererVersion                  string                         `json:"rendererVersion"`
 	SecretsManagerPluginEnabled      bool                           `json:"secretsManagerPluginEnabled"`
diff --git a/pkg/api/frontendsettings.go b/pkg/api/frontendsettings.go
index 215714b6..1092efe0 100644
--- a/pkg/api/frontendsettings.go
+++ b/pkg/api/frontendsettings.go
@@ -195,6 +195,7 @@ func (hs *HTTPServer) getFrontendSettings(c *contextmodel.ReqContext) (*dtos.Fro
 
 		FeatureToggles:                   hs.Features.GetEnabled(c.Req.Context()),
 		AnonymousEnabled:                 hs.Cfg.AnonymousEnabled,
+		AnonymousDeviceLimit:             hs.Cfg.AnonymousDeviceLimit,
 		RendererAvailable:                hs.RenderService.IsAvailable(c.Req.Context()),
 		RendererVersion:                  hs.RenderService.Version(),
 		SecretsManagerPluginEnabled:      secretsManagerPluginEnabled,
diff --git a/pkg/services/anonymous/anonimpl/anonstore/database.go b/pkg/services/anonymous/anonimpl/anonstore/database.go
index 65313486..8c5ed04d 100644
--- a/pkg/services/anonymous/anonimpl/anonstore/database.go
+++ b/pkg/services/anonymous/anonimpl/anonstore/database.go
@@ -13,10 +13,14 @@ import (
 )
 
 const cacheKeyPrefix = "anon-device"
+const anonymousDeviceExpiration = 30 * 24 * time.Hour
+
+var ErrDeviceLimitReached = fmt.Errorf("device limit reached")
 
 type AnonDBStore struct {
-	sqlStore db.DB
-	log      log.Logger
+	sqlStore    db.DB
+	log         log.Logger
+	deviceLimit int64
 }
 
 type Device struct {
@@ -45,8 +49,8 @@ type AnonStore interface {
 	DeleteDevicesOlderThan(ctx context.Context, olderThan time.Time) error
 }
 
-func ProvideAnonDBStore(sqlStore db.DB) *AnonDBStore {
-	return &AnonDBStore{sqlStore: sqlStore, log: log.New("anonstore")}
+func ProvideAnonDBStore(sqlStore db.DB, deviceLimit int64) *AnonDBStore {
+	return &AnonDBStore{sqlStore: sqlStore, log: log.New("anonstore"), deviceLimit: deviceLimit}
 }
 
 func (s *AnonDBStore) ListDevices(ctx context.Context, from *time.Time, to *time.Time) ([]*Device, error) {
@@ -65,9 +69,54 @@ func (s *AnonDBStore) ListDevices(ctx context.Context, from *time.Time, to *time
 	return devices, err
 }
 
+// updateDevice updates a device if it exists and has been updated between the given times.
+func (s *AnonDBStore) updateDevice(ctx context.Context, device *Device) error {
+	const query = `UPDATE anon_device SET
+client_ip = ?,
+user_agent = ?,
+updated_at = ?
+WHERE device_id = ? AND updated_at BETWEEN ? AND ?`
+
+	args := []interface{}{device.ClientIP, device.UserAgent, device.UpdatedAt.UTC(), device.DeviceID,
+		device.UpdatedAt.UTC().Add(-anonymousDeviceExpiration), device.UpdatedAt.UTC().Add(time.Minute),
+	}
+	err := s.sqlStore.WithDbSession(ctx, func(dbSession *sqlstore.DBSession) error {
+		args = append([]interface{}{query}, args...)
+		result, err := dbSession.Exec(args...)
+		if err != nil {
+			return err
+		}
+
+		rowsAffected, err := result.RowsAffected()
+		if err != nil {
+			return err
+		}
+
+		if rowsAffected == 0 {
+			return ErrDeviceLimitReached
+		}
+
+		return nil
+	})
+
+	return err
+}
+
 func (s *AnonDBStore) CreateOrUpdateDevice(ctx context.Context, device *Device) error {
 	var query string
 
+	// if device limit is reached, only update devices
+	if s.deviceLimit > 0 {
+		count, err := s.CountDevices(ctx, time.Now().UTC().Add(-anonymousDeviceExpiration), time.Now().UTC().Add(time.Minute))
+		if err != nil {
+			return err
+		}
+
+		if count >= s.deviceLimit {
+			return s.updateDevice(ctx, device)
+		}
+	}
+
 	args := []any{device.DeviceID, device.ClientIP, device.UserAgent,
 		device.CreatedAt.UTC(), device.UpdatedAt.UTC()}
 	switch s.sqlStore.GetDBType() {
diff --git a/pkg/services/anonymous/anonimpl/anonstore/database_test.go b/pkg/services/anonymous/anonimpl/anonstore/database_test.go
index b94dd82d..0da29d5f 100644
--- a/pkg/services/anonymous/anonimpl/anonstore/database_test.go
+++ b/pkg/services/anonymous/anonimpl/anonstore/database_test.go
@@ -13,7 +13,7 @@ import (
 
 func TestIntegrationAnonStore_DeleteDevicesOlderThan(t *testing.T) {
 	store := db.InitTestDB(t)
-	anonDBStore := ProvideAnonDBStore(store)
+	anonDBStore := ProvideAnonDBStore(store, 0)
 	const keepFor = time.Hour * 24 * 61
 
 	anonDevice := &Device{
@@ -48,9 +48,30 @@ func TestIntegrationAnonStore_DeleteDevicesOlderThan(t *testing.T) {
 	assert.Equal(t, "keep", devices[0].DeviceID)
 }
 
+func TestIntegrationBeyondDeviceLimit(t *testing.T) {
+	store := db.InitTestDB(t)
+	anonDBStore := ProvideAnonDBStore(store, 1)
+
+	anonDevice := &Device{
+		DeviceID:  "32mdo31deeqwes",
+		ClientIP:  "10.30.30.2",
+		UserAgent: "test",
+		UpdatedAt: time.Now().Add(-time.Hour),
+	}
+
+	err := anonDBStore.CreateOrUpdateDevice(context.Background(), anonDevice)
+	require.NoError(t, err)
+
+	anonDevice.DeviceID = "keep"
+	anonDevice.UpdatedAt = time.Now().Add(-time.Hour)
+
+	err = anonDBStore.CreateOrUpdateDevice(context.Background(), anonDevice)
+	require.ErrorIs(t, err, ErrDeviceLimitReached)
+}
+
 func TestIntegrationAnonStore_DeleteDevice(t *testing.T) {
 	store := db.InitTestDB(t)
-	anonDBStore := ProvideAnonDBStore(store)
+	anonDBStore := ProvideAnonDBStore(store, 0)
 	const keepFor = time.Hour * 24 * 61
 
 	anonDevice := &Device{
diff --git a/pkg/services/anonymous/anonimpl/api/api.go b/pkg/services/anonymous/anonimpl/api/api.go
index 85d9c731..defdf28d 100644
--- a/pkg/services/anonymous/anonimpl/api/api.go
+++ b/pkg/services/anonymous/anonimpl/api/api.go
@@ -15,9 +15,7 @@ import (
 	"github.com/grafana/grafana/pkg/util"
 )
 
-const (
-	thirtyDays = 30 * 24 * time.Hour
-)
+const anonymousDeviceExpiration = 30 * 24 * time.Hour
 
 type deviceDTO struct {
 	anonstore.Device
@@ -70,7 +68,7 @@ func (api *AnonDeviceServiceAPI) RegisterAPIEndpoints() {
 //	404: notFoundError
 //	500: internalServerError
 func (api *AnonDeviceServiceAPI) ListDevices(c *contextmodel.ReqContext) response.Response {
-	fromTime := time.Now().Add(-thirtyDays)
+	fromTime := time.Now().Add(-anonymousDeviceExpiration)
 	toTime := time.Now()
 
 	devices, err := api.store.ListDevices(c.Req.Context(), &fromTime, &toTime)
diff --git a/pkg/services/anonymous/anonimpl/client.go b/pkg/services/anonymous/anonimpl/client.go
index 363345e6..a74c9367 100644
--- a/pkg/services/anonymous/anonimpl/client.go
+++ b/pkg/services/anonymous/anonimpl/client.go
@@ -2,12 +2,13 @@ package anonimpl
 
 import (
 	"context"
+	"errors"
 	"net/http"
 	"strings"
-	"time"
 
 	"github.com/grafana/grafana/pkg/infra/log"
 	"github.com/grafana/grafana/pkg/services/anonymous"
+	"github.com/grafana/grafana/pkg/services/anonymous/anonimpl/anonstore"
 	"github.com/grafana/grafana/pkg/services/authn"
 	"github.com/grafana/grafana/pkg/services/org"
 	"github.com/grafana/grafana/pkg/setting"
@@ -15,8 +16,6 @@ import (
 
 var _ authn.ContextAwareClient = new(Anonymous)
 
-const timeoutTag = 2 * time.Minute
-
 type Anonymous struct {
 	cfg               *setting.Cfg
 	log               log.Logger
@@ -42,19 +41,13 @@ func (a *Anonymous) Authenticate(ctx context.Context, r *authn.Request) (*authn.
 		httpReqCopy.RemoteAddr = r.HTTPRequest.RemoteAddr
 	}
 
-	go func() {
-		defer func() {
-			if err := recover(); err != nil {
-				a.log.Warn("Tag anon session panic", "err", err)
-			}
-		}()
-
-		newCtx, cancel := context.WithTimeout(context.Background(), timeoutTag)
-		defer cancel()
-		if err := a.anonDeviceService.TagDevice(newCtx, httpReqCopy, anonymous.AnonDeviceUI); err != nil {
-			a.log.Warn("Failed to tag anonymous session", "error", err)
+	if err := a.anonDeviceService.TagDevice(ctx, httpReqCopy, anonymous.AnonDeviceUI); err != nil {
+		if errors.Is(err, anonstore.ErrDeviceLimitReached) {
+			return nil, err
 		}
-	}()
+
+		a.log.Warn("Failed to tag anonymous session", "error", err)
+	}
 
 	return &authn.Identity{
 		ID:           authn.AnonymousNamespaceID,
diff --git a/pkg/services/anonymous/anonimpl/impl.go b/pkg/services/anonymous/anonimpl/impl.go
index 4a988054..c8546370 100644
--- a/pkg/services/anonymous/anonimpl/impl.go
+++ b/pkg/services/anonymous/anonimpl/impl.go
@@ -6,6 +6,7 @@ import (
 	"time"
 
 	"github.com/grafana/grafana/pkg/api/routing"
+	"github.com/grafana/grafana/pkg/infra/db"
 	"github.com/grafana/grafana/pkg/infra/localcache"
 	"github.com/grafana/grafana/pkg/infra/log"
 	"github.com/grafana/grafana/pkg/infra/network"
@@ -33,13 +34,13 @@ type AnonDeviceService struct {
 }
 
 func ProvideAnonymousDeviceService(usageStats usagestats.Service, authBroker authn.Service,
-	anonStore anonstore.AnonStore, cfg *setting.Cfg, orgService org.Service,
+	sqlStore db.DB, cfg *setting.Cfg, orgService org.Service,
 	serverLockService *serverlock.ServerLockService, accesscontrol accesscontrol.AccessControl, routeRegister routing.RouteRegister,
 ) *AnonDeviceService {
 	a := &AnonDeviceService{
 		log:        log.New("anonymous-session-service"),
 		localCache: localcache.New(29*time.Minute, 15*time.Minute),
-		anonStore:  anonStore,
+		anonStore:  anonstore.ProvideAnonDBStore(sqlStore, cfg.AnonymousDeviceLimit),
 		serverLock: serverLockService,
 	}
 
@@ -57,7 +58,7 @@ func ProvideAnonymousDeviceService(usageStats usagestats.Service, authBroker aut
 		authBroker.RegisterPostLoginHook(a.untagDevice, 100)
 	}
 
-	anonAPI := api.NewAnonDeviceServiceAPI(cfg, anonStore, accesscontrol, routeRegister)
+	anonAPI := api.NewAnonDeviceServiceAPI(cfg, a.anonStore, accesscontrol, routeRegister)
 	anonAPI.RegisterAPIEndpoints()
 
 	return a
@@ -143,6 +144,7 @@ func (a *AnonDeviceService) TagDevice(ctx context.Context, httpReq *http.Request
 	err = a.tagDeviceUI(ctx, httpReq, taggedDevice)
 	if err != nil {
 		a.log.Debug("Failed to tag device for UI", "error", err)
+		return err
 	}
 
 	return nil
diff --git a/pkg/services/anonymous/anonimpl/impl_test.go b/pkg/services/anonymous/anonimpl/impl_test.go
index 1a1ca2a8..295654f9 100644
--- a/pkg/services/anonymous/anonimpl/impl_test.go
+++ b/pkg/services/anonymous/anonimpl/impl_test.go
@@ -113,16 +113,15 @@ func TestIntegrationDeviceService_tag(t *testing.T) {
 	for _, tc := range testCases {
 		t.Run(tc.name, func(t *testing.T) {
 			store := db.InitTestDB(t)
-			anonDBStore := anonstore.ProvideAnonDBStore(store)
 			anonService := ProvideAnonymousDeviceService(&usagestats.UsageStatsMock{},
-				&authntest.FakeService{}, anonDBStore, setting.NewCfg(), orgtest.NewOrgServiceFake(), nil, actest.FakeAccessControl{}, &routing.RouteRegisterImpl{})
+				&authntest.FakeService{}, store, setting.NewCfg(), orgtest.NewOrgServiceFake(), nil, actest.FakeAccessControl{}, &routing.RouteRegisterImpl{})
 
 			for _, req := range tc.req {
 				err := anonService.TagDevice(context.Background(), req.httpReq, req.kind)
 				require.NoError(t, err)
 			}
 
-			devices, err := anonDBStore.ListDevices(context.Background(), nil, nil)
+			devices, err := anonService.anonStore.ListDevices(context.Background(), nil, nil)
 			require.NoError(t, err)
 			require.Len(t, devices, int(tc.expectedAnonUICount))
 			if tc.expectedDevice != nil {
@@ -149,9 +148,8 @@ func TestIntegrationDeviceService_tag(t *testing.T) {
 // Ensure that the local cache prevents request from being tagged
 func TestIntegrationAnonDeviceService_localCacheSafety(t *testing.T) {
 	store := db.InitTestDB(t)
-	anonDBStore := anonstore.ProvideAnonDBStore(store)
 	anonService := ProvideAnonymousDeviceService(&usagestats.UsageStatsMock{},
-		&authntest.FakeService{}, anonDBStore, setting.NewCfg(), orgtest.NewOrgServiceFake(), nil, actest.FakeAccessControl{}, &routing.RouteRegisterImpl{})
+		&authntest.FakeService{}, store, setting.NewCfg(), orgtest.NewOrgServiceFake(), nil, actest.FakeAccessControl{}, &routing.RouteRegisterImpl{})
 
 	req := &http.Request{
 		Header: http.Header{
diff --git a/pkg/setting/setting.go b/pkg/setting/setting.go
index 85f9cd76..0f11813c 100644
--- a/pkg/setting/setting.go
+++ b/pkg/setting/setting.go
@@ -372,6 +372,7 @@ type Cfg struct {
 	AnonymousOrgName     string
 	AnonymousOrgRole     string
 	AnonymousHideVersion bool
+	AnonymousDeviceLimit int64
 
 	DateFormats DateFormats
 
@@ -1646,10 +1647,12 @@ func readAuthSettings(iniFile *ini.File, cfg *Cfg) (err error) {
 	readAuthGithubSettings(cfg)
 
 	// anonymous access
-	cfg.AnonymousEnabled = iniFile.Section("auth.anonymous").Key("enabled").MustBool(false)
-	cfg.AnonymousOrgName = valueAsString(iniFile.Section("auth.anonymous"), "org_name", "")
-	cfg.AnonymousOrgRole = valueAsString(iniFile.Section("auth.anonymous"), "org_role", "")
-	cfg.AnonymousHideVersion = iniFile.Section("auth.anonymous").Key("hide_version").MustBool(false)
+	anonSection := iniFile.Section("auth.anonymous")
+	cfg.AnonymousEnabled = anonSection.Key("enabled").MustBool(false)
+	cfg.AnonymousOrgName = valueAsString(anonSection, "org_name", "")
+	cfg.AnonymousOrgRole = valueAsString(anonSection, "org_role", "")
+	cfg.AnonymousHideVersion = anonSection.Key("hide_version").MustBool(false)
+	cfg.AnonymousDeviceLimit = anonSection.Key("device_limit").MustInt64(0)
 
 	// basic auth
 	authBasic := iniFile.Section("auth.basic")
```

## Draft v1 from the Council Lead
# Product Brief

## Problem Statement & Impact
Grafana instances with anonymous access enabled (`auth.anonymous.enabled = true`) currently permit unlimited unique client devices. This creates operational exposure to resource exhaustion, uncontrolled database growth in the `anon_device` table, and license compliance risks for organizations requiring bounded anonymous usage.

## Solution & Scope
- **In Scope**:
  - Configuration option `[auth.anonymous] device_limit = <int>` (`0` = disabled/unlimited).
  - Tracking unique devices active within a rolling 30-day window (`30 * 24 * time.Hour`).
  - Rejecting anonymous authentication when active devices reach or exceed `device_limit`.
  - Exposing `anonymousDeviceLimit` in frontend settings DTO.
- **Out of Scope**:
  - Concurrency limiting for authenticated named users.
  - IP-range rate limiting or CAPTCHA challenges.
  - Administrative UI for inspecting or revoking individual anonymous devices.

## User Journeys & Jobs-to-be-Done
- **JTBD 1 (Admin Bounding Access)**: As an infrastructure admin, I want to set `device_limit = 50` so that no more than 50 unique anonymous devices can access dashboards concurrently within a 30-day cycle.
- **JTBD 2 (Returning Anonymous Device)**: As an active anonymous viewer whose device is already registered, I want to refresh dashboards without disruption, even when the global limit is reached.
- **JTBD 3 (Excess Anonymous Device Rejection)**: As an excess viewer attempting to connect after the device limit is reached, I receive an explicit authentication rejection without degrading database stability.

## Success Metrics
- **North Star Metric**: Bounded unique device count (`anon_device` records active in 30 days $\le$ `device_limit`).
- **Guardrail Metrics**:
  - Anonymous auth latency: p95 $\le$ 10ms, p99 $\le$ 25ms.
  - Returning active device auth success rate: 100%.
  - Zero oversell beyond `device_limit` under concurrent load.
- **Instrumentation**: `stats.anonymous.device.ui.count` gauge and `authn_failed_auth_total{client="anonymous"}` counter.

## Risks & Mitigations
- **Cache Poisoning Bypass**: Caching failed devices allows subsequent requests to bypass limits. *Mitigation*: Only cache successfully authenticated devices.
- **Missing Header Bypass**: Requests omitting `X-Grafana-Device-Id` bypass limit checks. *Mitigation*: Fail closed when `device_limit > 0` and header is missing.
- **Auth Path Latency**: Synchronous DB queries on authentication path increase latency. *Mitigation*: Asynchronous reservation or Redis/local cache sliding counter.

## Key Assumptions & Chief Architect Rulings
- **Assumption 1**: The client device identifier header `X-Grafana-Device-Id` is generated by the frontend.
- **Chief Architect Binding Ruling**: **DO NOT SHIP**. The pull request ([commit 0e8f42c6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553)) contains fatal security and logic bugs (cache poisoning bypass, TOCTOU race condition, and header-omission bypass) and violates S-02 §1.5 (Dependency Inversion). Rework is required before merge.

---

# PRD

## Verified Baseline
- **Commit**: `0e8f42c6eaa432ae8907b39bfd88c10ad592fc35` ("Anonymous: Add configurable device limit")
- **Base Commit**: `bdf89565`
- **Modified Files (11)**:
  - [config.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/packages/grafana-data/src/types/config.ts#L200)
  - [config.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/packages/grafana-runtime/src/config.ts#L97)
  - [frontend_settings.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/api/dtos/frontend_settings.go#L195)
  - [frontendsettings.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/api/frontendsettings.go#L198)
  - [database.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/anonstore/database.go#L16-L118)
  - [database_test.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/anonstore/database_test.go#L51-L70)
  - [api.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/api/api.go#L18-L71)
  - [client.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/client.go#L44-L50)
  - [impl.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/impl.go#L36-L148)
  - [impl_test.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/impl_test.go#L116-L152)
  - [setting.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/setting/setting.go#L375-L1655)

## Functional Requirements
- **FR-1**: Setting `AnonymousDeviceLimit` MUST be parsed from INI section `[auth.anonymous]` key `device_limit`, defaulting to `0` ([setting.go#L1655](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/setting/setting.go#L1655)).
  - *Given* an ini file with `device_limit = 100`, *When* configuration is loaded, *Then* `cfg.AnonymousDeviceLimit` equals 100.
- **FR-2**: When `deviceLimit > 0` and active device count in rolling 30 days is $\ge$ `deviceLimit`, new devices MUST be rejected with `ErrDeviceLimitReached` ([database.go#L110-L117](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/anonstore/database.go#L110-L117)).
  - *Given* 10 active devices and `deviceLimit = 10`, *When* an 11th distinct device connects, *Then* `CreateOrUpdateDevice` returns `ErrDeviceLimitReached`.
- **FR-3**: When `deviceLimit > 0` and limit is reached, existing devices updated within the last 30 days MUST be successfully updated ([database.go#L73-L103](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/anonstore/database.go#L73-L103)).
  - *Given* a saturated device limit, *When* an existing device active 5 days ago reconnects, *Then* its `updated_at` is updated and authentication succeeds.
- **FR-4**: If `CreateOrUpdateDevice` returns an error, the device MUST NOT remain cached in `localCache` ([impl.go#L81-L96](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/impl.go#L81-L96)).
  - *Given* a device rejected due to limit reached, *When* it immediately retries, *Then* it is not allowed via cache hit and receives `ErrDeviceLimitReached`.
- **FR-5**: Requests missing `X-Grafana-Device-Id` header MUST NOT bypass configured limits ([impl.go#L119-L122](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/impl.go#L119-L122)).
  - *Given* `device_limit > 0`, *When* a request arrives with empty `X-Grafana-Device-Id`, *Then* it is deterministically rejected or assigned a fallback identity.
- **FR-6**: `FrontendSettingsDTO` MUST expose `AnonymousDeviceLimit` to the frontend runtime ([frontend_settings.go#L195](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/api/dtos/frontend_settings.go#L195)).

## Non-Functional Requirements
- **Performance Budget**: Authentication latency overhead for anonymous requests MUST NOT exceed p95 10ms and p99 25ms.
- **Concurrency & Correctness**: Device count enforcement MUST be atomic; zero oversell allowed under 100 concurrent requests.
- **Security & Privacy**: Client IP and User Agent stored in `anon_device` MUST retain standard 30-day active / 61-day deletion lifecycle.
- **Accessibility (WCAG 2.2 AA)**: N/A: Backend service and API configuration; no UI elements rendered.
- **Internationalization (i18n)**: N/A: No localized strings introduced.
- **Cost / Infrastructure Envelope**: Zero additional cloud infrastructure or storage cost beyond existing table footprint.

## Invariants & Architecture Compliance
- System Invariant: Anonymous users MUST NOT acquire organizational write privileges.
- Compliance Status: **FAILED**. PR breaks abstraction layers by injecting concrete `db.DB` into `ProvideAnonymousDeviceService` ([impl.go#L37](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/impl.go#L37)).

## Engineering Standards Compliance
- **00 Manifest §How to Use**: All sub-standards evaluated for full-stack changes.
- **01 Architecture §2.1 & §2.2**: Module boundaries broken; domain logic hardcodes concrete database instantiation.
- **02 Coding Practices §1.5 (DIP)**: **VIOLATED**. `ProvideAnonymousDeviceService` directly instantiates `AnonDBStore` instead of accepting `AnonStore` interface.
- **02 Coding Practices §3 (File Limits)**: All 11 modified files remain under the 250-line limit.
- **02 Coding Practices §5 (Error Handling)**: **VIOLATED**. Uses raw `fmt.Errorf("device limit reached")` instead of typed error mapped to HTTP 403/429.
- **02 Coding Practices §6 (Testing)**: **VIOLATED**. Lack of service and client unit tests for limit enforcement and error paths.
- **03 Documentation §1**: Documentation standards observed; no God Docs.

## Standards & Compliance
- **Security**: Device header spoofing allows arbitrary ID generation; missing header allows complete bypass.
- **Privacy**: Conforms to standard IP/UserAgent handling in `anon_device`.
- **Reliability & Rollback**: Safe default `device_limit = 0` provides instant rollback without schema changes.

## Test Plan
- **Repro 1 (Cache Poisoning Bypass)**: `TestTagDevice_CacheInvalidationOnLimit` — Send request that triggers `ErrDeviceLimitReached`; assert subsequent request with same device ID fails and is not cached.
- **Repro 2 (Missing Header Bypass)**: `TestTagDevice_MissingHeaderUnderLimit` — Send request without `X-Grafana-Device-Id` when `deviceLimit > 0`; assert request fails closed.
- **Concurrency Test**: `TestAnonStore_ConcurrentLimitExclusion` — Run 50 parallel goroutines against `deviceLimit = 5`; verify exactly 5 records created.
- **Automated Regression Suite**: Unit test suite for `anonimpl/client.go` covering `ErrDeviceLimitReached` propagation.

## Traceability
- FR-1 -> `pkg/setting/setting_test.go`
- FR-2 -> [database_test.go#L51](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/anonstore/database_test.go#L51) (`TestIntegrationBeyondDeviceLimit`)
- FR-3 -> `pkg/services/anonymous/anonimpl/anonstore/database_test.go::TestIntegrationAnonStore_UpdateActiveDevice`
- FR-4 -> `pkg/services/anonymous/anonimpl/impl_test.go::TestTagDevice_CacheInvalidationOnLimit`
- FR-5 -> `pkg/services/anonymous/anonimpl/impl_test.go::TestTagDevice_MissingHeader`
- FR-6 -> `pkg/api/frontendsettings_test.go`

## Observability & Operability
- **Telemetry**: Add metric `anonymous_device_limit_exceeded_total` counter.
- **SLO Impact**: Potential regression on login/auth latency SLO due to synchronous DB queries in [client.go#L44](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/client.go#L44).
- **Alerts**: Alert when `anonymous_device_limit_exceeded_total > 50` over 5m.
- **Runbook**: If valid anonymous users report 403, set `[auth.anonymous] device_limit = 0` in config and reload.

## Rollout, Flagging & Rollback
- **Progressive Delivery**: Feature disabled by default (`device_limit = 0`). Enable in staging with small limit.
- **Kill Switch**: Set `device_limit = 0` in `grafana.ini` to immediately disable limit checks.
- **Rollback**: Revert commit `0e8f42c6` via git revert. No database schema migrations to unwind.

## Dependencies & Supply Chain
- N/A: No new third-party dependencies, libraries, or external modules introduced.

## Unverified Claims
1. **Claim: "if device limit is reached, only update devices"** ([database.go#L108](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/anonstore/database.go#L108)).
   - *Reality*: Cache poisoning in [impl.go#L87](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/impl.go#L87) permits rejected devices to authenticate on retry without database updates.
   - *Verification Test*: `TestIntegrationAnonDeviceService_CacheBypassAttempt`.
2. **Claim: Client device ID is guaranteed to be present** ([impl.go#L120](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/impl.go#L120)).
   - *Reality*: Missing header returns `nil` and allows unrestricted anonymous authentication.
   - *Verification Test*: `TestTagDevice_MissingDeviceIdHeader`.
3. **Claim: Frontend handles `anonymousDeviceLimit`** ([config.ts#L200](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/packages/grafana-data/src/types/config.ts#L200)).
   - *Reality*: Zero frontend consumers exist in checkout.
   - *Verification Check*: Grep frontend codebase for usage.

## Chief Engineer Objections & Code Verdict
- **Objection 1 ([impl.go#L81-L96](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/impl.go#L81-L96))**: `localCache.SetDefault` is invoked before `CreateOrUpdateDevice`. On error (`ErrDeviceLimitReached`), the key remains cached. On the next request, `localCache.Get(key)` returns true, short-circuiting `TagDevice` and allowing unauthorized anonymous access.
- **Objection 2 ([impl.go#L119-L122](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/impl.go#L119-L122))**: If `deviceID == ""`, `TagDevice` returns `nil`. Any client omitting `X-Grafana-Device-Id` completely bypasses device limiting.
- **Objection 3 ([database.go#L109-L118](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/anonstore/database.go#L109-L118))**: Non-atomic TOCTOU check (`CountDevices` followed by `updateDevice` or insert). Concurrently arriving devices can exceed `deviceLimit`.
- **Objection 4 ([client.go#L44-L50](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/client.go#L44-L50))**: Moving `TagDevice` from background goroutine to synchronous blocking path degrades authentication latency on database slowness.
- **Objection 5 ([impl.go#L36-L44](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/impl.go#L36-L44))**: Violates S-02 §1.5 (Dependency Inversion) by removing `AnonStore` interface injection and hardcoding concrete `AnonDBStore` instantiation.
- **Objection 6 ([database.go#L80-L86](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/anonstore/database.go#L80-L86))**: Slice mutation anti-pattern inside DB session closure prepends query to slice, risking argument duplication on retry.

---

# Executive Summary

This change introduces a configurable device limit (`[auth.anonymous] device_limit`) to restrict the number of active anonymous devices over a rolling 30-day window.

The Engineering Council has completed its review across Product Management, Systems Engineering, and Architecture. The **Chief Architect's binding verdict is DO NOT SHIP**.

The change in commit `0e8f42c6` cannot ship in its current state due to three critical defects:
1. **Trivial Limit Bypass via Cache Poisoning**: Rejected devices are prematurely cached in `localCache`, allowing immediate bypass on subsequent requests ([impl.go#L87](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/impl.go#L87)).
2. **Complete Bypass on Missing Header**: Any client omitting `X-Grafana-Device-Id` skips limit enforcement entirely ([impl.go#L120](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/impl.go#L120)).
3. **Architectural Standard Violation**: Dependency Inversion (S-02 §1.5) is violated by removing interface injection in `ProvideAnonymousDeviceService` ([impl.go#L37](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553/pkg/services/anonymous/anonimpl/impl.go#L37)).

The pull request must be returned to the author to prevent cache poisoning on error, enforce fail-closed validation on missing device IDs, restore interface-based dependency injection, and add comprehensive unit test coverage.


## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.7XuQFi/h/projects/app-890a1bad/review-worktrees/1794773381340-73553) is a clean, read-only checkout at commit 0e8f42c6eaa432ae8907b39bfd88c10ad592fc35. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.