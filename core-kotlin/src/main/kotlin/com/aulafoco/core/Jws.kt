// JWS compacto con perfil cerrado (equivale a core/src/jws.ts):
//   cabecera = exactamente {"alg":"ES256","kid":<huella RFC 7638>,"typ":<tipo de mensaje>} canónica
//   firma    = ECDSA P-256 / SHA-256 en formato r||s de 64 bytes (IEEE P1363)
// Las claves de verificación salen SOLO del estado local del dispositivo, nunca del token.

package com.aulafoco.core

import java.security.PublicKey
import java.security.Signature

class ParsedJws(
    val typ: MessageType,
    val kid: String,
    val payload: Json.Obj,
    val signingInput: ByteArray,
    val signature: ByteArray,
)

sealed interface JwsParseResult {
    data class Ok(val value: ParsedJws) : JwsParseResult

    data class Err(val error: IngestError, val detail: String) : JwsParseResult
}

object Jws {
    private val KID_RE = Regex("[A-Za-z0-9_-]{43}")
    private val TOKEN_CHARS = Regex("[A-Za-z0-9_.-]*")

    fun parse(token: Any?, maxLength: Long): JwsParseResult {
        if (token !is String) return JwsParseResult.Err(IngestError.MALFORMED, "el token no es texto")
        // Primero el alfabeto: así el largo se mide en caracteres ASCII (= bytes) en todas las plataformas.
        if (!TOKEN_CHARS.matches(token)) return JwsParseResult.Err(IngestError.MALFORMED, "caracteres fuera de base64url y \".\"")
        if (token.length > maxLength) return JwsParseResult.Err(IngestError.TOO_LARGE, "más de $maxLength caracteres")
        val parts = token.split('.')
        if (parts.size != 3) return JwsParseResult.Err(IngestError.MALFORMED, "se esperaban 3 partes")
        val (h, p, s) = parts

        val headerBytes = Base64Url.decode(h)
        val payloadBytes = Base64Url.decode(p)
        val signature = Base64Url.decode(s)
        if (headerBytes == null || payloadBytes == null || signature == null) {
            return JwsParseResult.Err(IngestError.MALFORMED, "base64url inválido")
        }

        val header = CanonicalJson.parse(headerBytes) ?: return JwsParseResult.Err(IngestError.NON_CANONICAL, "cabecera no canónica")
        if (header !is Json.Obj) return JwsParseResult.Err(IngestError.MALFORMED, "cabecera no es un objeto")
        if (header.fields["alg"] != Json.Str("ES256")) return JwsParseResult.Err(IngestError.UNSUPPORTED_ALG, "alg no soportado")
        val headerKeys = header.fields.keys.sorted()
        if (headerKeys != listOf("alg", "kid", "typ")) {
            return JwsParseResult.Err(IngestError.MALFORMED, "cabecera con claves no permitidas: ${headerKeys.joinToString(",")}")
        }
        val typ = (header.fields["typ"] as? Json.Str)?.let { MessageType.fromWire(it.value) }
            ?: return JwsParseResult.Err(IngestError.UNKNOWN_TYPE, "typ desconocido")
        val kid = (header.fields["kid"] as? Json.Str)?.value
        if (kid == null || !KID_RE.matches(kid)) return JwsParseResult.Err(IngestError.MALFORMED, "kid inválido")

        val payload = CanonicalJson.parse(payloadBytes) ?: return JwsParseResult.Err(IngestError.NON_CANONICAL, "carga útil no canónica")
        if (payload !is Json.Obj) return JwsParseResult.Err(IngestError.MALFORMED, "carga útil no es un objeto")

        if (signature.size != 64) return JwsParseResult.Err(IngestError.MALFORMED, "la firma debe tener 64 bytes (r||s)")

        return JwsParseResult.Ok(ParsedJws(typ, kid, payload, "$h.$p".toByteArray(Charsets.US_ASCII), signature))
    }

    /**
     * Verifica la firma r||s de 64 bytes. Se convierte a DER y se usa SHA256withECDSA, que existe en la
     * JVM y en Android (SHA256withECDSAinP1363Format solo existe en la JVM de escritorio).
     */
    fun verifySignature(parsed: ParsedJws, key: PublicKey): Boolean = verifyP1363(parsed.signingInput, parsed.signature, key)

    fun verifyP1363(message: ByteArray, signature: ByteArray, key: PublicKey): Boolean {
        val der = p1363ToDer(signature) ?: return false
        return try {
            Signature.getInstance("SHA256withECDSA").run {
                initVerify(key)
                update(message)
                verify(der)
            }
        } catch (_: Exception) {
            false
        }
    }

    /** r||s (32 + 32 bytes) → SEQUENCE { INTEGER r, INTEGER s } en DER. null si r o s es cero. */
    fun p1363ToDer(signature: ByteArray): ByteArray? {
        if (signature.size != 64) return null
        fun integer(raw: ByteArray): ByteArray? {
            var start = 0
            while (start < raw.size && raw[start] == 0.toByte()) start++
            if (start == raw.size) return null
            val body = raw.copyOfRange(start, raw.size)
            val padded = if (body[0].toInt() and 0x80 != 0) byteArrayOf(0) + body else body
            return byteArrayOf(0x02, padded.size.toByte()) + padded
        }
        val r = integer(signature.copyOfRange(0, 32)) ?: return null
        val s = integer(signature.copyOfRange(32, 64)) ?: return null
        val content = r + s
        return byteArrayOf(0x30, content.size.toByte()) + content
    }

    /** SEQUENCE { INTEGER r, INTEGER s } en DER → r||s de 64 bytes (para firmas hechas en el dispositivo). */
    fun derToP1363(der: ByteArray): ByteArray? {
        if (der.size < 8 || der[0] != 0x30.toByte()) return null
        val seqLen = der[1].toInt() and 0xFF
        if (seqLen != der.size - 2) return null
        var pos = 2
        val out = ByteArray(64)
        for (part in 0..1) {
            if (pos + 2 > der.size || der[pos] != 0x02.toByte()) return null
            val len = der[pos + 1].toInt() and 0xFF
            if (len == 0 || pos + 2 + len > der.size) return null
            pos += 2
            var value = der.copyOfRange(pos, pos + len)
            // En DER estricto el 0x00 inicial solo se usa cuando el bit alto del siguiente byte es 1.
            if (value[0].toInt() and 0x80 != 0) return null
            if (value.size > 1 && value[0] == 0.toByte() && (value[1].toInt() and 0x80) == 0) return null
            if (value.size == 33 && value[0] == 0.toByte()) value = value.copyOfRange(1, value.size)
            if (value.size > 32) return null
            if (value.all { it == 0.toByte() }) return null
            value.copyInto(out, part * 32 + (32 - value.size))
            pos += len
        }
        return if (pos == der.size) out else null
    }
}
