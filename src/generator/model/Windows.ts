// The windows of a wall, TileKit's window layout in `Model+Walls`: one
// opening, arched or square, the rows of a wall (a row a storey, the bays
// merged until the windows stand about `windowStep` apart), and the rows laid
// along facades, a run of walls keeping one direction (its jogs skipped),
// each column cut into the wall it falls on.

import type { Windows } from "../LandmarkRecipe.ts";
import { Caricature } from "../Caricature.ts";
import { type P2, dot2, len2, sub2, div2 } from "../Vec.ts";

/** Swift's `rounded()`: to the nearest, half away from zero. */
export function roundHalfAway(x: number): number {
  return x < 0 ? -Math.round(-x) : Math.round(x);
}

/** One opening `w` wide and `h` tall standing on `z0` at `t`, in (along, up). */
export function opening(t: number, z0: number, w: number, h: number, arched: boolean): P2[] {
  const hw = w / 2;
  if (arched && h > w) {
    const zt = z0 + h - hw;
    const ring: P2[] = [{ x: t - hw, y: z0 }, { x: t + hw, y: z0 }, { x: t + hw, y: zt }];
    for (let j = 1; j < 6; j++) {
      const a = (Math.PI * j) / 6;
      ring.push({ x: t + hw * Math.cos(a), y: zt + hw * Math.sin(a) });
    }
    ring.push({ x: t - hw, y: zt });
    return ring;
  }
  return [{ x: t - hw, y: z0 }, { x: t + hw, y: z0 }, { x: t + hw, y: z0 + h }, { x: t - hw, y: z0 + h }];
}

/** The window openings of a wall `len` long from `lo` to `hi`: a row a
 * storey, spaced along the wall, never at its ends. */
export function openings(len: number, lo: number, hi: number, w: Windows): P2[][] {
  if (!(w.storeys >= 1 && hi - lo > 1 && w.spacing > 0)) return [];
  const storey = (hi - lo) / w.storeys;
  // The bays merged until the windows stand about `windowStep` apart: the
  // next whole count of bays up, unless within a tenth of a whole one.
  const bays = Math.max(1, Math.trunc(Math.ceil(Math.max(Caricature.windowStep, len / Caricature.windowsAlong) / w.spacing - 0.1)));
  const step = w.spacing * bays;
  // A wall too short for the window at its size gets a narrower one.
  const height = Math.min(w.height * Caricature.windowRise, storey * 0.7);
  const width = Math.min(w.width * Caricature.windowScale * Math.sqrt(bays), step * 0.72, Math.max(0, len - 0.6));
  const n = Math.max(Math.trunc((len - 1) / step), width >= 0.8 ? 1 : 0);
  if (!(n >= 1 && height > 0.3)) return [];
  const out: P2[][] = [];
  for (let k = 0; k < n; k++) {
    const t = len / 2 + (k - (n - 1) / 2) * step;
    for (let s = 0; s < w.storeys; s++) {
      const zc = lo + storey * (s + 0.5);
      out.push(opening(t, zc - height / 2, width, height, w.arched === true));
    }
  }
  return out;
}

/** The rows' windows of every wall of a ring, by the wall's index, laid
 * along facades: a facade OSM draws as piers and bays gets its windows,
 * where each bay alone was too short for one. */
export function facadeWindows(ring: readonly P2[], lo: number, hi: number, w: Windows): Map<number, P2[][]> {
  const n = ring.length;
  const out = new Map<number, P2[][]>();
  if (n < 3) return out;
  const edges = ring.map((a, i) => {
    const b = ring[(i + 1) % n]!;
    const len = len2(sub2(b, a));
    return { a, b, len, d: len > 1e-9 ? div2(sub2(b, a), len) : { x: 1, y: 0 } };
  });
  const cosTurn = Math.cos(Caricature.facadeTurn);
  // The runs, each the indices of its walls in order.
  const runs: number[][] = [];
  let current: number[] = [];
  let dir: P2 = { x: 0, y: 0 };
  for (let i = 0; i < n; i++) {
    const e = edges[i]!;
    if (!(e.len > 1e-6)) continue;
    if (current.length === 0) {
      current = [i];
      dir = e.d;
    } else if (dot2(e.d, dir) > cosTurn) {
      current.push(i);
    } else if (e.len < Caricature.jog) {
      continue;
    } else {
      runs.push(current);
      current = [i];
      dir = e.d;
    }
  }
  if (current.length) runs.push(current);
  // The ring closes: a facade may run over its first corner.
  if (runs.length >= 2) {
    const last = runs[runs.length - 1]!;
    const first = runs[0]!;
    if (dot2(edges[last[0]!]!.d, edges[first[0]!]!.d) > cosTurn) {
      runs[0] = [...last, ...first];
      runs.pop();
    }
  }
  for (const run of runs) {
    const d = edges[run[0]!]!.d;
    const start = edges[run[0]!]!.a;
    const spans = run.map((i) => ({ lo: dot2(sub2(edges[i]!.a, start), d), hi: dot2(sub2(edges[i]!.b, start), d) }));
    const length = spans[spans.length - 1]!.hi;
    if (!(length > 1)) continue;
    // The columns of windows along the facade, by their place.
    const columns = new Map<number, P2[][]>();
    for (const r of openings(length, lo, hi, w)) {
      const xs = r.map((p) => p.x);
      const key = roundHalfAway(((Math.min(...xs) + Math.max(...xs)) / 2) * 1000) / 1000;
      const list = columns.get(key);
      if (list) list.push(r);
      else columns.set(key, [r]);
    }
    const placed = new Map<number, number[]>();
    for (const [t, rings] of [...columns.entries()].sort((x, y) => x[0] - y[0])) {
      const xs = rings[0]!.map((p) => p.x);
      const width = Math.max(...xs) - Math.min(...xs);
      const k = run.findIndex((_, j) => spans[j]!.lo - 0.01 <= t && t <= spans[j]!.hi + 0.01);
      if (k < 0) continue;
      const i = run[k]!;
      const e = edges[i]!;
      let local = t - spans[k]!.lo;
      if (local - width / 2 < 0.3 || local + width / 2 > e.len - 0.3) {
        if (!(e.len >= width + 0.6)) continue;
        local = e.len / 2;
      }
      const here = placed.get(i) ?? [];
      if (here.some((q) => Math.abs(q - local) < width + 0.4)) continue;
      here.push(local);
      placed.set(i, here);
      const shifted = rings.map((r) => r.map((p) => ({ x: p.x + (local - t), y: p.y })));
      out.set(i, [...(out.get(i) ?? []), ...shifted]);
    }
  }
  return out;
}
