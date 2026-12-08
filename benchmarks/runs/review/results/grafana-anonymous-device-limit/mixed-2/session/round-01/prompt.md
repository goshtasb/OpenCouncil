# Council Round 1 of at most 2 — Session 20261115193921-review-pr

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

## Executive Summary
Provides administrators with the ability to cap active unique anonymous devices over a rolling 30-day window via `auth.anonymous.device_limit`. This prevents resource exhaustion and licensing compliance breaches while preserving open dashboard access within bounded operational limits.

## Problem Statement & Impact
Grafana instances with `auth.anonymous.enabled = true` currently allow unbounded anonymous device growth. Anonymous session tagging was implemented as fire-and-forget asynchronous telemetry (`pkg/services/anonymous/anonimpl/client.go:42`). Uncapped usage exposes deployments to database connection exhaustion, elevated compute overhead, and unmetered license consumption.

## Solution & Scope
- **In Scope**:
  - Configuration directive `device_limit` under `[auth.anonymous]` (`pkg/setting/setting.go:1655`).
  - DTO and frontend settings transmission of `anonymousDeviceLimit` (`pkg/api/dtos/frontend_settings.go:195`, `packages/grafana-data/src/types/config.ts:200`).
  - Rolling 30-day active device counting and updates in SQL store (`pkg/services/anonymous/anonimpl/anonstore/database.go:16, 110`).
  - Synchronous gating during authentication rejecting unrecorded devices when capacity is exhausted (`pkg/services/anonymous/anonimpl/client.go:45`).
- **Explicitly Out of Scope**:
  - Frontend limit-reached UI banners or blocking modals (`public/` contains zero consumption of `anonymousDeviceLimit`).
  - Server-side fingerprinting or IP fallback when `X-Grafana-Device-Id` is missing (`pkg/services/anonymous/anonimpl/impl.go:120`).

## User Journeys & Jobs-to-be-Done
- **JTBD 1 (Operator)**: As an administrator, configure `device_limit = 100` so that unmetered client growth cannot exhaust backend resources.
- **JTBD 2 (Active Anonymous Device)**: When a device active within the last 30 days reconnects during saturation, its timestamp refreshes and access continues uninterrupted.
- **JTBD 3 (Excess Anonymous Device)**: When a new device attempts connection after active devices reach `device_limit`, authentication is refused.

## Success Metrics
- **North Star Metric**: 100% enforcement fidelity: Active devices within a rolling 30-day window never exceed `device_limit`.
- **Guardrail Metrics**:
  - Anonymous authentication latency overhead < 10ms p95.
  - 0% false rejections of existing active devices within the 30-day window.
- **Instrumentation**: Telemetry counter `stats.anonymous.device.ui.count` (`impl.go:76`) and auth failure metrics (`authnimpl/service.go:220`).

## Risks & Mitigations
- **Cache Poisoning Bypass**: `localCache.SetDefault` called prior to database insert allows rejected clients to bypass limits on retry (`impl.go:87`). *Mitigation*: Populate cache only after successful persistence.
- **Header Omission**: Clients omitting `X-Grafana-Device-Id` bypass checks entirely (`impl.go:120`). *Mitigation*: Reject or assign fallback IDs when limit is positive.
- **Auth Path Contention**: Synchronous `SELECT COUNT(*)` on every unauthenticated request creates database lock contention (`client.go:44`). *Mitigation*: Introduce short-lived cached device counters.

## Key Assumptions & Chief Architect Rulings
- Device identity is assumed strictly derived from client-sent `X-Grafana-Device-Id` generated by FingerprintJS (`public/app/core/services/backend_srv.ts:161`).
- Chief Architect Binding Ruling: DO NOT SHIP in current state due to fatal cache bypass, broken Wire DI, and TOCTOU concurrency race.

# PRD

## Verified Baseline
- Repository: Grafana OSS (`0e8f42c6eaa432ae8907b39bfd88c10ad592fc35`).
- Diff touches 11 files across `packages/grafana-data`, `packages/grafana-runtime`, `pkg/api`, `pkg/services/anonymous`, and `pkg/setting`.

## Unverified Claims
- "Anonymous device limit is enforced": Unverified for clients omitting `X-Grafana-Device-Id` (`impl.go:120`). Test needed: Request without header when limit is saturated.
- "Frontend settings communicate limit": Unverified; frontend types are updated (`config.ts:200`) but no UI component consumes them. Test needed: Verify user feedback on limit exhaustion.

## Functional Requirements
- **FR-1 (Config Parsing)**: When `[auth.anonymous]` defines `device_limit = N`, the server MUST parse `N` as `int64` (default `0` = disabled) (`pkg/setting/setting.go:1655`).
  - *Given* `device_limit = 50`, *When* Grafana initializes, *Then* `cfg.AnonymousDeviceLimit` MUST equal 50.
- **FR-2 (Active Device Refresh)**:
  - *Given* an active device updated within 30 days and count >= `device_limit`, *When* authenticating, *Then* store MUST update `updated_at` and return `nil` (`pkg/services/anonymous/anonimpl/anonstore/database.go:73`).
- **FR-3 (Limit Rejection)**:
  - *Given* count >= `device_limit` and a new device ID, *When* authenticating, *Then* store MUST return `ErrDeviceLimitReached` (`database.go:96`).
- **FR-4 (Cache Integrity)**:
  - *Given* a device rejected with `ErrDeviceLimitReached`, *When* a subsequent request arrives with the same ID, *Then* it MUST NOT be authenticated via local cache (`pkg/services/anonymous/anonimpl/impl.go:87`).
- **FR-5 (Dependency Injection)**:
  - `AnonStore` MUST be injected via Wire without unresolvable scalar dependencies or bypassed constructors (`pkg/server/wire.go:375`, `impl.go:43`).

## Non-Functional Requirements
- **NFR-1 (Performance)**: Synchronous tagging overhead MUST remain < 15ms p99 on indexed SQL queries (`database.go:61, 80`).
- **NFR-2 (Security)**: Stripping or tampering with `X-Grafana-Device-Id` MUST NOT permit unmetered anonymous access when `device_limit > 0`.
- **NFR-3 (Reliability)**: Database timeouts during count queries MUST NOT panic the authentication pipeline.
- **NFR-4 (Accessibility / i18n / Cost)**: N/A: Backend authentication and database changes; no UI or paid cloud resources added.

## Invariants & Architecture Compliance
- S-01 Architecture §2.2 & §2.3: Violates module boundaries; `impl.go:43` constructs concrete `anonstore.ProvideAnonDBStore` internally rather than injecting interface.
- S-02 Coding Practices §1.5 (DIP): Direct constructor coupling violates dependency inversion.
- S-02 Coding Practices §2: Impure cache mutation before store confirmation violates core/shell isolation.

## Engineering Standards Compliance
- `00-manifest.md`: Standards S-01, S-02, S-03 evaluated.
- `01-architecture.md` §2: Failed by bypassing `AnonStore` abstraction in `impl.go:43` and leaving invalid binding in `wire.go:375`.
- `02-coding-practices.md` §1.5: Failed by coupling service to concrete store provider.
- `02-coding-practices.md` §3: Passed; modified files adhere to file size limits (<250 lines).
- `03-documentation.md`: Failed; undocumented synchronous blocking on critical auth path.

## Standards & Compliance
- Data Minimization: Stores `device_id`, IP, user agent (`database.go:26-33`). Cleaned up after 61 days (`impl.go:27`).

## Test Plan
- **Unit / Repro**:
  - `TestAnonDeviceService_CacheEvictionOnLimit`: Verify `localCache` does not retain key on `ErrDeviceLimitReached` (`impl.go:87`).
  - `TestAnonDeviceStore_ExistingDeviceUpdate`: Test existing device update at limit saturation (`pkg/services/anonymous/anonimpl/anonstore/database_test.go:51`).
  - `TestAnonymous_Authenticate_LimitReached`: Test `Authenticate` error mapping on `ErrDeviceLimitReached` (`pkg/services/anonymous/anonimpl/client_test.go:19`).
- **Regression Gates**:
  - Run `wire gen ./pkg/server` to verify DI integrity.
  - Concurrency test (50 parallel clients) verifying active devices never exceed `device_limit` (preventing TOCTOU).

## Traceability
- FR-1 -> `pkg/setting/setting.go:1655`
- FR-2 -> `pkg/services/anonymous/anonimpl/anonstore/database_test.go`
- FR-3 -> `pkg/services/anonymous/anonimpl/anonstore/database_test.go:TestIntegrationBeyondDeviceLimit`
- FR-4 -> `pkg/services/anonymous/anonimpl/impl_test.go:TestIntegrationAnonDeviceService_localCacheSafety` (Needs update)
- FR-5 -> `pkg/server/wire.go:375` validation

## Observability & Operability
- Telemetry: Add `auth.anonymous.device_limit_rejected_total` metric.
- Logging: Log structured debug/warn events with device ID on rejection (`client.go:49`).
- Runbook: In DB contention incidents, set `device_limit = 0` to immediately disable gating.

## Rollout, Flagging & Rollback
- Progressive Delivery: Controlled by `device_limit` config (default `0` = disabled).
- Kill Switch: Set `device_limit = 0` in `grafana.ini` to bypass checks without restart.
- Rollback: Revert commit `0e8f42c6eaa432ae8907b39bfd88c10ad592fc35`.

## Dependencies & Supply Chain
- N/A: No new dependencies introduced.

# Executive Summary

### Synthesis & Council Verdicts
- **Principal Product Manager (Verdict: REJECT)**:
  The feature targets an essential operational requirement (capping anonymous device sprawl), but cannot ship. Exposing `anonymousDeviceLimit` to the frontend without UI error handling yields silent auth failures (redirect to login) with no indication that limits were exceeded. More critically, anonymous requests without `X-Grafana-Device-Id` bypass the limit entirely, rendering the feature ineffective against non-browser traffic or simple script evasion.
- **Staff Systems Engineer / Chief Engineer (Verdict: REJECT)**:
  Codebase analysis reveals multiple blocking defects:
  1. *Cache Poisoning Bypass* (`pkg/services/anonymous/anonimpl/impl.go:87`): `localCache.SetDefault` is set before calling `CreateOrUpdateDevice`. When rejected with `ErrDeviceLimitReached`, the key remains cached; the client's next request is allowed through, completely bypassing enforcement.
  2. *Broken Wire DI* (`pkg/server/wire.go:375`, `database.go:52`): Adding `deviceLimit int64` to `ProvideAnonDBStore` breaks Wire code generation (unbound scalar). `impl.go:43` bypasses DI by instantiating the store directly.
  3. *Auth Path Degradation* (`pkg/services/anonymous/anonimpl/client.go:44`): Changing tagging from async goroutines to blocking DB transactions executes a range `SELECT COUNT(*)` on every request, creating severe latency and lock contention.
  4. *TOCTOU Concurrency Race* (`database.go:110`): Unsynchronized count and insert allows concurrent requests to exceed `device_limit`.
  5. *Window Mismatch* (`database.go:16` vs `impl.go:27`): 30-day active window vs 61-day retention permanently locks out lapsed devices (31–61 days old) when saturated.
- **Chief Architect Ruling (DO NOT SHIP)**:
  This change is rejected. It must NOT ship until: (1) cache mutation is moved after successful store writes, (2) missing header behavior is securely handled, (3) Wire DI contracts are restored per S-02 §1.5, and (4) concurrency races in limit checks are resolved.


## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by lead_pm, draft v1): When auth.anonymous.devicelimit is configured ( 0), must incoming requests lacking the X-Grafana-Device-Id header be rejected with 401/403 or permitted anonymously without counting?
  RULING: When cfg.AnonymousDeviceLimit  0, Anonymous.Authenticate MUST return (nil, ErrAnonymousDeviceUnidentified) if X-Grafana-Device-Id is absent or blank, MUST NOT insert or update any anondevice row, and the authn HTTP boundary MUST respond 401; when AnonymousDeviceLimit == 0, that same request MUST still receive an anonymous identity and MUST NOT be counted. Assert with TestAnonymousAuthenticateMissingDeviceHeader: limit  0 yields errors.Is(err, ErrAnonymousDeviceUnidentified), a nil identity, an unchanged CountDevices, and HTTP 401; limit == 0 yields a non-nil anonymous identity and a nil error. — Outcome-Wrapped Guards require a positive device cap to fail closed when the caller cannot be identified, because granting anonymous access without counting makes the cap unenforceable. The failure is unauthenticated and therefore HTTP 401 (RFC 9110); devicelimit 0 keeps the existing anonymous-identity path (least privilege, proportionality).

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.vhxcnj/h/projects/app-d74a2221/review-worktrees/1794771561518-9361) is a clean, read-only checkout at commit 0e8f42c6eaa432ae8907b39bfd88c10ad592fc35. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.