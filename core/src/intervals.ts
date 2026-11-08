// Operaciones sobre conjuntos de intervalos semiabiertos [inicio, fin).
// Un conjunto "normalizado" está ordenado, sin superposiciones ni intervalos vacíos.

import type { Interval } from './types.ts';

export function normalize(list: readonly Interval[]): Interval[] {
  const sorted = list.filter(([s, e]) => s < e).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: [number, number][] = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last !== undefined && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

export function unionAll(sets: readonly (readonly Interval[])[]): Interval[] {
  return normalize(sets.flat());
}

export function intersect(a: readonly Interval[], b: readonly Interval[]): Interval[] {
  const x = normalize(a);
  const y = normalize(b);
  const out: Interval[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length && j < y.length) {
    const [as, ae] = x[i] as Interval;
    const [bs, be] = y[j] as Interval;
    const s = Math.max(as, bs);
    const e = Math.min(ae, be);
    if (s < e) out.push([s, e]);
    if (ae < be) i++;
    else j++;
  }
  return out;
}

export function intersectAll(sets: readonly (readonly Interval[])[]): Interval[] {
  const [first, ...rest] = sets;
  if (first === undefined) return [];
  return rest.reduce<Interval[]>((acc, set) => intersect(acc, set), normalize(first));
}

/** Intervalo que contiene a `t` (s <= t < e), o null. */
export function containing(set: readonly Interval[], t: number): Interval | null {
  for (const interval of set) {
    if (interval[0] <= t && t < interval[1]) return interval;
  }
  return null;
}

export function clip(set: readonly Interval[], from: number, to: number): Interval[] {
  return intersect(set, [[from, to]]);
}
