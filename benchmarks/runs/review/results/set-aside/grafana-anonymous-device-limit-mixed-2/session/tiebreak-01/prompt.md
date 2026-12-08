# Council Tie-Break — Session 20261115021045-review-pr, Round 1

## Task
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

## Current Draft
# Product Brief

## Executive Summary
This change introduces a configurable maximum active device limit (`[auth.anonymous] device_limit`) for anonymous access in Grafana, exposed to the frontend via `anonymousDeviceLimit` and enforced synchronously during anonymous authentication over a rolling 30-day active window (`anonymousDeviceExpiration`). However, the diff contains critical defects—most notably a local-cache bypass that admits rejected devices on their second request, broken Wire dependency injection, missing `X-Grafana-Device-Id` enforcement on unheadered requests, a check-then-act race condition, and incomplete test coverage—that MUST be fixed before shipping.

## Problem Statement & Impact
When `[auth.anonymous] enabled = true` (`pkg/setting/setting.go:1651`), Grafana previously tagged anonymous UI devices asynchronously in a background goroutine (`pkg/services/anonymous/anonimpl/client.go:45-55` prior to diff) for telemetry only (`stats.anonymous.device.ui.count` in `pkg/services/anonymous/anonimpl/impl.go:75`), imposing no cap on concurrent/monthly active anonymous devices. Operators need a hard cap (`device_limit`) on unique active anonymous devices within a 30-day window.

The submitted implementation fails to enforce this cap reliably:
1. **Cache-Before-Write Bypass (`pkg/services/anonymous/anonimpl/impl.go:83-95`)**: `tagDeviceUI` calls `a.localCache.SetDefault(key, struct{}{})` at line 87 *before* `a.anonStore.CreateOrUpdateDevice(ctx, device)` at line 93. When a new device exceeds `deviceLimit` and receives `ErrDeviceLimitReached`, its key remains cached for 29 minutes (`impl.go:42`). Every subsequent request from that rejected device hits `a.localCache.Get(key)` (`impl.go:83-85`), returns `nil`, and is granted anonymous access (`pkg/services/anonymous/anonimpl/client.go:44-58`).
2. **Broken Wire DI Graph (`pkg/server/wire.go:375-376`, `pkg/services/anonymous/anonimpl/anonstore/database.go:52`, `pkg/services/anonymous/anonimpl/impl.go:37-43`)**: `ProvideAnonDBStore` was changed to require `deviceLimit int64`, and `ProvideAnonymousDeviceService` was changed to instantiate `anonstore.ProvideAnonDBStore` directly from `db.DB`, but `anonstore.ProvideAnonDBStore` remains registered in `pkg/server/wire.go:375-376` without an `int64` provider.
3. **Unheadered / Unparseable-IP Bypass (`pkg/services/anonymous/anonimpl/impl.go:119-129`)**: Requests omitting `X-Grafana-Device-Id` (including initial browser page loads before `FingerprintJS` resolves in `public/app/core/services/backend_srv.ts:95-103,159-162`, or direct API requests) return `nil` at `impl.go:121`, bypassing `device_limit`.
4. **TOCTOU Race & MySQL Zero-Row False Positive (`pkg/services/anonymous/anonimpl/anonstore/database.go:73-118`)**: `CountDevices` (`database.go:110`) and `INSERT` (`database.go:149-153`) run in separate DB sessions without a transaction or lock, allowing concurrent requests to exceed `deviceLimit`. In `updateDevice` (`database.go:85-97`), `rowsAffected == 0` returns `ErrDeviceLimitReached`, which can misfire on MySQL if `updated_at` (second precision) and metadata are unchanged within the same second, or when `untagDevice` (`impl.go:100-115`) deletes a device on login without evicting `localCache`.
5. **Missing Default Config & Unused Frontend Setting (`conf/defaults.ini:581-593`, `packages/grafana-data/src/types/config.ts:200`, `pkg/api/dtos/frontend_settings.go:195`)**: `device_limit` is missing from `conf/defaults.ini`, preventing standard env-var override discovery, and `FrontendSettingsDTO.AnonymousDeviceLimit` serializes `0` (`int64`) while `GrafanaConfig` types it as `number | undefined` with no frontend consumer in this checkout.

## Solution & Scope
- **In Scope**:
  - Parse `[auth.anonymous] device_limit` (`int64`, default `0` = unlimited) in `pkg/setting/setting.go:375,1655` and declare it in `conf/defaults.ini:581-593`.
  - Expose `anonymousDeviceLimit` in `FrontendSettingsDTO` (`pkg/api/dtos/frontend_settings.go:195`, `pkg/api/frontendsettings.go:198`) and frontend config (`packages/grafana-data/src/types/config.ts:200`, `packages/grafana-runtime/src/config.ts:97`).
  - Enforce `deviceLimit > 0` synchronously during `Anonymous.Authenticate` (`pkg/services/anonymous/anonimpl/client.go:44-50`) over a 30-day window (`anonymousDeviceExpiration = 30 * 24 * time.Hour` in `database.go:16` and `api.go:18`).
  - Fix cache ordering in `tagDeviceUI` (`impl.go:80-98`), cache eviction in `untagDevice` (`impl.go:100-115`), Wire DI binding (`pkg/server/wire.go:375-376`, `impl.go:36-45`, `database.go:52-54`), atomic DB limit enforcement (`database.go:73-156`), and integration/unit tests (`database_test.go`, `impl_test.go`, `client_test.go`).
- **Out of Scope**:
  - UI components rendering `anonymousDeviceLimit` (none exist in `public/app/features/admin/UserListAnonymousPage.tsx` or `AnonUsersTable.tsx`).
  - Schema migrations (`anon_device` table already exists in `pkg/services/sqlstore/migrations/anonservice/migrations.go:5-25`).

## User Journeys & Jobs-to-be-Done
1. **Instance Administrator**: Sets `[auth.anonymous] device_limit = N` so at most `N` unique devices active within the last 30 days can authenticate anonymously.
2. **Existing Anonymous Device**: Sends requests with a known `X-Grafana-Device-Id` updated within 30 days; continues to authenticate and refreshes `updated_at`, `client_ip`, and `user_agent` even when `count >= device_limit`.
3. **Excess Anonymous Device**: Attempts anonymous access when `count >= device_limit`; receives authentication denial (`ErrDeviceLimitReached` -> HTTP 401/redirect via `pkg/middleware/auth.go:37-51`) on the first and all subsequent requests until capacity frees up.

## Success Metrics
- **North Star**: 0 anonymous authentications granted to new `X-Grafana-Device-Id` values when active 30-day device count `>= AnonymousDeviceLimit` (baseline: unlimited; target: 100% enforcement across retries).
- **Guardrail Metrics**:
  - `authn.Authenticate` latency for cached active anonymous devices MUST remain `< 1ms` p99 via `localCache` (`impl.go:83`).
  - Existing telemetry `stats.anonymous.device.ui.count` (`impl.go:76`) and `GET /api/anonymous/devices` (`pkg/services/anonymous/anonimpl/api/api.go:70`) MUST remain accurate within `[now - 30d, now]`.
  - Prioritize fixes before merge via Cost of Delay: shipping the `localCache` bypass completely negates the feature's security/licensing boundary on the second request.

## Risks & Mitigations
- **LocalCache Poisoning on Rejection**: Move `a.localCache.SetDefault(key, struct{}{})` in `pkg/services/anonymous/anonimpl/impl.go:87` to execute *only after* `a.anonStore.CreateOrUpdateDevice(ctx, device)` returns `nil`, and delete `key` from `localCache` in `untagDevice` (`impl.go:111`).
- **Synchronous DB Latency on Auth Path**: `Anonymous.Authenticate` now calls `TagDevice` synchronously (`client.go:44`); `localCache` (29m TTL) bounds DB writes for accepted devices, while rejected devices query `CountDevices` (indexed on `updated_at` in `migrations.go:18`).
- **Wire Build Breakage**: Restore `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg) *AnonDBStore` or remove unused `anonstore.ProvideAnonDBStore` binding from `pkg/server/wire.go:375-376` while keeping `AnonStore` interface injection in `ProvideAnonymousDeviceService`.

## Key Assumptions & Chief Architect Rulings
- `device_limit <= 0` means no limit is enforced (`database.go:109`).
- Requests without `X-Grafana-Device-Id` currently return `nil` in `TagDevice` (`impl.go:120-122`); see Unverified Claims.

---

# PRD

## Verified Baseline
- Commit: `3e3993cd1304ce6f8db5a0a3cbb50c5e126425b1` (11 changed files in diff).
- Schema: `anon_device` table with unique index on `device_id` and index on `updated_at` (`pkg/services/sqlstore/migrations/anonservice/migrations.go:6-24`).
- Auth flow: `ContextHandler.Middleware` (`pkg/services/contexthandler/contexthandler.go:116`) -> `authnimpl.Service.Authenticate` (`pkg/services/authn/authnimpl/service.go:190`) -> `Anonymous.Authenticate` (`pkg/services/anonymous/anonimpl/client.go:30`).

## Unverified Claims
1. **Claim**: Frontend or upstream callers handle `anonymousDeviceLimit` from `/api/frontend/settings` (`pkg/api/frontendsettings.go:198`, `packages/grafana-data/src/types/config.ts:200`).
   - **Verification before merge**: Grep repository for `anonymousDeviceLimit`; either wire it into UI/boot-config tests (`pkg/api/frontendsettings_test.go`) or confirm contract with consuming plugin/UI.
2. **Claim**: Every anonymous UI request carries `X-Grafana-Device-Id` (`public/app/core/services/backend_srv.ts:159-162`), so `if deviceID == "" { return nil }` (`pkg/services/anonymous/anonimpl/impl.go:120-122`) is safe.
   - **Verification before merge**: Initial HTML navigation requests and pre-FingerprintJS requests lack `X-Grafana-Device-Id`. Verify whether unheadered requests are intentionally exempt or must be blocked/cookied when `AnonymousDeviceLimit > 0`.

## Functional Requirements
- **FR-1 (Config Parsing)**: The system MUST read `[auth.anonymous] device_limit` as `int64` with default `0` (`pkg/setting/setting.go:375,1655`) and define `device_limit = 0` in `conf/defaults.ini:593`.
  - *Given* `device_limit = 5` in INI or `GF_AUTH_ANONYMOUS_DEVICE_LIMIT=5`, *When* `readAuthSettings` runs, *Then* `cfg.AnonymousDeviceLimit` MUST equal `5`.
- **FR-2 (Frontend Settings Exposure)**: `getFrontendSettings` MUST populate `AnonymousDeviceLimit` from `hs.Cfg.AnonymousDeviceLimit` (`pkg/api/frontendsettings.go:198`, `pkg/api/dtos/frontend_settings.go:195`), and `GrafanaConfig` MUST type `anonymousDeviceLimit?: number` (`packages/grafana-data/src/types/config.ts:200`, `packages/grafana-runtime/src/config.ts:97`).
  - *Given* `cfg.AnonymousDeviceLimit = 10`, *When* `GET /api/frontend/settings` is called, *Then* JSON field `"anonymousDeviceLimit"` MUST equal `10`.
- **FR-3 (Store Device Limit Enforcement)**: When `deviceLimit > 0` and active devices in `[now - 30d, now + 1m]` are `>= deviceLimit`, `AnonDBStore.CreateOrUpdateDevice` (`pkg/services/anonymous/anonimpl/anonstore/database.go:105-118`) MUST update an existing device whose `updated_at` is within `[now - 30d, now + 1m]` and return `ErrDeviceLimitReached` if the `device_id` does not exist or is expired (`database.go:73-103`).
  - *Given* `deviceLimit = 1` and Device A was updated 1 hour ago, *When* Device B calls `CreateOrUpdateDevice`, *Then* it MUST return `ErrDeviceLimitReached`; *When* Device A calls `CreateOrUpdateDevice`, *Then* it MUST return `nil` and update Device A.
- **FR-4 (Cache Integrity on Limit Rejection & Login Untag)**: `AnonDeviceService.tagDeviceUI` (`pkg/services/anonymous/anonimpl/impl.go:80-98`) MUST NOT insert `key` into `localCache` when `CreateOrUpdateDevice` returns an error, and `untagDevice` (`impl.go:100-115`) MUST delete the device's cache key from `localCache` upon login.
  - *Given* `deviceLimit = 1` is reached, *When* a new Device B calls `TagDevice` twice in succession, *Then* BOTH calls MUST return `ErrDeviceLimitReached`.
- **FR-5 (Synchronous Auth Rejection)**: `Anonymous.Authenticate` (`pkg/services/anonymous/anonimpl/client.go:44-50`) MUST call `TagDevice` synchronously with request context `ctx`; if `errors.Is(err, anonstore.ErrDeviceLimitReached)`, it MUST return `nil, err` without authenticating.
  - *Given* `TagDevice` returns `ErrDeviceLimitReached`, *When* `Anonymous.Authenticate` executes, *Then* it MUST return `nil` identity and `ErrDeviceLimitReached`.

## Non-Functional Requirements
- **NFR-1 (Performance)**: Cached `TagDevice` execution MUST complete in `< 1ms` p99; uncached `CreateOrUpdateDevice` MUST execute at most 2 indexed SQL statements using `anon_device.device_id` and `anon_device.updated_at` indices (`migrations.go:17-18`) within the request `ctx` deadline.
- **NFR-2 (Reliability & Concurrency)**: `CreateOrUpdateDevice` (`database.go:105-156`) MUST execute `CountDevices` and `updateDevice`/upsert within a single `WithTransactionalDbSession` (or use `time.Now().UTC()` consistently in `updateDevice` WHERE bounds `database.go:80-81`) so clock skew in `device.UpdatedAt` or concurrent callers cannot corrupt enforcement.
- **NFR-3 (Security & Privacy)**: `ClientIP` and `UserAgent` (`database.go:29-30`) are retained up to `keepFor = 61d` (`impl.go:27,170`); `ErrDeviceLimitReached` MUST fail closed in `Anonymous.Authenticate`.
- **NFR-4 (Accessibility & i18n)**: `N/A: No UI markup or user-facing strings are added or modified in this diff.`

## Invariants & Architecture Compliance
- **Wire DI Invariant (`pkg/server/wire.go:375-376`, `pkg/services/anonymous/anonimpl/impl.go:36-45`)**: `ProvideAnonDBStore` MUST accept `(sqlStore db.DB, cfg *setting.Cfg)` so Wire can construct `anonstore.AnonStore` and inject the `anonstore.AnonStore` interface into `ProvideAnonymousDeviceService`, preserving Dependency Inversion.
- **Expiration Window Consistency**: Both `pkg/services/anonymous/anonimpl/anonstore/database.go:16` and `pkg/services/anonymous/anonimpl/api/api.go:18` use `anonymousDeviceExpiration = 30 * 24 * time.Hour`.

## Engineering Standards Compliance
- **S-00 Manifest**: Full-stack change; S-01, S-02, and S-03 apply.
- **S-01 Architecture §2.2 & §4**: Keep `AnonStore` interface boundary between `anonimpl` and `anonstore`.
- **S-02 Coding Practices §1.5 (DIP)**: Fix `ProvideAnonymousDeviceService` (`impl.go:36-43`) to depend on the `anonstore.AnonStore` abstraction rather than constructing `anonstore.ProvideAnonDBStore` directly.
- **S-02 Coding Practices §3 (File-Size Limits)**: All modified files in `pkg/services/anonymous/` are `< 250` lines (`database.go`: 185, `impl.go`: 182, `client.go`: 80, `api.go`: 96). Pre-existing legacy config files (`pkg/setting/setting.go`, `pkg/api/frontendsettings.go`, `packages/grafana-runtime/src/config.ts`) exceed 250 lines and receive single-line field additions only.
- **S-02 Coding Practices §5 & §6 (Error Handling & Testing)**: Handle `ErrDeviceLimitReached` explicitly at the auth client boundary and add missing unit/integration tests.
- **S-03 Documentation §5**: Update `conf/defaults.ini` comments for `device_limit`.

## Standards & Compliance
- **Security/Privacy**: Prevents unbounded anonymous session proliferation when `device_limit > 0`.
- **Rollback**: Setting `[auth.anonymous] device_limit = 0` immediately disables limit enforcement without DB changes.

## Test Plan
1. `TestIntegrationBeyondDeviceLimit` (`pkg/services/anonymous/anonimpl/anonstore/database_test.go:51-70`):
   - Verify creating Device 1 succeeds (`limit = 1`).
   - Verify updating Device 1 when at limit (`limit = 1`) succeeds (`NoError`) and updates `updated_at`/`client_ip`.
   - Verify creating Device 2 when Device 1 is active returns `ErrDeviceLimitReached`.
   - Verify creating Device 2 when Device 1's `updated_at` is older than `30 * 24 * time.Hour` succeeds.
2. `TestIntegrationDeviceService_DeviceLimitAndCache` (`pkg/services/anonymous/anonimpl/impl_test.go`):
   - Verify that when `cfg.AnonymousDeviceLimit = 1`, a second distinct device gets `ErrDeviceLimitReached` on **both** its first and second `TagDevice` calls (proving `localCache` does not cache failed tags).
3. `TestAnonymous_Authenticate_DeviceLimit` (`pkg/services/anonymous/anonimpl/client_test.go:19-69`):
   - Extend `anontest.FakeService.TagDevice` (`pkg/services/anonymous/anontest/fake.go:23-25`) to return `f.ExpectedError`, and verify `Anonymous.Authenticate` returns `nil, anonstore.ErrDeviceLimitReached` when `TagDevice` fails with `ErrDeviceLimitReached`, and succeeds (logging warning) on other `TagDevice` errors.

## Traceability
| Requirement | Test |
| --- | --- |
| FR-1, FR-2 | `pkg/api/frontendsettings_test.go` (`GetFrontendSettings`) |
| FR-3, NFR-2 | `pkg/services/anonymous/anonimpl/anonstore/database_test.go:TestIntegrationBeyondDeviceLimit` |
| FR-4, NFR-1 | `pkg/services/anonymous/anonimpl/impl_test.go:TestIntegrationDeviceService_DeviceLimitAndCache` |
| FR-5, NFR-3 | `pkg/services/anonymous/anonimpl/client_test.go:TestAnonymous_Authenticate` |

## Observability & Operability
- Logs: `authn.service` logs failed anonymous auth attempts (`pkg/services/authn/authnimpl/service.go:230`); `client.go:49` logs `Warn("Failed to tag anonymous session")` for non-limit errors.
- Metrics: `stats.anonymous.device.ui.count` (`impl.go:76`) reports active 30-day anonymous devices; `failedAuth` counter (`authnimpl/service.go:220`) increments on rejected requests.

## Rollout, Flagging & Rollback
- Opt-in via `[auth.anonymous] device_limit` (default `0` preserves existing behavior).
- Rollback by setting `device_limit = 0` or reverting commit.

## Dependencies & Supply Chain
`N/A: No new third-party dependencies are added in this diff.`

---

# Executive Summary
**Verdict: DO NOT SHIP AS IS.** While the PR's goal—enforcing a configurable 30-day active anonymous device limit (`[auth.anonymous] device_limit`)—is clear and well-scoped, `tagDeviceUI` (`pkg/services/anonymous/anonimpl/impl.go:87`) caches the device key in `localCache` *before* `CreateOrUpdateDevice` checks the limit, allowing any rejected device to bypass the limit on its second request for 29 minutes. Additionally, `ProvideAnonDBStore` (`pkg/services/anonymous/anonimpl/anonstore/database.go:52`) breaks the Wire provider signature in `pkg/server/wire.go:375`, `untagDevice` (`impl.go:111`) fails to evict `localCache`, `conf/defaults.ini` omits `device_limit`, and `client_test.go` / `impl_test.go` lack tests for limit rejection. Fix these defects before merging.


## Council Lead's Rationale
(The Lead recorded no separate rationale; see the draft.)

## Chief Engineer's Open Objections
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 6

I agree the PR itself should not ship as it is. The draft PRD also needs these changes before it can become the build spec:

1. **The draft's MySQL "zero rows updated" claim is wrong (Problem §4, NFR-2).** Grafana connects to MySQL with `clientFoundRows=true` (`pkg/services/sqlstore/sqlstore.go:287`, also pinned by the connection-string tests at `pkg/services/sqlstore/sqlstore_test.go:35,69,75,87,105`). With that setting, `RowsAffected` counts rows that matched, not rows that changed. So the check at `rowsAffected == 0` in `anonstore/database.go:93-95` does not misfire when the values are unchanged. **Change:** delete the MySQL half of §4. Keep only the check-then-act race and the "deleted at login but still cached" part.

2. **NFR-2's fix doesn't close the race, and the "or" lets two different things satisfy it.** `CountDevices` (`database.go:110`) and the insert (`database.go:149-153`) run in separate DB sessions. That race is real; I confirmed it by reading the code. But wrapping both in `WithTransactionalDbSession` does not stop two transactions from both seeing `count < limit` and both inserting. That holds at Postgres and MySQL default isolation, which is my understanding of how they behave; I didn't test it. The other option NFR-2 offers ("or use `time.Now().UTC()` consistently") only fixes the time bounds, not the race. **Change:** the PRD must say whether the limit is a hard cap or a soft one that concurrent requests can exceed. That decision goes to the Architect (see the question below). The requirement also needs a test: N parallel `CreateOrUpdateDevice` calls with `limit=1`, and a check that at most one new row is created (or at most a stated overshoot, if soft).

3. **NFR-1 can't be measured as written.** "<1ms p99" names no benchmark, metric or test harness, and none exists for `TagDevice`. The two-indexed-statements claim is also false when the limit is reached: that path runs the count plus the update. **Change:** turn it into a Go benchmark (`BenchmarkTagDevice_Cached`) with a stated threshold, or drop the number. Say "≤2 SQL statements when uncached and under the limit" and test it with a counting fake `db.DB`.

4. **A behaviour change for everyone is left unspecified.** `client.go:44` now calls `TagDevice` synchronously on the request path for **every** anonymous deployment, including `device_limit = 0`. The old code used a goroutine with a 2-minute timeout. So setting `device_limit = 0` does not restore the old behaviour, which contradicts the draft's rollback claim ("Rollback by setting `device_limit = 0`"). Also, with the cache written before the DB write (`impl.go:87` before `:93`), a request whose context is cancelled leaves the device cached but never stored for 29 minutes, which under-counts devices. **Change:** either (a) keep the async tagging when `AnonymousDeviceLimit <= 0` and test it, or (b) state the sync-for-all change and its latency cost. Fix the Rollback section either way.

5. **The traceability table and tests point at the wrong things.** FR-1 (config parsing) is mapped to `pkg/api/frontendsettings_test.go`. I found no test of `[auth.anonymous]` parsing in `pkg/setting/setting_test.go`. The env-var case (`GF_AUTH_ANONYMOUS_DEVICE_LIMIT`) only works if the key is in `conf/defaults.ini`, and lines 581-593 there have no `device_limit`. The draft is right on that point. **Change:** map FR-1 to a new `pkg/setting` test covering both the INI value and the env-var override. Map FR-2 alone to a frontend-settings test.

   Test plan item 3 also needs `anontest.FakeService.TagDevice` (`pkg/services/anonymous/anontest/fake.go:23-25`) to return `f.ExpectedError`. It returns `nil` today, so the existing `client_test.go:19` cannot exercise the rejection path. Keep that, and add a test pinning that untagging at login clears the cache entry (`impl.go:100-115`).

6. **The Wire fix is untested and has no green-build requirement.** `pkg/server/wire.go:375-376` still registers `anonstore.ProvideAnonDBStore`, which now takes an `int64` that nothing provides. Nothing obtains `anonstore.AnonStore` through Wire any more: `impl.go:43` builds the store directly, and `api.go:36` receives it as an argument. I could not run `wire`/`make gen-go` because there's no `go` on this machine, so a failed generation is my expectation, not something I saw. **Change:** keep the draft's `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg)` and re-inject `anonstore.AnonStore` into `ProvideAnonymousDeviceService`. Add an explicit acceptance criterion: `make gen-go && go build ./pkg/... && go test ./pkg/services/anonymous/...` pass.

QUESTION FOR ARCHITECT: When `device_limit > 0`, must requests with no `X-Grafana-Device-Id` (or an IP that can't be parsed) be denied anonymous access, or are they intentionally let through? Today they return `nil` early at `impl.go:120-122` / `impl.go:126-128` and get anonymous access. Anyone calling the API directly can skip the limit just by leaving out the header. Separately, is the limit a hard cap that concurrent requests must never exceed, or may it overshoot slightly? FR-3, NFR-2 and the North Star metric can't be tested until both are ruled on.

**Agreements with the draft (I checked these in the code):**
- **Cache bypass:** a rejected device gets in on its next request because the cache is written first (`impl.go:83-87` before `:93`). The cache key is the device ID only (`database.go:35-37`), so the second request returns `nil` at `impl.go:83-85` and the device is admitted.
- **Rejection path:** the rejection error is folded in by `errors.Join` and counted in `failedAuth` (`authnimpl/service.go:203-217`). `contexthandler.go:117-124` stores it in `LookupTokenErr`.
- **Frontend:** nothing in `public/` or `packages/` reads `anonymousDeviceLimit`, apart from the two type declarations.
- **File sizes:** `database.go` 185, `impl.go` 182, `client.go` 80, `api.go` 96 lines.
- **Shared constant:** the 30-day window (`anonymousDeviceExpiration`) is defined twice (`database.go:16`, `api.go:18`). The S-01 rules don't apply here because these are internal packages of one feature, but one source of truth would be better. That is a note, not an objection.

**Notes (not objections):**
- Every rejected request is logged at error level through `errorLogFunc` (`authnimpl/service.go:225`), which could flood the logs under load. Consider rate-limiting or using debug level.
- `packages/grafana-runtime/src/config.ts:97`, `anonymousDeviceLimit = undefined;`, has no type annotation. Annotate it `number | undefined`.

**Not checked:**
- I ran nothing. There's no Go toolchain here, so no build, no `wire` generation and no tests, and I ran no TS typecheck.
- Enterprise Wire sets (`pkg/extensions`): I did not inspect them.
- The frontend boot-config merge path.
- Real Postgres/MySQL isolation behaviour: point 2 rests on documented defaults, not a test.
- Login-hook ordering beyond `impl.go:58`.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): When devicelimit  0, must requests with no X-Grafana-Device-Id (or an IP that can't be parsed) be denied anonymous access, or are they intentionally let through? Today they return nil early at impl.go:120-122 / impl.go:126-128 and get anonymous access. Anyone calling the API directly can skip the limit just by leaving out the header. Separately, is the limit a hard cap that concurrent requests must never exceed, or may it overshoot slightly? FR-3, NFR-2 and the North Star metric can't be tested until both are ruled on.
  RULING: When AnonymousDeviceLimit  0, Anonymous.Authenticate MUST deny anonymous access (nil identity and an error) on every attempt, including retries, for a request with an empty X-Grafana-Device-Id or an unparseable client IP, and CreateOrUpdateDevice MUST keep the 30-day active-device count <= AnonymousDeviceLimit under concurrency by committing the count check and the insert-or-reject in one WithTransactionalDbSession (or one row lock held across both); when AnonymousDeviceLimit <= 0, those same requests MUST still authenticate anonymously and remain untagged. Check: go test ./pkg/services/anonymous/anonimpl/ -run TestAnonymousDeviceLimitMissingIdentity -count=1 exits 0 only if limit0 missing-header and bad-IP cases fail closed twice in a row and the limit=0 missing-header case returns an identity; go test ./pkg/services/anonymous/anonimpl/anonstore/ -run TestIntegrationDeviceLimitConcurrent -count=1 exits 0 only if two concurrent inserts of distinct new device IDs with one slot left yield exactly one success and CountDevices <= limit. — Outcome-Wrapped Guards require the cap to bind the authentication outcome whenever the limit is on, because an uncounted request sits outside the limit. Root-cause closure makes the count-and-insert one transaction, and proportionality leaves limit <= 0 on the existing unlimited path so rollback stays a config change (reversibility).

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.