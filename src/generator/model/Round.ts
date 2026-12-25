// Round solids and boxes, TileKit's `Model+Sculptures` helpers: a ring of
// points, a closed solid swept through rings, a tube, a ball, a torus and a
// box standing on a point, what the sculptures, vaults and finials are made of.

import { type P2, type V3, add2, add3, cross3, mean3, mul2, mul3, normalize3, sub2, sub3, div3, len3 } from "../Vec.ts";
import { ccw } from "../Plan.ts";
import type { Model } from "./Model.ts";
import { prism } from "./Walls.ts";

/** A box standing on `c`, `lu` along `u` by `lv` along `v`. */
export function box(m: Model, c: P2, u: P2, v: P2, lu: number, lv: number, z0: number, z1: number, colour: string): void {
  const a = mul2(u, lu / 2);
  const b = mul2(v, lv / 2);
  prism(m, ccw([sub2(sub2(c, a), b), sub2(add2(c, a), b), add2(add2(c, a), b), add2(sub2(c, a), b)]), z0, z1, colour);
}

/** A ring of `n` points about `c`, `ru` along `a` and `rv` along `b`. */
export function ring(c: V3, a: V3, b: V3, ru: number, rv: number, n: number): V3[] {
  const out: V3[] = [];
  for (let k = 0; k < n; k++) {
    const t = (2 * Math.PI * k) / n;
    out.push(add3(add3(c, mul3(a, ru * Math.cos(t))), mul3(b, rv * Math.sin(t))));
  }
  return out;
}

/** A closed solid swept through rings of one count: the sides between
 * neighbouring rings and, unless the sweep closes on itself, a fan cap at
 * each end. A ring of radius 0 is a tip. */
export function sweep(m: Model, rings: readonly V3[][], colour: string, closed = false): void {
  const n = rings[0]?.length ?? 0;
  if (rings.length < 2 || n < 3) return;
  m.begin();
  if (!closed) {
    const r0 = rings[0]!;
    const rl = rings[rings.length - 1]!;
    const c0 = mean3(r0);
    const c1 = mean3(rl);
    const axis0 = sub3(c0, mean3(rings[1]!));
    const axis1 = sub3(c1, mean3(rings[rings.length - 2]!));
    for (let k = 0; k < n; k++) m.tri(c0, r0[k]!, r0[(k + 1) % n]!, axis0, colour);
    for (let k = 0; k < n; k++) m.tri(c1, rl[k]!, rl[(k + 1) % n]!, axis1, colour);
  }
  const last = closed ? rings.length : rings.length - 1;
  for (let i = 0; i < last; i++) {
    const a = rings[i]!;
    const b = rings[(i + 1) % rings.length]!;
    const mid = div3(add3(mean3(a), mean3(b)), 2);
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n;
      const out = sub3(div3(add3(add3(add3(a[k]!, a[k1]!), b[k]!), b[k1]!), 4), mid);
      m.tri(a[k]!, a[k1]!, b[k1]!, out, colour);
      m.tri(a[k]!, b[k1]!, b[k]!, out, colour);
    }
  }
}

/** A straight round tube from `p` to `q`, `r0` thick at `p`, `r1` at `q`. */
export function tube(m: Model, p: V3, q: V3, r0: number, r1: number, colour: string, segments?: number): void {
  const n = segments ?? m.roundSegments;
  const d = sub3(q, p);
  const len = len3(d);
  if (!(len > 1e-6)) return;
  const t = div3(d, len);
  const helper: V3 = Math.abs(t.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
  const a = normalize3(cross3(t, helper));
  const b = cross3(t, a);
  sweep(m, [ring(p, a, b, r0, r0, n), ring(q, a, b, r1, r1, n)], colour);
}

/** A ball. */
export function ball(m: Model, c: V3, r: number, colour: string, segments?: number): void {
  const n = segments ?? m.roundSegments;
  const k = Math.max(3, Math.trunc(n / 2));
  const rings: V3[][] = [];
  for (let j = 0; j <= k; j++) {
    const phi = (Math.PI * j) / k;
    rings.push(ring(add3(c, { x: 0, y: 0, z: r * Math.cos(phi) }), { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, r * Math.sin(phi), r * Math.sin(phi), n));
  }
  sweep(m, rings, colour);
}

/** A ring solid: a circle of radius `big` in the plane of `a` and `b` about `c`, `small` thick. */
export function torus(m: Model, c: V3, a: V3, b: V3, big: number, small: number, colour: string, n = 16, section = 8): void {
  const w = normalize3(cross3(a, b));
  const rings: V3[][] = [];
  for (let k = 0; k < n; k++) {
    const t = (2 * Math.PI * k) / n;
    const e = add3(mul3(a, Math.cos(t)), mul3(b, Math.sin(t)));
    rings.push(ring(add3(c, mul3(e, big)), e, w, small, small, section));
  }
  sweep(m, rings, colour, true);
}
