// Base64url estricto (RFC 4648 §5, sin relleno), equivale a core/src/base64url.ts. Rechaza cualquier
// codificación no canónica para que dos implementaciones nunca interpreten distinto los mismos bytes.

package com.aulafoco.core

import java.util.Base64

object Base64Url {
    private val ALPHABET = Regex("[A-Za-z0-9_-]*")
    private val encoder = Base64.getUrlEncoder().withoutPadding()
    private val decoder = Base64.getUrlDecoder()

    fun encode(bytes: ByteArray): String = encoder.encodeToString(bytes)

    fun decode(text: String): ByteArray? {
        if (!ALPHABET.matches(text) || text.length % 4 == 1) return null
        val bytes = try {
            decoder.decode(text)
        } catch (_: IllegalArgumentException) {
            return null
        }
        // Rechaza bits de relleno distintos de cero (p. ej. "AB" vs "AA" para el mismo byte).
        return if (encode(bytes) == text) bytes else null
    }
}
