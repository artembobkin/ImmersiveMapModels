// The measures and tests of the generator's 2D geometry as JTS computes
// them: the distance from a point to a segment and to a polygon's boundary,
// the nearest point of a boundary, whether a polygon contains a point (its
// boundary not in it), a polygon's centroid, and whether a ring is a valid
// polygon.

import { type P2, signedArea } from "../Vec.ts";
import type { Polygon } from "./Planar.ts";

/** Every ring of a polygon. */
function rings(p: Polygon): P2[][] {
  return [p.outer, ...p.holes];
}

/** The distance from a point to a segment, as JTS's Distance.pointToSegment. */
export function pointSegmentDistance(p: P2, a: P2, b: P2): number {
  if (a.x === b.x && a.y === b.y) return Math.sqrt((p.x - a.x) ** 2 + (p.y - a.y) ** 2);
  const len2 = (b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y);
  const r = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / len2;
  if (r <= 0) return Math.sqrt((p.x - a.x) ** 2 + (p.y - a.y) ** 2);
  if (r >= 1) return Math.sqrt((p.x - b.x) ** 2 + (p.y - b.y) ** 2);
  const s = ((a.y - p.y) * (b.x - a.x) - (a.x - p.x) * (b.y - a.y)) / len2;
  return Math.abs(s) * Math.sqrt(len2);
}

/** The distance from a point to a polygon's boundary (every ring). */
export function boundaryDistance(p: Polygon, q: P2): number {
  let best = Infinity;
  for (const r of rings(p)) {
    for (let i = 0; i < r.length; i++) {
      const d = pointSegmentDistance(q, r[i]!, r[(i + 1) % r.length]!);
      if (d < best) best = d;
    }
  }
  return best;
}

/** The point of a segment nearest to `p`, as JTS's LineSegment.closestPoint. */
function closestPoint(p: P2, a: P2, b: P2): P2 {
  if (p.x === a.x && p.y === a.y) return a;
  if (p.x === b.x && p.y === b.y) return b;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const f = len <= 0 ? NaN : ((p.x - a.x) * dx + (p.y - a.y) * dy) / len;
  if (f > 0 && f < 1) return { x: a.x + f * dx, y: a.y + f * dy };
  const d0 = Math.hypot(a.x - p.x, a.y - p.y);
  const d1 = Math.hypot(b.x - p.x, b.y - p.y);
  return d0 < d1 ? a : b;
}

/** The point of a polygon's boundary nearest to `q`: the first segment at the least distance. */
export function nearestOnBoundary(p: Polygon, q: P2): P2 {
  let best = Infinity;
  let at: P2 = { x: 0, y: 0 };
  for (const r of rings(p)) {
    for (let i = 0; i < r.length; i++) {
      const a = r[i]!;
      const b = r[(i + 1) % r.length]!;
      const d = pointSegmentDistance(q, a, b);
      if (d < best) {
        best = d;
        at = closestPoint(q, a, b);
      }
    }
  }
  return at;
}

/** Where a point lies against a ring: 1 inside, 0 on it, -1 outside. */
export function locateInRing(q: P2, r: readonly P2[]): number {
  let crossings = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!;
    const b = r[(i + 1) % r.length]!;
    if (pointSegmentDistance(q, a, b) === 0) return 0;
    if ((a.y > q.y) !== (b.y > q.y)) {
      const x = a.x + ((q.y - a.y) * (b.x - a.x)) / (b.y - a.y);
      if (x > q.x) crossings++;
    }
  }
  return crossings % 2 === 1 ? 1 : -1;
}

/** Whether a polygon contains a point in its interior (its boundary is not in it). */
export function contains(p: Polygon, q: P2): boolean {
  if (p.outer.length < 3) return false;
  if (locateInRing(q, p.outer) !== 1) return false;
  for (const h of p.holes) if (locateInRing(q, h) !== -1) return false;
  return true;
}

/** A polygon's centroid, as JTS's Centroid: triangles fanned from the shell's first point. */
export function centroid(p: Polygon): P2 {
  const base = p.outer[0];
  if (!base) return { x: 0, y: 0 };
  let cx = 0;
  let cy = 0;
  let areaSum = 0;
  const addRing = (r: readonly P2[], shell: boolean) => {
    const closed = [...r, r[0]!];
    // A shell counts positive when clockwise, a hole the other way.
    const positive = shell ? signedArea(r) < 0 : signedArea(r) >= 0;
    for (let i = 0; i < closed.length - 1; i++) {
      const p1 = closed[i]!;
      const p2 = closed[i + 1]!;
      const sign = positive ? 1 : -1;
      const a2 = (p1.x - base.x) * (p2.y - base.y) - (p2.x - base.x) * (p1.y - base.y);
      cx += sign * a2 * (base.x + p1.x + p2.x);
      cy += sign * a2 * (base.y + p1.y + p2.y);
      areaSum += sign * a2;
    }
  };
  addRing(p.outer, true);
  for (const h of p.holes) addRing(h, false);
  if (areaSum !== 0) return { x: cx / 3 / areaSum, y: cy / 3 / areaSum };
  // No area: the middle of its points.
  const n = p.outer.length;
  return { x: p.outer.reduce((s, q) => s + q.x, 0) / n, y: p.outer.reduce((s, q) => s + q.y, 0) / n };
}

function orient(a: P2, b: P2, c: P2): number {
  const v = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}

function onSegment(a: P2, b: P2, q: P2): boolean {
  return Math.min(a.x, b.x) <= q.x && q.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= q.y && q.y <= Math.max(a.y, b.y);
}

function segmentsMeet(a: P2, b: P2, c: P2, d: P2): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(a, b, c)) return true;
  if (o2 === 0 && onSegment(a, b, d)) return true;
  if (o3 === 0 && onSegment(c, d, a)) return true;
  if (o4 === 0 && onSegment(c, d, b)) return true;
  return false;
}

/** Whether a single ring is a valid polygon as JTS's IsValidOp tells it: three
 * distinct points at least, finite, and no two of its edges meeting but at
 * the corner they share (a self-touch or a spike back along itself is
 * invalid, as for a shell in JTS). */
export function isValidRing(ring: readonly P2[]): boolean {
  const pts: P2[] = [];
  for (const p of ring) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
    const last = pts[pts.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) pts.push(p);
  }
  while (pts.length > 1 && pts[0]!.x === pts[pts.length - 1]!.x && pts[0]!.y === pts[pts.length - 1]!.y) pts.pop();
  const n = pts.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    for (let j = i + 1; j < n; j++) {
      const c = pts[j]!;
      const d = pts[(j + 1) % n]!;
      const nextTo = j === i + 1;
      const wraps = i === 0 && j === n - 1;
      if (nextTo || wraps) {
        // Adjacent edges share one corner: they may not run back along each other.
        const shared = nextTo ? b : a;
        const p = nextTo ? a : c;
        const q = nextTo ? d : b;
        if (orient(p, shared, q) === 0) {
          const back = (p.x - shared.x) * (q.x - shared.x) + (p.y - shared.y) * (q.y - shared.y) > 0;
          if (back) return false;
        }
        if (n === 3 && orient(a, b, d) === 0) return false;
        continue;
      }
      if (segmentsMeet(a, b, c, d)) return false;
    }
  }
  return true;
}
