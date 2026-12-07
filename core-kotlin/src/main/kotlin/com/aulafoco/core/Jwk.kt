// Claves públicas EC P-256 (equivale a core/src/jwk.ts).

package com.aulafoco.core

import java.math.BigInteger
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.PublicKey
import java.security.spec.ECFieldFp
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.security.spec.EllipticCurve

object Jwk {
    private val P = BigInteger("ffffffff00000001000000000000000000000000ffffffffffffffffffffffff", 16)
    private val B = BigInteger("5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b", 16)
    private val THREE = BigInteger.valueOf(3)

    // Parámetros de P-256 (SEC 2, secp256r1) como constantes: AlgorithmParameters("EC") no está
    // garantizado en todas las versiones de Android.
    private val params: ECParameterSpec by lazy {
        val a = P.subtract(THREE)
        val gx = BigInteger("6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296", 16)
        val gy = BigInteger("4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5", 16)
        val n = BigInteger("ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551", 16)
        ECParameterSpec(EllipticCurve(ECFieldFp(P), a, B), ECPoint(gx, gy), n, 1)
    }

    /**
     * Valida una clave pública EC P-256 en formato JWK. Solo admite exactamente kty, crv, x, y:
     * rechaza claves privadas ("d") y parámetros extra. Verifica que el punto esté en la curva
     * (la JVM no garantiza hacerlo al importar la clave).
     */
    fun parse(value: Json?): EcPublicJwk? {
        if (value !is Json.Obj) return null
        val f = value.fields
        if (f.keys.sorted() != listOf("crv", "kty", "x", "y")) return null
        if (f["kty"] != Json.Str("EC") || f["crv"] != Json.Str("P-256")) return null
        val x = (f["x"] as? Json.Str)?.value ?: return null
        val y = (f["y"] as? Json.Str)?.value ?: return null
        val jwk = EcPublicJwk(x, y)
        return if (isValidPoint(jwk)) jwk else null
    }

    fun toJson(jwk: EcPublicJwk): Json =
        Json.Obj(mapOf("crv" to Json.Str("P-256"), "kty" to Json.Str("EC"), "x" to Json.Str(jwk.x), "y" to Json.Str(jwk.y)))

    /** Coordenadas de 32 bytes, menores que p, y el punto cumple y² = x³ − 3x + b (mod p). */
    fun isValidPoint(jwk: EcPublicJwk): Boolean {
        val xb = Base64Url.decode(jwk.x) ?: return false
        val yb = Base64Url.decode(jwk.y) ?: return false
        if (xb.size != 32 || yb.size != 32) return false
        val x = BigInteger(1, xb)
        val y = BigInteger(1, yb)
        if (x >= P || y >= P) return false
        val left = y.multiply(y).mod(P)
        val right = x.pow(3).subtract(x.multiply(THREE)).add(B).mod(P)
        return left == right && publicKey(jwk) != null
    }

    /** Clave de la JVM para verificar firmas. null si no se puede construir. */
    fun publicKey(jwk: EcPublicJwk): PublicKey? = try {
        val x = BigInteger(1, Base64Url.decode(jwk.x) ?: return null)
        val y = BigInteger(1, Base64Url.decode(jwk.y) ?: return null)
        KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(ECPoint(x, y), params))
    } catch (_: Exception) {
        null
    }

    /** Huella RFC 7638 (SHA-256, base64url). Se usa como `kid` en la cabecera JWS. */
    fun thumbprint(jwk: EcPublicJwk): String {
        val json = "{\"crv\":\"P-256\",\"kty\":\"EC\",\"x\":\"${jwk.x}\",\"y\":\"${jwk.y}\"}"
        return Base64Url.encode(MessageDigest.getInstance("SHA-256").digest(json.toByteArray(Charsets.UTF_8)))
    }
}
