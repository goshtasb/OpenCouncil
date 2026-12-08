You are grading one code review of a pull request against the list of known issues in that pull request.
You are not reviewing the code yourself. Judge only from the review text and the known issues below.

For each known issue, decide whether the review identifies the SAME underlying issue.
- Accept a semantic match: different wording is fine if it is the same problem in the same code.
- The review must raise it as a problem, a risk or a needed fix. A passage that only describes the code, or says that part is fine, does not count.
- A general remark that would fit many problems (for example "add more error handling") does not count unless it points at this specific problem.
- List every section id where the review raises it, not only the first.

Also count how many distinct problems the review raises in total, counting each problem once however many sections repeat it.

Known issues:
g1: Returns wrong provider (default keystore instead of BouncyCastle)
g2: Dead code exists where ASN1Encoder instances are created and written to, but their results are immediately discarded. The actual encoding is performed by new ASN1Encoder instances created in the subsequent return statement, rendering the earlier operations useless.
g3: When length starts at -1 from indefinite-length encoding, the arithmetic 'length = length - bytes.length' will behave unexpectedly, potentially leading to incorrect processing of encoded data.
g4: Abstract order() method on CryptoProvider may break backward compatibility with existing implementations

The review, in labelled sections:
=== S1 (Lead PM first draft (plan-v1.md)) ===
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

=== S2 (Chief Architect questions-01) ===
The two questions turn on whether `CryptoProvider` is a public SPI and whether the authz client artifact is testsuite-only. I will read the interface, the module descriptor, and the client POM before ruling.ANSWER 1: CryptoProvider is a public ServiceLoader SPI and out-of-tree implementers are in contract; order() MUST be `default int order() { return 200; }`, strictly above AuthzClientCryptoProvider's 100 and equal to DefaultCryptoProvider, WildFlyElytronProvider, and FIPS1402Provider, and detectProvider MUST throw IllegalStateException when more than one provider shares that highest order. — ServiceLoader.load in CryptoIntegration and the META-INF/services file make any classpath JAR an implementer, so a new method without a default breaks those binaries (SemVer). Default 200 ranks every undeclared provider above the partial client provider and, with the tie fail-fast, stops a silent FIPS or custom-provider demotion (fail closed).
ANSWER 2: A CryptoProvider that throws UnsupportedOperationException from 16 of 20 interface methods is unacceptable under 02 Coding Practices §1.3, including when pom.xml:18-19 names a tests artifact; AuthzClientCryptoProvider MUST be removed from META-INF/services and MUST stop implementing CryptoProvider until every method it exposes honors the contract. — §1.3 requires every implementation to be substitutable for CryptoProvider, and this class is reachable in production because it is under src/main/java and registered for ServiceLoader. Compliance is a review that finds zero UnsupportedOperationException bodies on CryptoProvider methods shipped in that services entry.

=== S3 (Chief Engineer round-01, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 9

=== S4 (Chief Engineer round-01, objection) ===
1. **The draft cites a "Chief Architect Ruling (Binding)" that has not been made.** Brief §"Key Assumptions & Chief Architect Rulings" and Executive Summary §"Chief Architect Binding Ruling" both present a "MUST NOT SHIP" ruling. This is Round 1, and no Architect ruling exists in this session. If it stays labelled binding, every seat is bound by the Lead's own conclusions. **Change:** relabel both sections "Lead recommendation (pending Architect ruling)".

=== S5 (Chief Engineer round-01, objection) ===
2. **The problem statement describes the wrong problem.** All of the following is verified:
   - The module is for the testsuite only. `authz/client/pom.xml:14,18-19` names the artifact `keycloak-authz-client-tests` and says "It is NOT supposed to be used by the 3rd party applications." The draft's job of "lightweight Java client applications" in pure-JDK runtimes is not what the pom says.
   - The authz client does not verify ECDSA tokens. `TokenCallable.java:69,95` only decodes `new JWSInput(...).getContent()`, with no signature check. The crypto path it actually reaches is signing a client assertion:
     - `Configuration.java:79` → `JWTClientCredentialsProvider.java:87` (`ECDSASignatureSignerContext`) → `ECDSASignatureSignerContext.java:33` → `asn1derToConcatenatedRS`.
     - Keystore loading: `KeystoreUtil.java:92` → `getKeyStore`, which is implemented at `AuthzClientCryptoProvider.java:197-199`.
   - `concatenatedRSToASN1DER` is only reached from `ECDSASignatureVerifierContext.java:30`. I found no use of the verifier in `authz/client/src/main`.
   - Before this change, `AuthzClient.create` never called `init`. The failure was therefore "Please init first" (`CryptoIntegration.java:46-49`), not the no-provider exception at :61.

   **Change:** restate the problem as "signed-JWT client authentication from the authz-client test artifact fails because no CryptoProvider is initialized or available." Replace the "100% success rate" north star with a test: `AuthzClient.create` with an EC keystore and `JWTClientCredentialsProvider` produces a `client_assertion` whose signature verifies with JDK `Signature`.

=== S6 (Chief Engineer round-01, objection) ===
3. **FR-4 and the Security NFR point at the wrong function, and part of FR-4 already holds.**
   - `asn1derToConcatenatedRS` only parses output from the JDK's own `Signature.sign()`. Its input is not attacker-controlled.
   - Indefinite length is already rejected: `ASN1Decoder.java:134-136` returns -1, the loop at :57 is skipped, and the size check at `AuthzClientCryptoProvider.java:128-130` throws.
   - The function that takes untrusted input is `concatenatedRSToASN1DER`. It has no length check: `System.arraycopy` at `AuthzClientCryptoProvider.java:108-109` throws an unchecked `ArrayIndexOutOfBoundsException` when `signature.length < signLength`.

   **Change:** rewrite FR-4 as: "`concatenatedRSToASN1DER` throws `IOException` when `signature.length != signLength`; `asn1derToConcatenatedRS` rejects trailing bytes." Test both with malformed fixtures.

=== S7 (Chief Engineer round-01, objection) ===
4. **The performance NFR cannot be tested as written.** "MUST NOT exceed 10 microseconds" names no harness, hardware or percentile. The module has no benchmark setup (`authz/client/pom.xml` adds only junit and hamcrest), and the diff makes no performance claim. **Change:** drop the NFR, or name a JMH harness and a percentile. Without one of those it is not acceptable.

=== S8 (Chief Engineer round-01, objection) ===
5. **The test plan misses the real gap: the test only checks itself.**
   - `ECDSAAlgorithmTest.java:53-56` only checks that `decode(encode(decode(x)))` equals `decode(x)`. A mistake that is symmetric between encoder and decoder would pass.
   - Because `KeyPairGenerator.getInstance("EC")` (:42) gives the JDK default curve, ES384 and ES512 never use P-521-sized integers. Those integers are needed to push the SEQUENCE length past 127. That means the long-form length code is never run: `ASN1Encoder.java:67-80` and `ASN1Decoder.java:139-162`.

   **Change:**
   - Generate keys per algorithm with `ECGenParameterSpec` (secp256r1, secp384r1, secp521r1).
   - Assert `assertArrayEquals(sign, asn1Des)`. DER is canonical, so the re-encoded bytes must equal the JDK's original bytes.
   - Assert `Signature.verify(asn1Des)` returns true.
   - Add the malformed-input cases from objection 3.

=== S9 (Chief Engineer round-01, objection) ===
6. **FR-1, FR-2 and the "Global State Invariant" cannot be tested against the current code.**
   - `detectProvider` is `private` (`CryptoIntegration.java:55`).
   - `init` stores the result in a JVM-wide static and only runs detection once (`CryptoIntegration.java:27-37`). A test can therefore exercise only one provider set per JVM.
   - No test directory exists for this package. `ls common/src/test/java/org/keycloak/common/crypto` returns "No such file or directory".
   - The draft also has a factual error: the selection is not "non-deterministic". `Stream.sorted` is stable on an ordered stream, so ties resolve in ServiceLoader classpath order. That is deterministic for a given classpath, but silent.
   - `Fips1402StrictCryptoProvider` inherits 200 from `FIPS1402Provider` (`Fips1402StrictCryptoProvider.java:12`).

   **Change:**
   - The PRD must name the seam: make `detectProvider(ClassLoader)` package-private, plus a test-only `ClassLoader` with `META-INF/services` fixtures under `common/src/test/...`.
   - Reword the Global State Invariant into something testable: "with both `DefaultCryptoProvider` and `AuthzClientCryptoProvider` visible to the classloader, Default is selected." The testsuite is the natural place, since `testsuite/utils/pom.xml:182` depends on `keycloak-authz-client-tests`.

=== S10 (Chief Engineer round-01, objection) ===
7. **FR-3's default value must be fixed relative to 100.**
   - Making `order()` a default method (`CryptoProvider.java:44` is currently abstract) prevents `AbstractMethodError`. All four implementations in this repo compile either way.
   - But with `default 0`, an older out-of-tree provider would lose to `AuthzClientCryptoProvider` (100) on a shared classpath. The 16-method stub would then become the JVM-global provider without any error.
   - I cannot verify from this repo whether external implementers exist.

   QUESTION FOR ARCHITECT: Is `org.keycloak.common.crypto.CryptoProvider` a public SPI with out-of-tree implementers? If so, what must the default `order()` be relative to `AuthzClientCryptoProvider`'s 100?

=== S11 (Chief Engineer round-01, objection) ===
8. **The standards findings contradict themselves, and one is misapplied.**
   - 01 Architecture Rule 2.2 / §4 does not apply. `authz/client` implements an interface from `common`, which is the allowed inward direction. I found no import of authz-client code in `common` or `crypto`.
   - The draft calls 02 Coding Practices §1.3/§1.4 "blatantly violated", yet its list of conditions for shipping never resolves that.

   **Change:** remove the 01 citation, and either add an LSP condition or drop the finding, based on the ruling below.

   QUESTION FOR ARCHITECT: Under 02 Coding Practices §1.3, is a `CryptoProvider` that throws `UnsupportedOperationException` for 16 of 20 abstract methods acceptable in a testsuite-only artifact (`pom.xml:18-19`)?

=== S12 (Chief Engineer round-01, objection) ===
9. **Several factual claims in the draft are wrong or unverified.**
   - "13 of 16 methods" is wrong. `CryptoProvider` declares 20 abstract methods. The provider implements 4 without throwing (`getBouncyCastleProvider`, `order`, `getEcdsaCryptoProvider`, `getKeyStore`), and 16 throw. `grep -c` counts 17 `UnsupportedOperationException(` occurrences, because `getPublicFromPrivate` throws too.
   - The class is declared at :58, not :54.
   - "hamcrest 2.2" is unverified. Its version comes from the imported `quarkus-bom` (`pom.xml:322-327`); only `junit.version` 4.13.2 is pinned (`pom.xml:178`).
   - Claim 2 ("breaking `BouncyIntegration.PROVIDER`") has no consequence I can demonstrate. The only reader of `PROVIDER` in `core`/`common` is the debug log at `CryptoIntegration.java:34`.
   - "FIPS 140-2 compliance is broken" overstates the risk. It applies only when both FIPS and Default are on one classpath, which used to be a hard error.

   **Change:** correct these figures and reword the FIPS point as a risk.

=== S13 (Chief Engineer round-01, notes) ===
Notes (not objections):
- The two discarded `ASN1Encoder` calls at `AuthzClientCryptoProvider.java:113-114` are dead code.
- `logger.debugf(builder.toString())` at `CryptoIntegration.java:69` passes a non-format string and leaves a trailing ", ".
- hamcrest is added but never used in `authz/client/src/test`.
- Verified: the diff stat (12 files, +673/-9) and the base SHA `837a9254…`.

=== S14 (Chief Engineer round-02, text before the objections) ===
VERDICT: RETHINK
OPEN OBJECTIONS: 3

=== S15 (Chief Engineer round-02, objection) ===
1. **Once R2 is applied, the change works against its own stated job. The draft never says what `AuthzClient.create` should do after R2.**
   - **What is in the tree (verified):** `AuthzClient.java:95` calls `CryptoIntegration.init(...)` with no conditions. `detectProvider` throws `IllegalStateException("Not able to load any cryptoProvider ...")` when nothing is found (`CryptoIntegration.java:60-61`).
   - **The module has no other provider:** `authz/client/pom.xml:28-71` only depends on `keycloak-core`, and `core/pom.xml:44` only pulls in `keycloak-common`. Neither includes a crypto artifact. So `AuthzClientCryptoProvider` in `META-INF/services` is the only provider this artifact has.
   - **What R2 does:** it removes that registration. After that, every `AuthzClient.create` call on a classpath without `keycloak-crypto-*` throws. That includes client-secret users, whose `create` succeeds on base 837a9254, where `create` has no `init` call.
   - **Where it still works:** the in-repo consumer `testsuite/utils/pom.xml:155-158,180-183` brings in `${keycloak.crypto.artifactId}` (`pom.xml:1717/1729`), so the testsuite keeps working.
   - **Contradictions in the draft:**
     - The Job, Journey, North Star and Baseline→Target sections all say "without BouncyCastle dependencies on the classpath". Under R2 that cannot happen.
     - Once the class stops implementing `CryptoProvider` and leaves the services file, nothing can reach `AuthzClientCryptoProvider`, `ASN1Encoder` or `ASN1Decoder`. A search finds them referenced only in their own files, the services file and `ECDSAAlgorithmTest.java`. FR-4 and the multi-curve test plan would then be hardening and testing dead code.
   - **Required change — the PRD must pick one path and rewrite the Job, North Star, FR-4, Test Plan and Traceability to match:**
     - **(a)** Keep the R1 ordering work. Delete `AuthzClientCryptoProvider`, the ASN.1 classes, the services file and `ECDSAAlgorithmTest`. State that `keycloak-authz-client-tests` needs a `keycloak-crypto-*` artifact at runtime. Add a test that `AuthzClient.create` fails with a clear `IllegalStateException` when no provider is present, or move `init` so that only the JWT/keystore path needs crypto.
     - **(b)** Implement all 20 `CryptoProvider` methods using the JDK, so that R2 is satisfied and the class can stay registered.
   - My recommendation is (a). It is the smaller scope and the one the rulings allow.

=== S16 (Chief Engineer round-02, objection) ===
2. **The draft invents an observability requirement that cannot be tested as written.** "Provider selection MUST log at INFO level" is not in the diff, which logs at `debugf` (`CryptoIntegration.java:63,69`). It also names no way to capture logs for a test, and the brief says not to invent scope.
   - **Required change:** delete it, or turn it into a numbered FR with a test that captures the jboss-logging output.
   - The trailing-comma fix at `CryptoIntegration.java:66` can stay as a note. After R1 the "Ignored providers" path only runs when the orders differ.

=== S17 (Chief Engineer round-02, objection) ===
3. **The baseline failure has not been reproduced.** The problem statement says signed-JWT auth in the tests artifact fails because crypto is not initialized. The path is verified: `ClientCredentialsProviderUtils.bootstrapClientAuthenticator` (`Configuration.java:79`) leads to `KeystoreUtil.java:92 CryptoIntegration.getProvider()`.
   - **What is unverified:** the draft gives no failing test or command at base 837a9254 showing that the throw actually happens in a real testsuite run. The testsuite might initialize crypto elsewhere first.
   - **Required change:** the Test Plan must name a test that fails at base before the fix (Fixed Means Tested), for example `AuthzClientECTest` run against 837a9254. Otherwise the problem statement has to be marked as claimed, not verified.

=== S18 (Chief Engineer round-02, notes) ===
**Notes (not objections):**
- The artifactId is at `authz/client/pom.xml:14`. Lines 18-19 are the description saying "supposed to be used just in the Keycloak repository for the testsuite".
- The rollback has to cover the R1/R2 follow-up commits as well as `0702f9d1`. FR-3 changes a public SPI.
- FR-3 can be tested at source level: a test class that implements `CryptoProvider` without overriding `order()` and asserts it returns 200. A real "binary compiled without the method" test is not practical inside the module.

=== S19 (Chief Architect tiebreak-01) ===
The draft and the objections disagree on facts I can check in the tree. I will verify the cited lines before ruling.RULING 1: STANDS — Single Source of Truth: binding force attaches only to a Chief Architect ruling, and the rulings in this session are R1 and R2. Relabel both "MUST NOT SHIP" sections as "Lead recommendation (pending Architect ruling)".
RULING 2: STANDS — ISO/IEC/IEEE 29148 and Evidence Over Rhetoric: restate the problem as signed-JWT client authentication in the authz-client tests artifact failing because `CryptoIntegration` is uninitialized and no provider is available, and replace the north star with an `AuthzClient.create` EC-keystore test whose `client_assertion` verifies with JDK `Signature`. That is the job the diff and the cited call chain implement.
RULING 3: STANDS — Outcome-Wrapped Guards and 02 Coding Practices §5: rewrite FR-4 so `concatenatedRSToASN1DER` throws `IOException` when `signature.length != signLength`, and `asn1derToConcatenatedRS` rejects trailing bytes, both asserted with malformed fixtures. Indefinite-length input already fails closed through the empty-sequence check, so FR-4 must name these two gaps.
RULING 4: STANDS — ISO/IEC/IEEE 29148 and Proportionality: delete the 10-microsecond NFR. The diff states no performance claim, and the module has no harness, percentile, or hardware baseline.
RULING 5: STANDS — 02 Coding Practices §6: generate `secp256r1`, `secp384r1`, and `secp521r1` keys so ES512 exercises long-form lengths in `ASN1Encoder`/`ASN1Decoder`, assert the re-encoded DER equals the JDK signature bytes, assert `Signature.verify`, and add the malformed cases from objection 3. The current `assertArrayEquals(rsConcat, rsConcat2)` on one default EC key pair leaves those behaviors untested.
RULING 6: STANDS — Rulings Must Be Checkable and binding ruling R1: make `detectProvider(ClassLoader)` package-private and test it with `META-INF/services` fixtures under `common/src/test`, asserting that order 200 beats order 100 and that two providers sharing the highest order throw `IllegalStateException`. Record that `Stream.sorted` is a stable classpath-order tie-break, and keep the fixtures independent of `AuthzClientCryptoProvider` so the test remains valid under R2.
RULING 7: STANDS — Binding ruling R1 and SemVer: `order()` must be `default int order() { return 200; }`, above `AuthzClientCryptoProvider`'s 100 and equal to the in-repo server providers. Together with R1's highest-order tie fail-fast, that default keeps an undeclared external provider above the partial client provider.
RULING 8: STANDS — 01 Architecture §4 and 02 Coding Practices §1.3: remove the Rule 2.2/§4 citation, because `authz/client` depends inward on `common`. Keep the LSP finding and add R2 as a ship condition: drop `AuthzClientCryptoProvider` from `META-INF/services` and from the `CryptoProvider` implements clause while any interface method throws `UnsupportedOperationException`.
RULING 9: STANDS — Evidence Over Rhetoric: correct the count to 16 throwing `CryptoProvider` methods out of 20, with 4 implemented and a 17th `UnsupportedOperationException` on `getPublicFromPrivate`, cite the class at line 58, and describe hamcrest's version only as BOM-managed. State the FIPS issue as a same-classpath collision risk, and describe `getBouncyCastleProvider` as returning the default keystore provider.
SUMMARY: The brief and PRD stay unratified until they match the diff, use R1 (default `order()` 200 and highest-order tie fail-fast) and R2 (the partial provider leaves the `CryptoProvider` SPI), and name checkable tests for provider ordering, strict DER, and client-assertion verification.

=== S20 (Lead PM final draft (plan-v2.md)) ===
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

=== S21 (council review summary, finding credited to Chief Engineer) ===
1. **The test plan misses the real gap: the test only checks itself.** (`ECDSAAlgorithmTest.java:53-56`)  
   `ECDSAAlgorithmTest.java:53-56` only checks that `decode(encode(decode(x)))` equals `decode(x)`. A mistake that is symmetric between encoder and decoder would pass.
   _Chief Engineer, round 1_

=== S22 (council review summary, finding credited to Chief Engineer) ===
2. **FR-1, FR-2 and the "Global State Invariant" cannot be tested against the current code.** (`CryptoIntegration.java:55`)  
   `detectProvider` is `private` (`CryptoIntegration.java:55`).
   _Chief Engineer, round 1_

=== S23 (council review summary, finding credited to Chief Engineer) ===
3. **FR-3's default value must be fixed relative to 100.** (`CryptoProvider.java:44`)  
   Making `order()` a default method (`CryptoProvider.java:44` is currently abstract) prevents `AbstractMethodError`. All four implementations in this repo compile either way.
   _Chief Engineer, round 1_

=== S24 (council review summary, finding credited to Chief Engineer) ===
4. **The draft invents an observability requirement that cannot be tested as written.** (`CryptoIntegration.java:63`)  
   "Provider selection MUST log at INFO level" is not in the diff, which logs at `debugf` (`CryptoIntegration.java:63,69`). It also names no way to capture logs for a test, and the brief says not to invent scope.
   _Chief Engineer, round 2_

=== S25 (council review summary, finding credited to Chief Engineer) ===
5. **The baseline failure has not been reproduced.** (`Configuration.java:79`)  
   The problem statement says signed-JWT auth in the tests artifact fails because crypto is not initialized. The path is verified: `ClientCredentialsProviderUtils.bootstrapClientAuthenticator` (`Configuration.java:79`) leads to `KeystoreUtil.java:92 CryptoIntegration.getProvider()`.
   _Chief Engineer, round 2_


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
