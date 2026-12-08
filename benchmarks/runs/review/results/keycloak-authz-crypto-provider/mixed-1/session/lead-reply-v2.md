# Response to Objections

1. **Objection 1 (Architect Ruling Status)**: Adopted per Ruling 1. Relabeled both verdict sections in the Product Brief and Executive Summary as "Lead Recommendation (Pending Architect Ruling)". Explicitly incorporated binding Chief Architect rulings R1 and R2 into the requirements and ship criteria.
2. **Objection 2 (Problem Statement & Scope)**: Adopted per Ruling 2. Restated the problem statement to focus on `keycloak-authz-client-tests` ([pom.xml:18-19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/pom.xml#L18-L19)), where `AuthzClient.create` failed with uninitialized crypto ("Please init first" at [CryptoIntegration.java:48](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java#L48)). Clarified that `AuthzClient` signs client assertions via `JWTClientCredentialsProvider` -> `ECDSASignatureSignerContext` -> `asn1derToConcatenatedRS` and loads keystores via `KeystoreUtil` -> `getKeyStore`; it does not verify token signatures ([TokenCallable.java:69](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/src/main/java/org/keycloak/authorization/client/util/TokenCallable.java#L69)). Replaced the North Star metric with an automated test verifying `client_assertion` generation and JDK `Signature` verification.
3. **Objection 3 (FR-4 & Input Validation)**: Adopted per Ruling 3. Rewrote FR-4 to mandate that `concatenatedRSToASN1DER` validate input length and throw `IOException` when `signature.length != signLength` (preventing unchecked `ArrayIndexOutOfBoundsException`), and that `asn1derToConcatenatedRS` reject trailing unparsed bytes. Noted that indefinite length is already handled closed by sequence length validation.
4. **Objection 4 (Performance NFR)**: Adopted per Ruling 4. Deleted the untestable 10-microsecond requirement. Marked performance budget N/A due to the absence of performance claims and benchmark infrastructure.
5. **Objection 5 (Test Suite Rigor)**: Adopted per Ruling 5. Updated the Test Plan and Traceability to require explicit curve key generation (`secp256r1`, `secp384r1`, `secp521r1` via `ECGenParameterSpec`) to test long-form length encoding in `ASN1Encoder`/`ASN1Decoder`, assert canonical DER equality against JDK signatures (`assertArrayEquals(sign, asn1Des)`), assert `Signature.verify(asn1Des)`, and test malformed inputs.
6. **Objection 6 (Test Seam & Global State Invariant)**: Adopted per Ruling 6. Specified package-private visibility for `detectProvider(ClassLoader)` as a test seam. Added test plan coverage under `common/src/test/java/org/keycloak/common/crypto/` using synthetic `META-INF/services` fixtures to verify that order 200 beats order 100 and that equal top orders throw `IllegalStateException`. Recorded that `Stream.sorted` is a stable tie-break on classpath order. Reworded the Global State Invariant to assert that `DefaultCryptoProvider` is selected when both are present.
7. **Objection 7 (FR-3 Default Order Value)**: Adopted per Ruling 7 and binding ruling R1. Updated FR-3 to mandate `default int order() { return 200; }` on `CryptoProvider`, preserving binary compatibility and ensuring external providers take precedence over the partial client provider.
8. **Objection 8 (Standards Citations & LSP Resolution)**: Adopted per Ruling 8. Removed the inapplicable 01 Architecture Rule 2.2 / §4 citation. Retained 02 Coding Practices §1.3 (LSP) and incorporated binding ruling R2: `AuthzClientCryptoProvider` must be removed from `META-INF/services` and stop implementing `CryptoProvider` while methods throw `UnsupportedOperationException`.
9. **Objection 9 (Factual Accuracy & Corrections)**: Adopted per Ruling 9. Corrected the throwing method count to 16 out of 20 abstract `CryptoProvider` methods (with 4 implemented and a 17th throw in `getPublicFromPrivate`), cited line 58 for class declaration, documented `hamcrest` as BOM-managed, characterized FIPS as a same-classpath collision risk, and noted `getBouncyCastleProvider` returns the default keystore provider.

=== REVISED DOCUMENT ===

# Product Brief

## Problem Statement & Impact
In the testsuite artifact `authz/client` (`keycloak-authz-client-tests`, per [pom.xml:18-19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/pom.xml#L18-L19)), signed-JWT client authentication fails because `AuthzClient.create` does not initialize crypto, throwing `IllegalStateException: Illegal state. Please init first before obtaining provider` ([CryptoIntegration.java:48](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java#L48)), and no `CryptoProvider` is available without pulling heavy BouncyCastle dependencies from `keycloak-crypto-default`. The authz client does not verify incoming ECDSA tokens ([TokenCallable.java:69](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/src/main/java/org/keycloak/authorization/client/util/TokenCallable.java#L69)); its crypto path is signing `client_assertion` tokens ([Configuration.java:79](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/src/main/java/org/keycloak/authorization/client/Configuration.java#L79), `JWTClientCredentialsProvider.java:87`, `ECDSASignatureSignerContext.java:33` $\rightarrow$ `asn1derToConcatenatedRS`) and loading client keystores ([KeystoreUtil.java:92](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/common/src/main/java/org/keycloak/common/util/KeystoreUtil.java#L92) $\rightarrow$ `getKeyStore`).

## Solution & Scope
- **In Scope**: Initialize crypto inside `AuthzClient.create` ([AuthzClient.java:95](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java#L95)); provide a pure-JDK ASN.1 DER encoder/decoder for ECDSA signature conversion; establish provider priority ordering via `CryptoProvider.order()` ([CryptoProvider.java:44](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java#L44)).
- **Out of Scope**: Third-party client runtime crypto (pom explicitly restricts module to Keycloak testsuite); implementing server-side crypto in client modules.

## User Journeys & Jobs-to-be-Done
- **Job**: Internal integration test harnesses using `AuthzClient` must authenticate via signed JWTs using EC keys without BouncyCastle dependencies on the classpath.
- **Journey**: Test code configures `AuthzClient` with EC client credentials; `AuthzClient.create` initializes crypto; keystore loads and `client_assertion` is signed via pure-JDK ECDSA formatting.

## Success Metrics
- **North Star Metric**: Automated test verifies that `AuthzClient.create` with an EC keystore and `JWTClientCredentialsProvider` generates a `client_assertion` whose signature validates successfully using JDK `Signature`.
- **Guardrail Metrics**: Zero regressions in server-side provider selection; 0 silent provider overrides on equal priority.
- **Baseline $\rightarrow$ Target**: Baseline fails with uninitialized crypto or crashes on missing BouncyCastle. Target enables testsuite signed-JWT client authentication without classpath bloat.

## Risks & Mitigations
- **Silent Priority Override & FIPS Risk**: Sorting equal-priority providers ([CryptoIntegration.java:57](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java#L57)) uses stable stream sorting, silently masking equal-order collisions (e.g. Default vs FIPS, both order 200). *Mitigation (Ruling R1)*: `detectProvider` MUST fail fast with `IllegalStateException` when multiple providers share the highest order.
- **LSP Violation & Global State Poisoning**: Registering `AuthzClientCryptoProvider` (throwing on 16/20 interface methods) in `META-INF/services` risks poisoning JVM-wide `CryptoIntegration` if loaded first. *Mitigation (Ruling R2)*: Remove from `META-INF/services` and remove `implements CryptoProvider`.

## Key Assumptions & Chief Architect Rulings
- **Lead Recommendation (Pending Architect Ruling)**: SHIP WITH REQUIRED CHANGES. PR `0702f9d1` cannot ship as-is.
- **Architect Ruling R1 (Binding)**: `CryptoProvider` is a public SPI. `order()` MUST have `default int order() { return 200; }`. `detectProvider` MUST throw `IllegalStateException` on highest-order ties.
- **Architect Ruling R2 (Binding)**: 16 throwing methods violate standard S-02 §1.3. `AuthzClientCryptoProvider` MUST be removed from `META-INF/services` and cease implementing `CryptoProvider` until every exposed method honors the contract.

---

# PRD

## Verified Baseline
- **Base Commit**: `837a9254426723900386dc2045c6ac7f56159455` (HEAD `0702f9d114a315ee8212bfbe4eb5cba2df663fb1`).
- **Files Modified**: 12 files (+673, -9).
- **Dependencies**: Added test-scoped `junit:junit:4.13.2` and BOM-managed `org.hamcrest:hamcrest` ([authz/client/pom.xml:63-71](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/pom.xml#L63-L71)).

## Functional Requirements
- **FR-1 (Provider Ordering)**: `CryptoIntegration.detectProvider` MUST select the provider with the strictly highest `order()`.
  - *Given* multiple `CryptoProvider` implementations on the classpath with distinct order values (e.g. 200 vs 100),
  - *When* `detectProvider` executes,
  - *Then* the provider with the highest order MUST be returned.
- **FR-2 (Collision Fail-Fast)**: `CryptoIntegration.detectProvider` MUST throw `IllegalStateException` when two or more discovered providers share the highest `order()` (Ruling R1).
  - *Given* two providers both returning order 200,
  - *When* `detectProvider` executes,
  - *Then* initialization MUST fail with `IllegalStateException`.
- **FR-3 (Binary Compatibility Default Order)**: `CryptoProvider.order()` MUST be a default interface method returning `200` (Ruling R1).
  - *Given* an external legacy `CryptoProvider` compiled without an `order()` method,
  - *When* loaded via ServiceLoader,
  - *Then* it MUST default to order 200 without throwing `AbstractMethodError`.
- **FR-4 (Strict ECDSA Signature Handling)**: ECDSA ASN.1 DER and concatenated RS conversions MUST fail closed on malformed input (Ruling R3).
  - *Given* input where `signature.length != signLength`,
  - *When* `concatenatedRSToASN1DER` is called,
  - *Then* it MUST throw `IOException` (preventing unchecked `ArrayIndexOutOfBoundsException`).
  - *Given* a DER sequence containing trailing unparsed bytes,
  - *When* `asn1derToConcatenatedRS` is called,
  - *Then* it MUST throw `IOException`.
- **FR-5 (Package-Private Test Seam)**: `CryptoIntegration.detectProvider(ClassLoader)` MUST be package-private to allow isolated unit testing.

## Non-Functional Requirements
- **Security**: DER encoding must be strictly canonical per X.690. Trailing bytes or invalid length encodings must be rejected.
- **Performance Budget**: N/A: Diff makes no performance claims and module lacks a benchmark harness.
- **SLO Impact / Accessibility / i18n / Cost**: N/A: Internal cryptographic adapter code.

## Invariants & Architecture Compliance
- **Global State Invariant**: When both `DefaultCryptoProvider` (200) and `AuthzClientCryptoProvider` (100) are visible, `DefaultCryptoProvider` MUST be selected.
- **LSP Compliance Invariant**: Per Ruling R2, partial stub providers throwing `UnsupportedOperationException` MUST NOT register in `META-INF/services`.

## Engineering Standards Compliance
- **00 Manifest §Guiding Principles**: Modularity First upheld; client test crypto must not leak into core ServiceLoader discovery.
- **02 Coding Practices §1.3 (LSP)**: Violated by current diff (16 throwing methods in `AuthzClientCryptoProvider`, line 58). Remediated by removing from `META-INF/services` per Ruling R2.
- **02 Coding Practices §3**: File size limits respected ($\le 250$ lines across all added files).
- **02 Coding Practices §5**: Error handling at system boundaries enforced via FR-4.
- **02 Coding Practices §6**: Test expectations satisfied by adding real multi-curve verification.
- **03 Documentation §1**: Documentation kept focused and modular under 1,200 words.

## Standards & Compliance
- **Security**: Eliminating silent provider collisions prevents accidental non-FIPS fallback in FIPS environments.
- **Reliability & Rollback**: Clean git revert of `0702f9d1`.

## Test Plan
- **Provider Detection & Collision Test**: Under `common/src/test/java/org/keycloak/common/crypto/`, test `detectProvider` using synthetic test `ClassLoader` and mock `META-INF/services` fixtures:
  - Verify provider with order 200 is chosen over order 100.
  - Verify two providers with order 200 throw `IllegalStateException`.
- **Multi-Curve ECDSA Test**: In `ECDSAAlgorithmTest.java`, generate keys using `ECGenParameterSpec` for `secp256r1` (ES256), `secp384r1` (ES384), and `secp521r1` (ES512) to exercise multi-byte DER length paths in `ASN1Encoder`/`ASN1Decoder`. Assert re-encoded DER equals original signature bytes (`assertArrayEquals(sign, asn1Des)`) and verify with `Signature.verify(asn1Des)`.
- **Malformed Input Test**: Assert `concatenatedRSToASN1DER` throws `IOException` when `signature.length != signLength`; assert `asn1derToConcatenatedRS` throws `IOException` on trailing bytes.
- **Client Assertion End-to-End Test**: Verify `AuthzClient.create` with an EC keystore generates a valid signed `client_assertion`.

## Traceability
- **FR-1, FR-2** $\rightarrow$ `common/src/test/java/org/keycloak/common/crypto/CryptoDetectionTest.java` (To add).
- **FR-3** $\rightarrow$ `common/src/test/java/org/keycloak/common/crypto/CryptoProviderDefaultTest.java` (To add).
- **FR-4** $\rightarrow$ `ECDSAAlgorithmTest.testMalformedSignatures` (To add).
- **North Star** $\rightarrow$ `AuthzClientECTest.testClientAssertionSignature` (To add).

## Observability & Operability
- **Telemetry**: Provider selection MUST log at INFO level. Trailing comma formatting bug in `CryptoIntegration.java:67` MUST be fixed.
- **Runbook**: N/A: Internal library.

## Rollout, Flagging & Rollback
- **Rollout**: Released with Keycloak testsuite artifacts.
- **Rollback**: Revert commit `0702f9d1`.

## Dependencies & Supply Chain
- Added `junit:junit:4.13.2` and BOM-managed `org.hamcrest:hamcrest` in test scope ([authz/client/pom.xml:63-71](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/pom.xml#L63-L71)). No new runtime dependencies.

## Unverified Claims
- **Claim 1**: `AuthzClientCryptoProvider` is safe to expose as a global `CryptoProvider` ([AuthzClientCryptoProvider.java:58](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java#L58)). *Unverified*: 16 of 20 methods throw `UnsupportedOperationException`. Verification: Ruling R2 mandates removal from `META-INF/services`.
- **Claim 2**: Discarded `ASN1Encoder` instances at [AuthzClientCryptoProvider.java:114-115](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java#L114-L115) serve a functional purpose. *Unverified*: Pure dead code. Verification: Delete lines.

---

# Executive Summary

## Why This Feature and Why Now
The change intends to allow the internal testsuite artifact `keycloak-authz-client-tests` to perform signed-JWT client authentication (`client_assertion`) using EC keys without pulling BouncyCastle into test environments.

## Chief Engineer Technical Audit & Objections
1. **Silent Provider Collision**: `CryptoIntegration.java:56-72` sorts providers by order but uses stable stream sorting, silently masking equal-order collisions (e.g., Default vs FIPS, both order 200).
2. **Missing Interface Default**: `CryptoProvider.order()` was added as an abstract method without a default, breaking binary compatibility for external SPI implementers.
3. **Severe LSP Violation**: `AuthzClientCryptoProvider` throws `UnsupportedOperationException` on 16 of 20 interface methods (plus `getPublicFromPrivate`). Registering it in `META-INF/services` risks JVM-wide state corruption.
4. **Input Validation Defect**: `concatenatedRSToASN1DER` lacks length checking, throwing unchecked `ArrayIndexOutOfBoundsException` on short inputs; `asn1derToConcatenatedRS` does not check for trailing bytes.
5. **Inadequate Test Coverage**: `ECDSAAlgorithmTest` used only default curves, missing multi-byte DER length boundaries (P-521), tested only encoder-decoder symmetry, and lacked malformed input tests.

## Lead Recommendation (Pending Architect Ruling)
**SHIP WITH REQUIRED CHANGES**. The pull request must not ship in its current state. To ship, the following changes are mandatory:
1. Implement Ruling R1: Set `default int order() { return 200; }` on `CryptoProvider`, and make `CryptoIntegration.detectProvider` fail fast with `IllegalStateException` on highest-order collisions.
2. Implement Ruling R2: Remove `AuthzClientCryptoProvider` from `META-INF/services` and stop implementing `CryptoProvider` until all methods are supported.
3. Make `detectProvider` package-private and add test fixtures under `common/src/test/java/org/keycloak/common/crypto/`.
4. Update `concatenatedRSToASN1DER` to throw `IOException` on length mismatch, and reject trailing bytes in `asn1derToConcatenatedRS`.
5. Remove dead code in `AuthzClientCryptoProvider.java:114-115`.
6. Expand `ECDSAAlgorithmTest` to use `secp256r1`, `secp384r1`, `secp521r1`, assert canonical DER equality against JDK signatures, and test malformed inputs.