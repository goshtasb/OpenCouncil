# Council Round 2 of at most 2 — Session 20261115184813-review-pr

## Task (from the Operator)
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

## Draft v2 from the Council Lead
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


## The Lead's Response to Your Previous Objections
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

## Binding Chief Architect Rulings on Round 1
STANDS: the Lead must adopt the objection. OVERRULED: the Chief Engineer must withdraw it. MEASURE: the stated measurement must be performed and its result recorded.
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

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): Is org.keycloak.common.crypto.CryptoProvider a public SPI with out-of-tree implementers? If so, what must the default order() be relative to AuthzClientCryptoProvider's 100?
  RULING: CryptoProvider is a public ServiceLoader SPI and out-of-tree implementers are in contract; order() MUST be default int order() { return 200; }, strictly above AuthzClientCryptoProvider's 100 and equal to DefaultCryptoProvider, WildFlyElytronProvider, and FIPS1402Provider, and detectProvider MUST throw IllegalStateException when more than one provider shares that highest order. — ServiceLoader.load in CryptoIntegration and the META-INF/services file make any classpath JAR an implementer, so a new method without a default breaks those binaries (SemVer). Default 200 ranks every undeclared provider above the partial client provider and, with the tie fail-fast, stops a silent FIPS or custom-provider demotion (fail closed).
- R2 (asked by chief_engineer, round 1): Under 02 Coding Practices §1.3, is a CryptoProvider that throws UnsupportedOperationException for 16 of 20 abstract methods acceptable in a testsuite-only artifact (pom.xml:18-19)?
  RULING: A CryptoProvider that throws UnsupportedOperationException from 16 of 20 interface methods is unacceptable under 02 Coding Practices §1.3, including when pom.xml:18-19 names a tests artifact; AuthzClientCryptoProvider MUST be removed from META-INF/services and MUST stop implementing CryptoProvider until every method it exposes honors the contract. — §1.3 requires every implementation to be substitutable for CryptoProvider, and this class is reachable in production because it is under src/main/java and registered for ServiceLoader. Compliance is a review that finds zero UnsupportedOperationException bodies on CryptoProvider methods shipped in that services entry.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.lS4mVh/h/projects/app-d9d32203/review-worktrees/1794768493843-48162) is a clean, read-only checkout at commit 0702f9d114a315ee8212bfbe4eb5cba2df663fb1. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.