# Council Round 1 of at most 2 — Session 20261115182020-review-pr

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
Grafana instances enabling anonymous access (`auth.anonymous.enabled = true`) currently accept unlimited unique client connections. Operators running public or semi-public dashboards face database exhaustion and resource runaway from unbounded anonymous sessions. The change attempts to enforce an active 30-day device quota (`device_limit`) to protect instance capacity.

## Solution & Scope
- **In Scope**:
  - Configuration setting `[auth.anonymous] device_limit` in [pkg/setting/setting.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/setting/setting.go#L375).
  - Enforcing device quota against the `anon_device` table over a rolling 30-day window (`30 * 24 * time.Hour`).
  - Permitting existing, non-expired devices to refresh their session while rejecting new devices once `device_limit` is reached.
  - Forwarding `anonymousDeviceLimit` to frontend settings DTO.
- **Explicitly Out of Scope**:
  - UI management or dashboard administration of active anonymous devices.
  - Granular per-user or per-role throttling.
  - Database schema changes (uses existing `anon_device` schema).

## User Journeys & Jobs-to-be-Done
- **JTBD 1 (Operator Capacity Control)**: When hosting public dashboards, I want to limit total distinct anonymous devices to `N`, so that my Grafana database and compute resources cannot be exhausted by unbounded unique visitors.
- **JTBD 2 (Returning Anonymous Viewer)**: When revisiting a dashboard as an established anonymous user within 30 days, I want continued dashboard access even when the instance is at peak device capacity.

## Success Metrics
- **North Star**: Zero instances of database or memory exhaustion from anonymous session registration spikes when `device_limit` is configured.
- **Guardrail Metrics**:
  - Authenticated user p99 latency regression ≤ 0ms (no impact on non-anonymous traffic).
  - Anonymous session validation p95 latency ≤ 5ms on cache hits.
- **Instrumentation**: Usage stat `stats.anonymous.device.ui.count` and `authn.failedAuth` counter.

## Risks & Mitigations
- **Bypass via Header Omission**: Clients omitting `X-Grafana-Device-Id` bypass tracking completely ([pkg/services/anonymous/anonimpl/impl.go#L120-L122](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L120-L122)). *Mitigation*: Fall back to hashed ClientIP + User-Agent or reject anonymous auth if device ID is mandatory.
- **Cache Poisoning Bypass**: Premature local cache insertion on line 87 permits blocked devices on retry. *Mitigation*: Populate cache strictly after successful DB write.
- **Auth Path Blocking**: Moving DB count and writes into synchronous `Authenticate()` adds DB latency to the hot path ([pkg/services/anonymous/anonimpl/client.go#L44](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/client.go#L44)). *Mitigation*: Bound DB timeouts and optimize indexing.
- **Vendor Risk**: N/A: No third-party vendors or external SaaS providers introduced.

## Key Assumptions & Chief Architect Rulings
- **Assumptions**: `device_limit = 0` preserves legacy behavior (unlimited devices). `X-Grafana-Device-Id` is supplied by the Grafana frontend via FingerprintJS.
- **Chief Architect Ruling**: **REJECT DIFF — DO NOT SHIP AS IS**. The change introduces critical functional flaws (cache poisoning bypass, unauthenticated header omission bypass, TOCTOU race conditions), breaks Wire dependency injection ([pkg/server/wire.go#L375](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/server/wire.go#L375)), leaks dead code to the frontend, and omits settings documentation.

---

# PRD

## Verified Baseline
- **Base Commit**: `bdf895658f9bae5c7ecbc76a5e0b7c9454152ac8` | **Review Commit**: `0e8f42c6eaa432ae8907b39bfd88c10ad592fc35`.
- **Files Modified (11)**:
  - Frontend: `packages/grafana-data/src/types/config.ts`, `packages/grafana-runtime/src/config.ts`.
  - Backend API: `pkg/api/dtos/frontend_settings.go`, `pkg/api/frontendsettings.go`.
  - Settings: `pkg/setting/setting.go`.
  - Service: `pkg/services/anonymous/anonimpl/anonstore/database.go`, `database_test.go`, `api/api.go`, `client.go`, `impl.go`, `impl_test.go`.
- **Dependencies**: No new external dependencies added.

## Functional Requirements
- **FR-01 (Configuration Parsing)**: The system MUST read `auth.anonymous.device_limit` as an `int64` defaulting to `0` (disabled/unlimited) in [pkg/setting/setting.go#L1655](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/setting/setting.go#L1655).
- **FR-02 (Capacity Enforcement)**:
  - *Given* `device_limit > 0` and total active 30-day devices in `anon_device` is $\ge$ `device_limit`,
  - *When* an unregistered `X-Grafana-Device-Id` attempts authentication,
  - *Then* `CreateOrUpdateDevice` MUST return `ErrDeviceLimitReached` and `Authenticate()` MUST fail.
- **FR-03 (Existing Device Refresh)**:
  - *Given* `device_limit > 0` and total active devices is $\ge$ `device_limit`,
  - *When* an existing device with `updated_at` within the last 30 days connects,
  - *Then* `updateDevice` MUST update `updated_at` to `time.Now()` and return no error.
- **FR-04 (Cache Coherence on Failure)**:
  - *Given* an anonymous request rejected by `ErrDeviceLimitReached`,
  - *When* subsequent requests arrive from that same device ID,
  - *Then* `localCache` MUST NOT have cached the device ID, and subsequent requests MUST continue to be rejected.

## Non-Functional Requirements
- **NFR-Performance**: Anonymous authentication with local cache hit MUST resolve in $\le 1\text{ms}$. Cache-miss DB transaction MUST complete in $\le 20\text{ms}$ at p95.
- **NFR-Reliability**: DB retries in `updateDevice` MUST NOT mutate shared query slice arguments ([pkg/services/anonymous/anonimpl/anonstore/database.go#L80-L85](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L80-L85)).
- **NFR-Security**: Clients MUST NOT bypass device limits by omitting the `X-Grafana-Device-Id` header.
- **NFR-Accessibility**: N/A: Backend authentication and rate-limiting change with no user-facing UI modifications.
- **NFR-i18n**: N/A: No internationalized strings or locale-specific data introduced.
- **NFR-Cost**: Zero infrastructure cost delta; bounds DB storage growth.

## Invariants & Architecture Compliance
- **Dependency Injection**: Services MUST register via Wire without dangling or unbound parameters. Direct instantiation in [pkg/services/anonymous/anonimpl/impl.go#L43](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L43) while leaving [pkg/server/wire.go#L375](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/server/wire.go#L375) violates DI consistency.
- **Cache Correctness**: Cache insertions MUST represent verified persistence, not speculative attempts.

## Engineering Standards Compliance
- **00 Manifest & 01 Architecture §2**: Direct instantiation of `ProvideAnonDBStore` bypasses the DI boundary declared in `pkg/server/wire.go`.
- **02 Coding Practices §1.1 (SRP)**: `tagDeviceUI` violates SRP and consistency by recording cache hits before side-effecting persistence completes.
- **02 Coding Practices §3 (File Size Limits)**: All 11 changed files remain under the 250-line limit (`database.go` is 185 lines, `impl.go` is 182 lines, `client.go` is 80 lines).
- **02 Coding Practices §6 (Testing Expectations)**: Breached. Unit tests for `Authenticate()` with `ErrDeviceLimitReached` are absent in `client_test.go`.
- **03 Documentation §6**: Breached. Configuration option `device_limit` is missing from `conf/defaults.ini`.

## Standards & Compliance
- **Security**: Device fingerprinting prevents unauthorized capacity exhaustion. However, client-generated IDs permit spoofing.
- **Privacy**: Stores IP and User-Agent with 61-day retention (`DeleteDevicesOlderThan`).
- **Reliability & Rollback**: Safe revert path via setting `device_limit = 0` without restarts or migrations.

## Test Plan
- **Repro Test (Cache Poisoning)**: Test `TagDevice` when `s.deviceLimit = 1`. First call with new device fails with `ErrDeviceLimitReached`. Second call with identical device ID MUST fail, not succeed via cache hit.
- **Repro Test (Wire Gen)**: Verify `make gen-go` or `wire ./pkg/server` completes without unresolved dependencies.
- **Automated Unit Suite**: Add tests in `client_test.go` verifying `Authenticate()` returns `ErrDeviceLimitReached` and logs warning.
- **Regression Gates**: `anonstore/database_test.go`, `anonimpl/impl_test.go`, and `anonimpl/client_test.go`.

## Traceability
| Requirement | Implementation Target | Verification Test |
| :--- | :--- | :--- |
| FR-01 (Setting) | `pkg/setting/setting.go:1655` | `setting_test.go` |
| FR-02 (Limit Reached) | `anonstore/database.go:110-117` | `TestIntegrationBeyondDeviceLimit` |
| FR-03 (Existing Refresh) | `anonstore/database.go:73-103` | `TestIntegrationAnonStore_UpdateAtLimit` (New) |
| FR-04 (Cache Safety) | `anonimpl/impl.go:80-97` | `TestAnonDeviceService_CachePoisoning` (New) |

## Observability & Operability
- **Telemetry**: Add counter metric `grafana_anonymous_device_limit_exceeded_total`.
- **SLI/SLO**: Monitor `authn.failedAuth` error rate.
- **Runbook**: If legitimate anonymous users encounter 401 errors, set `[auth.anonymous] device_limit = 0` to disable quota instantly.

## Rollout, Flagging & Rollback
- **Rollout**: Default `device_limit = 0` (feature dormant). Operators opt in by setting a positive integer.
- **Kill Switch**: Set `device_limit = 0` in INI or environment variable `GF_AUTH_ANONYMOUS_DEVICE_LIMIT=0`.
- **Rollback**: Clean git revert of the 11 files; zero database schema rollbacks required.

## Dependencies & Supply Chain
- N/A: No new external libraries or packages added.

## Unverified Claims
- *Claim 1*: "Behavior is handled outside this repository / in the frontend." The diff modifies `packages/grafana-data` and `packages/grafana-runtime` to expose `anonymousDeviceLimit`, but no frontend code consumes it. *Verification*: Grep codebase for `config.anonymousDeviceLimit` usage.
- *Claim 2*: "Tagging is safe on the synchronous request path." Moving `TagDevice` from a background goroutine to `client.go:44` assumes negligible DB latency. *Verification*: Benchmark `Authenticate()` throughput under concurrent cache misses.

---

# Executive Summary

The proposed change adds a configurable `device_limit` to Grafana's anonymous authentication to guard against capacity exhaustion. While the intent addresses a legitimate operational problem, **the Engineering Council unanimously rules: DO NOT SHIP AS IS**.

### Critical Defect Summary
1. **Cache Poisoning Defect ([impl.go:87](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L87))**: `tagDeviceUI` caches the device key in memory *before* calling `CreateOrUpdateDevice`. When a request is rejected for exceeding the device limit, the key remains cached. On the device's immediate next request, the cache hit bypasses database checks and grants authentication, rendering the limit useless.
2. **Trivial Header Omission Bypass ([impl.go:120](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L120))**: Requests without `X-Grafana-Device-Id` immediately return `nil` and authenticate without being counted or restricted.
3. **Broken Dependency Injection ([wire.go:375](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/server/wire.go#L375))**: `ProvideAnonDBStore` now expects `deviceLimit int64`, breaking Wire server compilation.
4. **Auth Hot-Path Latency ([client.go:44](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/client.go#L44))**: Converting device tagging from an asynchronous goroutine to a blocking synchronous call executes full DB table counts on cache misses directly in the request authentication path.
5. **Dead Frontend Code & Missing Docs**: Exposes `anonymousDeviceLimit` to frontend settings with zero UI implementation, and omits the setting from `conf/defaults.ini`.

The branch requires remediation of cache sequencing, header validation, Wire bindings, and unit test coverage before re-review.


## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by lead_pm, draft v1): When auth.anonymous.devicelimit  0 and a client sends no X-Grafana-Device-Id header, should the server reject anonymous authentication, fall back to a server-side device fingerprint (e.g. IP + User-Agent hash), or allow untracked access?
  RULING: When auth.anonymous.devicelimit  0, a missing or empty X-Grafana-Device-Id MUST fail anonymous authentication with an error and MUST insert no anondevice row; when devicelimit is 0 the same request MUST authenticate and stay untracked. Check: integration test with devicelimit=1 and no header expects an error and ListDevices count 0; with devicelimit=0 and no header expects success and count 0. — Untracked access makes the quota unenforceable, and an IP plus User-Agent fingerprint is a second identity scheme this change does not contain. Fail closed on missing identity (outcome-wrapped guards) and keep a single device key (simplicity, single source of truth).
- R2 (asked by lead_pm, draft v1): When anonymous device limit is exceeded, should ContextHandler map the error to HTTP 429 (Too Many Requests) with a descriptive payload or retain generic HTTP 401 (Unauthorized)?
  RULING: ErrDeviceLimitReached MUST map to HTTP 429 with stable code anonymous-device-limit and a message that the anonymous device limit is reached, and the body MUST leave out the configured limit and the live device count; every other anonymous auth error MUST keep its existing status. Check: handler test asserts status 429, JSON code anonymous-device-limit, and no configured-limit value; a non-quota auth failure stays 401. — A device quota is a capacity refusal, so 429 (RFC 6585, RFC 9457) stays distinct from credential failure for the auth SLI and the kill-switch runbook. Leaving the numbers out keeps the response least-privilege (OWASP) and machine-checkable.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371) is a clean, read-only checkout at commit 0e8f42c6eaa432ae8907b39bfd88c10ad592fc35. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.