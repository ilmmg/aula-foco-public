// Piezas propias que reemplazan APIs que no existen en Android (java.util.Base64 antes de API 26,
// SHA256withECDSAinP1363Format): se comparan contra la JVM, que sí las tiene.

package com.aulafoco.core

import java.security.KeyPairGenerator
import java.security.SecureRandom
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class PortabilityTest {
    private val random = SecureRandom()

    @Test
    fun base64urlIgualQueLaJvm() {
        val jvm = Base64.getUrlEncoder().withoutPadding()
        for (size in 0..70) {
            repeat(20) {
                val bytes = ByteArray(size).also { random.nextBytes(it) }
                val text = jvm.encodeToString(bytes)
                assertEquals(text, Base64Url.encode(bytes))
                assertContentEquals(bytes, Base64Url.decode(text))
            }
        }
    }

    @Test
    fun base64urlRechazaFormasNoCanonicas() {
        assertNull(Base64Url.decode("AB"), "bits de relleno distintos de cero")
        assertNull(Base64Url.decode("AAB"), "bits de relleno distintos de cero")
        assertNull(Base64Url.decode("A"), "largo imposible")
        assertNull(Base64Url.decode("AA=="), "relleno")
        assertNull(Base64Url.decode("AA+/"), "alfabeto estándar, no url")
        assertNull(Base64Url.decode("Añ"), "fuera de ASCII")
        assertContentEquals(byteArrayOf(0), Base64Url.decode("AA"))
    }

    @Test
    fun firmasP1363ConSha256withEcdsa() {
        val gen = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }
        repeat(50) {
            val pair = gen.generateKeyPair()
            val pub = pair.public as ECPublicKey
            fun coord(v: java.math.BigInteger): String {
                val raw = v.toByteArray().let { if (it.size > 32) it.copyOfRange(it.size - 32, it.size) else it }
                return Base64Url.encode(ByteArray(32 - raw.size) + raw)
            }
            val jwk = EcPublicJwk(coord(pub.w.affineX), coord(pub.w.affineY))
            assertTrue(Jwk.isValidPoint(jwk))
            val key = assertNotNull(Jwk.publicKey(jwk))

            val message = ByteArray(100).also { random.nextBytes(it) }
            val der = Signature.getInstance("SHA256withECDSA").run {
                initSign(pair.private)
                update(message)
                sign()
            }
            val p1363 = assertNotNull(Jws.derToP1363(der))
            assertEquals(64, p1363.size)
            assertContentEquals(der, Jws.p1363ToDer(p1363), "ida y vuelta DER ↔ r||s")
            assertTrue(Jws.verifyP1363(message, p1363, key))
            message[0] = (message[0] + 1).toByte()
            assertFalse(Jws.verifyP1363(message, p1363, key))
        }
        assertNull(Jws.p1363ToDer(ByteArray(64)), "r = s = 0")
        assertNull(Jws.derToP1363(byteArrayOf(0x30, 0x06, 0x02, 0x01, 0x00, 0x02, 0x01, 0x01)), "r = 0")
        assertNull(Jws.derToP1363(byteArrayOf(0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01, 0x00)), "bytes sobrantes")
        assertNull(Jws.derToP1363(byteArrayOf(0x30, 0x07, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01)), "largo inconsistente")
        assertNull(Jws.derToP1363(byteArrayOf(0x30, 0x06, 0x02, 0x01, 0x80.toByte(), 0x02, 0x01, 0x01)), "entero negativo")
        assertNull(Jws.derToP1363(byteArrayOf(0x30, 0x07, 0x02, 0x02, 0x00, 0x01, 0x02, 0x01, 0x01)), "relleno 0x00 innecesario")
        assertNull(Jws.derToP1363(byteArrayOf(0x30, 0x05, 0x02, 0x00, 0x02, 0x01, 0x01)), "entero vacío")
    }
}
