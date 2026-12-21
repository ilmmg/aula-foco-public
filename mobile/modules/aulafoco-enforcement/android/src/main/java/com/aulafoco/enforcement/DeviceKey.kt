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
import java.util.UUID

/**
 * Credencial del teléfono: un par P-256 no exportable en Android Keystore (StrongBox si existe, si no
 * TEE). La clave privada nunca sale del hardware; el servidor conoce solo la pública y su huella.
 */
object DeviceKey {
    const val DEFAULT_ALIAS = "aulafoco-device-key"
    private const val KEYSTORE = "AndroidKeyStore"

    private fun keyStore(): KeyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    fun newAlias(): String = "$DEFAULT_ALIAS-${UUID.randomUUID().toString().replace("-", "").take(12)}"

    private fun generate(alias: String, strongBox: Boolean) {
        val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .apply { if (strongBox && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) setIsStrongBoxBacked(true) }
            .build()
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE).apply { initialize(spec) }.generateKeyPair()
    }

    @Synchronized
    fun ensure(alias: String = DEFAULT_ALIAS) {
        if (keyStore().containsAlias(alias)) return
        try {
            generate(alias, strongBox = true)
        } catch (_: Exception) {
            // StrongBoxUnavailableException (o un fabricante que falla distinto): se usa el TEE.
            try { keyStore().deleteEntry(alias) } catch (_: Exception) {}
            generate(alias, strongBox = false)
        }
    }

    @Synchronized
    fun delete(alias: String) {
        try {
            val ks = keyStore()
            if (ks.containsAlias(alias)) ks.deleteEntry(alias)
        } catch (_: Exception) {}
    }

    fun publicJwk(alias: String = DEFAULT_ALIAS): EcPublicJwk {
        ensure(alias)
        val pub = keyStore().getCertificate(alias).publicKey as ECPublicKey
        fun coord(v: BigInteger): String {
            val raw = v.toByteArray().let { if (it.size > 32) it.copyOfRange(it.size - 32, it.size) else it }
            return Base64Url.encode(ByteArray(32 - raw.size) + raw)
        }
        return EcPublicJwk(coord(pub.w.affineX), coord(pub.w.affineY))
    }

    fun deviceId(alias: String = DEFAULT_ALIAS): String = Jwk.thumbprint(publicJwk(alias))

    /** Firma ES256 de un texto de desafío: r||s de 64 bytes en base64url, como en los JWS del protocolo. */
    fun sign(text: String, alias: String = DEFAULT_ALIAS): String {
        ensure(alias)
        val key = keyStore().getKey(alias, null) as PrivateKey
        val der = Signature.getInstance("SHA256withECDSA").run {
            initSign(key)
            update(text.toByteArray(Charsets.UTF_8))
            sign()
        }
        val p1363 = Jws.derToP1363(der) ?: throw IllegalStateException("firma DER inválida del Keystore")
        return Base64Url.encode(p1363)
    }
}
