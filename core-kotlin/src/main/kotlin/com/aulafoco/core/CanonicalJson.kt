// JSON canónico (equivale a core/src/canonical-json.ts): subconjunto de JCS (RFC 8785) para que
// Swift, Kotlin y TypeScript lleguen exactamente a los mismos bytes:
//   - solo enteros seguros (|n| ≤ 2⁵³−1), sin decimales ni exponente;
//   - cadenas (claves y valores) solo con ASCII imprimible, sin '"' ni '\' → nunca hay escapes;
//   - claves ordenadas, sin espacios, profundidad de anidamiento ≤ MAX_DEPTH.
//
// La referencia parsea con JSON.parse y exige que volver a canonicalizar dé los mismos bytes. Acá
// el parser es propio y acepta exactamente la forma canónica: no se usa org.json ni kotlinx, que
// reordenan claves o convierten números.

package com.aulafoco.core

sealed interface Json {
    data object Null : Json

    data class Bool(val value: Boolean) : Json

    data class Num(val value: Long) : Json

    data class Str(val value: String) : Json

    data class Arr(val items: List<Json>) : Json

    /** Claves en el orden del texto (en un objeto canónico, ya ordenadas). */
    data class Obj(val fields: Map<String, Json>) : Json
}

class CanonicalJsonException(message: String) : RuntimeException(message)

object CanonicalJson {
    const val MAX_DEPTH = 8
    const val MAX_SAFE_INTEGER = 9_007_199_254_740_991L

    /** ASCII imprimible (0x20–0x7E) excepto comillas (0x22) y barra invertida (0x5C). */
    fun isSafeChar(c: Int): Boolean = c in 0x20..0x7E && c != 0x22 && c != 0x5C

    fun isSafeString(s: String): Boolean = s.all { isSafeChar(it.code) }

    fun canonicalize(value: Json): String = StringBuilder().also { write(value, 0, it) }.toString()

    private fun write(value: Json, depth: Int, out: StringBuilder) {
        when (value) {
            Json.Null -> out.append("null")
            is Json.Bool -> out.append(if (value.value) "true" else "false")
            is Json.Num -> {
                if (value.value > MAX_SAFE_INTEGER || value.value < -MAX_SAFE_INTEGER) {
                    throw CanonicalJsonException("solo se admiten enteros seguros")
                }
                out.append(value.value)
            }
            is Json.Str -> {
                if (!isSafeString(value.value)) throw CanonicalJsonException("cadena fuera del ASCII imprimible permitido")
                out.append('"').append(value.value).append('"')
            }
            is Json.Arr -> {
                if (depth >= MAX_DEPTH) throw CanonicalJsonException("anidamiento excesivo")
                out.append('[')
                value.items.forEachIndexed { i, item ->
                    if (i > 0) out.append(',')
                    write(item, depth + 1, out)
                }
                out.append(']')
            }
            is Json.Obj -> {
                if (depth >= MAX_DEPTH) throw CanonicalJsonException("anidamiento excesivo")
                out.append('{')
                value.fields.keys.sorted().forEachIndexed { i, key ->
                    if (i > 0) out.append(',')
                    write(Json.Str(key), depth + 1, out)
                    out.append(':')
                    write(value.fields.getValue(key), depth + 1, out)
                }
                out.append('}')
            }
        }
    }

    fun canonicalBytes(value: Json): ByteArray = canonicalize(value).toByteArray(Charsets.US_ASCII)

    /** Devuelve el valor solo si `bytes` es exactamente su forma canónica; si no, null. */
    fun parse(bytes: ByteArray): Json? = try {
        val parser = Parser(bytes)
        val value = parser.value(0)
        if (parser.pos == bytes.size) value else null
    } catch (_: CanonicalJsonException) {
        null
    }

    private class Parser(private val b: ByteArray) {
        var pos = 0

        private fun fail(): Nothing = throw CanonicalJsonException("no canónico")

        private fun peek(): Int = if (pos < b.size) b[pos].toInt() and 0xFF else -1

        private fun expect(c: Char) {
            if (peek() != c.code) fail()
            pos++
        }

        private fun literal(text: String) {
            for (c in text) expect(c)
        }

        fun value(depth: Int): Json = when (peek()) {
            '{'.code -> obj(depth)
            '['.code -> arr(depth)
            '"'.code -> Json.Str(str())
            't'.code -> { literal("true"); Json.Bool(true) }
            'f'.code -> { literal("false"); Json.Bool(false) }
            'n'.code -> { literal("null"); Json.Null }
            else -> num()
        }

        private fun obj(depth: Int): Json.Obj {
            if (depth >= MAX_DEPTH) fail()
            expect('{')
            val fields = LinkedHashMap<String, Json>()
            if (peek() == '}'.code) {
                pos++
                return Json.Obj(fields)
            }
            var previous: String? = null
            while (true) {
                val key = str()
                // Claves estrictamente crecientes: ordenadas y sin repetir.
                if (previous != null && key <= previous) fail()
                expect(':')
                fields[key] = value(depth + 1)
                previous = key
                when (peek()) {
                    ','.code -> pos++
                    '}'.code -> { pos++; return Json.Obj(fields) }
                    else -> fail()
                }
            }
        }

        private fun arr(depth: Int): Json.Arr {
            if (depth >= MAX_DEPTH) fail()
            expect('[')
            val items = ArrayList<Json>()
            if (peek() == ']'.code) {
                pos++
                return Json.Arr(items)
            }
            while (true) {
                items.add(value(depth + 1))
                when (peek()) {
                    ','.code -> pos++
                    ']'.code -> { pos++; return Json.Arr(items) }
                    else -> fail()
                }
            }
        }

        private fun str(): String {
            expect('"')
            val start = pos
            while (true) {
                val c = peek()
                if (c == '"'.code) break
                if (c < 0 || !isSafeChar(c)) fail()
                pos++
            }
            val s = String(b, start, pos - start, Charsets.US_ASCII)
            pos++
            return s
        }

        /** -?(0|[1-9][0-9]*), sin "-0" y dentro de ±(2⁵³−1). */
        private fun num(): Json.Num {
            val negative = peek() == '-'.code
            if (negative) pos++
            val first = peek()
            if (first !in '0'.code..'9'.code) fail()
            if (first == '0'.code) {
                pos++
                if (negative) fail()
                return Json.Num(0)
            }
            var value = 0L
            var digits = 0
            while (peek() in '0'.code..'9'.code) {
                if (++digits > 16) fail()
                value = value * 10 + (peek() - '0'.code)
                pos++
            }
            if (value > MAX_SAFE_INTEGER) fail()
            return Json.Num(if (negative) -value else value)
        }
    }
}
