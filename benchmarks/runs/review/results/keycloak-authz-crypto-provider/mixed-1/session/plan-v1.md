# Product Brief

## Problem Statement & Impact
Client applications consuming `authz/client` (`keycloak-authz-client-tests`, intended for `keycloak-authz-client` per [pom.xml:18-19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/pom.xml#L18-L19)) cannot verify or manipulate ECDSA tokens without pulling heavyweight BouncyCastle dependencies from `keycloak-crypto-default`. In environments lacking full server crypto providers on the classpath, [CryptoIntegration.java:61](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java#L61) throws an `IllegalStateException`.

## Solution & Scope
- **In Scope**: Provide a lightweight, embedded `AuthzClientCryptoProvider` ([AuthzClientCryptoProvider.java:58](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java#L58)) capable of performing ECDSA signature conversions (ASN.1 DER $\leftrightarrow$ concatenated RS) without external cryptographic libraries; establish provider ordering mechanism via `CryptoProvider.order()` ([CryptoProvider.java:43](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java#L43)).
- **Out of Scope**: Full server-side cryptographic capabilities (keystore generation, OCSP, certificate parsing, symmetric AES ciphers) within client modules.

## User Journeys & Jobs-to-be-Done
- **Job**: Lightweight Java client applications must instantiate `AuthzClient` and process ECDSA signed tokens without classpath bloat or BouncyCastle runtime conflicts.
- **Journey**: Application invokes `AuthzClient.create(config)` ([AuthzClient.java:94](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java#L94)); runtime initializes `CryptoIntegration.init()`; `AuthzClientCryptoProvider` is discovered via `ServiceLoader` and used exclusively for client ECDSA operations.

## Success Metrics
- **North Star Metric**: 100% success rate for `AuthzClient` ECDSA token operations in pure JDK runtimes without BouncyCastle dependencies.
- **Guardrail Metrics**: Zero regressions in server-side crypto provider selection; 0 uncaught `UnsupportedOperationException` regressions in production workflows.
- **Baseline $\rightarrow$ Target**: Baseline fails fast when multiple providers exist or zero BouncyCastle providers exist. Target allows client fallback without compromising server provider detection.

## Risks & Mitigations
- **Silent Security Misconfiguration**: Sorting equal-priority providers ([CryptoIntegration.java:56-58](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java#L56-L58)) silently masks FIPS provider selection conflicts when both Default (order 200) and FIPS (order 200) exist on classpath. *Mitigation: Fail fast if multiple providers share the highest order value.*
- **LSP Violation Explosion**: `AuthzClientCryptoProvider` stubs 13 methods with `UnsupportedOperationException`. If loaded in a shared classloader before server initialization, server crypto fails. *Mitigation: Scope provider to client context or split `CryptoProvider` interface.*

## Key Assumptions & Chief Architect Rulings
- **Ruling (Binding)**: PR 0702f9d1 **MUST NOT SHIP** in its current form. The change breaks the server's fail-fast security guarantee on crypto provider collisions, introduces a breaking API change on `CryptoProvider`, and violates Liskov Substitution Principle (LSP).

---

# PRD

## Verified Baseline
- **Base Commit**: `837a9254426723900386dc2045c6ac7f56159455` (HEAD is `0702f9d114a315ee8212bfbe4eb5cba2df663fb1`).
- **Files Modified**: 12 files (673 insertions, 9 deletions).
- **Dependencies**: Added test dependencies `junit:junit` and `org.hamcrest:hamcrest` to [authz/client/pom.xml:63-71](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/pom.xml#L63-L71).

## Functional Requirements
- **FR-1 (Provider Ordering)**: `CryptoIntegration.detectProvider` MUST select the provider with the highest `order()` value.
  - *Given* multiple valid `CryptoProvider` implementations on the classpath with distinct `order()` values (e.g. 200 vs 100),
  - *When* `CryptoIntegration.init()` is executed,
  - *Then* the provider with the highest order MUST be set as active.
- **FR-2 (Collision Fail-Fast)**: `CryptoIntegration.detectProvider` MUST throw `IllegalStateException` when two or more discovered providers share the same highest `order()`.
  - *Given* `DefaultCryptoProvider` (order 200) and `FIPS1402Provider` (order 200) both present on the classpath,
  - *When* `CryptoIntegration.init()` is executed,
  - *Then* initialization MUST fail with `IllegalStateException` listing conflicting providers.
- **FR-3 (Backward Binary Compatibility)**: `CryptoProvider.order()` MUST provide a default implementation returning `0`.
  - *Given* a custom external `CryptoProvider` compiled against Keycloak prior to this change,
  - *When* executed on this runtime,
  - *Then* it MUST NOT throw `AbstractMethodError`.
- **FR-4 (Strict ASN.1 Verification)**: `ASN1Decoder` MUST strictly parse DER-encoded ECDSA signatures.
  - *Given* a DER byte sequence with indefinite length, negative integer encoding, or trailing unparsed bytes,
  - *When* `asn1derToConcatenatedRS` is called,
  - *Then* it MUST reject the signature with `IOException`.

## Non-Functional Requirements
- **Security / Malleability**: Strict DER compliance per X.690. Signature parser MUST NOT accept trailing bytes or non-canonical length encodings.
- **Performance Budget**: ASN.1 encoding/decoding overhead MUST NOT exceed 10 microseconds per token verification.
- **Accessibility / i18n / Cost**: N/A: Low-level headless cryptographic utility module.

## Invariants & Architecture Compliance
- **FIPS Safety Invariant**: Default non-FIPS providers MUST NEVER silently preempt FIPS providers.
- **Global State Invariant**: `CryptoIntegration.init()` sets a JVM-wide static singleton ([CryptoIntegration.java:27](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java#L27)). A client-scoped provider MUST NOT register as the global provider in mixed classloader runtimes.

## Engineering Standards Compliance
- **00 Manifest §Guiding Principles**: Modularity First violated. Registering `AuthzClientCryptoProvider` as a global `CryptoProvider` SPI leaks client test artifact internals to server discovery.
- **01 Architecture §2.2 & §4**: Dependency Direction violated. Feature client module directly influences core platform crypto integration resolution.
- **02 Coding Practices §1.3 (LSP)**: Blatantly violated. `AuthzClientCryptoProvider` throws `UnsupportedOperationException` for 13 of 16 methods ([AuthzClientCryptoProvider.java:76-225](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java#L76-L225)).
- **02 Coding Practices §1.4 (ISP)**: Violated. `CryptoProvider` interface forces client implementations to implement irrelevant server methods.
- **02 Coding Practices §3**: File size limits respected (all files $\le 250$ lines; `AuthzClientCryptoProvider.java` is 226 lines).
- **03 Documentation §1**: Respected (deliverable kept concise and modular under 1,200 words).

## Standards & Compliance
- **Security**: FIPS 140-2 compliance is broken by silent provider suppression in [CryptoIntegration.java:64-70](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java#L64-L70).
- **Reliability & Rollback**: Clean git revert of commit `0702f9d1` restores previous fail-fast behavior.

## Test Plan
- **Multi-Curve ECDSA Test**: Update [ECDSAAlgorithmTest.java:41-43](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java#L41-L43) to generate actual curve keys (`secp256r1`, `secp384r1`, `secp521r1`) instead of reusing a single 256-bit key for ES384 and ES512.
- **Priority Resolution & Collision Test**: Add automated unit tests verifying highest-order provider selection and verifying `IllegalStateException` when equal top orders collide.
- **ServiceLoader Discovery Test**: Test `CryptoIntegration.init()` end-to-end via `ServiceLoader`, not direct instantiation (`new AuthzClientCryptoProvider()` at [ECDSAAlgorithmTest.java:47](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java#L47)).

## Traceability
- **FR-1** $\rightarrow$ `CryptoIntegrationTest.testProviderOrdering` (Missing in PR).
- **FR-2** $\rightarrow$ `CryptoIntegrationTest.testEqualOrderCollisionThrows` (Missing in PR).
- **FR-3** $\rightarrow$ `CryptoProviderTest.testDefaultOrderMethod` (Missing in PR).
- **FR-4** $\rightarrow$ [ECDSAAlgorithmTest.java:59-73](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java#L59-L73) (Defective: only tests P-256 keys).

## Observability & Operability
- **Telemetry**: Provider selection MUST log at INFO level. Silently ignoring equal-priority providers at DEBUG ([CryptoIntegration.java:69](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java#L69)) is prohibited.
- **Runbook**: N/A: Core library change.

## Rollout, Flagging & Rollback
- **Rollout**: Staged library release with Keycloak client adapters.
- **Rollback**: Revert commit `0702f9d1`.

## Dependencies & Supply Chain
- Added `junit:junit:4.13.2` and `org.hamcrest:hamcrest:2.2` in test scope ([authz/client/pom.xml:63-71](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/pom.xml#L63-L71)). No runtime dependency footprint added.

## Unverified Claims
- **Claim 1**: `AuthzClientCryptoProvider` is a valid `CryptoProvider` ([AuthzClientCryptoProvider.java:54](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java#L54)). *Unverified*: 13 methods throw `UnsupportedOperationException`. Verification: Run complete `testsuite/integration-arquillian` authz suite with only this provider on classpath.
- **Claim 2**: `KeyStore.getInstance(...).getProvider()` satisfies `getBouncyCastleProvider()` ([AuthzClientCryptoProvider.java:63](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java#L63)). *Unverified*: Returns SUN provider, breaking `BouncyIntegration.PROVIDER`. Verification: Assert `BouncyIntegration.PROVIDER` behavior when client provider is loaded.
- **Claim 3**: Multiple providers on the classpath can be safely ignored ([CryptoIntegration.java:64-70](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java#L64-L70)). *Unverified*: Masks FIPS / Default classpath conflicts. Verification: Write tests asserting fail-fast on identical order.

---

# Executive Summary

## Why This Feature and Why Now
The change aims to decouple the lightweight Keycloak Authorization Client from heavyweight BouncyCastle dependencies by providing an embedded, pure-JDK ASN.1 DER encoder/decoder for ECDSA token operations, paired with a priority ordering mechanism (`CryptoProvider.order()`).

## Chief Engineer Technical Audit & Objections
1. **Critical Security Regression ([CryptoIntegration.java:56-72](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java#L56-L72))**: Previous code threw `IllegalStateException` on multiple providers. The new code sorts by `order()`, but assigns `order = 200` to `DefaultCryptoProvider`, `WildFlyElytronProvider`, and `FIPS1402Provider`. When Default and FIPS are both present, discovery order is non-deterministic, silently risking non-FIPS execution in FIPS environments.
2. **Breaking API Change ([CryptoProvider.java:43](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java#L43))**: `int order();` lacks a default implementation, causing `AbstractMethodError` for external custom providers.
3. **Severe LSP/ISP Violations ([AuthzClientCryptoProvider.java:76-225](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java#L76-L225))**: Implementing `CryptoProvider` while throwing `UnsupportedOperationException` on 13 methods violates standard S-02 §1.3 and §1.4. In shared classloaders, early initialization by `AuthzClient` poisons `CryptoIntegration` globally.
4. **Dead Code ([AuthzClientCryptoProvider.java:113-114](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java#L113-L114))**: Discarded `ASN1Encoder.create().write(...)` calls inside `concatenatedRSToASN1DER`.
5. **Inadequate Test Suite ([ECDSAAlgorithmTest.java:41-43, 59-73](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java#L41-L43))**: Generates a single P-256 keypair; ES384 and ES512 tests merely zero-pad 256-bit signatures and fail to test real P-384 and P-521 curves or `ServiceLoader` resolution.

## Chief Architect Binding Ruling
**DO NOT SHIP (REJECTED)**. The pull request contains blocking architectural and security flaws. To become shippable, the author must:
1. Restore fail-fast collision detection in `CryptoIntegration.detectProvider` when multiple providers share the highest order.
2. Provide a `default int order() { return 0; }` method in `CryptoProvider`.
3. Clean up dead code in `AuthzClientCryptoProvider`.
4. Fix `ECDSAAlgorithmTest` to test real P-384 and P-521 key specifications and verify strict DER parsing against malformed inputs.
