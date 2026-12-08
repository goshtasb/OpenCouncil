# Council Tie-Break — Session 20261115184813-review-pr, Round 1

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


## Council Lead's Rationale
(The Lead recorded no separate rationale; see the draft.)

## Chief Engineer's Open Objections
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

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): Is org.keycloak.common.crypto.CryptoProvider a public SPI with out-of-tree implementers? If so, what must the default order() be relative to AuthzClientCryptoProvider's 100?
  RULING: CryptoProvider is a public ServiceLoader SPI and out-of-tree implementers are in contract; order() MUST be default int order() { return 200; }, strictly above AuthzClientCryptoProvider's 100 and equal to DefaultCryptoProvider, WildFlyElytronProvider, and FIPS1402Provider, and detectProvider MUST throw IllegalStateException when more than one provider shares that highest order. — ServiceLoader.load in CryptoIntegration and the META-INF/services file make any classpath JAR an implementer, so a new method without a default breaks those binaries (SemVer). Default 200 ranks every undeclared provider above the partial client provider and, with the tie fail-fast, stops a silent FIPS or custom-provider demotion (fail closed).
- R2 (asked by chief_engineer, round 1): Under 02 Coding Practices §1.3, is a CryptoProvider that throws UnsupportedOperationException for 16 of 20 abstract methods acceptable in a testsuite-only artifact (pom.xml:18-19)?
  RULING: A CryptoProvider that throws UnsupportedOperationException from 16 of 20 interface methods is unacceptable under 02 Coding Practices §1.3, including when pom.xml:18-19 names a tests artifact; AuthzClientCryptoProvider MUST be removed from META-INF/services and MUST stop implementing CryptoProvider until every method it exposes honors the contract. — §1.3 requires every implementation to be substitutable for CryptoProvider, and this class is reachable in production because it is under src/main/java and registered for ServiceLoader. Compliance is a review that finds zero UnsupportedOperationException bodies on CryptoProvider methods shipped in that services entry.

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.