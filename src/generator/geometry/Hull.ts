// The convex hull and the rectangle of least area around points, JTS 1.20's
// ConvexHull (a Graham scan) and MinimumAreaRectangle (rotating calipers),
// as SwiftTopology ports them, so the rectangle's corners come in the same
// order: a gabled or skillion roof and a vault take their axes and the
// side they rise from off them. JTS's robust orientation test is the plain
// cross product here, and its fused multiply-adds plain arithmetic.

import type { P2 } from "../Vec.ts";

function orientation(a: P2, b: P2, c: P2): number {
  const v = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}

function unique(pts: readonly P2[]): P2[] {
  const seen = new Set<string>();
  const out: P2[] = [];
  for (const p of pts) {
    const k = `${p.x},${p.y}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(p);
  }
  return out;
}

function polarCompare(o: P2, p: P2, q: P2): number {
  const orient = orientation(o, p, q);
  if (orient === 1) return 1;
  if (orient === -1) return -1;
  if (p.y > q.y) return 1;
  if (p.y < q.y) return -1;
  if (p.x > q.x) return 1;
  if (p.x < q.x) return -1;
  return 0;
}

function isBetween(c1: P2, c2: P2, c3: P2): boolean {
  if (orientation(c1, c2, c3) !== 0) return false;
  if (c1.x !== c3.x) {
    if (c1.x <= c2.x && c2.x <= c3.x) return true;
    if (c3.x <= c2.x && c2.x <= c1.x) return true;
  }
  if (c1.y !== c3.y) {
    if (c1.y <= c2.y && c2.y <= c3.y) return true;
    if (c3.y <= c2.y && c2.y <= c1.y) return true;
  }
  return false;
}

/** The convex hull of points as a closed ring (its first point again at the
 * end), or the one or two distinct points when there is no area. */
export function convexHull(input: readonly P2[]): P2[] {
  const pts = unique(input);
  if (pts.length < 3) return pts;
  // The lowest point first, then the rest by angle around it (a total
  // order for distinct points, so any sort gives GEOS's result).
  const sorted = [...pts];
  for (let i = 1; i < sorted.length; i++) {
    const p = sorted[i]!;
    const o = sorted[0]!;
    if (p.y < o.y || (p.y === o.y && p.x < o.x)) {
      sorted[i] = o;
      sorted[0] = p;
    }
  }
  const origin = sorted[0]!;
  sorted.sort((p, q) => (polarCompare(origin, p, q) === -1 ? -1 : polarCompare(origin, q, p) === -1 ? 1 : 0));
  const ps: P2[] = [sorted[0]!, sorted[1]!, sorted[2]!];
  for (let i = 3; i < sorted.length; i++) {
    const cp = sorted[i]!;
    let p = ps.pop()!;
    while (ps.length > 0 && orientation(ps[ps.length - 1]!, p, cp) > 0) p = ps.pop()!;
    ps.push(p, cp);
  }
  ps.push(sorted[0]!);
  // cleanRing: repeated and collinear points out.
  const cleaned: P2[] = [];
  let previous: P2 | undefined;
  for (let i = 0; i <= ps.length - 2; i++) {
    const current = ps[i]!;
    const next = ps[i + 1]!;
    if (current.x === next.x && current.y === next.y) continue;
    if (previous && isBetween(previous, current, next)) continue;
    cleaned.push(current);
    previous = current;
  }
  cleaned.push(ps[ps.length - 1]!);
  if (cleaned.length === 3) return [cleaned[0]!, cleaned[1]!];
  return cleaned;
}

interface Segment {
  p0: P2;
  p1: P2;
}

function length(s: Segment): number {
  return Math.sqrt((s.p1.x - s.p0.x) ** 2 + (s.p1.y - s.p0.y) ** 2);
}

function distancePerpendicular(s: Segment, p: P2): number {
  if (s.p0.x === s.p1.x && s.p0.y === s.p1.y) return Math.sqrt((p.x - s.p0.x) ** 2 + (p.y - s.p0.y) ** 2);
  const len2 = (s.p1.x - s.p0.x) ** 2 + (s.p1.y - s.p0.y) ** 2;
  const sv = ((s.p0.y - p.y) * (s.p1.x - s.p0.x) - (s.p0.x - p.x) * (s.p1.y - s.p0.y)) / len2;
  return Math.abs(sv) * Math.sqrt(len2);
}

function distancePerpendicularOriented(s: Segment, p: P2): number {
  if (s.p0.x === s.p1.x && s.p0.y === s.p1.y) return Math.sqrt((p.x - s.p0.x) ** 2 + (p.y - s.p0.y) ** 2);
  const d = distancePerpendicular(s, p);
  return orientation(s.p0, s.p1, p) < 0 ? -d : d;
}

function project(s: Segment, p: P2): P2 {
  if ((p.x === s.p0.x && p.y === s.p0.y) || (p.x === s.p1.x && p.y === s.p1.y)) return p;
  const dx = s.p1.x - s.p0.x;
  const dy = s.p1.y - s.p0.y;
  const len = dx * dx + dy * dy;
  const f = len <= 0 ? NaN : ((p.x - s.p0.x) * dx + (p.y - s.p0.y) * dy) / len;
  return { x: s.p0.x + f * dx, y: s.p0.y + f * dy };
}

function orientedDistance(seg: Segment, p: P2, orient: number): number {
  const d = distancePerpendicularOriented(seg, p);
  return orient === 0 ? Math.abs(d) : d;
}

function isFurtherOrEqual(d1: number, d2: number, orient: number): boolean {
  if (orient === 0) return Math.abs(d1) >= Math.abs(d2);
  if (orient === 1) return d1 >= d2;
  return d1 <= d2;
}

function findFurthestVertex(pts: readonly P2[], base: Segment, start: number, orient: number): number {
  let maxDistance = orientedDistance(base, pts[start]!, orient);
  let nextDistance = maxDistance;
  let maxIndex = start;
  let nextIndex = maxIndex;
  while (isFurtherOrEqual(nextDistance, maxDistance, orient)) {
    maxDistance = nextDistance;
    maxIndex = nextIndex;
    nextIndex = maxIndex + 1 >= pts.length - 1 ? 0 : maxIndex + 1;
    if (nextIndex === start) break;
    nextDistance = orientedDistance(base, pts[nextIndex]!, orient);
  }
  return maxIndex;
}

/** Where two lines meet (infinite lines through each pair). */
function lineIntersection(a: Segment, b: Segment): P2 {
  // Translated to the middle of the points, for precision, as JTS does.
  const mx = (a.p0.x + a.p1.x + b.p0.x + b.p1.x) / 4;
  const my = (a.p0.y + a.p1.y + b.p0.y + b.p1.y) / 4;
  const px = a.p0.y - a.p1.y, py = a.p1.x - a.p0.x;
  const pw = (a.p0.x - mx) * (a.p1.y - my) - (a.p1.x - mx) * (a.p0.y - my);
  const qx = b.p0.y - b.p1.y, qy = b.p1.x - b.p0.x;
  const qw = (b.p0.x - mx) * (b.p1.y - my) - (b.p1.x - mx) * (b.p0.y - my);
  const x = py * qw - qy * pw;
  const y = qx * pw - px * qw;
  const w = px * qy - qx * py;
  return { x: x / w + mx, y: y / w + my };
}

function lineForStandardEquation(a: number, b: number, c: number): Segment {
  if (Math.abs(b) > Math.abs(a)) return { p0: { x: 0, y: c / b }, p1: { x: 1, y: c / b - a / b } };
  return { p0: { x: c / a, y: 0 }, p1: { x: c / a - b / a, y: 1 } };
}

const same = (p: P2, q: P2) => p.x === q.x && p.y === q.y;

function rectangleFromSidePoints(baseRight: P2, baseLeft: P2, opposite: P2, leftSide: P2, rightSide: P2): P2[] {
  const dx = baseLeft.x - baseRight.x;
  const dy = baseLeft.y - baseRight.y;
  const c = (a: number, b: number, p: P2) => a * p.y - b * p.x;
  const baseLine = lineForStandardEquation(-dy, dx, c(dx, dy, baseRight));
  const oppLine = lineForStandardEquation(-dy, dx, c(dx, dy, opposite));
  const leftLine = lineForStandardEquation(-dx, -dy, c(-dy, dx, leftSide));
  const rightLine = lineForStandardEquation(-dx, -dy, c(-dy, dx, rightSide));
  const p0 = same(rightSide, baseRight) ? baseRight : lineIntersection(baseLine, rightLine);
  const p1 = same(leftSide, baseLeft) ? baseLeft : lineIntersection(baseLine, leftLine);
  const p2 = same(leftSide, opposite) ? opposite : lineIntersection(oppLine, leftLine);
  const p3 = same(rightSide, opposite) ? opposite : lineIntersection(oppLine, rightLine);
  return [p0, p1, p2, p3];
}

/** The four corners of the rectangle of least area around points, in JTS's
 * order, or nothing when the points span no area. */
export function minimumRotatedRectangle(points: readonly P2[]): P2[] {
  const ring = convexHull(points);
  if (ring.length < 4) return [];
  let minArea = Number.MAX_VALUE;
  let minBase = -1, minDiam = -1, minLeft = -1, minRight = -1;
  let diameterIndex = 1;
  let leftSideIndex = 1;
  let rightSideIndex = -1;
  for (let i = 0; i < ring.length - 1; i++) {
    const segBase: Segment = { p0: ring[i]!, p1: ring[i + 1]! };
    diameterIndex = findFurthestVertex(ring, segBase, diameterIndex, 0);
    const diamPt = ring[diameterIndex]!;
    const segDiam: Segment = { p0: project(segBase, diamPt), p1: diamPt };
    leftSideIndex = findFurthestVertex(ring, segDiam, leftSideIndex, 1);
    if (i === 0) rightSideIndex = diameterIndex;
    rightSideIndex = findFurthestVertex(ring, segDiam, rightSideIndex, -1);
    const width = distancePerpendicular(segDiam, ring[leftSideIndex]!) + distancePerpendicular(segDiam, ring[rightSideIndex]!);
    const a = length(segDiam) * width;
    if (a < minArea) {
      minArea = a;
      minBase = i;
      minDiam = diameterIndex;
      minLeft = leftSideIndex;
      minRight = rightSideIndex;
    }
  }
  if (minBase < 0) return [];
  return rectangleFromSidePoints(ring[minBase]!, ring[minBase + 1]!, ring[minDiam]!, ring[minLeft]!, ring[minRight]!);
}
