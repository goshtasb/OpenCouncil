# Council Tie-Break — Session 20261115023427-review-pr, Round 1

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

## Current Draft
# Product Brief

## Executive Summary
This change introduces priority ordering (`CryptoProvider.order()`) to `CryptoIntegration` provider detection and adds a lightweight, JCA-backed `AuthzClientCryptoProvider` (`order = 100`) with custom DER/ASN.1 encoding (`ASN1Encoder`, `ASN1Decoder`) to `authz/client`. It aims to allow `AuthzClient` to initialize `CryptoIntegration` and perform ECDSA (`ES256`, `ES384`, `ES512`) signature format conversions and Java `KeyStore` loading without requiring BouncyCastle or WildFly Elytron on the client classpath, while deferring to full server/adapter providers (`order = 200`) when co-located.

**Council Lead Verdict**: **DO NOT SHIP AS IS.** The diff contains a flawed unit test (`ECDSAAlgorithmTest.java:42` uses a 256-bit key for `ES384`/`ES512`, leaving multi-byte DER lengths >127 untested and never calling `Signature.verify`), dead allocations (`AuthzClientCryptoProvider.java:114-115`), `ASN1Decoder` parsing bugs (`ASN1Decoder.java:52-61,133-135`), and silent tie-breaking across equal-order providers (`CryptoIntegration.java:56-71`).

## Problem Statement & Impact
When `AuthzClient` authenticates using signed JWTs (`JWTClientCredentialsProvider.java:141-142`) with EC keys (`ECDSASignatureSignerContext.java:32-33`), `keycloak-core` invokes `CryptoIntegration.getProvider().getKeyStore(...)` (`KeystoreUtil.java:92`) and `CryptoIntegration.getProvider().getEcdsaCryptoProvider().asn1derToConcatenatedRS(...)` (`ECDSAAlgorithm.java:50`). Previously:
1. `AuthzClient` never called `CryptoIntegration.init(...)`, causing `CryptoIntegration.getProvider()` (`CryptoIntegration.java:46-50`) to throw `IllegalStateException`.
2. `authz/client/pom.xml:27-72` does not depend on `keycloak-crypto-default`, `keycloak-crypto-elytron`, or `keycloak-crypto-fips1402`, so no `CryptoProvider` existed on a standalone `authz-client` classpath.
3. Bundling a fallback `CryptoProvider` in `authz/client` previously broke testsuites and deployments where another `CryptoProvider` was present, because `CryptoIntegration.detectProvider` threw `IllegalStateException` whenever `foundProviders.size() > 1`.

## Solution & Scope
**Prioritization (WSJF)**: Cost of Delay = High (blocks standalone `AuthzClient` ECDSA JWT client authentication) / Job Size = Small (localized to `CryptoIntegration` SPI and `authz/client`).

**In Scope (implied by diff)**:
- Add `int order()` to `CryptoProvider` (`CryptoProvider.java:44`); set `200` on `DefaultCryptoProvider` (`DefaultCryptoProvider.java:83`), `WildFlyElytronProvider` (`WildFlyElytronProvider.java:76`), and `FIPS1402Provider` (`FIPS1402Provider.java:114`), and `100` on `AuthzClientCryptoProvider` (`AuthzClientCryptoProvider.java:70`).
- Sort discovered providers descending by `order()` in `CryptoIntegration.detectProvider` (`CryptoIntegration.java:56-72`).
- Call `CryptoIntegration.init(AuthzClient.class.getClassLoader())` in `AuthzClient.create(Configuration)` (`AuthzClient.java:95`) and `Configuration.getClientCredentialsProvider()` (`Configuration.java:78`).
- Implement `AuthzClientCryptoProvider`, `ASN1Encoder`, and `ASN1Decoder` for JCA default `Provider`, `KeyStore`, and ECDSA DER ↔ `R||S` conversion (`AuthzClientCryptoProvider.java:58-200`).

**Out of Scope**:
- Implementing the remaining 14 `CryptoProvider` methods or `ECDSACryptoProvider.getPublicFromPrivate` in `AuthzClientCryptoProvider` (`AuthzClientCryptoProvider.java:75-97,147-149,168-195,203-225`).

## User Journeys & Jobs-to-be-Done
- **Standalone AuthzClient Consumer**: When my application creates `AuthzClient` and authenticates via `jwt` with `ES256`/`ES384`/`ES512` or loads a JKS/PKCS12 keystore, I want `AuthzClient` to initialize a built-in fallback `CryptoProvider` using standard JCA so authentication succeeds without BouncyCastle.
- **Server / Testsuite Runtime**: When `keycloak-authz-client-tests` is on the classpath alongside `DefaultCryptoProvider`, `WildFlyElytronProvider`, or `FIPS1402Provider`, I want `CryptoIntegration` to select the `order = 200` provider deterministically.

## Success Metrics
- **North Star Metric**: 100% pass rate of ECDSA (`ES256` with `secp256r1`, `ES384` with `secp384r1`, `ES512` with `secp521r1`) DER ↔ `R||S` conversions verified by JCA `Signature.verify`.
- **Guardrail Metrics**: 0 regressions in `DefaultCryptoProvider`, `WildFlyElytronProvider`, and `FIPS1402Provider` selection; 0 duplicate provider collisions at equal `order()`.

## Risks & Mitigations
- **Broken ES384/ES512 Test & >127-byte DER Encoding Risk**: `ECDSAAlgorithmTest.java:42` uses a 256-bit key for all algorithms, producing ~70-byte DER sequences even for `ES512` (`signLength = 132`) and never exercising `length > 127` in `ASN1Encoder.java:67-77` or `ASN1Decoder.java:137-164`. *Mitigation*: Initialize curve-matched keys (`secp256r1`, `secp384r1`, `secp521r1`) and verify via `Signature.verify`.
- **Silent Equal-Order Provider Ambiguity**: `DefaultCryptoProvider`, `WildFlyElytronProvider`, and `FIPS1402Provider` all return `order() = 200`. Removing the multi-provider check in `CryptoIntegration.java:59-61` allows `DefaultCryptoProvider` and `FIPS1402Provider` on the same classpath to silently pick whichever `ServiceLoader` loads first. *Mitigation*: Fail with `IllegalStateException` if the top two providers have equal `order()`.
- **Malformed ASN.1 Input Handling**: `ASN1Decoder.readLength()` returns `-1` on `0x80` (`ASN1Decoder.java:133-135`), causing `readInteger()` (`ASN1Decoder.java:68-69`) to throw unchecked `NegativeArraySizeException` and `readSequence()` (`ASN1Decoder.java:57`) to return an empty list. *Mitigation*: Reject indefinite lengths (`0x80`), non-exact sequence lengths, trailing bytes, and wrong full tag bytes (`0x30` for `SEQUENCE`, `0x02` for `INTEGER`).
- **LSP Violation on Unimplemented SPI Methods**: 14 `CryptoProvider` methods throw `UnsupportedOperationException` (`AuthzClientCryptoProvider.java:75-225`). *Mitigation*: Document and guard `AuthzClient` usage; initialize `CryptoIntegration` in `Configuration.getClientCredentialsProvider()`.

## Key Assumptions & Chief Architect Rulings
- Assuming `AuthzClient` only requires `getBouncyCastleProvider()`, `getKeyStore()`, and `getEcdsaCryptoProvider()` (`concatenatedRSToASN1DER`/`asn1derToConcatenatedRS`) for its supported authentication flows.

# PRD

## Verified Baseline
- **Commit**: `af20d6683a1c2ec9db05012ae26ecbb034dcbdc7` (branch `pr` vs `main` `db2ea55b`).
- **Modified/Added Files (12)**: `authz/client/pom.xml`, `authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java`, `authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Decoder.java`, `authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Encoder.java`, `authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java`, `authz/client/src/main/resources/META-INF/services/org.keycloak.common.crypto.CryptoProvider`, `authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java`, `common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java`, `common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java`, `crypto/default/src/main/java/org/keycloak/crypto/def/DefaultCryptoProvider.java`, `crypto/elytron/src/main/java/org/keycloak/crypto/elytron/WildFlyElytronProvider.java`, `crypto/fips1402/src/main/java/org/keycloak/crypto/fips/FIPS1402Provider.java`.

## Functional Requirements
- **FR-1 (Provider Priority Selection)**: `CryptoIntegration.detectProvider(ClassLoader)` (`CryptoIntegration.java:55-73`) MUST sort discovered `CryptoProvider` instances by `CryptoProvider::order` descending and select the highest-order provider (`200` over `100`). It SHOULD throw `IllegalStateException` if `foundProviders.size() > 1` and `foundProviders.get(0).order() == foundProviders.get(1).order()`.
  - *Given* `AuthzClientCryptoProvider` (`order=100`) and `DefaultCryptoProvider` (`order=200`) on the classpath, *When* `CryptoIntegration.init` runs, *Then* `DefaultCryptoProvider` is selected.
- **FR-2 (AuthzClient Crypto Initialization)**: `AuthzClient.create(Configuration)` (`AuthzClient.java:95`) and `Configuration.getClientCredentialsProvider()` (`Configuration.java:78`) MUST call `CryptoIntegration.init(AuthzClient.class.getClassLoader())` before invoking `CryptoIntegration.getProvider()`.
  - *Given* an uninitialized `CryptoIntegration`, *When* `AuthzClient.create(cfg)` or `cfg.getClientCredentialsProvider()` is called, *Then* `CryptoIntegration.getProvider()` returns a non-null `CryptoProvider`.
- **FR-3 (ECDSA DER ↔ Concatenated R||S Conversion)**: `AuthzClientCryptoProvider.getEcdsaCryptoProvider()` (`AuthzClientCryptoProvider.java:100-165`) MUST convert between DER-encoded ASN.1 `SEQUENCE { r INTEGER, s INTEGER }` and fixed-length `R || S` byte arrays for `ES256` (64B), `ES384` (96B), and `ES512` (132B, DER > 127B), without dead allocations (`AuthzClientCryptoProvider.java:114-115` MUST be removed).
  - *Given* JCA `SHA256withECDSA` (`secp256r1`), `SHA384withECDSA` (`secp384r1`), and `SHA512withECDSA` (`secp521r1`) signatures, *When* converted to `R||S` and back to DER, *Then* `Signature.verify(derBytes)` returns `true` and `rsConcat` equals `rsConcat2`.
- **FR-4 (Strict DER Decoding)**: `ASN1Decoder` (`ASN1Decoder.java:49-165`) MUST require exact DER tags (`0x30` for `SEQUENCE`, `0x02` for `INTEGER`), reject indefinite length (`0x80`) with `IOException`, and reject sequences with unconsumed or overflowed bytes.
  - *Given* a DER input with length byte `0x80` or wrong tag, *When* `ASN1Decoder.readSequence()` or `readInteger()` is called, *Then* `IOException` is thrown.

## Non-Functional Requirements
- **Performance**: ECDSA DER ↔ `R||S` round-trip (`ES256`/`ES384`/`ES512`) MUST complete in p99 < 1 ms per operation with zero discarded `ASN1Encoder` allocations.
- **Compatibility**: `authz/client` MUST compile targeting Java 8 (`<maven.compiler.release>8</maven.compiler.release>` in `authz/client/pom.xml:24`).
- **Accessibility / i18n / Cost**: `N/A: Headless Java cryptographic SPI and client library with no UI, localization surface, or cloud infrastructure cost.`

## Invariants & Architecture Compliance
- `CryptoIntegration` singleton initialization remains thread-safe via double-checked locking on `lock` (`CryptoIntegration.java:29-38`).
- `authz/client` introduces zero runtime third-party dependencies (`authz/client/pom.xml:62-71` adds only `test`-scoped `junit` and `hamcrest`).

## Engineering Standards Compliance
- **00 Manifest**: Full-stack/module review; `01 Architecture`, `02 Coding Practices`, and `03 Documentation` apply.
- **01 Architecture §2**: Crypto helpers `ASN1Encoder` and `ASN1Decoder` are package-private inside `org.keycloak.authorization.client.util.crypto` (`ASN1Decoder.java:33`, `ASN1Encoder.java:30`), keeping internal utilities unexported.
- **02 Coding Practices §1.3 (LSP) & §1.4 (ISP)**: *Defect*: `AuthzClientCryptoProvider` throws `UnsupportedOperationException` on 14 of 17 `CryptoProvider` methods (`AuthzClientCryptoProvider.java:75-225`).
- **02 Coding Practices §3 (File-Size Limits)**: All new files are ≤ 250 lines (`AuthzClientCryptoProvider.java`: 226, `ASN1Decoder.java`: 203, `ASN1Encoder.java`: 101, `ECDSAAlgorithmTest.java`: 74; `authz/client/pom.xml`: 93 ≤ 100). Pre-existing modified files `AuthzClient.java` (280 lines) and `FIPS1402Provider.java` (391 lines) exceed 250 lines without a top-of-file justification comment.
- **03 Documentation §5**: Remove placeholder `@author`-only Javadocs or document why `AuthzClientCryptoProvider` leaves 14 SPI methods unsupported.

## Standards & Compliance
- **Security (FIPS 140-2)**: `FIPS1402Provider` (`order = 200`, `FIPS1402Provider.java:114`) takes precedence over `AuthzClientCryptoProvider` (`order = 100`). Equal-order tie detection (FR-1) is required to prevent accidental non-FIPS fallback if `DefaultCryptoProvider` (`order = 200`) is co-loaded.

## Test Plan
- **Unit (`ECDSAAlgorithmTest.java`)**: Parameterize key generation with `ECGenParameterSpec("secp256r1")` for `ES256`, `secp384r1` for `ES384`, and `secp521r1` for `ES512`; assert `signature.verify(asn1Des)` is `true` and `Assert.assertArrayEquals(rsConcat, rsConcat2)`.
- **Unit (Malformed DER & Provider Ordering)**: Add tests in `ECDSAAlgorithmTest` verifying `IOException` on `0x80` indefinite length / invalid tags, and verifying `CryptoIntegration.init` selects `AuthzClientCryptoProvider` (`order = 100`) when standalone and `order = 200` when paired with a higher-order provider.

## Traceability
| Requirement | Verification Test |
| --- | --- |
| FR-1, FR-2 | `ECDSAAlgorithmTest#testCryptoIntegrationProviderOrder` (to add) |
| FR-3 | `ECDSAAlgorithmTest#testES256`, `#testES384`, `#testES512` (`ECDSAAlgorithmTest.java:59-72`, updated with curve-matched keys + `Signature.verify`) |
| FR-4 | `ECDSAAlgorithmTest#testInvalidDerInputs` (to add) |

## Observability & Operability
- `CryptoIntegration.detectProvider` logs the selected provider and any lower-order ignored providers via `logger.debugf` (`CryptoIntegration.java:63-70`). Fix the trailing `", "` in `CryptoIntegration.java:67`.

## Rollout, Flagging & Rollback
- Ships in `keycloak-common`, `keycloak-crypto-*`, and `keycloak-authz-client-tests`. Rollback is a clean `git revert af20d6683a1c2ec9db05012ae26ecbb034dcbdc7`.

## Dependencies & Supply Chain
- Adds `junit:junit` and `org.hamcrest:hamcrest` with `<scope>test</scope>` managed by parent POM (`authz/client/pom.xml:62-71`). Zero new runtime dependencies.

## Unverified Claims
- **External `org.keycloak:keycloak-authz-client` packaging (`authz/client/pom.xml:18-19`, `docs/documentation/release_notes/topics/26_0_0.adoc:15`)**: The POM states this module (`keycloak-authz-client-tests`) is only for the internal testsuite and 3rd parties use `org.keycloak:keycloak-authz-client` (which is not built in this repository). *Verification before merge*: Verify in the external client-libraries build that `AuthzClientCryptoProvider` and `META-INF/services/org.keycloak.common.crypto.CryptoProvider` are included in the published `keycloak-authz-client` jar.
- **Unused `CryptoProvider` methods in `authz-client` (`AuthzClientCryptoProvider.java:54,75-225`)**: Assumes `authz-client` code paths never invoke the 14 `UnsupportedOperationException` methods. *Verification before merge*: Run an integration test of `AuthzClient` with `JWTClientCredentialsProvider` (`RS256` and `ES256`/`ES384`/`ES512`) using only `AuthzClientCryptoProvider`.

# Executive Summary
This change adds `CryptoProvider.order()` (`CryptoProvider.java:44`, `CryptoIntegration.java:57`) and a JCA-based `AuthzClientCryptoProvider` (`order = 100`) with custom ASN.1 DER encoding/decoding (`ASN1Encoder.java`, `ASN1Decoder.java`) so `AuthzClient` can initialize `CryptoIntegration` (`AuthzClient.java:95`) without BouncyCastle. **It must not ship as is.** Before merging: (1) fix `ECDSAAlgorithmTest.java:42-56` to generate curve-matched keys (`secp256r1`, `secp384r1`, `secp521r1`) so >127-byte DER sequences are actually tested and verified via `Signature.verify`; (2) remove dead `ASN1Encoder` calls at `AuthzClientCryptoProvider.java:114-115`; (3) reject indefinite lengths (`0x80`) and invalid tags in `ASN1Decoder.java:50-71,133-135` with `IOException`; and (4) fail fast in `CryptoIntegration.java:56-71` if multiple providers share the highest `order()`.


## Council Lead's Rationale
(The Lead recorded no separate rationale; see the draft.)

## Chief Engineer's Open Objections
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 6

1. **The draft says the diff adds a `Configuration` init call. It does not.** The draft's "In Scope (implied by diff)" section and FR-2 both say `Configuration.getClientCredentialsProvider()` calls `CryptoIntegration.init` at `Configuration.java:78`. The diff never touches `Configuration.java`.
   - What the file actually has at lines 77-81 is a lazy `ClientCredentialsProviderUtils.bootstrapClientAuthenticator(this)` and nothing else.
   - The call is also not needed on the `AuthzClient` path. The constructor is private (`AuthzClient.java:236`). Both `create()` (`AuthzClient.java:60`) and `create(InputStream)` (`AuthzClient.java:72`) hand off to `create(Configuration)`. That method calls `init` at `AuthzClient.java:95`, before the constructor calls `getClientCredentialsProvider()` at `AuthzClient.java:250`.
   - **Fix:** take the `Configuration.java:78` part out of FR-2 and "In Scope". If the Lead wants a caller who uses `Configuration` without `AuthzClient` to be covered, list it as new scope, not as something the diff shows.

2. **Adding `order()` without a default breaks any third-party `CryptoProvider`.** `int order();` is a new abstract method on a public interface that `ServiceLoader` loads (`CryptoProvider.java:44`).
   - Every implementation in this repo was updated. I found five `CryptoProvider` implementations. `Fips1402StrictCryptoProvider` gets the method from `FIPS1402Provider` (`Fips1402StrictCryptoProvider.java:12`).
   - An implementation compiled outside this repo against the old interface will throw `AbstractMethodError` inside the sort comparator (`CryptoIntegration.java:57`). That happens even when it is the only provider on the classpath. Before this change, a single provider always loaded.
   - This is an unversioned contract change, which the Clean Blast Radius standard forbids. The draft does not mention it.
   - **Fix:** make it `default int order() { return 0; }`, or another value the Architect rules on. Add a test where a provider that does not override `order()` still gets picked when it is alone.
   - **QUESTION FOR ARCHITECT:** Is `org.keycloak.common.crypto.CryptoProvider` a public SPI with a compatibility promise to third-party implementers? Which default `order()` should a provider that does not override it get, given that `AuthzClientCryptoProvider` is 100 and the full providers are 200?

3. **Two providers with the same order are now picked silently.** I agree with the draft's risk here, and I am promoting it to a blocking requirement.
   - Before, more than one provider on the classpath threw `IllegalStateException`. This repo has nothing named "Multiple crypto providers" outside the line the diff removes, so no test pinned that behaviour.
   - Now `DefaultCryptoProvider`, `WildFlyElytronProvider` and `FIPS1402Provider` all return 200 (`DefaultCryptoProvider.java:83`, `WildFlyElytronProvider.java:76`, `FIPS1402Provider.java:114`). `Comparator.sorted` is stable, so `ServiceLoader`/classpath order decides the winner. The only trace is a debug log (`CryptoIntegration.java:63-70`).
   - So if the FIPS and non-FIPS providers end up on the same classpath, the non-FIPS one can win silently.
   - **Fix:** keep FR-1's tie check, but write it as MUST, not SHOULD. Add a unit test in `common` with two stub providers of equal order. Expect the exception.

4. **The new test does not show that the conversion produces a valid signature, and it never tests long-form DER lengths.** `ECDSAAlgorithmTest.java:42` makes one default `"EC"` key pair and uses it for ES256, ES384 and ES512. The only assertion is a self-round-trip, `assertArrayEquals(rsConcat, rsConcat2)` at line 56.
   - Nothing calls `Signature.verify`, so an encoder bug that is symmetric would still pass.
   - I expect the default key size to be 256 bits, which would give DER sequences of about 70-72 bytes. If so, the long-form length branches (`ASN1Encoder.java:67-77`, `ASN1Decoder.java:137-164`) never run. A P-521 signature (about 136-139 bytes) is what reaches them. I did not run the test, so this is from reading the code.
   - **Fix:** keep FR-3 and the test plan as the draft wrote them: keys on the matching curve (secp256r1, secp384r1, secp521r1), `verify(asn1Des)` must return true, and `verify` must also pass on the original JCA DER after the round trip.

5. **The performance requirement cannot be tested as written.** "p99 < 1 ms per operation with zero discarded `ASN1Encoder` allocations" names no harness, no machine and no measurement method. The diff makes no performance claim, so this is also scope the draft invented.
   - **Fix:** drop it, or name the measurement (for example a JMH benchmark, which would be a new dependency that needs approval). For the dead allocations at `AuthzClientCryptoProvider.java:114-115`, the right check is code review or a static-analysis finding, not an allocation NFR.

6. **Nothing in this repo shows the change reaches the jar outside users get.** The module's own description says it is "NOT supposed to be used by the 3rd party applications… please use `org.keycloak:keycloak-authz-client`" (`authz/client/pom.xml:18-19`). In this checkout, the only references I found to the module are as `keycloak-authz-client-tests`: root `pom.xml:1055`, `testsuite/utils/pom.xml:182`, `testsuite/integration-arquillian/tests/pom.xml:1682` and `distribution/api-docs-dist/pom.xml:48`.
   - So the user journey the draft describes, a standalone consumer of the published jar, cannot be verified from this repo.
   - **Fix:** the PRD must say the verified benefit only covers this module's consumers (testsuite and api-docs). Or the Architect must name where the published artifact is built. A pre-merge note to "verify in external build" does not close this.

**Draft facts I confirmed:**
- **Callers:** `KeystoreUtil.java:92` calls `getKeyStore` and `ECDSAAlgorithm.java:46,50` calls the ECDSA conversion.
- **ES256/384/512 signing path:** `ECDSASignatureSignerContext` calls `asn1derToConcatenatedRS`. RSA signing uses JCA directly (`AsymmetricSignatureSignerContext.java:48`), so it never reaches the provider methods that throw `UnsupportedOperationException`.
- **`getSignature`:** it throws, but `authz/client` only parses tokens with `JWSInput` (`TokenCallable.java:69,95`) and never verifies them. I found no call path to `AsymmetricSignatureVerifierContext.java:63` from this module.
- **BCFKS:** `getKeyStore` with BCFKS throws a checked `KeyStoreException`, and `getSupportedKeyStoreTypes` (`CryptoProvider.java:104-113`) catches it.
- **Line counts:** the three new source files are 203, 101 and 226 lines, all at or under 250.
- **Count to fix in the draft:** it says "14 of 17". The interface actually declares 20 abstract methods. `AuthzClientCryptoProvider` throws on 16 of them, plus `getPublicFromPrivate`.

**Notes (not objections):**
- FR-4, strict DER decoding, goes beyond the diff. It is still worth a follow-up:
  - If an inner INTEGER has length `0x80`, `readInteger` throws an unchecked `NegativeArraySizeException` (`ASN1Decoder.java:68-69`).
  - `integerToBytes` silently cuts off an oversized integer (`AuthzClientCryptoProvider.java:153-156`).
  - Today the only input comes from local JCA `sign()`, so this is low risk.
- The ignored-providers log line leaves a trailing `", "` (`CryptoIntegration.java:67`) and passes a pre-built string to `debugf`.
- `AuthzClient.java` and `FIPS1402Provider.java` were already over 250 lines before this change. That does not block this PR.

**Not checked:**
- **Build and tests:** I ran no Maven build, compile or tests, because the worktree is read-only in this phase. So I have not seen `ECDSAAlgorithmTest` pass, I have not confirmed the default EC key size, and I have not tried a P-521 round trip.
- **Not inspected:** the external `keycloak-authz-client` build; the testsuite classpaths for which provider actually wins; `JWTClientCredentialsProvider` key loading beyond `KeystoreUtil`; the Elytron and FIPS provider internals beyond the `order()` addition; licence and vulnerability status of junit/hamcrest (both are test scope, with versions managed by the parent POM, which I did not open).

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): Is org.keycloak.common.crypto.CryptoProvider a public SPI with a compatibility promise to third-party implementers? Which default order() should a provider that does not override it get, given that AuthzClientCryptoProvider is 100 and the full providers are 200?
  RULING: Yes — org.keycloak.common.crypto.CryptoProvider is a binary-compatible public SPI (public interface loaded by ServiceLoader in CryptoIntegration.detectProvider); order() MUST be a Java 8 default method default int order() { return 200; }, and detectProvider MUST throw IllegalStateException when the two highest order() values are equal. Check: a stub that implements CryptoProvider and does not declare order() compiles at --release 8 and stub.order() returns 200; two providers at 200 throw; any provider at 200 is selected over AuthzClientCryptoProvider at 100. — A default method keeps already-compiled implementers substitutable (SemVer; 02 Coding Practices §1.2 Open/Closed and §1.3 Liskov). Default 200 with a hard equal-order failure keeps an unclassified provider in the full-provider tier and keeps the order-100 client provider subordinate, so selection stays fail-closed and deterministic.

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.