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
=== S1 (blocking finding) ===
1. **`common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java:57-71`, together with `DefaultCryptoProvider.java:83`, `WildFlyElytronProvider.java:76` and `FIPS1402Provider.java:114`: a safety check is gone and ties are not handled.**
   - **What's wrong:** Before this change, having more than one crypto provider on the classpath threw `IllegalStateException`. Now the code sorts by `order()` and takes the first one. The three server providers all return `200`. If two of them are on the classpath together (for example default plus FIPS), the sort keeps them in whatever order `ServiceLoader` lists them, which follows classpath order.
   - **Effect:** The choice is effectively arbitrary. A FIPS deployment could quietly run on the non-FIPS BouncyCastle provider, and the only trace is a debug-level log line. `Fips1402StrictCryptoProvider` extends `FIPS1402Provider`, so it gets `200` too.
   - **Fix:** Keep failing fast when the top two providers have the same `order()`, so the only new case allowed is "authz client stub plus one real provider".

=== S2 (blocking finding) ===
2. **`common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java:44`: a new abstract method on a public interface.**
   - **What's wrong:** `int order();` is abstract on the public `CryptoProvider` SPI in `keycloak-common`. Any implementation outside this repo will no longer compile. An already-built one will throw `AbstractMethodError` inside the `Comparator.comparingInt(CryptoProvider::order)` sort at `CryptoIntegration.java:57`, which breaks `CryptoIntegration.init`.
   - **Fix:** Make it `default int order() { return 0; }`, or another agreed default, and document it.

=== S3 (blocking finding) ===
3. **`authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java:42,46-56`: the test cannot catch wrong output.**
   - **One key for all curves:** A single `KeyPairGenerator.getInstance("EC")` key, whose curve is the JDK default, is used for ES256, ES384 and ES512. For at least two of the three algorithms the curve doesn't match the signature length. Those cases exercise the silent truncation or padding in `integerToBytes` (`AuthzClientCryptoProvider.java:151`), not real ES256/ES512 signatures.
   - **Round-trip only:** The test checks that `asn1der→RS→asn1der→RS` gives the same result. That holds even when `integerToBytes` has thrown away high bytes, so a wrong conversion still passes.
   - **Fix:**
     - Generate a key per curve (secp256r1, secp384r1, secp521r1).
     - Check that the re-encoded DER passes `Signature.verify` with the public key.
     - Check that the DER matches the original signature bytes.
   - **Missing tests:** Nothing covers:
     - the new provider ordering in `CryptoIntegration`;
     - `AuthzClient.create` initialising crypto;
     - the edge cases in `ASN1Decoder`: indefinite length (`ASN1Decoder.java:134`), truncated input, extra elements.

=== S4 (non-blocking finding) ===
1. **`AuthzClientCryptoProvider.java:61-224`: most methods are stubs.** Apart from the ECDSA conversion and `getKeyStore`, every method throws `UnsupportedOperationException`, including `getSignature` (218), `getKeyFactory` (178) and `createECParams` (168). `CryptoIntegration` keeps a single static provider and the first `init` wins (`CryptoIntegration.java:29-37`). So in any JVM where `AuthzClient.create` runs first and its classloader can only see this stub, later code fails at runtime with `UnsupportedOperationException`. That includes `AsymmetricSignatureVerifierContext`, `AbstractJWKParser`, `PemUtils`, `DerUtils` and JWE. The authz client itself doesn't call these paths (I checked with grep), but the class presents itself as a general provider. At minimum, document the limitation, or have the methods fall back to plain JCA calls such as `Signature.getInstance(JavaAlgorithm.getJavaAlgorithm(...))` and `KeyFactory.getInstance(...)`.

=== S5 (non-blocking finding) ===
2. **`AuthzClientCryptoProvider.java:61-66`: `getBouncyCastleProvider()` returns the default KeyStore's provider (normally SUN).** That name then becomes the global `BouncyIntegration.PROVIDER`. The behaviour doesn't match the method's contract. Returning `null` would also work, because `BouncyIntegration.java:35-37` already falls back when it gets `null`.

=== S6 (non-blocking finding) ===
3. **`AuthzClientCryptoProvider.java:114-115`: dead code.** Two `ASN1Encoder` objects are built and immediately thrown away. Delete these lines.

=== S7 (non-blocking finding) ===
4. **`AuthzClientCryptoProvider.java:151-163`: `integerToBytes` silently truncates.** When `r` or `s` is longer than `qLength`, it keeps only the low bytes, which turns a key/algorithm mismatch into a corrupt signature with no error. It only needs to drop a single leading `0x00` sign byte and should throw otherwise. Separately, `concatenatedRSToASN1DER` (lines 103-109) doesn't check that `signature.length == signLength`.

=== S8 (non-blocking finding) ===
5. **`ASN1Decoder.java:49-63`: the decoder is lenient.**
   - It ignores trailing bytes after the sequence.
   - It doesn't check that each element fits inside the declared sequence length; the loop simply ends when `length` drops to 0 or below (line 57).
   - It doesn't check the constructed bit on the SEQUENCE tag.
   - Indefinite length (`-1`) gives an empty list, which only fails later as "size different to 2".

   None of this is exploitable here, but it is not strict DER.

=== S9 (non-blocking finding) ===
6. **`CryptoIntegration.java:66-69`: logging nits.** The "Ignored crypto providers" message ends with a trailing `", "`. `logger.debugf` is called with a non-constant format string, which mis-formats if a class name ever contains `%`. Use `logger.debugf("Ignored crypto providers: %s", ...)`.

=== S10 (non-blocking finding) ===
7. **`AuthzClientCryptoProvider.java:199`: `getKeyStore` uses `KeyStore.getInstance(format.name())`.** This works for JKS and PKCS12, but `BCFKS` will throw `KeyStoreException` because no BouncyCastle provider is present. That's acceptable, but worth documenting.

=== S11 (non-blocking finding) ===
8. **Commit message:** It's a single line. It doesn't mention that this changes provider-selection behaviour in `keycloak-common` (finding 1) or adds a method to a public SPI (finding 2), and those are the most important parts of the change.


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
