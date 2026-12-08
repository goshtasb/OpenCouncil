# Council Round 2 of at most 2 — Session 20261115182020-review-pr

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

## Draft v2 from the Council Lead
# Product Brief

## Executive Summary
Grafana instances allowing anonymous access face unbounded database growth and connection exhaustion from public traffic. This change introduces a 30-day rolling device quota (`auth.anonymous.device_limit`). While existing active devices refresh normally, new devices exceeding capacity receive HTTP 429, protecting instance resources without altering non-anonymous authentication.

## Problem Statement & Impact
Unmetered anonymous access allows infinite unique client registrations in `anon_device`. Operators hosting public dashboards risk storage bloat and database connection exhaustion. An enforceable quota protects infrastructure while preserving legitimate recurring sessions.

## Solution & Scope
- **In Scope**:
  - Setting `[auth.anonymous] device_limit` in [setting.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/setting/setting.go#L375) and documentation in [defaults.ini](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/conf/defaults.ini#L581).
  - Synchronous transactional quota enforcement on `Authenticate()` when `device_limit > 0`.
  - Refresh of existing devices within a 30-day rolling window (`30 * 24 * time.Hour`).
  - Mapping quota rejections to HTTP 429 with error code `anonymous-device-limit`.
  - Asynchronous background tagging when `device_limit == 0`.
- **Explicitly Out of Scope**:
  - UI administration or dashboard management of registered anonymous devices.
  - Granular per-user or per-role throttling.
  - Schema migrations (relies strictly on existing `anon_device` schema).

## User Journeys & Jobs-to-be-Done
- **JTBD 1 (Operator Capacity Control)**: When hosting public dashboards, I want to cap active anonymous devices at `N`, so that client spikes cannot exhaust database capacity.
- **JTBD 2 (Returning Anonymous Viewer)**: When revisiting within 30 days during peak load, I want my active session refreshed so dashboard access remains uninterrupted.

## Success Metrics
- **North Star**: 100% adherence to `device_limit` under concurrent spikes without database degradation.
- **Guardrail Metrics**:
  - Authenticated (non-anonymous) login latency regression = 0ms.
  - Authenticate latency regression when `device_limit == 0` = 0ms (async path preserved).
- **Instrumentation**: HTTP 429 response counters and authn failure logs.

## Risks & Mitigations
- **Header Omission Bypass**: Unauthenticated clients omit `X-Grafana-Device-Id`. *Mitigation*: Fail closed on missing header when `device_limit > 0` (Ruling R1).
- **Concurrency TOCTOU Overrun**: Concurrent requests bypass read-then-write checks. *Mitigation*: Database-scoped transactional locks (Ruling R3).
- **Hot-Path Latency**: Synchronous DB queries on every anonymous request. *Mitigation*: Maintain asynchronous tagging when `device_limit == 0`; 29-minute local caching after successful DB writes.
- **Vendor Risk**: N/A: No third-party vendors or external SaaS providers introduced.

## Key Assumptions & Chief Architect Rulings
- **R1 (Header Presence)**: Missing/empty `X-Grafana-Device-Id` or unparseable IP MUST fail authentication when `device_limit > 0`; MUST authenticate untracked when `device_limit == 0`.
- **R2 (Error Mapping)**: Exceeding quota MUST return typed HTTP 429 with code `anonymous-device-limit`, omitting configured limits and live counts from the response body.
- **R3 (Concurrency Hard Cap)**: When `device_limit > 0`, quota enforcement MUST acquire database-scoped locks inside `WithTransactionalDbSession` (`GET_LOCK` for MySQL, advisory lock for Postgres, `BEGIN IMMEDIATE` for SQLite) before counting active devices.

---

# PRD

## Verified Baseline
- **Base Commit**: `bdf895658f9bae5c7ecbc76a5e0b7c9454152ac8` | **Review Commit**: `0e8f42c6eaa432ae8907b39bfd88c10ad592fc35`.
- **Files Modified (11)**: [config.ts (data)](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/packages/grafana-data/src/types/config.ts#L200), [config.ts (runtime)](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/packages/grafana-runtime/src/config.ts#L97), [frontend_settings.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/api/dtos/frontend_settings.go#L195), [frontendsettings.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/api/frontendsettings.go#L198), [database.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L13-L118), [database_test.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database_test.go#L51-L70), [api.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/api/api.go#L18), [client.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/client.go#L44-L50), [impl.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L43-L98), [impl_test.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl_test.go#L113-L155), [setting.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/setting/setting.go#L375).
- **Dependencies**: No external dependencies added.

## Functional Requirements
- **FR-01 (Configuration Parsing)**: The system MUST read `auth.anonymous.device_limit` as `int64` defaulting to `0` (unlimited) in [setting.go#L1655](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/setting/setting.go#L1655).
- **FR-02 (Hard Cap Enforcement)**:
  - *Given* `device_limit > 0` and active devices in `[now - 30d, now + 1m]` $\ge$ `device_limit`,
  - *When* an unrecorded device attempts authentication,
  - *Then* `CreateOrUpdateDevice` MUST execute within a transactional lock, return typed `ErrDeviceLimitReached`, and insert no row.
- **FR-03 (Existing Device Refresh)**:
  - *Given* `device_limit > 0` and active devices $\ge$ `device_limit`,
  - *When* an existing device with `updated_at` within the last 30 days authenticates,
  - *Then* `updateDevice` MUST update `updated_at` to `now` and return `nil`.
- **FR-04 (Post-Commit Cache Integrity)**:
  - *Given* an authentication attempt,
  - *When* `CreateOrUpdateDevice` returns an error,
  - *Then* `tagDeviceUI` MUST NOT insert the key into `localCache`.
- **FR-05 (Identity Validation per R1)**:
  - *Given* `device_limit > 0`,
  - *When* `X-Grafana-Device-Id` is missing/empty OR remote IP fails parsing,
  - *Then* `TagDevice` MUST return an error, insert 0 rows, and fail authentication.
  - *Given* `device_limit == 0`,
  - *When* header is missing OR IP is unparseable,
  - *Then* authentication MUST succeed untracked.
- **FR-06 (HTTP 429 Status per R2)**:
  - *Given* an authentication failure caused by `ErrDeviceLimitReached`,
  - *When* handled by `ContextHandler`,
  - *Then* the response MUST be HTTP 429 with JSON body `{"message": "anonymous device limit reached", "code": "anonymous-device-limit"}`, omitting configured limit and live count.

## Non-Functional Requirements
- **NFR-Performance**: When `device_limit == 0`, `TagDevice` MUST run asynchronously via background goroutine. When `device_limit > 0`, `BenchmarkAnonymous_Authenticate` regression on cache hit MUST be $\le 0.1\text{ms}$.
- **NFR-Reliability**: SQL query arguments in [database.go#L84](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L84) MUST be constructed immutably inside the session closure to prevent argument accumulation across SQLite retries.
- **NFR-Security**: Missing identification headers MUST fail closed when `device_limit > 0`. Error payloads MUST NOT leak internal capacity metrics.
- **NFR-Accessibility**: N/A: Backend authentication changes without UI modifications.
- **NFR-i18n**: N/A: No localized strings or locale-specific schemas introduced.
- **NFR-Cost**: N/A: Constrains database storage growth without new infrastructure overhead.

## Invariants & Architecture Compliance
- **Dependency Injection**: Services MUST register cleanly via Wire. The legacy `ProvideAnonDBStore` binding in [wire.go#L375-L376](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/server/wire.go#L375-L376) must be removed or updated.
- **Transactional Atomicity**: Read-check-insert cycles MUST be protected by database-level locks across all supported database engines (`migrator.MySQL`, `migrator.Postgres`, `migrator.SQLite`).

## Engineering Standards Compliance
- **00 Manifest & 01 Architecture §2**: Manual instantiation in [impl.go#L43](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L43) while leaving stale providers in `wire.go` violates module boundaries. Provider contracts must match runtime usage.
- **02 Coding Practices §1.1 (SRP)**: Caching side effects must be isolated to confirmed database persistence.
- **02 Coding Practices §3 (File Size Limits)**: All modified files remain under the 250-line ceiling ([database.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go) is 185 lines, [impl.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go) is 182 lines).
- **02 Coding Practices §5 (Error Handling)**: Typed error `errutil.TooManyRequests` replaces raw `fmt.Errorf`.
- **02 Coding Practices §6 (Testing Expectations)**: Mandates unit tests for `Authenticate()` quota rejections and integration tests for concurrent hard-cap enforcement.
- **03 Documentation §6 (Config Documentation)**: Mandates documenting `device_limit = 0` in [defaults.ini#L581](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/conf/defaults.ini#L581) and [sample.ini#L570](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/conf/sample.ini#L570).

## Standards & Compliance
- **Security**: Hard cap prevents DoS exhaustion attacks. HTTP 429 prevents oracle timing attacks.
- **Privacy**: Retains ClientIP and User-Agent solely for active device attribution.
- **Reliability & Rollback**: Setting `device_limit = 0` restores unmetered access upon service restart.

## Test Plan
- **Repro Tests**:
  - `TestIntegrationDeviceService_limitNotCachedOnReject`: With `device_limit=1`, call `TagDevice` twice with an unrecorded device. Both calls MUST return `ErrDeviceLimitReached` (fails on current code).
  - `TestIntegrationRetrySQLArgsInvariance`: Invoke SQLite update closure twice; assert arguments slice is identical.
- **Hard Cap Concurrency**:
  - `TestIntegrationDeviceLimitHardCapUnderConcurrency`: Set DB pool $\ge 20$. Repeat 5 times: 20 concurrent new device IDs with `device_limit=1` yields exactly 1 success, 19 `ErrDeviceLimitReached`, and `CountDevices` = 1.
- **Identity Tests (R1)**:
  - Assert missing header or invalid IP returns error and 0 rows with `device_limit=1`; succeeds untracked with `device_limit=0`.
- **Refresh & Expiry**:
  - `TestIntegrationAnonStore_UpdateAtLimit`: Existing device in window refreshes successfully at limit.
  - `TestIntegrationAnonStore_ExpiredRejectedAtLimit`: Device older than 30 days is rejected at limit.
- **Automated Suite & Build Gates**:
  - `wire ./pkg/server` and `go build ./pkg/...` MUST pass without compilation errors.
  - Context handler test verifying HTTP 429 and absence of limit numbers in JSON response.

## Traceability
| Requirement | Implementation Target | Verification Test |
| :--- | :--- | :--- |
| FR-01 (Config) | [setting.go#L1655](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/setting/setting.go#L1655), [defaults.ini#L581](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/conf/defaults.ini#L581) | `setting_test.go` |
| FR-02 (Hard Cap) | [database.go#L105-L118](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L105-L118) | `TestIntegrationDeviceLimitHardCapUnderConcurrency` |
| FR-03 (Refresh) | [database.go#L73-L103](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L73-L103) | `TestIntegrationAnonStore_UpdateAtLimit` |
| FR-04 (Cache Safety) | [impl.go#L80-L98](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L80-L98) | `TestIntegrationDeviceService_limitNotCachedOnReject` |
| FR-05 (Identity R1) | [impl.go#L118-L135](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L118-L135) | `TestAnonDeviceService_MissingIdentity` |
| FR-06 (HTTP 429 R2) | `pkg/services/contexthandler` | `TestContextHandler_DeviceLimitExceeded` |

## Observability & Operability
- **Telemetry**: HTTP 429 responses logged under `auth.anonymous.deviceLimitExceeded`.
- **SLI/SLO**: Monitor `authn.failedAuth` for quota exhaustion trends.
- **Runbook**: If valid traffic receives 429s, set `[auth.anonymous] device_limit = 0` and restart Grafana.

## Rollout, Flagging & Rollback
- **Rollout**: Default `device_limit = 0` preserves legacy behavior. Enable via config.
- **Kill Switch**: Set `GF_AUTH_ANONYMOUS_DEVICE_LIMIT=0` and restart the Grafana process.
- **Rollback**: Clean revert of the 11 commits; zero database schema rollbacks.

## Dependencies & Supply Chain
- N/A: No new dependencies or external packages added.

## Unverified Claims
- *Claim 1*: Frontend consumption of `anonymousDeviceLimit` in [config.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/packages/grafana-data/src/types/config.ts#L200) is handled outside repository. *Verification*: Static grep across UI repos before merge.
- *Claim 2*: Synchronous DB tagging latency is negligible. *Verification*: Run `BenchmarkAnonymous_Authenticate` under concurrent load.

---

# Executive Summary

The proposed PR introduces a 30-day device quota for anonymous access. **The Council Lead and Chief Architect rule: REJECT DIFF — DO NOT SHIP AS IS.**

### Critical Deficiencies Requiring Remediation
1. **Cache Poisoning ([impl.go#L87](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L87))**: Caching keys prior to database writes permits rejected devices on subsequent requests. Fix: cache only upon committed DB write.
2. **Quota Bypasses ([impl.go#L120-L129](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L120-L129))**: Missing headers or unparseable IPs bypass tracking entirely. Fix: fail closed with an error when `device_limit > 0` (Ruling R1).
3. **Missing HTTP 429 Status ([database.go#L18](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L18))**: Quota rejections yield generic 401s. Fix: typed `errutil.TooManyRequests` returning 429 with code `anonymous-device-limit` (Ruling R2).
4. **Corrupting SQL Retry Args ([database.go#L84](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L84))**: Mutating slices inside session closures breaks SQLite retries. Fix: allocate arguments immutably.
5. **Concurrency TOCTOU Overrun ([database.go#L108-L117](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L108-L117))**: Read-then-insert lacks transaction locks. Fix: database-scoped locking inside `WithTransactionalDbSession` (Ruling R3).
6. **Broken Wire DI & Sync Hot Path ([wire.go#L375](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/server/wire.go#L375), [client.go#L44](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/client.go#L44))**: Stale Wire providers break server builds; unmetered requests are penalized with synchronous DB queries. Fix: repair DI bindings; restore async goroutine for `device_limit == 0`.

The branch must be updated with these fixes and pass all required concurrency and unit tests before approval.


## The Lead's Response to Your Previous Objections
# Response to Objections

1. **Objection 1 (Premature cache insertion permits rejected devices on retry)**: Adopted (Ruling 1). In [impl.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L87), `a.localCache.SetDefault` executes before `CreateOrUpdateDevice`. On `ErrDeviceLimitReached`, the key persists in cache for 29 minutes, causing subsequent requests to hit [impl.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L83-L85) and authenticate. Updated FR-04 and the Test Plan to mandate caching strictly after successful persistence, verified by `TestIntegrationDeviceService_limitNotCachedOnReject` (must fail on current code).
2. **Objection 2 (Missing header and unparseable IP bypass limit)**: Adopted (Ruling 2 / R1). Returning `nil` on missing header ([impl.go#L120-L122](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L120-L122)) or unparseable IP ([impl.go#L125-L129](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L125-L129)) allows untracked access. Added FR-05: when `device_limit > 0`, missing `X-Grafana-Device-Id` or unparseable IP MUST fail authentication and insert 0 rows; when `device_limit == 0`, both authenticate untracked. Added corresponding test specifications.
3. **Objection 3 (Untyped error and missing HTTP 429 mapping)**: Adopted (Ruling 3 / R2). Replaced generic `fmt.Errorf` ([database.go#L18](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L18)) with a typed error via `errutil.TooManyRequests("anonymous-device-limit", ...)` per 02 Coding Practices §5. Added FR-06: context handler and auth middleware MUST map this to HTTP 429 with stable code `anonymous-device-limit`, omitting configured limit and live count from the payload; non-quota auth failures remain HTTP 401.
4. **Objection 4 (Mutating SQL args slice corrupts retry queries)**: Adopted (Ruling 4). In [database.go#L84](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L84), `args = append([]interface{}{query}, args...)` mutates outer slice state. On SQLite retries ([session.go#L86-L103](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/sqlstore/session.go#L86-L103)), query text is prepended repeatedly. Added requirement to construct query arguments immutably within the closure and test callback idempotency.
5. **Objection 5 (Broken Wire dependency injection)**: Adopted (Ruling 5). Changing `ProvideAnonDBStore` to `(db.DB, int64)` while retaining bindings in [wire.go#L375-L376](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/server/wire.go#L375-L376) breaks DI. Added requirement to remove the dangling provider or inject cleanly via Wire, gating merge on `wire ./pkg/server` generation and `go build ./pkg/...`.
6. **Objection 6 (TOCTOU concurrency race and soft cap)**: Adopted (Ruling 6 / R3). Unlocked `CountDevices` then insert permits concurrent over-allocation. Updated FR-02 to mandate a transactional hard cap inside `WithTransactionalDbSession` acquiring DB-scoped advisory locks (`MySQL GET_LOCK`, Postgres `pg_advisory_xact_lock`, SQLite `BEGIN IMMEDIATE`). Added `TestIntegrationDeviceLimitHardCapUnderConcurrency` requirement ($\ge 20$ connections).
7. **Objection 7 (Synchronous tagging on hot path and unmeasured latency claims)**: Adopted (Ruling 7). In [client.go#L44](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/client.go#L44), tagging was forced synchronous even when `device_limit == 0`. Restored asynchronous goroutine with 2-minute timeout for `device_limit == 0`; retained synchronous execution only when `device_limit > 0`. Replaced unverified millisecond claims with `BenchmarkAnonymous_Authenticate`.
8. **Objection 8 (Test coverage gaps)**: Adopted (Ruling 8). Added requirements for unit tests in [client_test.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/client_test.go#L19-L55) asserting `ErrDeviceLimitReached` propagation, `TestIntegrationAnonStore_UpdateAtLimit` for FR-03, and at-limit rejection for expired devices (>30 days).
9. **Objection 9 (False statements, premature claims, and invented scope)**: Adopted (Ruling 9). Clarified that updating `device_limit` requires a service restart. Dropped uninstrumented metric `grafana_anonymous_device_limit_exceeded_total`. Removed premature consensus claims. Updated runbook status to 429.
10. **Objection 10 (Missing configuration documentation)**: Adopted (Ruling 10). Added requirement to document `device_limit = 0` under `[auth.anonymous]` in [defaults.ini](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/conf/defaults.ini#L581) and [sample.ini](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/conf/sample.ini#L570) per 03 Documentation §6.

## Binding Chief Architect Rulings on Round 1
STANDS: the Lead must adopt the objection. OVERRULED: the Chief Engineer must withdraw it. MEASURE: the stated measurement must be performed and its result recorded.
The tie-break turns on whether each objection is already proven in this diff. I will check the cited sites before ruling.RULING 1: STANDS — Outcome-wrapped guards: `tagDeviceUI` writes `localCache` before `CreateOrUpdateDevice`, so `ErrDeviceLimitReached` still leaves the key cached for 29 minutes and the next `Authenticate` succeeds. The PRD must require the cache write only after a successful write, and `TestIntegrationDeviceService_limitNotCachedOnReject` (limit=1, second device ID, both calls `errors.Is` `ErrDeviceLimitReached`) must fail on the current code.
RULING 2: STANDS — R1, outcome-wrapped guards and single source of truth: with `device_limit > 0`, a missing or empty `X-Grafana-Device-Id` and an unparseable remote address must each return an error and insert no row; with `device_limit` 0 both must authenticate untracked. The PRD must add those requirements and the header tests plus the same pair for the IP-parse path.
RULING 3: STANDS — R2 and 02 Coding Practices §5: `ErrDeviceLimitReached` is a plain `fmt.Errorf`, and this diff maps it to no HTTP status. The PRD must require a typed too-many-requests error, HTTP 429 with code `anonymous-device-limit` and a body that omits the configured limit and the live count, a handler test for that response, and status 401 for every other anonymous auth failure.
RULING 4: STANDS — Root-cause closures: `updateDevice` appends the query onto the captured `args` slice inside the `WithDbSession` callback, which sqlstore re-runs on SQLite `ErrLocked`/`ErrBusy`, so the retry executes the query text as a bound argument. Build the args slice before the closure, and add a test that runs the callback twice or state in the PRD why that test cannot be written in this repository.
RULING 5: STANDS — 01 Architecture §2 and single source of truth: `ProvideAnonDBStore` now takes `(db.DB, int64)` while `pkg/server/wire.go` is outside the diff and still provides the old constructor, and `impl.go` builds a second store. Remove that provider and the `AnonStore` binding, or inject the limit through a Wire-satisfiable provider, and gate on `wire` generation plus `go build ./pkg/...` because `wire_gen.go` is gitignored.
RULING 6: STANDS — R3, outcome-wrapped guards: `CountDevices` then insert is a soft cap, and FR-02 must state the hard cap. The PRD must require one `WithTransactionalDbSession`, the `GetDBType()` lock from R3, refresh of an in-window device, insert only when the in-transaction count is `< device_limit`, and `TestIntegrationDeviceLimitHardCapUnderConcurrency` with the test DB pool raised to at least 20 connections.
RULING 7: STANDS — Proportionality and reversibility (SRE hot path): `device_limit == 0` must keep `TagDevice` off the `Authenticate` success path by restoring the async call with the 2-minute timeout; `device_limit > 0` must call it synchronously so the quota error fails auth. Drop the unmeasured millisecond NFRs, or replace them with `BenchmarkAnonymous_Authenticate` on a stubbed store and a named threshold.
RULING 8: STANDS — 02 Coding Practices §6: `client_test.go` is unchanged and uses a fake service, so the `ErrDeviceLimitReached` branch is untested, and `TestIntegrationBeyondDeviceLimit` only rejects a second new device. The PRD must require an `Authenticate` test for that error, an at-limit refresh test for FR-03, and a test that a device older than 30 days is rejected at the limit; the objection-1 test must fail before its fix.
RULING 9: STANDS — Evidence over rhetoric and R2: `device_limit` is read once in `readAuthSettings` and copied into the store at construction, so the kill switch and runbook must say a restart is required; `grafana_anonymous_device_limit_exceeded_total` is absent from the diff and must be dropped or marked as new work with a test; the pre-ruling “Council unanimously rules” text must be removed; the runbook status must be 429.
RULING 10: STANDS — 03 Documentation §6: `conf/defaults.ini` and `conf/sample.ini` are not in the change, so `[auth.anonymous] device_limit` is undocumented. Add `device_limit = 0` under `[auth.anonymous]` in both files, with a comment that 0 means unlimited and the window is a rolling 30 days.
SUMMARY: The quota ships only when R1–R3 hold, the cache and SQL args follow a successful committed write, the unlimited path stays asynchronous, and Wire, ini docs, tests, and the runbook match the code.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by lead_pm, draft v1): When auth.anonymous.devicelimit  0 and a client sends no X-Grafana-Device-Id header, should the server reject anonymous authentication, fall back to a server-side device fingerprint (e.g. IP + User-Agent hash), or allow untracked access?
  RULING: When auth.anonymous.devicelimit  0, a missing or empty X-Grafana-Device-Id MUST fail anonymous authentication with an error and MUST insert no anondevice row; when devicelimit is 0 the same request MUST authenticate and stay untracked. Check: integration test with devicelimit=1 and no header expects an error and ListDevices count 0; with devicelimit=0 and no header expects success and count 0. — Untracked access makes the quota unenforceable, and an IP plus User-Agent fingerprint is a second identity scheme this change does not contain. Fail closed on missing identity (outcome-wrapped guards) and keep a single device key (simplicity, single source of truth).
- R2 (asked by lead_pm, draft v1): When anonymous device limit is exceeded, should ContextHandler map the error to HTTP 429 (Too Many Requests) with a descriptive payload or retain generic HTTP 401 (Unauthorized)?
  RULING: ErrDeviceLimitReached MUST map to HTTP 429 with stable code anonymous-device-limit and a message that the anonymous device limit is reached, and the body MUST leave out the configured limit and the live device count; every other anonymous auth error MUST keep its existing status. Check: handler test asserts status 429, JSON code anonymous-device-limit, and no configured-limit value; a non-quota auth failure stays 401. — A device quota is a capacity refusal, so 429 (RFC 6585, RFC 9457) stays distinct from credential failure for the auth SLI and the kill-switch runbook. Leaving the numbers out keeps the response least-privilege (OWASP) and machine-checkable.
- R3 (asked by chief_engineer, round 1): When devicelimit  0, is the limit a soft cap that may be exceeded by up to the number of concurrent first-time requests (count then insert, as written), or a hard cap that must hold under concurrency (count and insert in one transaction with a lock or conditional insert)? And what concurrency test pins whichever is chosen?
  RULING: When devicelimit  0, CreateOrUpdateDevice MUST enforce a hard cap: capture one UTC now, then inside one sqlStore transaction (WithTransactionalDbSession) acquire a database-scoped lock before any read — MySQL GETLOCK('anon-device-limit', 1) with RELEASELOCK on every return, Postgres SET locktimeout = '1s' then pgadvisoryxactlock on a package-level constant, SQLite PRAGMA busytimeout = 1000 and BEGIN IMMEDIATE before the count — chosen with the existing GetDBType() switch; the in-transaction count uses anonymousDeviceExpiration (30  24  time.Hour) and that now; an in-window device refreshes updatedat and keeps the same slot; a new device inserts only when that count is < devicelimit, otherwise the call returns ErrDeviceLimitReached; a lock or transaction failure returns that error and inserts no row; devicelimit == 0 stays the unlocked upsert. Check: go test ./pkg/services/anonymous/anonimpl/anonstore/ -run TestIntegrationDeviceLimitHardCapUnderConcurrency -count=1 after raising the test DB max open connections to at least 20, and the test repeats 5 times (a) limit=1 with 20 barrier-started distinct new device IDs yields exactly 1 nil error, 19 errors.Is ErrDeviceLimitReached, and CountDevices over the 30-day window equals 1; (b) one in-window row already stored, 10 barrier-started new IDs all return ErrDeviceLimitReached, one concurrent refresh of that stored device ID returns nil, and the count stays 1. A pool left at 1 connection invalidates the check. — Outcome-wrapped guards require the quota to bind the committed insert during the concurrent first-seen spike that exhausts capacity, and one database lock in that same transaction is the shared source of truth across Grafana processes while staying on the existing anondevice schema (simplicity, single source of truth).

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371) is a clean, read-only checkout at commit 0e8f42c6eaa432ae8907b39bfd88c10ad592fc35. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.