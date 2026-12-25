// Douglas-Peucker keeping the topology, shapely's `simplify` as JTS's
// TopologyPreservingSimplifier does it for one line or ring: a section is
// flattened to one segment only when every point of it lies within the
// tolerance and the new segment crosses no other segment of the line, as
// given or as simplified so far. A closed line keeps four points, and a
// polygon's ring may lose its own first point too. Lines here come one at a
// time (a letter's ring, a building's outline), so JTS's checks between
// several lines and its jump checker have nothing to do.

import type { P2 } from "../Vec.ts";
import { pointSegmentDistance } from "./Planar.ts";

interface Seg {
  p0: P2;
  p1: P2;
}

function orient(a: P2, b: P2, c: P2): number {
  const v = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}

const same = (p: P2, q: P2) => p.x === q.x && p.y === q.y;

/** Whether two segments meet at a point inside one of them (not just at
 * ends they share), as JTS's isInteriorIntersection. */
function interiorIntersection(a: Seg, b: Seg): boolean {
  const o1 = orient(a.p0, a.p1, b.p0);
  const o2 = orient(a.p0, a.p1, b.p1);
  const o3 = orient(b.p0, b.p1, a.p0);
  const o4 = orient(b.p0, b.p1, a.p1);
  if (o1 * o2 > 0 || o3 * o4 > 0) return false;
  if (o1 === 0 && o2 === 0 && o3 === 0 && o4 === 0) {
    // Collinear: an overlap longer than a shared end is interior.
    const within = (p: P2, s: Seg) =>
      Math.min(s.p0.x, s.p1.x) <= p.x && p.x <= Math.max(s.p0.x, s.p1.x) && Math.min(s.p0.y, s.p1.y) <= p.y && p.y <= Math.max(s.p0.y, s.p1.y);
    const pts = [a.p0, a.p1].filter((p) => within(p, b)).concat([b.p0, b.p1].filter((p) => within(p, a)));
    return pts.some((p) => !(same(p, a.p0) || same(p, a.p1)) || !(same(p, b.p0) || same(p, b.p1)));
  }
  // A proper crossing, or one ending on the other's inside.
  if (o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0) return true;
  const touch = o1 === 0 ? b.p0 : o2 === 0 ? b.p1 : o3 === 0 ? a.p0 : a.p1;
  return !((same(touch, a.p0) || same(touch, a.p1)) && (same(touch, b.p0) || same(touch, b.p1)));
}

/** A line's points simplified; `ring` for a polygon's ring (closed, its endpoint may go). */
export function simplifyLine(pts: readonly P2[], tolerance: number, ring = false): P2[] {
  if (pts.length === 0) return [];
  const closed = same(pts[0]!, pts[pts.length - 1]!);
  const minimumSize = closed ? 4 : 2;
  const input: (Seg | null)[] = [];
  for (let i = 0; i + 1 < pts.length; i++) input.push({ p0: pts[i]!, p1: pts[i + 1]! });
  const result: Seg[] = [];
  const bad = (flat: Seg, from: number, to: number, skip: readonly Seg[] = []) => {
    for (const s of result) if (!skip.includes(s) && interiorIntersection(flat, s)) return true;
    for (let k = 0; k < input.length; k++) {
      const s = input[k];
      if (!s || (k >= from && k < to) || skip.includes(s)) continue;
      if (interiorIntersection(flat, s)) return true;
    }
    return false;
  };
  const section = (i: number, j: number, depth: number) => {
    depth += 1;
    if (i + 1 === j) {
      result.push({ ...input[i]! });
      return;
    }
    let valid = true;
    if (result.length < minimumSize && depth + 1 < minimumSize) valid = false;
    const base = { p0: pts[i]!, p1: pts[j]! };
    let far = i;
    let farDist = -1;
    for (let k = i + 1; k < j; k++) {
      const d = pointSegmentDistance(pts[k]!, base.p0, base.p1);
      if (d > farDist) {
        farDist = d;
        far = k;
      }
    }
    if (farDist > tolerance) valid = false;
    if (valid && bad(base, i, j)) valid = false;
    if (valid) {
      result.push(base);
      for (let k = i; k < j; k++) input[k] = null;
      return;
    }
    section(i, far, depth);
    section(far, j, depth);
  };
  section(0, pts.length - 1, 0);
  if (ring && closed && result.length > minimumSize) {
    const first = result[0]!;
    const last = result[result.length - 1]!;
    const flat = { p0: last.p0, p1: first.p1 };
    const end = first.p0;
    const collinear = orient(flat.p0, flat.p1, first.p0) === 0;
    if (pointSegmentDistance(end, flat.p0, flat.p1) <= tolerance && (collinear || !bad(flat, -1, -1, [first, last]))) {
      first.p0 = last.p0;
      result.pop();
    }
  }
  const out = result.map((s) => s.p0);
  const tail = result[result.length - 1];
  if (tail) out.push(tail.p1);
  return out;
}
