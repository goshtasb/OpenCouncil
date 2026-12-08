## Council review: review-pr

Outcome: **STALLED** after 2 rounds: the seats did not all sign off, so it would not ship as is (quick profile, base `0702f9d`).

### What the council found

1. **The test plan misses the real gap: the test only checks itself.** (`ECDSAAlgorithmTest.java:53-56`)  
   `ECDSAAlgorithmTest.java:53-56` only checks that `decode(encode(decode(x)))` equals `decode(x)`. A mistake that is symmetric between encoder and decoder would pass.
   _Chief Engineer, round 1_

2. **FR-1, FR-2 and the "Global State Invariant" cannot be tested against the current code.** (`CryptoIntegration.java:55`)  
   `detectProvider` is `private` (`CryptoIntegration.java:55`).
   _Chief Engineer, round 1_

3. **FR-3's default value must be fixed relative to 100.** (`CryptoProvider.java:44`)  
   Making `order()` a default method (`CryptoProvider.java:44` is currently abstract) prevents `AbstractMethodError`. All four implementations in this repo compile either way.
   _Chief Engineer, round 1_

4. **The draft invents an observability requirement that cannot be tested as written.** (`CryptoIntegration.java:63`)  
   "Provider selection MUST log at INFO level" is not in the diff, which logs at `debugf` (`CryptoIntegration.java:63,69`). It also names no way to capture logs for a test, and the brief says not to invent scope.
   _Chief Engineer, round 2_

5. **The baseline failure has not been reproduced.** (`Configuration.java:79`)  
   The problem statement says signed-JWT auth in the tests artifact fails because crypto is not initialized. The path is verified: `ClientCredentialsProviderUtils.bootstrapClientAuthenticator` (`Configuration.java:79`) leads to `KeystoreUtil.java:92 CryptoIntegration.getProvider()`.
   _Chief Engineer, round 2_

### Every round

<details>
<summary>Chief Engineer, round 1: SHIP WITH CHANGES</summary>

```markdown
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 9

1. **The draft cites a "Chief Architect Ruling (Binding)" that has not been made.** Brief §"Key Assumptions & Chief Architect Rulings" and Executive Summary §"Chief Architect Binding Ruling" both present a "MUST NOT SHIP" ruling. This is Round 1, and no Architect ruling exists in this session. If it stays labelled binding, every seat is bound by the Lead's own conclusions. **Change:** relabel both sections "Lead recommendation (pending Architect ruling)".

2. **The problem statement describes the wrong problem.** All of the following is verified:
   - The module is for the testsuite only. `authz/client/pom.xml:14,18-19` names the artifact `keycloak-authz-client-tests` and says "It is NOT supposed to be used by the 3rd party applications." The draft's job of "lightweight Java client applications" in pure-JDK runtimes is not what the pom says.
   - The authz client does not verify ECDSA tokens. `TokenCallable.java:69,95` only decodes `new JWSInput(...).getContent()`, with no signature check. The crypto path it actually reaches is signing a client assertion:
     - `Configuration.java:79` → `JWTClientCredentialsProvider.java:87` (`ECDSASignatureSignerContext`) → `ECDSASignatureSignerContext.java:33` → `asn1derToConcatenatedRS`.
     - Keystore loading: `KeystoreUtil.java:92` → `getKeyStore`, which is implemented at `AuthzClientCryptoProvider.java:197-199`.
   - `concatenatedRSToASN1DER` is only reached from `ECDSASignatureVerifierContext.java:30`. I found no use of the verifier in `authz/client/src/main`.
   - Before this change, `AuthzClient.create` never called `init`. The failure was therefore "Please init first" (`CryptoIntegration.java:46-49`), not the no-provider exception at :61.

   **Change:** restate the problem as "signed-JWT client authentication from the authz-client test artifact fails because no CryptoProvider is initialized or available." Replace the "100% success rate" north star with a test: `AuthzClient.create` with an EC keystore and `JWTClientCredentialsProvider` produces a `client_assertion` whose signature verifies with JDK `Signature`.

3. **FR-4 and the Security NFR point at the wrong function, and part of FR-4 already holds.**
   - `asn1derToConcatenatedRS` only parses output from the JDK's own `Signature.sign()`. Its input is not attacker-controlled.
   - Indefinite length is already rejected: `ASN1Decoder.java:134-136` returns -1, the loop at :57 is skipped, and the size check at `AuthzClientCryptoProvider.java:128-130` throws.
   - The function that takes untrusted input is `concatenatedRSToASN1DER`. It has no length check: `System.arraycopy` at `AuthzClientCryptoProvider.java:108-109` throws an unchecked `ArrayIndexOutOfBoundsException` when `signature.length < signLength`.

   **Change:** rewrite FR-4 as: "`concatenatedRSToASN1DER` throws `IOException` when `signature.length != signLength`; `asn1derToConcatenatedRS` rejects trailing bytes." Test both with malformed fixtures.

4. **The performance NFR cannot be tested as written.** "MUST NOT exceed 10 microseconds" names no harness, hardware or percentile. The module has no benchmark setup (`authz/client/pom.xml` adds only junit and hamcrest), and the diff makes no performance claim. **Change:** drop the NFR, or name a JMH harness and a percentile. Without one of those it is not acceptable.

5. **The test plan misses the real gap: the test only checks itself.**
   - `ECDSAAlgorithmTest.java:53-56` only checks that `decode(encode(decode(x)))` equals `decode(x)`. A mistake that is symmetric between encoder and decoder would pass.
   - Because `KeyPairGenerator.getInstance("EC")` (:42) gives the JDK default curve, ES384 and ES512 never use P-521-sized integers. Those integers are needed to push the SEQUENCE length past 127. That means the long-form length code is never run: `ASN1Encoder.java:67-80` and `ASN1Decoder.java:139-162`.

   **Change:**
   - Generate keys per algorithm with `ECGenParameterSpec` (secp256r1, secp384r1, secp521r1).
   - Assert `assertArrayEquals(sign, asn1Des)`. DER is canonical, so the re-encoded bytes must equal the JDK's original bytes.
   - Assert `Signature.verify(asn1Des)` returns true.
   - Add the malformed-input cases from objection 3.

6. **FR-1, FR-2 and the "Global State Invariant" cannot be tested against the current code.**
   - `detectProvider` is `private` (`CryptoIntegration.java:55`).
   - `init` stores the result in a JVM-wide static and only runs detection once (`CryptoIntegration.java:27-37`). A test can therefore exercise only one provider set per JVM.
   - No test directory exists for this package. `ls common/src/test/java/org/keycloak/common/crypto` returns "No such file or directory".
   - The draft also has a factual error: the selection is not "non-deterministic". `Stream.sorted` is stable on an ordered stream, so ties resolve in ServiceLoader classpath order. That is deterministic for a given classpath, but silent.
   - `Fips1402StrictCryptoProvider` inherits 200 from `FIPS1402Provider` (`Fips1402StrictCryptoProvider.java:12`).

   **Change:**
   - The PRD must name the seam: make `detectProvider(ClassLoader)` package-private, plus a test-only `ClassLoader` with `META-INF/services` fixtures under `common/src/test/...`.
   - Reword the Global State Invariant into something testable: "with both `DefaultCryptoProvider` and `AuthzClientCryptoProvider` visible to the classloader, Default is selected." The testsuite is the natural place, since `testsuite/utils/pom.xml:182` depends on `keycloak-authz-client-tests`.

7. **FR-3's default value must be fixed relative to 100.**
   - Making `order()` a default method (`CryptoProvider.java:44` is currently abstract) prevents `AbstractMethodError`. All four implementations in this repo compile either way.
   - But with `default 0`, an older out-of-tree provider would lose to `AuthzClientCryptoProvider` (100) on a shared classpath. The 16-method stub would then become the JVM-global provider without any error.
   - I cannot verify from this repo whether external implementers exist.

   QUESTION FOR ARCHITECT: Is `org.keycloak.common.crypto.CryptoProvider` a public SPI with out-of-tree implementers? If so, what must the default `order()` be relative to `AuthzClientCryptoProvider`'s 100?

8. **The standards findings contradict themselves, and one is misapplied.**
   - 01 Architecture Rule 2.2 / §4 does not apply. `authz/client` implements an interface from `common`, which is the allowed inward direction. I found no import of authz-client code in `common` or `crypto`.
   - The draft calls 02 Coding Practices §1.3/§1.4 "blatantly violated", yet its list of conditions for shipping never resolves that.

   **Change:** remove the 01 citation, and either add an LSP condition or drop the finding, based on the ruling below.

   QUESTION FOR ARCHITECT: Under 02 Coding Practices §1.3, is a `CryptoProvider` that throws `UnsupportedOperationException` for 16 of 20 abstract methods acceptable in a testsuite-only artifact (`pom.xml:18-19`)?

9. **Several factual claims in the draft are wrong or unverified.**
   - "13 of 16 methods" is wrong. `CryptoProvider` declares 20 abstract methods. The provider implements 4 without throwing (`getBouncyCastleProvider`, `order`, `getEcdsaCryptoProvider`, `getKeyStore`), and 16 throw. `grep -c` counts 17 `UnsupportedOperationException(` occurrences, because `getPublicFromPrivate` throws too.
   - The class is declared at :58, not :54.
   - "hamcrest 2.2" is unverified. Its version comes from the imported `quarkus-bom` (`pom.xml:322-327`); only `junit.version` 4.13.2 is pinned (`pom.xml:178`).
   - Claim 2 ("breaking `BouncyIntegration.PROVIDER`") has no consequence I can demonstrate. The only reader of `PROVIDER` in `core`/`common` is the debug log at `CryptoIntegration.java:34`.
   - "FIPS 140-2 compliance is broken" overstates the risk. It applies only when both FIPS and Default are on one classpath, which used to be a hard error.

   **Change:** correct these figures and reword the FIPS point as a risk.

Notes (not objections):
- The two discarded `ASN1Encoder` calls at `AuthzClientCryptoProvider.java:113-114` are dead code.
- `logger.debugf(builder.toString())` at `CryptoIntegration.java:69` passes a non-format string and leaves a trailing ", ".
- hamcrest is added but never used in `authz/client/src/test`.
- Verified: the diff stat (12 files, +673/-9) and the base SHA `837a9254…`.

Not checked:
- I did not run `mvn` compile or tests. The checkout is read-only and a build would write `target/`, so suite status and dependency resolution are unverified.
- I did not check classpath composition in the Quarkus distribution, or whether FIPS and Default can be packaged together.
- I did not check for out-of-tree `CryptoProvider` implementers.
- I did not check `concatenatedRSToASN1DER` length handling in the BouncyCastle-backed providers.
- I did not check the JDK default EC key size on the CI toolchain.
```

</details>

<details>
<summary>Lead PM: what changed in v2</summary>

```markdown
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
```

</details>

<details>
<summary>Chief Engineer, round 2: RETHINK</summary>

```markdown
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
```

</details>

<details>
<summary>Stalled: last draft and open objections</summary>

````markdown
# Council stalled: partial result for session 20261115184813-review-pr

> This document is NOT signed off and NOT approved. No seat agreed to it; `council approve` will refuse it.
> It is the last draft the council produced plus the objections and concerns still open against it, so the
> work spent is not lost: fix the task statement or the draft and open a new session.

- Reason: No unanimous zero-concern sign-off after 2 rounds (max_rounds 2, sign-off revisions 1); nothing was presented to the Operator.
- Rounds completed: 2
- Latest draft: plan-v2.md

## Task

Review this change before it ships.
Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
Chief Architect: rule on whether it should ship as is.
Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.

Your checkout is this branch with the change applied; it is the diff from main.
Files changed (12): authz/client/pom.xml, authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java, authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Decoder.java, authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Encoder.java, authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java, authz/client/src/main/resources/META-INF/services/org.keycloak.common.crypto.CryptoProvider, authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java, common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java, common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java, crypto/default/src/main/java/org/keycloak/crypto/def/DefaultCryptoProvider.java, crypto/elytron/src/main/java/org/keycloak/crypto/elytron/WildFlyElytronProvider.java, crypto/fips1402/src/main/java/org/keycloak/crypto/fips/FIPS1402Provider.java

```diff
diff --git a/authz/client/pom.xml b/authz/client/pom.xml
index 08b43880..05889a05 100644
--- a/authz/client/pom.xml
+++ b/authz/client/pom.xml
@@ -58,6 +58,17 @@
             <artifactId>jackson-annotations</artifactId>
             <scope>provided</scope>
         </dependency>
+
+        <dependency>
+            <groupId>junit</groupId>
+            <artifactId>junit</artifactId>
+            <scope>test</scope>
+        </dependency>
+        <dependency>
+            <groupId>org.hamcrest</groupId>
+            <artifactId>hamcrest</artifactId>
+            <scope>test</scope>
+        </dependency>
     </dependencies>
 
     <build>
diff --git a/authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java b/authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java
index f3768ed7..d20c227e 100644
--- a/authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java
+++ b/authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java
@@ -30,6 +30,7 @@ import org.keycloak.authorization.client.resource.AuthorizationResource;
 import org.keycloak.authorization.client.resource.ProtectionResource;
 import org.keycloak.authorization.client.util.Http;
 import org.keycloak.authorization.client.util.TokenCallable;
+import org.keycloak.common.crypto.CryptoIntegration;
 import org.keycloak.common.util.KeycloakUriBuilder;
 import org.keycloak.representations.AccessTokenResponse;
 import org.keycloak.util.SystemPropertiesJsonParserFactory;
@@ -91,6 +92,7 @@ public class AuthzClient {
      * @return a new instance
      */
     public static AuthzClient create(Configuration configuration) {
+        CryptoIntegration.init(AuthzClient.class.getClassLoader());
         return new AuthzClient(configuration);
     }
 
diff --git a/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Decoder.java b/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Decoder.java
new file mode 100644
index 00000000..01ea3bc4
--- /dev/null
+++ b/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Decoder.java
@@ -0,0 +1,203 @@
+/*
+ * Copyright 2024 Red Hat, Inc. and/or its affiliates
+ *  and other contributors as indicated by the @author tags.
+ *
+ *  Licensed under the Apache License, Version 2.0 (the "License");
+ *  you may not use this file except in compliance with the License.
+ *  You may obtain a copy of the License at
+ *
+ *  http://www.apache.org/licenses/LICENSE-2.0
+ *
+ *  Unless required by applicable law or agreed to in writing, software
+ *  distributed under the License is distributed on an "AS IS" BASIS,
+ *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
+ *
+ *  See the License for the specific language governing permissions and
+ *  limitations under the License.
+ *
+ */
+
+package org.keycloak.authorization.client.util.crypto;
+
+import java.io.ByteArrayInputStream;
+import java.io.EOFException;
+import java.io.IOException;
+import java.math.BigInteger;
+import java.util.ArrayList;
+import java.util.List;
+
+/**
+ *
+ * @author rmartinc
+ */
+class ASN1Decoder {
+
+    private final ByteArrayInputStream is;
+    private final int limit;
+    private int count;
+
+    ASN1Decoder(byte[] bytes) {
+        is = new ByteArrayInputStream(bytes);
+        count = 0;
+        limit = bytes.length;
+    }
+
+    public static ASN1Decoder create(byte[] bytes) {
+        return new ASN1Decoder(bytes);
+    }
+
+    public List<byte[]> readSequence() throws IOException {
+        int tag = readTag();
+        int tagNo = readTagNumber(tag);
+        if (tagNo != ASN1Encoder.SEQUENCE) {
+            throw new IOException("Invalid Sequence tag " + tagNo);
+        }
+        int length = readLength();
+        List<byte[]> result = new ArrayList<>();
+        while (length > 0) {
+            byte[] bytes = readNext();
+            result.add(bytes);
+            length = length - bytes.length;
+        }
+        return result;
+    }
+
+    public BigInteger readInteger() throws IOException {
+        int tag = readTag();
+        int tagNo = readTagNumber(tag);
+        if (tagNo != ASN1Encoder.INTEGER) {
+            throw new IOException("Invalid Integer tag " + tagNo);
+        }
+        int length = readLength();
+        byte[] bytes = read(length);
+        return new BigInteger(bytes);
+    }
+
+    byte[] readNext() throws IOException {
+        mark();
+        int tag = readTag();
+        readTagNumber(tag);
+        int length = readLength();
+        length += reset();
+        return read(length);
+    }
+
+    int readTag() throws IOException {
+        int tag = read();
+        if (tag < 0) {
+            throw new EOFException("EOF found inside tag value.");
+        }
+        return tag;
+    }
+
+    int readTagNumber(int tag) throws IOException {
+        int tagNo = tag & 0x1f;
+
+        //
+        // with tagged object tag number is bottom 5 bits, or stored at the start of the content
+        //
+        if (tagNo == 0x1f) {
+            tagNo = 0;
+
+            int b = read();
+
+            // X.690-0207 8.1.2.4.2
+            // "c) bits 7 to 1 of the first subsequent octet shall not all be zero."
+            if ((b & 0x7f) == 0) // Note: -1 will pass
+            {
+                throw new IOException("corrupted stream - invalid high tag number found");
+            }
+
+            while ((b >= 0) && ((b & 0x80) != 0)) {
+                tagNo |= (b & 0x7f);
+                tagNo <<= 7;
+                b = read();
+            }
+
+            if (b < 0) {
+                throw new EOFException("EOF found inside tag value.");
+            }
+
+            tagNo |= (b & 0x7f);
+        }
+
+        return tagNo;
+    }
+
+    int readLength() throws IOException {
+        int length = read();
+        if (length < 0) {
+            throw new EOFException("EOF found when length expected");
+        }
+
+        if (length == 0x80) {
+            return -1;      // indefinite-length encoding
+        }
+
+        if (length > 127) {
+            int size = length & 0x7f;
+
+            // Note: The invalid long form "0xff" (see X.690 8.1.3.5c) will be caught here
+            if (size > 4) {
+                throw new IOException("DER length more than 4 bytes: " + size);
+            }
+
+            length = 0;
+            for (int i = 0; i < size; i++) {
+                int next = read();
+
+                if (next < 0) {
+                    throw new EOFException("EOF found reading length");
+                }
+
+                length = (length << 8) + next;
+            }
+
+            if (length < 0) {
+                throw new IOException("corrupted stream - negative length found");
+            }
+
+            if (length >= limit) // after all we must have read at least 1 byte
+            {
+                throw new IOException("corrupted stream - out of bounds length found");
+            }
+        }
+
+        return length;
+    }
+
+    byte[] read(int length) throws IOException {
+        byte[] bytes = new byte[length];
+        int totalBytesRead = 0;
+
+        while (totalBytesRead < length) {
+            int bytesRead = is.read(bytes, totalBytesRead, length - totalBytesRead);
+            if (bytesRead == -1) {
+                throw new IOException(String.format("EOF found reading %d bytes", length));
+            }
+            totalBytesRead += bytesRead;
+        }
+        count += length;
+        return bytes;
+    }
+
+    void mark() {
+        count = 0;
+        is.mark(is.available());
+    }
+
+    int reset() {
+        int tmp = count;
+        is.reset();
+        return tmp;
+    }
+
+    int read() {
+        int tmp = is.read();
+        if (tmp >= 0) {
+            count++;
+        }
+        return tmp;
+    }
+}
+
diff --git a/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Encoder.java b/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Encoder.java
new file mode 100644
index 00000000..2bfda3a7
--- /dev/null
+++ b/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Encoder.java
@@ -0,0 +1,101 @@
+/*
+ * Copyright 2024 Red Hat, Inc. and/or its affiliates
+ *  and other contributors as indicated by the @author tags.
+ *
+ *  Licensed under the Apache License, Version 2.0 (the "License");
+ *  you may not use this file except in compliance with the License.
+ *  You may obtain a copy of the License at
+ *
+ *  http://www.apache.org/licenses/LICENSE-2.0
+ *
+ *  Unless required by applicable law or agreed to in writing, software
+ *  distributed under the License is distributed on an "AS IS" BASIS,
+ *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
+ *
+ *  See the License for the specific language governing permissions and
+ *  limitations under the License.
+ *
+ */
+
+package org.keycloak.authorization.client.util.crypto;
+
+import java.io.ByteArrayOutputStream;
+import java.io.IOException;
+import java.math.BigInteger;
+
+/**
+ *
+ * @author rmartinc
+ */
+class ASN1Encoder {
+
+    static final int INTEGER = 0x02;
+    static final int SEQUENCE = 0x10;
+    static final int CONSTRUCTED = 0x20;
+
+    private final ByteArrayOutputStream os;
+
+    private ASN1Encoder() {
+        this.os = new ByteArrayOutputStream();
+    }
+
+    static public ASN1Encoder create() {
+        return new ASN1Encoder();
+    }
+
+    public ASN1Encoder write(BigInteger value) throws IOException {
+        writeEncoded(INTEGER, value.toByteArray());
+        return this;
+    }
+
+    public ASN1Encoder writeDerSeq(ASN1Encoder... objects) throws IOException {
+        writeEncoded(CONSTRUCTED | SEQUENCE, concatenate(objects));
+        return this;
+    }
+
+    public byte[] toByteArray() {
+        return os.toByteArray();
+    }
+
+    void writeEncoded(int tag, byte[] bytes) throws IOException {
+        write(tag);
+        writeLength(bytes.length);
+        write(bytes);
+    }
+
+    void writeLength(int length) throws IOException {
+        if (length > 127) {
+            int size = 1;
+            int val = length;
+
+            while ((val >>>= 8) != 0) {
+                size++;
+            }
+
+            write((byte) (size | 0x80));
+
+            for (int i = (size - 1) * 8; i >= 0; i -= 8) {
+                write((byte) (length >> i));
+            }
+        } else {
+            write((byte) length);
+        }
+    }
+
+    void write(byte[] bytes) throws IOException {
+        os.write(bytes);
+    }
+
+    void write(int b) throws IOException {
+        os.write(b);
+    }
+
+    byte[] concatenate(ASN1Encoder... objects) throws IOException {
+        ByteArrayOutputStream tmp = new ByteArrayOutputStream();
+        for (ASN1Encoder object : objects) {
+            tmp.write(object.toByteArray());
+        }
+        return tmp.toByteArray();
+    }
+}
+
diff --git a/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java b/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java
new file mode 100644
index 00000000..90c9c813
--- /dev/null
+++ b/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java
@@ -0,0 +1,226 @@
+/*
+ * Copyright 2024 Red Hat, Inc. and/or its affiliates
+ *  and other contributors as indicated by the @author tags.
+ *
+ *  Licensed under the Apache License, Version 2.0 (the "License");
+ *  you may not use this file except in compliance with the License.
+ *  You may obtain a copy of the License at
+ *
+ *  http://www.apache.org/licenses/LICENSE-2.0
+ *
+ *  Unless required by applicable law or agreed to in writing, software
+ *  distributed under the License is distributed on an "AS IS" BASIS,
+ *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
+ *
+ *  See the License for the specific language governing permissions and
+ *  limitations under the License.
+ *
+ */
+
+package org.keycloak.authorization.client.util.crypto;
+
+import java.io.IOException;
+import java.math.BigInteger;
+import java.security.InvalidAlgorithmParameterException;
+import java.security.KeyFactory;
+import java.security.KeyPairGenerator;
+import java.security.KeyStore;
+import java.security.KeyStoreException;
+import java.security.NoSuchAlgorithmException;
+import java.security.NoSuchProviderException;
+import java.security.Provider;
+import java.security.Signature;
+import java.security.cert.CertPathBuilder;
+import java.security.cert.CertStore;
+import java.security.cert.CertificateException;
+import java.security.cert.CertificateFactory;
+import java.security.cert.CollectionCertStoreParameters;
+import java.security.interfaces.ECPrivateKey;
+import java.security.interfaces.ECPublicKey;
+import java.security.spec.ECParameterSpec;
+import java.util.List;
+import javax.crypto.Cipher;
+import javax.crypto.NoSuchPaddingException;
+import javax.crypto.SecretKeyFactory;
+import javax.net.ssl.SSLSocketFactory;
+import org.keycloak.common.crypto.CertificateUtilsProvider;
+import org.keycloak.common.crypto.CryptoProvider;
+import org.keycloak.common.crypto.ECDSACryptoProvider;
+import org.keycloak.common.crypto.PemUtilsProvider;
+import org.keycloak.common.crypto.UserIdentityExtractorProvider;
+import org.keycloak.common.util.KeystoreUtil;
+
+/**
+ * <p>Simple crypto provider to be used with the authz-client.</p>
+ *
+ * @author rmartinc
+ */
+public class AuthzClientCryptoProvider implements CryptoProvider {
+
+    @Override
+    public Provider getBouncyCastleProvider() {
+        try {
+            return KeyStore.getInstance(KeyStore.getDefaultType()).getProvider();
+        } catch (KeyStoreException e) {
+            throw new IllegalStateException(e);
+        }
+    }
+
+    @Override
+    public int order() {
+        return 100;
+    }
+
+    @Override
+    public <T> T getAlgorithmProvider(Class<T> clazz, String algorithm) {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public CertificateUtilsProvider getCertificateUtils() {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public PemUtilsProvider getPemUtils() {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public <T> T getOCSPProver(Class<T> clazz) {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public UserIdentityExtractorProvider getIdentityExtractorProvider() {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public ECDSACryptoProvider getEcdsaCryptoProvider() {
+        return new ECDSACryptoProvider() {
+            @Override
+            public byte[] concatenatedRSToASN1DER(byte[] signature, int signLength) throws IOException {
+                int len = signLength / 2;
+                int arraySize = len + 1;
+
+                byte[] r = new byte[arraySize];
+                byte[] s = new byte[arraySize];
+                System.arraycopy(signature, 0, r, 1, len);
+                System.arraycopy(signature, len, s, 1, len);
+                BigInteger rBigInteger = new BigInteger(r);
+                BigInteger sBigInteger = new BigInteger(s);
+
+                ASN1Encoder.create().write(rBigInteger);
+                ASN1Encoder.create().write(sBigInteger);
+
+                return ASN1Encoder.create()
+                        .writeDerSeq(
+                                ASN1Encoder.create().write(rBigInteger),
+                                ASN1Encoder.create().write(sBigInteger))
+                        .toByteArray();
+            }
+
+            @Override
+            public byte[] asn1derToConcatenatedRS(byte[] derEncodedSignatureValue, int signLength) throws IOException {
+                int len = signLength / 2;
+
+                List<byte[]> seq = ASN1Decoder.create(derEncodedSignatureValue).readSequence();
+                if (seq.size() != 2) {
+                    throw new IOException("Invalid sequence with size different to 2");
+                }
+
+                BigInteger rBigInteger = ASN1Decoder.create(seq.get(0)).readInteger();
+                BigInteger sBigInteger = ASN1Decoder.create(seq.get(1)).readInteger();
+
+                byte[] r = integerToBytes(rBigInteger, len);
+                byte[] s = integerToBytes(sBigInteger, len);
+
+                byte[] concatenatedSignatureValue = new byte[signLength];
+                System.arraycopy(r, 0, concatenatedSignatureValue, 0, len);
+                System.arraycopy(s, 0, concatenatedSignatureValue, len, len);
+
+                return concatenatedSignatureValue;
+            }
+
+            @Override
+            public ECPublicKey getPublicFromPrivate(ECPrivateKey ecPrivateKey) {
+                throw new UnsupportedOperationException("Not supported yet.");
+            }
+
+            private byte[] integerToBytes(BigInteger s, int qLength) {
+                byte[] bytes = s.toByteArray();
+                if (qLength < bytes.length) {
+                    byte[] tmp = new byte[qLength];
+                    System.arraycopy(bytes, bytes.length - tmp.length, tmp, 0, tmp.length);
+                    return tmp;
+                } else if (qLength > bytes.length) {
+                    byte[] tmp = new byte[qLength];
+                    System.arraycopy(bytes, 0, tmp, tmp.length - bytes.length, bytes.length);
+                    return tmp;
+                }
+                return bytes;
+            }
+        };
+    }
+
+    @Override
+    public ECParameterSpec createECParams(String curveName) {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public KeyPairGenerator getKeyPairGen(String algorithm) throws NoSuchAlgorithmException, NoSuchProviderException {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public KeyFactory getKeyFactory(String algorithm) throws NoSuchAlgorithmException, NoSuchProviderException {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public Cipher getAesCbcCipher() throws NoSuchAlgorithmException, NoSuchProviderException, NoSuchPaddingException {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public Cipher getAesGcmCipher() throws NoSuchAlgorithmException, NoSuchProviderException, NoSuchPaddingException {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public SecretKeyFactory getSecretKeyFact(String keyAlgorithm) throws NoSuchAlgorithmException, NoSuchProviderException {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public KeyStore getKeyStore(KeystoreUtil.KeystoreFormat format) throws KeyStoreException, NoSuchProviderException {
+        return KeyStore.getInstance(format.name());
+    }
+
+    @Override
+    public CertificateFactory getX509CertFactory() throws CertificateException, NoSuchProviderException {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public CertStore getCertStore(CollectionCertStoreParameters collectionCertStoreParameters) throws InvalidAlgorithmParameterException, NoSuchAlgorithmException, NoSuchProviderException {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public CertPathBuilder getCertPathBuilder() throws NoSuchAlgorithmException, NoSuchProviderException {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public Signature getSignature(String sigAlgName) throws NoSuchAlgorithmException, NoSuchProviderException {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public SSLSocketFactory wrapFactoryForTruststore(SSLSocketFactory delegate) {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+}
diff --git a/authz/client/src/main/resources/META-INF/services/org.keycloak.common.crypto.CryptoProvider b/authz/client/src/main/resources/META-INF/services/org.keycloak.common.crypto.CryptoProvider
new file mode 100644
index 00000000..41f99728
--- /dev/null
+++ b/authz/client/src/main/resources/META-INF/services/org.keycloak.common.crypto.CryptoProvider
@@ -0,0 +1,20 @@
+#
+# Copyright 2024 Red Hat, Inc. and/or its affiliates
+#  and other contributors as indicated by the @author tags.
+#
+#  Licensed under the Apache License, Version 2.0 (the "License");
+#  you may not use this file except in compliance with the License.
+#  You may obtain a copy of the License at
+#
+#  http://www.apache.org/licenses/LICENSE-2.0
+#
+#  Unless required by applicable law or agreed to in writing, software
+#  distributed under the License is distributed on an "AS IS" BASIS,
+#  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
+#
+#  See the License for the specific language governing permissions and
+#  limitations under the License.
+#
+#
+
+org.keycloak.authorization.client.util.crypto.AuthzClientCryptoProvider
diff --git a/authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java b/authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java
new file mode 100644
index 00000000..01d8a7ce
--- /dev/null
+++ b/authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java
@@ -0,0 +1,74 @@
+/*
+ * Copyright 2024 Red Hat, Inc. and/or its affiliates
+ *  and other contributors as indicated by the @author tags.
+ *
+ *  Licensed under the Apache License, Version 2.0 (the "License");
+ *  you may not use this file except in compliance with the License.
+ *  You may obtain a copy of the License at
+ *
+ *  http://www.apache.org/licenses/LICENSE-2.0
+ *
+ *  Unless required by applicable law or agreed to in writing, software
+ *  distributed under the License is distributed on an "AS IS" BASIS,
+ *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
+ *
+ *  See the License for the specific language governing permissions and
+ *  limitations under the License.
+ *
+ */
+
+package org.keycloak.authorization.client.test;
+
+import java.nio.charset.StandardCharsets;
+import java.security.KeyPair;
+import java.security.KeyPairGenerator;
+import java.security.Signature;
+
+import org.junit.Assert;
+import org.junit.Test;
+import org.keycloak.authorization.client.util.crypto.AuthzClientCryptoProvider;
+import org.keycloak.crypto.ECDSAAlgorithm;
+import org.keycloak.crypto.JavaAlgorithm;
+
+/**
+ *
+ * @author rmartinc
+ */
+public class ECDSAAlgorithmTest {
+
+    private final KeyPair keyPair;
+
+    public ECDSAAlgorithmTest() throws Exception {
+        keyPair = KeyPairGenerator.getInstance("EC").genKeyPair();
+    }
+
+
+    private void test(ECDSAAlgorithm algorithm) throws Exception {
+        AuthzClientCryptoProvider prov = new AuthzClientCryptoProvider();
+        byte[] data = "Something to sign".getBytes(StandardCharsets.UTF_8);
+        Signature signature = Signature.getInstance(JavaAlgorithm.getJavaAlgorithm(algorithm.name()));
+        signature.initSign(keyPair.getPrivate());
+        signature.update(data);
+        byte[] sign = signature.sign();
+        byte[] rsConcat = prov.getEcdsaCryptoProvider().asn1derToConcatenatedRS(sign, algorithm.getSignatureLength());
+        byte[] asn1Des = prov.getEcdsaCryptoProvider().concatenatedRSToASN1DER(rsConcat, algorithm.getSignatureLength());
+        byte[] rsConcat2 = prov.getEcdsaCryptoProvider().asn1derToConcatenatedRS(asn1Des, algorithm.getSignatureLength());
+        Assert.assertArrayEquals(rsConcat, rsConcat2);
+    }
+
+    @Test
+    public void testES256() throws Exception {
+        test(ECDSAAlgorithm.ES256);
+    }
+
+    @Test
+    public void testES384() throws Exception {
+        test(ECDSAAlgorithm.ES384);
+    }
+
+    @Test
+    public void testES512() throws Exception {
+        test(ECDSAAlgorithm.ES512);
+    }
+}
+
diff --git a/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java b/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java
index 404cf01c..c12ea3e5 100644
--- a/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java
+++ b/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java
@@ -3,6 +3,7 @@ package org.keycloak.common.crypto;
 import java.security.KeyStore;
 import java.security.Provider;
 import java.security.Security;
+import java.util.Comparator;
 import java.util.List;
 import java.util.ServiceLoader;
 import java.util.stream.Collectors;
@@ -53,15 +54,20 @@ public class CryptoIntegration {
     // Try to auto-detect provider
     private static CryptoProvider detectProvider(ClassLoader classLoader) {
         List<CryptoProvider> foundProviders = StreamSupport.stream(ServiceLoader.load(CryptoProvider.class, classLoader).spliterator(), false)
+                .sorted(Comparator.comparingInt(CryptoProvider::order).reversed())
                 .collect(Collectors.toList());
 
         if (foundProviders.isEmpty()) {
             throw new IllegalStateException("Not able to load any cryptoProvider with the classLoader: " + classLoader);
-        } else if (foundProviders.size() > 1) {
-            throw new IllegalStateException("Multiple crypto providers loaded with the classLoader: " + classLoader +
-                    ". Make sure only one cryptoProvider available on the classpath. Available providers: " +foundProviders);
         } else {
             logger.debugf("Detected crypto provider: %s", foundProviders.get(0).getClass().getName());
+            if (foundProviders.size() > 1) {
+                StringBuilder builder = new StringBuilder("Ignored crypto providers: ");
+                for (int i = 1 ; i < foundProviders.size() ; i++) {
+                    builder.append(foundProviders.get(i).getClass().getName() + ", ");
+                }
+                logger.debugf(builder.toString());
+            }
             return foundProviders.get(0);
         }
     }
diff --git a/common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java b/common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java
index 0b2448fe..283836c5 100644
--- a/common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java
+++ b/common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java
@@ -36,6 +36,13 @@ public interface CryptoProvider {
      */
     Provider getBouncyCastleProvider();
 
+    /**
+     * Order of this provider. This allows to specify which CryptoProvider will have preference in case that more of them are on the classpath.
+     *
+     * The higher number has preference over the lower number
+     */
+    int order();
+
     /**
      * Get some algorithm provider implementation. Returned implementation can be dependent according to if we have
      * non-fips bouncycastle or fips bouncycastle on the classpath.
@@ -84,7 +91,7 @@ public interface CryptoProvider {
     KeyFactory getKeyFactory(String algorithm) throws NoSuchAlgorithmException, NoSuchProviderException;
 
     Cipher getAesCbcCipher() throws NoSuchAlgorithmException, NoSuchProviderException, NoSuchPaddingException;
-    
+
     Cipher getAesGcmCipher() throws NoSuchAlgorithmException, NoSuchProviderException, NoSuchPaddingException;
 
     SecretKeyFactory getSecretKeyFact(String keyAlgorithm) throws NoSuchAlgorithmException, NoSuchProviderException;
diff --git a/crypto/default/src/main/java/org/keycloak/crypto/def/DefaultCryptoProvider.java b/crypto/default/src/main/java/org/keycloak/crypto/def/DefaultCryptoProvider.java
index b28bac33..e4f93954 100644
--- a/crypto/default/src/main/java/org/keycloak/crypto/def/DefaultCryptoProvider.java
+++ b/crypto/default/src/main/java/org/keycloak/crypto/def/DefaultCryptoProvider.java
@@ -79,6 +79,10 @@ public class DefaultCryptoProvider implements CryptoProvider {
         return bcProvider;
     }
 
+    @Override
+    public int order() {
+        return 200;
+    }
 
     @Override
     public <T> T getAlgorithmProvider(Class<T> clazz, String algorithmType) {
@@ -179,7 +183,7 @@ public class DefaultCryptoProvider implements CryptoProvider {
     @Override
     public Signature getSignature(String sigAlgName) throws NoSuchAlgorithmException, NoSuchProviderException {
         return Signature.getInstance(JavaAlgorithm.getJavaAlgorithm(sigAlgName), BouncyIntegration.PROVIDER);
-            
+
     }
 
     @Override
diff --git a/crypto/elytron/src/main/java/org/keycloak/crypto/elytron/WildFlyElytronProvider.java b/crypto/elytron/src/main/java/org/keycloak/crypto/elytron/WildFlyElytronProvider.java
index 9cd84f29..6c5d0e03 100644
--- a/crypto/elytron/src/main/java/org/keycloak/crypto/elytron/WildFlyElytronProvider.java
+++ b/crypto/elytron/src/main/java/org/keycloak/crypto/elytron/WildFlyElytronProvider.java
@@ -72,6 +72,11 @@ public class WildFlyElytronProvider implements CryptoProvider {
         return null;
     }
 
+    @Override
+    public int order() {
+        return 200;
+    }
+
     @Override
     public <T> T getAlgorithmProvider(Class<T> clazz, String algorithm) {
         Object o = providers.get(algorithm);
diff --git a/crypto/fips1402/src/main/java/org/keycloak/crypto/fips/FIPS1402Provider.java b/crypto/fips1402/src/main/java/org/keycloak/crypto/fips/FIPS1402Provider.java
index bdc67257..5796e4f9 100644
--- a/crypto/fips1402/src/main/java/org/keycloak/crypto/fips/FIPS1402Provider.java
+++ b/crypto/fips1402/src/main/java/org/keycloak/crypto/fips/FIPS1402Provider.java
@@ -110,6 +110,11 @@ public class FIPS1402Provider implements CryptoProvider {
         return bcFipsProvider;
     }
 
+    @Override
+    public int order() {
+        return 200;
+    }
+
     @Override
     public <T> T getAlgorithmProvider(Class<T> clazz, String algorithm) {
         Object o = providers.get(algorithm);
@@ -195,12 +200,12 @@ public class FIPS1402Provider implements CryptoProvider {
     public Cipher getAesGcmCipher() throws NoSuchAlgorithmException, NoSuchProviderException, NoSuchPaddingException {
         return Cipher.getInstance("AES/GCM/NoPadding", BouncyIntegration.PROVIDER);
     }
-    
+
     @Override
     public SecretKeyFactory getSecretKeyFact(String keyAlgorithm) throws NoSuchAlgorithmException, NoSuchProviderException {
         return SecretKeyFactory.getInstance(keyAlgorithm, BouncyIntegration.PROVIDER);
     }
-    
+
     @Override
     public KeyStore getKeyStore(KeystoreFormat format) throws KeyStoreException, NoSuchProviderException {
         return KeyStore.getInstance(format.toString(), BouncyIntegration.PROVIDER);
@@ -222,11 +227,11 @@ public class FIPS1402Provider implements CryptoProvider {
     public CertPathBuilder getCertPathBuilder() throws NoSuchAlgorithmException, NoSuchProviderException {
         return CertPathBuilder.getInstance("PKIX", BouncyIntegration.PROVIDER);
     }
-    
+
     @Override
     public Signature getSignature(String sigAlgName) throws NoSuchAlgorithmException, NoSuchProviderException {
         return Signature.getInstance(JavaAlgorithm.getJavaAlgorithm(sigAlgName), BouncyIntegration.PROVIDER);
-            
+
     }
 
     @Override
```

## Chief Engineer's reply to v2 (open objections)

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

## Last draft (plan-v2, not approved)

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
````

</details>


<details><summary>The task</summary>

> Review this change before it ships.
> Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
> Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
> Chief Architect: rule on whether it should ship as is.
> Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.
>
> Your checkout is this branch with the change applied; it is the diff from main.
> Files changed (12): authz/client/pom.xml, authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java, authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Decoder.java, authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Encoder.java, authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java, authz/client/src/main/resources/META-INF/services/org.keycloak.common.crypto.CryptoProvider, authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java, common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java, common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java, crypto/default/src/main/java/org/keycloak/crypto/def/DefaultCryptoProvider.java, crypto/elytron/src/main/java/org/keycloak/crypto/elytron/WildFlyElytronProvider.java, crypto/fips1402/src/main/java/org/keycloak/crypto/fips/FIPS1402Provider.java
>
> ```diff
> diff --git a/authz/client/pom.xml b/authz/client/pom.xml
> index 08b43880..05889a05 100644
> --- a/authz/client/pom.xml
> +++ b/authz/client/pom.xml
> @@ -58,6 +58,17 @@
>              <artifactId>jackson-annotations</artifactId>
>              <scope>provided</scope>
>          </dependency>
> +
> +        <dependency>
> +            <groupId>junit</groupId>
> +            <artifactId>junit</artifactId>
> +            <scope>test</scope>
> +        </dependency>
> +        <dependency>
> +            <groupId>org.hamcrest</groupId>
> +            <artifactId>hamcrest</artifactId>
> +            <scope>test</scope>
> +        </dependency>
>      </dependencies>
>
>      <build>
> diff --git a/authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java b/authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java
> index f3768ed7..d20c227e 100644
> --- a/authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java
> +++ b/authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java
> @@ -30,6 +30,7 @@ import org.keycloak.authorization.client.resource.AuthorizationResource;
>  import org.keycloak.authorization.client.resource.ProtectionResource;
>  import org.keycloak.authorization.client.util.Http;
>  import org.keycloak.authorization.client.util.TokenCallable;
> +import org.keycloak.common.crypto.CryptoIntegration;
>  import org.keycloak.common.util.KeycloakUriBuilder;
>  import org.keycloak.representations.AccessTokenResponse;
>  import org.keycloak.util.SystemPropertiesJsonParserFactory;
> @@ -91,6 +92,7 @@ public class AuthzClient {
>       * @return a new instance
>       */
>      public static AuthzClient create(Configuration configuration) {
> +        CryptoIntegration.init(AuthzClient.class.getClassLoader());
>          return new AuthzClient(configuration);
>      }
>
> diff --git a/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Decoder.java b/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Decoder.java
> new file mode 100644
> index 00000000..01ea3bc4
> --- /dev/null
> +++ b/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Decoder.java
> @@ -0,0 +1,203 @@
> +/*
> + * Copyright 2024 Red Hat, Inc. and/or its affiliates
> + *  and other contributors as indicated by the @author tags.
> + *
> + *  Licensed under the Apache License, Version 2.0 (the "License");
> + *  you may not use this file except in compliance with the License.
> + *  You may obtain a copy of the License at
> + *
> + *  http://www.apache.org/licenses/LICENSE-2.0
> + *
> + *  Unless required by applicable law or agreed to in writing, software
> + *  distributed under the License is distributed on an "AS IS" BASIS,
> + *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
> + *
> + *  See the License for the specific language governing permissions and
> + *  limitations under the License.
> + *
> + */
> +
> +package org.keycloak.authorization.client.util.crypto;
> +
> +import java.io.ByteArrayInputStream;
> +import java.io.EOFException;
> +import java.io.IOException;
> +import java.math.BigInteger;
> +import java.util.ArrayList;
> +import java.util.List;
> +
> +/**
> + *
> + * @author rmartinc
> + */
> +class ASN1Decoder {
> +
> +    private final ByteArrayInputStream is;
> +    private final int limit;
> +    private int count;
> +
> +    ASN1Decoder(byte[] bytes) {
> +        is = new ByteArrayInputStream(bytes);
> +        count = 0;
> +        limit = bytes.length;
> +    }
> +
> +    public static ASN1Decoder create(byte[] bytes) {
> +        return new ASN1Decoder(bytes);
> +    }
> +
> +    public List<byte[]> readSequence() throws IOException {
> +        int tag = readTag();
> +        int tagNo = readTagNumber(tag);
> +        if (tagNo != ASN1Encoder.SEQUENCE) {
> +            throw new IOException("Invalid Sequence tag " + tagNo);
> +        }
> +        int length = readLength();
> +        List<byte[]> result = new ArrayList<>();
> +        while (length > 0) {
> +            byte[] bytes = readNext();
> +            result.add(bytes);
> +            length = length - bytes.length;
> +        }
> +        return result;
> +    }
> +
> +    public BigInteger readInteger() throws IOException {
> +        int tag = readTag();
> +        int tagNo = readTagNumber(tag);
> +        if (tagNo != ASN1Encoder.INTEGER) {
> +            throw new IOException("Invalid Integer tag " + tagNo);
> +        }
> +        int length = readLength();
> +        byte[] bytes = read(length);
> +        return new BigInteger(bytes);
> +    }
> +
> +    byte[] readNext() throws IOException {
> +        mark();
> +        int tag = readTag();
> +        readTagNumber(tag);
> +        int length = readLength();
> +        length += reset();
> +        return read(length);
> +    }
> +
> +    int readTag() throws IOException {
> +        int tag = read();
> +        if (tag < 0) {
> +            throw new EOFException("EOF found inside tag value.");
> +        }
> +        return tag;
> +    }
> +
> +    int readTagNumber(int tag) throws IOException {
> +        int tagNo = tag & 0x1f;
> +
> +        //
> +        // with tagged object tag number is bottom 5 bits, or stored at the start of the content
> +        //
> +        if (tagNo == 0x1f) {
> +            tagNo = 0;
> +
> +            int b = read();
> +
> +            // X.690-0207 8.1.2.4.2
> +            // "c) bits 7 to 1 of the first subsequent octet shall not all be zero."
> +            if ((b & 0x7f) == 0) // Note: -1 will pass
> +            {
> +                throw new IOException("corrupted stream - invalid high tag number found");
> +            }
> +
> +            while ((b >= 0) && ((b & 0x80) != 0)) {
> +                tagNo |= (b & 0x7f);
> +                tagNo <<= 7;
> +                b = read();
> +            }
> +
> +            if (b < 0) {
> +                throw new EOFException("EOF found inside tag value.");
> +            }
> +
> +            tagNo |= (b & 0x7f);
> +        }
> +
> +        return tagNo;
> +    }
> +
> +    int readLength() throws IOException {
> +        int length = read();
> +        if (length < 0) {
> +            throw new EOFException("EOF found when length expected");
> +        }
> +
> +        if (length == 0x80) {
> +            return -1;      // indefinite-length encoding
> +        }
> +
> +        if (length > 127) {
> +            int size = length & 0x7f;
> +
> +            // Note: The invalid long form "0xff" (see X.690 8.1.3.5c) will be caught here
> +            if (size > 4) {
> +                throw new IOException("DER length more than 4 bytes: " + size);
> +            }
> +
> +            length = 0;
> +            for (int i = 0; i < size; i++) {
> +                int next = read();
> +
> +                if (next < 0) {
> +                    throw new EOFException("EOF found reading length");
> +                }
> +
> +                length = (length << 8) + next;
> +            }
> +
> +            if (length < 0) {
> +                throw new IOException("corrupted stream - negative length found");
> +            }
> +
> +            if (length >= limit) // after all we must have read at least 1 byte
> +            {
> +                throw new IOException("corrupted stream - out of bounds length found");
> +            }
> +        }
> +
> +        return length;
> +    }
> +
> +    byte[] read(int length) throws IOException {
> +        byte[] bytes = new byte[length];
> +        int totalBytesRead = 0;
> +
> +        while (totalBytesRead < length) {
> +            int bytesRead = is.read(bytes, totalBytesRead, length - totalBytesRead);
> +            if (bytesRead == -1) {
> +                throw new IOException(String.format("EOF found reading %d bytes", length));
> +            }
> +            totalBytesRead += bytesRead;
> +        }
> +        count += length;
> +        return bytes;
> +    }
> +
> +    void mark() {
> +        count = 0;
> +        is.mark(is.available());
> +    }
> +
> +    int reset() {
> +        int tmp = count;
> +        is.reset();
> +        return tmp;
> +    }
> +
> +    int read() {
> +        int tmp = is.read();
> +        if (tmp >= 0) {
> +            count++;
> +        }
> +        return tmp;
> +    }
> +}
> +
> diff --git a/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Encoder.java b/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Encoder.java
> new file mode 100644
> index 00000000..2bfda3a7
> --- /dev/null
> +++ b/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Encoder.java
> @@ -0,0 +1,101 @@
> +/*
> + * Copyright 2024 Red Hat, Inc. and/or its affiliates
> + *  and other contributors as indicated by the @author tags.
> + *
> + *  Licensed under the Apache License, Version 2.0 (the "License");
> + *  you may not use this file except in compliance with the License.
> + *  You may obtain a copy of the License at
> + *
> + *  http://www.apache.org/licenses/LICENSE-2.0
> + *
> + *  Unless required by applicable law or agreed to in writing, software
> + *  distributed under the License is distributed on an "AS IS" BASIS,
> + *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
> + *
> + *  See the License for the specific language governing permissions and
> + *  limitations under the License.
> + *
> + */
> +
> +package org.keycloak.authorization.client.util.crypto;
> +
> +import java.io.ByteArrayOutputStream;
> +import java.io.IOException;
> +import java.math.BigInteger;
> +
> +/**
> + *
> + * @author rmartinc
> + */
> +class ASN1Encoder {
> +
> +    static final int INTEGER = 0x02;
> +    static final int SEQUENCE = 0x10;
> +    static final int CONSTRUCTED = 0x20;
> +
> +    private final ByteArrayOutputStream os;
> +
> +    private ASN1Encoder() {
> +        this.os = new ByteArrayOutputStream();
> +    }
> +
> +    static public ASN1Encoder create() {
> +        return new ASN1Encoder();
> +    }
> +
> +    public ASN1Encoder write(BigInteger value) throws IOException {
> +        writeEncoded(INTEGER, value.toByteArray());
> +        return this;
> +    }
> +
> +    public ASN1Encoder writeDerSeq(ASN1Encoder... objects) throws IOException {
> +        writeEncoded(CONSTRUCTED | SEQUENCE, concatenate(objects));
> +        return this;
> +    }
> +
> +    public byte[] toByteArray() {
> +        return os.toByteArray();
> +    }
> +
> +    void writeEncoded(int tag, byte[] bytes) throws IOException {
> +        write(tag);
> +        writeLength(bytes.length);
> +        write(bytes);
> +    }
> +
> +    void writeLength(int length) throws IOException {
> +        if (length > 127) {
> +            int size = 1;
> +            int val = length;
> +
> +            while ((val >>>= 8) != 0) {
> +                size++;
> +            }
> +
> +            write((byte) (size | 0x80));
> +
> +            for (int i = (size - 1) * 8; i >= 0; i -= 8) {
> +                write((byte) (length >> i));
> +            }
> +        } else {
> +            write((byte) length);
> +        }
> +    }
> +
> +    void write(byte[] bytes) throws IOException {
> +        os.write(bytes);
> +    }
> +
> +    void write(int b) throws IOException {
> +        os.write(b);
> +    }
> +
> +    byte[] concatenate(ASN1Encoder... objects) throws IOException {
> +        ByteArrayOutputStream tmp = new ByteArrayOutputStream();
> +        for (ASN1Encoder object : objects) {
> +            tmp.write(object.toByteArray());
> +        }
> +        return tmp.toByteArray();
> +    }
> +}
> +
> diff --git a/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java b/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java
> new file mode 100644
> index 00000000..90c9c813
> --- /dev/null
> +++ b/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java
> @@ -0,0 +1,226 @@
> +/*
> + * Copyright 2024 Red Hat, Inc. and/or its affiliates
> + *  and other contributors as indicated by the @author tags.
> + *
> + *  Licensed under the Apache License, Version 2.0 (the "License");
> + *  you may not use this file except in compliance with the License.
> + *  You may obtain a copy of the License at
> + *
> + *  http://www.apache.org/licenses/LICENSE-2.0
> + *
> + *  Unless required by applicable law or agreed to in writing, software
> + *  distributed under the License is distributed on an "AS IS" BASIS,
> + *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
> + *
> + *  See the License for the specific language governing permissions and
> + *  limitations under the License.
> + *
> + */
> +
> +package org.keycloak.authorization.client.util.crypto;
> +
> +import java.io.IOException;
> +import java.math.BigInteger;
> +import java.security.InvalidAlgorithmParameterException;
> +import java.security.KeyFactory;
> +import java.security.KeyPairGenerator;
> +import java.security.KeyStore;
> +import java.security.KeyStoreException;
> +import java.security.NoSuchAlgorithmException;
> +import java.security.NoSuchProviderException;
> +import java.security.Provider;
> +import java.security.Signature;
> +import java.security.cert.CertPathBuilder;
> +import java.security.cert.CertStore;
> +import java.security.cert.CertificateException;
> +import java.security.cert.CertificateFactory;
> +import java.security.cert.CollectionCertStoreParameters;
> +import java.security.interfaces.ECPrivateKey;
> +import java.security.interfaces.ECPublicKey;
> +import java.security.spec.ECParameterSpec;
> +import java.util.List;
> +import javax.crypto.Cipher;
> +import javax.crypto.NoSuchPaddingException;
> +import javax.crypto.SecretKeyFactory;
> +import javax.net.ssl.SSLSocketFactory;
> +import org.keycloak.common.crypto.CertificateUtilsProvider;
> +import org.keycloak.common.crypto.CryptoProvider;
> +import org.keycloak.common.crypto.ECDSACryptoProvider;
> +import org.keycloak.common.crypto.PemUtilsProvider;
> +import org.keycloak.common.crypto.UserIdentityExtractorProvider;
> +import org.keycloak.common.util.KeystoreUtil;
> +
> +/**
> + * <p>Simple crypto provider to be used with the authz-client.</p>
> + *
> + * @author rmartinc
> + */
> +public class AuthzClientCryptoProvider implements CryptoProvider {
> +
> +    @Override
> +    public Provider getBouncyCastleProvider() {
> +        try {
> +            return KeyStore.getInstance(KeyStore.getDefaultType()).getProvider();
> +        } catch (KeyStoreException e) {
> +            throw new IllegalStateException(e);
> +        }
> +    }
> +
> +    @Override
> +    public int order() {
> +        return 100;
> +    }
> +
> +    @Override
> +    public <T> T getAlgorithmProvider(Class<T> clazz, String algorithm) {
> +        throw new UnsupportedOperationException("Not supported yet.");
> +    }
> +
> +    @Override
> +    public CertificateUtilsProvider getCertificateUtils() {
> +        throw new UnsupportedOperationException("Not supported yet.");
> +    }
> +
> +    @Override
> +    public PemUtilsProvider getPemUtils() {
> +        throw new UnsupportedOperationException("Not supported yet.");
> +    }
> +
> +    @Override
> +    public <T> T getOCSPProver(Class<T> clazz) {
> +        throw new UnsupportedOperationException("Not supported yet.");
> +    }
> +
> +    @Override
> +    public UserIdentityExtractorProvider getIdentityExtractorProvider() {
> +        throw new UnsupportedOperationException("Not supported yet.");
> +    }
> +
> +    @Override
> +    public ECDSACryptoProvider getEcdsaCryptoProvider() {
> +        return new ECDSACryptoProvider() {
> +            @Override
> +            public byte[] concatenatedRSToASN1DER(byte[] signature, int signLength) throws IOException {
> +                int len = signLength / 2;
> +                int arraySize = len + 1;
> +
> +                byte[] r = new byte[arraySize];
> +                byte[] s = new byte[arraySize];
> +                System.arraycopy(signature, 0, r, 1, len);
> +                System.arraycopy(signature, len, s, 1, len);
> +                BigInteger rBigInteger = new BigInteger(r);
> +                BigInteger sBigInteger = new BigInteger(s);
> +
> +                ASN1Encoder.create().write(rBigInteger);
> +                ASN1Encoder.create().write(sBigInteger);
> +
> +                return ASN1Encoder.create()
> +                        .writeDerSeq(
> +                                ASN1Encoder.create().write(rBigInteger),
> +                                ASN1Encoder.create().write(sBigInteger))
> +                        .toByteArray();
> +            }
> +
> +            @Override
> +            public byte[] asn1derToConcatenatedRS(byte[] derEncodedSignatureValue, int signLength) throws IOException {
> +                int len = signLength / 2;
> +
> +                List<byte[]> seq = ASN1Decoder.create(derEncodedSignatureValue).readSequence();
> +                if (seq.size() != 2) {
> +                    throw new IOException("Invalid sequence with size different to 2");
> +                }
> +
> +                BigInteger rBigInteger = ASN1Decoder.create(seq.get(0)).readInteger();
> +                BigInteger sBigInteger = ASN1Decoder.create(seq.get(1)).readInteger();
> +
> +                byte[] r = integerToBytes(rBigInteger, len);
> +                byte[] s = integerToBytes(sBigInteger, len);
> +
> +                byte[] concatenatedSignatureValue = new byte[signLength];
> +                System.arraycopy(r, 0, concatenatedSignatureValue, 0, len);
> +                System.arraycopy(s, 0, concatenatedSignatureValue, len, len);
> +
> +                return concatenatedSignatureValue;
> +            }
> +
> +            @Override
> +            public ECPublicKey getPublicFromPrivate(ECPrivateKey ecPrivateKey) {
> +                throw new UnsupportedOperationException("Not supported yet.");
> +            }
> +
> +            private byte[] integerToBytes(BigInteger s, int qLength) {
> +                byte[] bytes = s.toByteArray();
> +                if (qLength < bytes.length) {
> +                    byte[] tmp = new byte[qLength];
> +                    System.arraycopy(bytes, bytes.length - tmp.length, tmp, 0, tmp.length);
> +                    return tmp;
> +                } else if (qLength > bytes.length) {
> +                    byte[] tmp = new byte[qLength];
> +                    System.arraycopy(bytes, 0, tmp, tmp.length - bytes.length, bytes.length);
> +                    return tmp;
> +                }
> +                return bytes;
> +            }
> +        };
> +    }
> +
> +    @Override
> +    public ECParameterSpec createECParams(String curveName) {
> +        throw new UnsupportedOperationException("Not supported yet.");
> +    }
> +
> +    @Override
> +    public KeyPairGenerator getKeyPairGen(String algorithm) throws NoSuchAlgorithmException, NoSuchProviderException {
> +        throw new UnsupportedOperationException("Not supported yet.");
> +    }
> +
> +    @Override
> +    public KeyFactory getKeyFactory(String algorithm) throws NoSuchAlgorithmException, NoSuchProviderException {
> +        throw new UnsupportedOperationException("Not supported yet.");
> +    }
> +
> +    @Override
> +    public Cipher getAesCbcCipher() throws NoSuchAlgorithmException, NoSuchProviderException, NoSuchPaddingException {
> +        throw new UnsupportedOperationException("Not supported yet.");
> +    }
> +
> +    @Override
> +    public Cipher getAesGcmCipher() throws NoSuchAlgorithmException, NoSuchProviderException, NoSuchPaddingException {
> +        throw new UnsupportedOperationException("Not supported yet.");
> +    }
> +
> +    @Override
> +    public SecretKeyFactory getSecretKeyFact(String keyAlgorithm) throws NoSuchAlgorithmException, NoSuchProviderException {
> +        throw new UnsupportedOperationException("Not supported yet.");
> +    }
> +
> +    @Override
> +    public KeyStore getKeyStore(KeystoreUtil.KeystoreFormat format) throws KeyStoreException, NoSuchProviderException {
> +        return KeyStore.getInstance(format.name());
> +    }
> +
> +    @Override
> +    public CertificateFactory getX509CertFactory() throws CertificateException, NoSuchProviderException {
> +        throw new UnsupportedOperationException("Not supported yet.");
> +    }
> +
> +    @Override
> +    public CertStore getCertStore(CollectionCertStoreParameters collectionCertStoreParameters) throws InvalidAlgorithmParameterException, NoSuchAlgorithmException, NoSuchProviderException {
> +        throw new UnsupportedOperationException("Not supported yet.");
> +    }
> +
> +    @Override
> +    public CertPathBuilder getCertPathBuilder() throws NoSuchAlgorithmException, NoSuchProviderException {
> +        throw new UnsupportedOperationException("Not supported yet.");
> +    }
> +
> +    @Override
> +    public Signature getSignature(String sigAlgName) throws NoSuchAlgorithmException, NoSuchProviderException {
> +        throw new UnsupportedOperationException("Not supported yet.");
> +    }
> +
> +    @Override
> +    public SSLSocketFactory wrapFactoryForTruststore(SSLSocketFactory delegate) {
> +        throw new UnsupportedOperationException("Not supported yet.");
> +    }
> +}
> diff --git a/authz/client/src/main/resources/META-INF/services/org.keycloak.common.crypto.CryptoProvider b/authz/client/src/main/resources/META-INF/services/org.keycloak.common.crypto.CryptoProvider
> new file mode 100644
> index 00000000..41f99728
> --- /dev/null
> +++ b/authz/client/src/main/resources/META-INF/services/org.keycloak.common.crypto.CryptoProvider
> @@ -0,0 +1,20 @@
> +#
> +# Copyright 2024 Red Hat, Inc. and/or its affiliates
> +#  and other contributors as indicated by the @author tags.
> +#
> +#  Licensed under the Apache License, Version 2.0 (the "License");
> +#  you may not use this file except in compliance with the License.
> +#  You may obtain a copy of the License at
> +#
> +#  http://www.apache.org/licenses/LICENSE-2.0
> +#
> +#  Unless required by applicable law or agreed to in writing, software
> +#  distributed under the License is distributed on an "AS IS" BASIS,
> +#  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
> +#
> +#  See the License for the specific language governing permissions and
> +#  limitations under the License.
> +#
> +#
> +
> +org.keycloak.authorization.client.util.crypto.AuthzClientCryptoProvider
> diff --git a/authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java b/authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java
> new file mode 100644
> index 00000000..01d8a7ce
> --- /dev/null
> +++ b/authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java
> @@ -0,0 +1,74 @@
> +/*
> + * Copyright 2024 Red Hat, Inc. and/or its affiliates
> + *  and other contributors as indicated by the @author tags.
> + *
> + *  Licensed under the Apache License, Version 2.0 (the "License");
> + *  you may not use this file except in compliance with the License.
> + *  You may obtain a copy of the License at
> + *
> + *  http://www.apache.org/licenses/LICENSE-2.0
> + *
> + *  Unless required by applicable law or agreed to in writing, software
> + *  distributed under the License is distributed on an "AS IS" BASIS,
> + *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
> + *
> + *  See the License for the specific language governing permissions and
> + *  limitations under the License.
> + *
> + */
> +
> +package org.keycloak.authorization.client.test;
> +
> +import java.nio.charset.StandardCharsets;
> +import java.security.KeyPair;
> +import java.security.KeyPairGenerator;
> +import java.security.Signature;
> +
> +import org.junit.Assert;
> +import org.junit.Test;
> +import org.keycloak.authorization.client.util.crypto.AuthzClientCryptoProvider;
> +import org.keycloak.crypto.ECDSAAlgorithm;
> +import org.keycloak.crypto.JavaAlgorithm;
> +
> +/**
> + *
> + * @author rmartinc
> + */
> +public class ECDSAAlgorithmTest {
> +
> +    private final KeyPair keyPair;
> +
> +    public ECDSAAlgorithmTest() throws Exception {
> +        keyPair = KeyPairGenerator.getInstance("EC").genKeyPair();
> +    }
> +
> +
> +    private void test(ECDSAAlgorithm algorithm) throws Exception {
> +        AuthzClientCryptoProvider prov = new AuthzClientCryptoProvider();
> +        byte[] data = "Something to sign".getBytes(StandardCharsets.UTF_8);
> +        Signature signature = Signature.getInstance(JavaAlgorithm.getJavaAlgorithm(algorithm.name()));
> +        signature.initSign(keyPair.getPrivate());
> +        signature.update(data);
> +        byte[] sign = signature.sign();
> +        byte[] rsConcat = prov.getEcdsaCryptoProvider().asn1derToConcatenatedRS(sign, algorithm.getSignatureLength());
> +        byte[] asn1Des = prov.getEcdsaCryptoProvider().concatenatedRSToASN1DER(rsConcat, algorithm.getSignatureLength());
> +        byte[] rsConcat2 = prov.getEcdsaCryptoProvider().asn1derToConcatenatedRS(asn1Des, algorithm.getSignatureLength());
> +        Assert.assertArrayEquals(rsConcat, rsConcat2);
> +    }
> +
> +    @Test
> +    public void testES256() throws Exception {
> +        test(ECDSAAlgorithm.ES256);
> +    }
> +
> +    @Test
> +    public void testES384() throws Exception {
> +        test(ECDSAAlgorithm.ES384);
> +    }
> +
> +    @Test
> +    public void testES512() throws Exception {
> +        test(ECDSAAlgorithm.ES512);
> +    }
> +}
> +
> diff --git a/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java b/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java
> index 404cf01c..c12ea3e5 100644
> --- a/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java
> +++ b/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java
> @@ -3,6 +3,7 @@ package org.keycloak.common.crypto;
>  import java.security.KeyStore;
>  import java.security.Provider;
>  import java.security.Security;
> +import java.util.Comparator;
>  import java.util.List;
>  import java.util.ServiceLoader;
>  import java.util.stream.Collectors;
> @@ -53,15 +54,20 @@ public class CryptoIntegration {
>      // Try to auto-detect provider
>      private static CryptoProvider detectProvider(ClassLoader classLoader) {
>          List<CryptoProvider> foundProviders = StreamSupport.stream(ServiceLoader.load(CryptoProvider.class, classLoader).spliterator(), false)
> +                .sorted(Comparator.comparingInt(CryptoProvider::order).reversed())
>                  .collect(Collectors.toList());
>
>          if (foundProviders.isEmpty()) {
>              throw new IllegalStateException("Not able to load any cryptoProvider with the classLoader: " + classLoader);
> -        } else if (foundProviders.size() > 1) {
> -            throw new IllegalStateException("Multiple crypto providers loaded with the classLoader: " + classLoader +
> -                    ". Make sure only one cryptoProvider available on the classpath. Available providers: " +foundProviders);
>          } else {
>              logger.debugf("Detected crypto provider: %s", foundProviders.get(0).getClass().getName());
> +            if (foundProviders.size() > 1) {
> +                StringBuilder builder = new StringBuilder("Ignored crypto providers: ");
> +                for (int i = 1 ; i < foundProviders.size() ; i++) {
> +                    builder.append(foundProviders.get(i).getClass().getName() + ", ");
> +                }
> +                logger.debugf(builder.toString());
> +            }
>              return foundProviders.get(0);
>          }
>      }
> diff --git a/common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java b/common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java
> index 0b2448fe..283836c5 100644
> --- a/common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java
> +++ b/common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java
> @@ -36,6 +36,13 @@ public interface CryptoProvider {
>       */
>      Provider getBouncyCastleProvider();
>
> +    /**
> +     * Order of this provider. This allows to specify which CryptoProvider will have preference in case that more of them are on the classpath.
> +     *
> +     * The higher number has preference over the lower number
> +     */
> +    int order();
> +
>      /**
>       * Get some algorithm provider implementation. Returned implementation can be dependent according to if we have
>       * non-fips bouncycastle or fips bouncycastle on the classpath.
> @@ -84,7 +91,7 @@ public interface CryptoProvider {
>      KeyFactory getKeyFactory(String algorithm) throws NoSuchAlgorithmException, NoSuchProviderException;
>
>      Cipher getAesCbcCipher() throws NoSuchAlgorithmException, NoSuchProviderException, NoSuchPaddingException;
> -    
> +
>      Cipher getAesGcmCipher() throws NoSuchAlgorithmException, NoSuchProviderException, NoSuchPaddingException;
>
>      SecretKeyFactory getSecretKeyFact(String keyAlgorithm) throws NoSuchAlgorithmException, NoSuchProviderException;
> diff --git a/crypto/default/src/main/java/org/keycloak/crypto/def/DefaultCryptoProvider.java b/crypto/default/src/main/java/org/keycloak/crypto/def/DefaultCryptoProvider.java
> index b28bac33..e4f93954 100644
> --- a/crypto/default/src/main/java/org/keycloak/crypto/def/DefaultCryptoProvider.java
> +++ b/crypto/default/src/main/java/org/keycloak/crypto/def/DefaultCryptoProvider.java
> @@ -79,6 +79,10 @@ public class DefaultCryptoProvider implements CryptoProvider {
>          return bcProvider;
>      }
>
> +    @Override
> +    public int order() {
> +        return 200;
> +    }
>
>      @Override
>      public <T> T getAlgorithmProvider(Class<T> clazz, String algorithmType) {
> @@ -179,7 +183,7 @@ public class DefaultCryptoProvider implements CryptoProvider {
>      @Override
>      public Signature getSignature(String sigAlgName) throws NoSuchAlgorithmException, NoSuchProviderException {
>          return Signature.getInstance(JavaAlgorithm.getJavaAlgorithm(sigAlgName), BouncyIntegration.PROVIDER);
> -            
> +
>      }
>
>      @Override
> diff --git a/crypto/elytron/src/main/java/org/keycloak/crypto/elytron/WildFlyElytronProvider.java b/crypto/elytron/src/main/java/org/keycloak/crypto/elytron/WildFlyElytronProvider.java
> index 9cd84f29..6c5d0e03 100644
> --- a/crypto/elytron/src/main/java/org/keycloak/crypto/elytron/WildFlyElytronProvider.java
> +++ b/crypto/elytron/src/main/java/org/keycloak/crypto/elytron/WildFlyElytronProvider.java
> @@ -72,6 +72,11 @@ public class WildFlyElytronProvider implements CryptoProvider {
>          return null;
>      }
>
> +    @Override
> +    public int order() {
> +        return 200;
> +    }
> +
>      @Override
>      public <T> T getAlgorithmProvider(Class<T> clazz, String algorithm) {
>          Object o = providers.get(algorithm);
> diff --git a/crypto/fips1402/src/main/java/org/keycloak/crypto/fips/FIPS1402Provider.java b/crypto/fips1402/src/main/java/org/keycloak/crypto/fips/FIPS1402Provider.java
> index bdc67257..5796e4f9 100644
> --- a/crypto/fips1402/src/main/java/org/keycloak/crypto/fips/FIPS1402Provider.java
> +++ b/crypto/fips1402/src/main/java/org/keycloak/crypto/fips/FIPS1402Provider.java
> @@ -110,6 +110,11 @@ public class FIPS1402Provider implements CryptoProvider {
>          return bcFipsProvider;
>      }
>
> +    @Override
> +    public int order() {
> +        return 200;
> +    }
> +
>      @Override
>      public <T> T getAlgorithmProvider(Class<T> clazz, String algorithm) {
>          Object o = providers.get(algorithm);
> @@ -195,12 +200,12 @@ public class FIPS1402Provider implements CryptoProvider {
>      public Cipher getAesGcmCipher() throws NoSuchAlgorithmException, NoSuchProviderException, NoSuchPaddingException {
>          return Cipher.getInstance("AES/GCM/NoPadding", BouncyIntegration.PROVIDER);
>      }
> -    
> +
>      @Override
>      public SecretKeyFactory getSecretKeyFact(String keyAlgorithm) throws NoSuchAlgorithmException, NoSuchProviderException {
>          return SecretKeyFactory.getInstance(keyAlgorithm, BouncyIntegration.PROVIDER);
>      }
> -    
> +
>      @Override
>      public KeyStore getKeyStore(KeystoreFormat format) throws KeyStoreException, NoSuchProviderException {
>          return KeyStore.getInstance(format.toString(), BouncyIntegration.PROVIDER);
> @@ -222,11 +227,11 @@ public class FIPS1402Provider implements CryptoProvider {
>      public CertPathBuilder getCertPathBuilder() throws NoSuchAlgorithmException, NoSuchProviderException {
>          return CertPathBuilder.getInstance("PKIX", BouncyIntegration.PROVIDER);
>      }
> -    
> +
>      @Override
>      public Signature getSignature(String sigAlgName) throws NoSuchAlgorithmException, NoSuchProviderException {
>          return Signature.getInstance(JavaAlgorithm.getJavaAlgorithm(sigAlgName), BouncyIntegration.PROVIDER);
> -            
> +
>      }
>
>      @Override
> ```

</details>

> I had three AI seats argue over my change before shipping it. First objection, from the Chief Engineer: "The test plan misses the real gap: the test only checks itself" (ECDSAAlgorithmTest.java:53-56). Try it on yours: npx open-council-cli review

<sub>Reviewed with <a href="https://github.com/goshtasb/OpenCouncil">Open Council</a>: <code>npx open-council-cli review</code></sub>
