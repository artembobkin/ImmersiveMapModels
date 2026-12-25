// JTS's robust predicates as the triangulator needs them: the orientation
// of three points (exact: the double determinant, and where it is too close
// to zero to trust, the same determinant in exact integers), the
// intersection of two segments (RobustLineIntersector: none, a point or a
// collinear overlap, and whether a point is interior to either segment),
// angles and the quadrant order of PolygonNodeTopology.

import type { P2 } from "../Vec.ts";

const counterclockwise = 1;
export const clockwise = -1;
export const collinear = 0;

/** A double as an exact fraction: an integer mantissa and a power of two. */
function exact(x: number): [bigint, number] {
  if (x === 0) return [0n, 0];
  const buf = new DataView(new ArrayBuffer(8));
  buf.setFloat64(0, x);
  const hi = buf.getUint32(0);
  const lo = buf.getUint32(4);
  const sign = hi >>> 31 ? -1n : 1n;
  const e = (hi >>> 20) & 0x7ff;
  let m = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let exp: number;
  if (e === 0) exp = -1074;
  else {
    m |= 1n << 52n;
    exp = e - 1075;
  }
  return [sign * m, exp];
}

/** a - b, exactly, as a fraction over 2^-1074 (every double is a multiple of it). */
function exactDiff(a: number, b: number): bigint {
  const [ma, ea] = exact(a);
  const [mb, eb] = exact(b);
  return (ma << BigInt(ea + 1074)) - (mb << BigInt(eb + 1074));
}

/** The orientation of q against the line p1 to p2: 1 to its left, -1 right, 0 on it. */
export function orientationIndex(p1: P2, p2: P2, q: P2): number {
  const dx1 = p2.x - p1.x, dy1 = p2.y - p1.y;
  const dx2 = q.x - p2.x, dy2 = q.y - p2.y;
  const detleft = dx1 * dy2;
  const detright = dy1 * dx2;
  const det = detleft - detright;
  // JTS's filter: a determinant this far from zero has the right sign.
  const detsum = Math.abs(detleft) + Math.abs(detright);
  if (Math.abs(det) >= 1e-15 * detsum && Number.isFinite(det)) return det > 0 ? 1 : det < 0 ? -1 : 0;
  const e = exactDiff(p2.x, p1.x) * exactDiff(q.y, p2.y) - exactDiff(p2.y, p1.y) * exactDiff(q.x, p2.x);
  return e > 0n ? 1 : e < 0n ? -1 : 0;
}

const same = (a: P2, b: P2) => a.x === b.x && a.y === b.y;

function inEnvelope(p1: P2, p2: P2, q: P2): boolean {
  return q.x >= Math.min(p1.x, p2.x) && q.x <= Math.max(p1.x, p2.x) && q.y >= Math.min(p1.y, p2.y) && q.y <= Math.max(p1.y, p2.y);
}

export interface Intersection {
  /** 0, 1, or 2 for a collinear overlap. */
  count: number;
  points: P2[];
  proper: boolean;
}

/** Where two segments meet, as JTS's RobustLineIntersector computes it. */
export function intersectSegments(p1: P2, p2: P2, q1: P2, q2: P2): Intersection {
  const none: Intersection = { count: 0, points: [], proper: false };
  if (Math.max(q1.x, q2.x) < Math.min(p1.x, p2.x) || Math.min(q1.x, q2.x) > Math.max(p1.x, p2.x) ||
      Math.max(q1.y, q2.y) < Math.min(p1.y, p2.y) || Math.min(q1.y, q2.y) > Math.max(p1.y, p2.y)) return none;
  const pq1 = orientationIndex(p1, p2, q1);
  const pq2 = orientationIndex(p1, p2, q2);
  if ((pq1 > 0 && pq2 > 0) || (pq1 < 0 && pq2 < 0)) return none;
  const qp1 = orientationIndex(q1, q2, p1);
  const qp2 = orientationIndex(q1, q2, p2);
  if ((qp1 > 0 && qp2 > 0) || (qp1 < 0 && qp2 < 0)) return none;
  if (pq1 === 0 && pq2 === 0 && qp1 === 0 && qp2 === 0) {
    const p1q1p2 = inEnvelope(p1, p2, q1), p1q2p2 = inEnvelope(p1, p2, q2);
    const q1p1q2 = inEnvelope(q1, q2, p1), q1p2q2 = inEnvelope(q1, q2, p2);
    const two = (a: P2, b: P2, single: boolean): Intersection => (single ? { count: 1, points: [a], proper: false } : { count: 2, points: [a, b], proper: false });
    if (p1q1p2 && p1q2p2) return two(q1, q2, false);
    if (q1p1q2 && q1p2q2) return two(p1, p2, false);
    if (p1q1p2 && q1p1q2) return two(q1, p1, same(q1, p1) && !p1q2p2 && !q1p2q2);
    if (p1q1p2 && q1p2q2) return two(q1, p2, same(q1, p2) && !p1q2p2 && !q1p1q2);
    if (p1q2p2 && q1p1q2) return two(q2, p1, same(q2, p1) && !p1q1p2 && !q1p2q2);
    if (p1q2p2 && q1p2q2) return two(q2, p2, same(q2, p2) && !p1q1p2 && !q1p1q2);
    return none;
  }
  if (pq1 === 0 || pq2 === 0 || qp1 === 0 || qp2 === 0) {
    let pt: P2;
    if (same(p1, q1) || same(p1, q2)) pt = p1;
    else if (same(p2, q1) || same(p2, q2)) pt = p2;
    else if (pq1 === 0) pt = q1;
    else if (pq2 === 0) pt = q2;
    else if (qp1 === 0) pt = p1;
    else pt = p2;
    return { count: 1, points: [pt], proper: false };
  }
  // A proper crossing: the lines' meeting point, translated for precision.
  const mx = (p1.x + p2.x + q1.x + q2.x) / 4, my = (p1.y + p2.y + q1.y + q2.y) / 4;
  const ax = p1.y - p2.y, ay = p2.x - p1.x, aw = (p1.x - mx) * (p2.y - my) - (p2.x - mx) * (p1.y - my);
  const bx = q1.y - q2.y, by = q2.x - q1.x, bw = (q1.x - mx) * (q2.y - my) - (q2.x - mx) * (q1.y - my);
  const w = ax * by - bx * ay;
  let pt: P2 = { x: (ay * bw - by * aw) / w + mx, y: (bx * aw - ax * bw) / w + my };
  if (Number.isFinite(pt.x) && Number.isFinite(pt.y) && (!inEnvelope(p1, p2, pt) || !inEnvelope(q1, q2, pt))) {
    // Out of the segments by rounding (along an upright or level segment,
    // its one ordinate): held in both segments' boxes, where it truly is.
    // (JTS's intersection is exact there and keeps it, this one is not.)
    const clamp = (v: number, a: number, b: number, c: number, d: number) =>
      Math.min(Math.min(Math.max(a, b), Math.max(c, d)), Math.max(Math.max(Math.min(a, b), Math.min(c, d)), v));
    pt = { x: clamp(pt.x, p1.x, p2.x, q1.x, q2.x), y: clamp(pt.y, p1.y, p2.y, q1.y, q2.y) };
  }
  if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
    // No meeting point to compute: the nearest end point instead.
    let best = Infinity;
    for (const [c, s0, s1] of [[p1, q1, q2], [p2, q1, q2], [q1, p1, p2], [q2, p1, p2]] as const) {
      const d = segmentDistance(c, s0, s1);
      if (d < best) {
        best = d;
        pt = c;
      }
    }
  }
  return { count: 1, points: [pt], proper: true };
}

function segmentDistance(p: P2, a: P2, b: P2): number {
  const len2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  const r = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / len2));
  return Math.hypot(p.x - (a.x + r * (b.x - a.x)), p.y - (a.y + r * (b.y - a.y)));
}

/** Whether an intersection point lies inside a segment (not at its ends). */
export function isInteriorTo(i: Intersection, a: P2, b: P2): boolean {
  return i.points.some((p) => !(same(p, a) || same(p, b)));
}

/** The oriented angle at `tail` from `tip1` to `tip2`, in (-pi, pi]. */
export function angleBetweenOriented(tip1: P2, tail: P2, tip2: P2): number {
  const a1 = Math.atan2(tip1.y - tail.y, tip1.x - tail.x);
  const a2 = Math.atan2(tip2.y - tail.y, tip2.x - tail.x);
  const d = a2 - a1;
  if (d <= -Math.PI) return d + 2 * Math.PI;
  if (d > Math.PI) return d - 2 * Math.PI;
  return d;
}

function quadrant(origin: P2, p: P2): number {
  if (p.x >= origin.x) return p.y >= origin.y ? 0 : 3;
  return p.y >= origin.y ? 1 : 2;
}

function isAngleGreater(origin: P2, p: P2, q: P2): boolean {
  const qp = quadrant(origin, p), qq = quadrant(origin, q);
  if (qp > qq) return true;
  if (qp < qq) return false;
  return orientationIndex(origin, q, p) === counterclockwise;
}

/** Whether segment node-b lies inside the corner a0, node, a1 of a ring (PolygonNodeTopology). */
export function isInteriorSegment(nodePt: P2, a0: P2, a1: P2, b: P2): boolean {
  let aLo = a0, aHi = a1;
  let interiorBetween = true;
  if (isAngleGreater(nodePt, aLo, aHi)) {
    aLo = a1;
    aHi = a0;
    interiorBetween = false;
  }
  const between = isAngleGreater(nodePt, b, aLo) && !isAngleGreater(nodePt, b, aHi);
  return (between && interiorBetween) || (!between && !interiorBetween);
}

/** Points ordered by x, then y (JTS's Coordinate.compareTo). */
export function compareXY(a: P2, b: P2): number {
  if (a.x < b.x) return -1;
  if (a.x > b.x) return 1;
  if (a.y < b.y) return -1;
  if (a.y > b.y) return 1;
  return 0;
}
