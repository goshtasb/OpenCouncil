# Product Brief

## Problem Statement & Impact
Applications consuming `keycloak-authz-client` (`authz/client/pom.xml:14-19`) that process ECDSA-signed tokens (ES256, ES384, ES512) fail at runtime unless heavyweight Bouncy Castle dependencies (`keycloak-crypto-default`) are present on the classpath. Commit `0702f9d1` attempts to eliminate this dependency by introducing a lightweight custom ASN.1 DER parser and stub `CryptoProvider` (`authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java:58`). However, this change introduces severe architectural leakage, breaks multi-provider fail-fast safety, and risks silent FIPS bypass.

## Solution & Scope
- **In Scope**: Lightweight conversion between IEEE P1363 (concatenated R||S) and ASN.1 DER for ECDSA token operations in client applications without requiring Bouncy Castle; deterministic provider ordering in `CryptoIntegration`.
- **Explicitly Out of Scope**: General-purpose ASN.1 encoding/decoding, standalone JCA provider implementation, or modifications to server-side cryptographic suites.

## User Journeys & Jobs-to-be-Done
- **Client Application Developer**: When integrating `keycloak-authz-client` into lightweight microservices, I want to authenticate and parse ECDSA authorization tokens without packaging Bouncy Castle (saving ~50MB runtime footprint).
- **Security Administrator**: When configuring FIPS-compliant Keycloak environments, I need guarantees that non-FIPS cryptographic providers will never silently supersede approved FIPS providers on classpath conflicts.

## Success Metrics
- **North Star Metric**: 100% successful ECDSA signature conversions in `authz/client` with 0 Bouncy Castle runtime dependencies.
- **Guardrail Metrics**:
  - Classpath provider conflict detection: 100% fail-fast on identical order (0 silent overrides).
  - Regressions in `common/` crypto utilities: 0 unhandled `UnsupportedOperationException` instances.

## Risks & Mitigations
- **Silent FIPS Invalidation (Critical)**: `CryptoIntegration.java:56-72` replaces fail-fast checks with priority sorting, causing tied providers (`order() == 200`) to be selected non-deterministically. *Mitigation*: Enforce mandatory exception throwing when multiple providers tie at highest priority.
- **Global SPI Poisoning (High)**: Packaging `AuthzClientCryptoProvider` as a `ServiceLoader` SPI in `authz/client` registers a stub provider globally that throws `UnsupportedOperationException` on 13 operations. *Mitigation*: Decouple client utilities from the global `CryptoProvider` SPI.

## Key Assumptions & Chief Architect Rulings
- **Chief Architect Binding Ruling**: **DO NOT SHIP AS IS (REJECT PR `0702f9d1`)**.
  1. `authz/client` MUST NOT publish `META-INF/services/org.keycloak.common.crypto.CryptoProvider`. Core SPIs must not be implemented by peripheral client features.
  2. `CryptoIntegration` MUST NOT silently ignore conflicting providers when `order()` values tie.
  3. All implementations of `CryptoProvider` MUST adhere to Liskov Substitution Principle (S-02 §1.3); partial stub providers are forbidden.

---

# PRD

## Verified Baseline
- **Repository Commit Baseline**: `837a9254426723900386dc2045c6ac7f56159455` (main)
- **Feature Head**: `0702f9d114a315ee8212bfbe4eb5cba2df663fb1` (pr)
- **Files Modified (12)**: `authz/client/pom.xml`, `AuthzClient.java`, `ASN1Decoder.java`, `ASN1Encoder.java`, `AuthzClientCryptoProvider.java`, `org.keycloak.common.crypto.CryptoProvider` (ServiceLoader), `ECDSAAlgorithmTest.java`, `CryptoIntegration.java`, `CryptoProvider.java`, `DefaultCryptoProvider.java`, `WildFlyElytronProvider.java`, `FIPS1402Provider.java`.

## Functional Requirements
- **FR-1 (Deterministic Provider Selection)**: `CryptoIntegration.detectProvider` MUST select the highest `order()` provider, and MUST throw `IllegalStateException` if two or more providers share the highest order.
  - *Given* multiple `CryptoProvider` implementations on classpath with equal maximum `order()`,
  - *When* `CryptoIntegration.init()` is executed,
  - *Then* an `IllegalStateException` MUST be thrown listing all conflicting providers.
- **FR-2 (Safe ECDSA Signature Conversion)**: Conversion between IEEE P1363 and ASN.1 DER MUST validate inputs strictly per ITU-T X.690 without truncating bytes.
  - *Given* an ASN.1 DER signature containing negative integers, indefinite lengths (`0x80`), or invalid tag types,
  - *When* `asn1derToConcatenatedRS` is called,
  - *Then* an `IOException` MUST be thrown immediately.
- **FR-3 (Input Bounds Enforcement)**: `concatenatedRSToASN1DER` MUST reject raw signatures where `signature.length != signLength`.
  - *Given* a raw signature byte array where `length != signLength`,
  - *When* `concatenatedRSToASN1DER` is called,
  - *Then* an `IllegalArgumentException` MUST be thrown.
- **FR-4 (SPI Boundary Isolation)**: `authz/client` MUST NOT export a `CryptoProvider` SPI service.

## Non-Functional Requirements
- **Performance Budget**: Signature conversion latency p99 < 5 microseconds; memory allocation <= 256 bytes per conversion.
- **Reliability & Error Budget**: Zero runtime `UnsupportedOperationException` regressions across `keycloak-common` utilities (`PemUtils`, `DerUtils`, `CertificateUtils`).
- **Security & Cryptography**: Strict compliance with ITU-T X.690 DER rules (no indefinite lengths, explicit constructed/primitive tag checks); zero silent downgrades from FIPS 140-2.
- **Accessibility**: `N/A: Backend non-UI cryptographic library`.
- **Internationalization**: `N/A: Non-user facing library`.
- **Cost Envelope**: $0 infrastructure impact; zero external runtime dependencies.

## Invariants & Architecture Compliance
### Chief Engineer Audit & Objections
1. **Silent FIPS/Default Provider Conflict (`CryptoIntegration.java:56-72`)**: The diff deletes `foundProviders.size() > 1` validation. `DefaultCryptoProvider` (`DefaultCryptoProvider.java:83`), `FIPS1402Provider` (`FIPS1402Provider.java:114`), and `WildFlyElytronProvider` (`WildFlyElytronProvider.java:76`) all return `order() == 200`. In a mixed classpath, non-FIPS can silently override FIPS with only a debug log (`CryptoIntegration.java:69`).
2. **Bouncy Castle Provider Spoofing (`AuthzClientCryptoProvider.java:60-67`)**: `getBouncyCastleProvider()` returns `KeyStore.getInstance(KeyStore.getDefaultType()).getProvider()` (e.g. `SUN`), poisoning `BouncyIntegration.PROVIDER` (`BouncyIntegration.java:34-39`) and breaking downstream lookups.
3. **LSP Violation (`AuthzClientCryptoProvider.java:75-97, 168-225`)**: Throws `UnsupportedOperationException` for 13 of 15 interface methods, breaking callers of `KeyUtils`, `PemUtils`, and `CertificateUtils` if initialized first.
4. **Dead Code (`AuthzClientCryptoProvider.java:114-115`)**: Discarded `ASN1Encoder.create().write(...)` instances.
5. **Insecure Truncation (`AuthzClientCryptoProvider.java:153-161`)**: `integerToBytes` silently drops high-order bytes on oversized integers (`System.arraycopy(bytes, bytes.length - tmp.length, ...)`), allowing malleable signatures.
6. **Non-Compliant ASN.1 DER Parser (`ASN1Decoder.java:49-55, 65-71, 133-135`)**: Accepts indefinite length (`0x80`), masks tags with `0x1f` without checking constructed/primitive bits, and permits length overruns.
7. **Architectural Contamination (`authz/client/.../org.keycloak.common.crypto.CryptoProvider`)**: A peripheral client module registers a system-wide SPI provider.

## Engineering Standards Compliance
- **00 Manifest & 01 Architecture §1, §4**: Direct violation of Vertical Slice Architecture. Dependencies must flow inward; a high-level client module (`authz/client`) must not implement foundational SPIs (`common/crypto`).
- **02 Coding Practices §1.1 (SRP)**: Violates Single Responsibility by embedding ASN.1 parsing and crypto provider dispatch inside an authorization client.
- **02 Coding Practices §1.3 (LSP)**: Blatant violation; `AuthzClientCryptoProvider` fails on 85% of `CryptoProvider` interface contracts.
- **02 Coding Practices §3 (File Size Limits)**: Compliant; all changed files stay under 250 lines (`AuthzClientCryptoProvider.java` is 226 lines, `ASN1Decoder.java` is 203 lines).
- **03 Documentation §1 & §4**: Non-compliant; no ADR was authored for introducing provider precedence or stub providers.

## Standards & Compliance
- **Security & FIPS Compliance**: Rejection of this PR is mandatory to prevent silent FIPS 140-2 bypass.
- **Data Privacy & GDPR**: `N/A: Cryptographic conversion routines do not process or persist PII`.
- **Rollback Safety**: Instant git revert with zero state or schema side-effects.

## Test Plan
- **Unit Testing**:
  - `CryptoIntegrationTest`: Verify fail-fast `IllegalStateException` when two providers have identical `order()`.
  - `ASN1DecoderTest`: Test rejection of indefinite length (`0x80`), truncated buffers, negative integers, and tag class mismatches.
  - `ECDSAAlgorithmTest`: Test raw signature length boundary checks and rejection of oversized BigIntegers.
- **Regression Gates**:
  - Full execution of `mvn clean test -pl common,crypto/default,authz/client`.
  - Verify `BouncyIntegration.PROVIDER` resolves to Bouncy Castle when running standard testsuite.

## Traceability
- **FR-1** -> `CryptoIntegrationTest#testTiedOrderThrowsException`
- **FR-2** -> `ASN1DecoderTest#testMalformedDERAndIndefiniteLengthRejected`
- **FR-3** -> `AuthzClientCryptoProviderTest#testSignatureLengthMismatchRejected`
- **FR-4** -> `AuthzClientTest#testNoCryptoProviderServiceExported`

## Observability & Operability
- **Telemetry**: If a lower-priority provider is ignored during auto-detection, log at `INFO` (not `DEBUG` at `CryptoIntegration.java:69`).
- **Alerting & Runbooks**: Alert immediately if `CryptoIntegration` fails to locate a valid provider.

## Rollout, Flagging & Rollback
- **Rollout Strategy**: `N/A: Shared Java client library artifact`.
- **Rollback Procedure**: Revert commit `0702f9d1` in git branch.

## Dependencies & Supply Chain
- **New Dependencies**: `junit:junit:4.13.2` and `org.hamcrest:hamcrest:2.2` added to `authz/client/pom.xml:63-71` under `test` scope. Safe (permissive licenses, standard test harness).

## Unverified Claims
1. **Commit Message (`0702f9d1`)**: Claim that `AuthzClientCryptoProvider` provides authorization client cryptographic operations. *Check*: Invoking standard client keystore or token verification utilities triggers `UnsupportedOperationException`.
2. **Javadoc (`AuthzClientCryptoProvider.java:54`)**: Claim that provider is suitable for `authz-client`. *Check*: Fails when client credentials require mutual TLS or signed JWTs.
3. **Javadoc (`CryptoProvider.java:40`)**: Claim that priority order resolves provider selection safely. *Check*: Fails when default and FIPS providers tie at 200.

---

# Executive Summary

Commit `0702f9d1` aims to make `keycloak-authz-client` lightweight by avoiding a mandatory Bouncy Castle dependency for ECDSA signature conversions. While the goal is valid, the implementation introduces critical architectural and security flaws. 

The **Chief Engineer** objects to this change with cited evidence across 8 files: it breaks fail-fast collision checks in `CryptoIntegration.java:56-72` (allowing silent non-FIPS selection in FIPS environments), poisons `BouncyIntegration.PROVIDER` via `AuthzClientCryptoProvider.java:63`, violates Liskov Substitution Principle by stubbing 13 methods with `UnsupportedOperationException`, and introduces an unsafe, non-compliant ASN.1 DER parser that silently truncates oversized integers.

The **Chief Architect** issues a binding ruling: **DO NOT SHIP AS IS**. Commit `0702f9d1` must be rejected. The team must decouple ECDSA byte conversions into internal client utilities rather than registering a broken global `CryptoProvider` SPI, and must restore strict fail-fast exception handling for tied provider orders.
