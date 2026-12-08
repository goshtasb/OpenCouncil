VERDICT: RETHINK
OPEN OBJECTIONS: 3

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

2. **The draft invents an observability requirement that cannot be tested as written.** "Provider selection MUST log at INFO level" is not in the diff, which logs at `debugf` (`CryptoIntegration.java:63,69`). It also names no way to capture logs for a test, and the brief says not to invent scope.
   - **Required change:** delete it, or turn it into a numbered FR with a test that captures the jboss-logging output.
   - The trailing-comma fix at `CryptoIntegration.java:66` can stay as a note. After R1 the "Ignored providers" path only runs when the orders differ.

3. **The baseline failure has not been reproduced.** The problem statement says signed-JWT auth in the tests artifact fails because crypto is not initialized. The path is verified: `ClientCredentialsProviderUtils.bootstrapClientAuthenticator` (`Configuration.java:79`) leads to `KeystoreUtil.java:92 CryptoIntegration.getProvider()`.
   - **What is unverified:** the draft gives no failing test or command at base 837a9254 showing that the throw actually happens in a real testsuite run. The testsuite might initialize crypto elsewhere first.
   - **Required change:** the Test Plan must name a test that fails at base before the fix (Fixed Means Tested), for example `AuthzClientECTest` run against 837a9254. Otherwise the problem statement has to be marked as claimed, not verified.

**Notes (not objections):**
- The artifactId is at `authz/client/pom.xml:14`. Lines 18-19 are the description saying "supposed to be used just in the Keycloak repository for the testsuite".
- The rollback has to cover the R1/R2 follow-up commits as well as `0702f9d1`. FR-3 changes a public SPI.
- FR-3 can be tested at source level: a test class that implements `CryptoProvider` without overriding `order()` and asserts it returns 200. A real "binary compiled without the method" test is not practical inside the module.

**Not checked:**
- I did not build anything or run `mvn test`, javac or the linters, since the checkout is read-only for this round.
- I did not confirm the junit 4.13.2 version in the BOM.
- I did not read `JWTClientCredentialsProvider`, `ECDSASignatureSignerContext` or `TokenCallable` past the cited lines.
- I did not check distribution or Quarkus classpaths for two providers sharing order 200 (where R1's fail-fast would now fire).
- I did not run a dependency or license scan.