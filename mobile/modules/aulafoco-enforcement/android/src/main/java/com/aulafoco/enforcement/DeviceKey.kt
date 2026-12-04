package com.aulafoco.enforcement

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import com.aulafoco.core.Base64Url
import com.aulafoco.core.EcPublicJwk
import com.aulafoco.core.Jws
import com.aulafoco.core.Jwk
import java.math.BigInteger
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec

/**
 * Credencial del teléfono: un par P-256 no exportable en Android Keystore (StrongBox si existe, si no
 * TEE). La clave privada nunca sale del hardware; el servidor conoce solo la pública y su huella.
 */
object DeviceKey {
    private const val ALIAS = "aulafoco-device-key"
    private const val KEYSTORE = "AndroidKeyStore"

    private fun keyStore(): KeyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    private fun generate(strongBox: Boolean) {
        val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .apply { if (strongBox && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) setIsStrongBoxBacked(true) }
            .build()
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE).apply { initialize(spec) }.generateKeyPair()
    }

    @Synchronized
    fun ensure() {
        if (keyStore().containsAlias(ALIAS)) return
        try {
            generate(strongBox = true)
        } catch (_: Exception) {
            // StrongBoxUnavailableException (o un fabricante que falla distinto): se usa el TEE.
            keyStore().deleteEntry(ALIAS)
            generate(strongBox = false)
        }
    }

    /** Crea un par nuevo (re-enrolamiento): la clave anterior deja de existir en el teléfono. */
    @Synchronized
    fun rotate() {
        keyStore().deleteEntry(ALIAS)
        ensure()
    }

    fun publicJwk(): EcPublicJwk {
        ensure()
        val pub = keyStore().getCertificate(ALIAS).publicKey as ECPublicKey
        fun coord(v: BigInteger): String {
            val raw = v.toByteArray().let { if (it.size > 32) it.copyOfRange(it.size - 32, it.size) else it }
            return Base64Url.encode(ByteArray(32 - raw.size) + raw)
        }
        return EcPublicJwk(coord(pub.w.affineX), coord(pub.w.affineY))
    }

    fun deviceId(): String = Jwk.thumbprint(publicJwk())

    /** Firma ES256 de un texto de desafío: r||s de 64 bytes en base64url, como en los JWS del protocolo. */
    fun sign(text: String): String {
        ensure()
        val key = keyStore().getKey(ALIAS, null) as PrivateKey
        val der = Signature.getInstance("SHA256withECDSA").run {
            initSign(key)
            update(text.toByteArray(Charsets.UTF_8))
            sign()
        }
        val p1363 = Jws.derToP1363(der) ?: throw IllegalStateException("firma DER inválida del Keystore")
        return Base64Url.encode(p1363)
    }
}
