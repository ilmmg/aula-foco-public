// Operaciones sobre conjuntos de intervalos semiabiertos [inicio, fin) (equivale a core/src/intervals.ts).
// Un conjunto "normalizado" está ordenado, sin superposiciones ni intervalos vacíos.

package com.aulafoco.core

import kotlin.math.max
import kotlin.math.min

object Intervals {
    fun normalize(list: List<Interval>): List<Interval> {
        val sorted = list.filter { it.start < it.end }.sortedWith(compareBy<Interval> { it.start }.thenBy { it.end })
        val out = ArrayList<Interval>()
        for (i in sorted) {
            val last = out.lastOrNull()
            if (last != null && i.start <= last.end) out[out.size - 1] = Interval(last.start, max(last.end, i.end))
            else out.add(i)
        }
        return out
    }

    fun unionAll(sets: List<List<Interval>>): List<Interval> = normalize(sets.flatten())

    fun intersect(a: List<Interval>, b: List<Interval>): List<Interval> {
        val x = normalize(a)
        val y = normalize(b)
        val out = ArrayList<Interval>()
        var i = 0
        var j = 0
        while (i < x.size && j < y.size) {
            val s = max(x[i].start, y[j].start)
            val e = min(x[i].end, y[j].end)
            if (s < e) out.add(Interval(s, e))
            if (x[i].end < y[j].end) i++ else j++
        }
        return out
    }

    fun intersectAll(sets: List<List<Interval>>): List<Interval> {
        if (sets.isEmpty()) return emptyList()
        return sets.drop(1).fold(normalize(sets[0])) { acc, set -> intersect(acc, set) }
    }

    /** Intervalo que contiene a `t` (s <= t < e), o null. */
    fun containing(set: List<Interval>, t: Long): Interval? = set.firstOrNull { it.start <= t && t < it.end }

    fun clip(set: List<Interval>, from: Long, to: Long): List<Interval> = intersect(set, listOf(Interval(from, to)))
}
