// Base64url estricto (RFC 4648 §5, sin relleno), equivale a core/src/base64url.ts. Rechaza cualquier
// codificación no canónica para que dos implementaciones nunca interpreten distinto los mismos bytes.
//
// Implementación propia: java.util.Base64 no existe en Android antes de API 26 y android.util.Base64
// no existe en la JVM; el núcleo tiene que correr igual en las dos.

package com.aulafoco.core

object Base64Url {
    private const val ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

    private val DECODE = IntArray(128) { -1 }.also { table -> ALPHABET.forEachIndexed { i, c -> table[c.code] = i } }

    fun encode(bytes: ByteArray): String {
        val out = StringBuilder((bytes.size * 4 + 2) / 3)
        var i = 0
        while (i + 3 <= bytes.size) {
            val n = (bytes[i].toInt() and 0xFF shl 16) or (bytes[i + 1].toInt() and 0xFF shl 8) or (bytes[i + 2].toInt() and 0xFF)
            out.append(ALPHABET[n ushr 18]).append(ALPHABET[n ushr 12 and 63]).append(ALPHABET[n ushr 6 and 63]).append(ALPHABET[n and 63])
            i += 3
        }
        when (bytes.size - i) {
            1 -> {
                val n = bytes[i].toInt() and 0xFF shl 16
                out.append(ALPHABET[n ushr 18]).append(ALPHABET[n ushr 12 and 63])
            }
            2 -> {
                val n = (bytes[i].toInt() and 0xFF shl 16) or (bytes[i + 1].toInt() and 0xFF shl 8)
                out.append(ALPHABET[n ushr 18]).append(ALPHABET[n ushr 12 and 63]).append(ALPHABET[n ushr 6 and 63])
            }
        }
        return out.toString()
    }

    fun decode(text: String): ByteArray? {
        if (text.length % 4 == 1) return null
        val values = IntArray(text.length)
        for ((i, c) in text.withIndex()) {
            val v = if (c.code < 128) DECODE[c.code] else -1
            if (v < 0) return null
            values[i] = v
        }
        val out = ByteArray(text.length * 3 / 4)
        var o = 0
        var i = 0
        while (i + 4 <= values.size) {
            val n = (values[i] shl 18) or (values[i + 1] shl 12) or (values[i + 2] shl 6) or values[i + 3]
            out[o++] = (n ushr 16).toByte()
            out[o++] = (n ushr 8).toByte()
            out[o++] = n.toByte()
            i += 4
        }
        when (values.size - i) {
            2 -> {
                // Los 4 bits sobrantes deben ser cero (si no, "AB" y "AA" serían el mismo byte).
                if (values[i + 1] and 0x0F != 0) return null
                out[o] = ((values[i] shl 2) or (values[i + 1] ushr 4)).toByte()
            }
            3 -> {
                if (values[i + 2] and 0x03 != 0) return null
                val n = (values[i] shl 12) or (values[i + 1] shl 6) or values[i + 2]
                out[o++] = (n ushr 10).toByte()
                out[o] = (n ushr 2).toByte()
            }
        }
        return out
    }
}
