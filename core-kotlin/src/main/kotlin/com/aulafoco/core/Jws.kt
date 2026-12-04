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

    fun verifySignature(parsed: ParsedJws, key: PublicKey): Boolean = try {
        Signature.getInstance("SHA256withECDSAinP1363Format").run {
            initVerify(key)
            update(parsed.signingInput)
            verify(parsed.signature)
        }
    } catch (_: Exception) {
        false
    }
}
