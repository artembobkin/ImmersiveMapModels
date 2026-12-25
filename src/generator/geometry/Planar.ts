// The 2D polygon operations of the generator under shapely's names, as the
// Swift's `Geometry` target gave them over its port of GEOS: intersection,
// difference, unary union, buffer and area, on Clipper2 (clipper2-js), and
// the measures and tests (contains, distance to a boundary, nearest point,
// centroid, is valid) written out as JTS computes them.
//
// Where Clipper differs from GEOS:
// - Clipper works on integers: coordinates are scaled to 1/70 000 m and
//   rounded, GEOS keeps doubles. Every point moves by 0.7 um at most, and
//   a point where two nearly parallel edges cross by some tens of um.
// - A buffer is GEOS's raw offset curve (Offset.ts: its joins for
//   `quadSegs: 1`, its limited mitre) united by Clipper with the positive
//   fill rule, where GEOS nodes the curve and builds its polygons: the same
//   outline but for GEOS's input simplification of 1% of the distance.
// - The rings of a result are put in GEOS's order (RingOrder.ts), and
//   collinear points are kept as they came (Clipper's PreserveCollinear).
// - Where GEOS's exact overlay parts two pieces meeting at a point, Clipper's
//   grid can leave a neck a few units wide: an opening of 10 um cuts it.
// - Invalid input (a self-crossing outline) is read with the non-zero rule,
//   where GEOS's overlay would fail and give an empty result.

import { Clipper64, ClipType, FillRule, Path64, Paths64, Point64 } from "clipper2-js";
import { offsetRingCounted } from "./Offset.ts";
import { locateInRing } from "./Measures.ts";
import { clockwise, overlayOrder, startNear } from "./RingOrder.ts";

export { boundaryDistance, centroid, contains, isValidRing, nearestOnBoundary, pointSegmentDistance } from "./Measures.ts";
import { type P2, signedArea } from "../Vec.ts";

/** A polygon: its outer ring and its holes, each open (no closing point). */
export interface Polygon {
  outer: P2[];
  holes: P2[][];
}

// Clipper's grid: 1/710 000 m. Not a power of ten, nor an even multiple of
// one: the union welds vertices on a grid of 0.1 mm, and a grid of 10 um
// would put half its points on the weld's rounding ties, where two copies
// of one point weld apart.
const scale = 71e4;

function toPath(ring: readonly P2[], positive: boolean): Path64 {
  const path = new Path64();
  const ccw = signedArea(ring) >= 0;
  const pts = ccw === positive ? ring : [...ring].reverse();
  for (const p of pts) path.push(new Point64(Math.round(p.x * scale), Math.round(p.y * scale)));
  return path;
}

function toPaths(polys: readonly Polygon[]): Paths64 {
  const paths = new Paths64();
  for (const poly of polys) {
    if (poly.outer.length < 3) continue;
    paths.push(toPath(poly.outer, true));
    for (const h of poly.holes) if (h.length >= 3) paths.push(toPath(h, false));
  }
  return paths;
}

function fromPath(path: Path64): P2[] {
  // Clipper's output repeats a point now and then: each once.
  const out: P2[] = [];
  for (const p of path) {
    const q = { x: p.x / scale, y: p.y / scale };
    const last = out[out.length - 1];
    if (!last || last.x !== q.x || last.y !== q.y) out.push(q);
  }
  while (out.length > 1 && out[0]!.x === out[out.length - 1]!.x && out[0]!.y === out[out.length - 1]!.y) out.pop();
  return out;
}

/** Clipper's flat rings as polygons: the counter-clockwise ones outers, each
 * clockwise one a hole of the smallest outer around it. (clipper2-js 1.2.4's
 * PolyTree throws inside, so the nesting is found here.) */
function fromPaths(paths: Paths64): Polygon[] {
  const outers: { ring: P2[]; area: number; holes: P2[][] }[] = [];
  const holes: P2[][] = [];
  for (const path of paths) {
    const ring = fromPath(path);
    if (ring.length < 3) continue;
    const a = signedArea(ring);
    if (a > 0) outers.push({ ring, area: a, holes: [] });
    else if (a < 0) holes.push(ring);
  }
  for (const hole of holes) {
    const area = -signedArea(hole);
    let best: (typeof outers)[number] | undefined;
    for (const o of outers) {
      if (!(o.area > area) || (best && best.area <= o.area)) continue;
      if (hole.every((p) => locateInRing(p, o.ring) >= 0)) best = o;
    }
    best?.holes.push(hole);
  }
  return outers.map((o) => ({ outer: o.ring, holes: o.holes }));
}

function boolean(type: ClipType, subject: readonly Polygon[], clip: readonly Polygon[]): Polygon[] {
  const c = new Clipper64();
  c.preserveCollinear = true;
  c.addSubjectPaths(toPaths(subject));
  if (clip.length) c.addClipPaths(toPaths(clip));
  const out = new Paths64();
  c.execute(type, FillRule.NonZero, out);
  let result = fromPaths(out);
  // GEOS computes in doubles: where a ring touches another at a vertex, the
  // pieces meet at a point and come apart. On Clipper's grid such a touch
  // can come out as a neck a few units wide, and a sliver along a wall
  // stays joined to the polygon. An opening of 10 um cuts those necks (and
  // drops what is thinner than 20 um) as the exact overlay would.
  if (type !== ClipType.Union && result.length > 0) result = buffer(buffer(result, -1e-5, "mitre"), 1e-5, "mitre");
  const subjectRing = subject[0]?.outer;
  return result.map((p) => ({ outer: overlayOrder(p.outer, subjectRing), holes: p.holes }));
}

/** A polygon of a ring and its holes. */
export function polygon(outer: readonly P2[], holes: readonly (readonly P2[])[] = []): Polygon {
  return { outer: [...outer], holes: holes.map((h) => [...h]) };
}

export function intersection(a: readonly Polygon[], b: readonly Polygon[]): Polygon[] {
  return boolean(ClipType.Intersection, a, b);
}

export function difference(a: readonly Polygon[], b: readonly Polygon[]): Polygon[] {
  return boolean(ClipType.Difference, a, b);
}

/** The union of many polygons, as GEOS's unary union. */
export function unaryUnion(parts: readonly Polygon[]): Polygon[] {
  if (parts.length === 0) return [];
  return boolean(ClipType.Union, parts, []);
}

export type Join = "round" | "mitre";

/** A buffer of polygons, `quadSegs: 1` (the only one the generator asks
 * for): each ring's raw offset curve (Offset.ts), united with the positive
 * fill rule, as GEOS's buffer builder and Clipper's offset both finish. */
export function buffer(polys: readonly Polygon[], d: number, join: Join = "round", mitreLimit = 5): Polygon[] {
  if (polys.length === 0) return [];
  if (d === 0) return unaryUnion(polys);
  const raw = new Paths64();
  // Where GEOS's curve of the first ring starts: the join at its first
  // vertex, on the side of the segment before it.
  let start: P2 | undefined;
  for (const poly of polys) {
    if (poly.outer.length < 3) continue;
    const rings: [P2[], boolean][] = [[poly.outer, true], ...poly.holes.filter((h) => h.length >= 3).map((h) => [h, false] as [P2[], boolean])];
    for (const [given, isOuter] of rings) {
      // Oriented for the offset (outer counter-clockwise, holes clockwise),
      // its first vertex kept first.
      const turned = (signedArea(given) >= 0) !== isOuter;
      const r = turned ? [given[0]!, ...given.slice(1).reverse()] : [...given];
      const { curve, firstJoin } = offsetRingCounted(r, d, join, mitreLimit);
      if (curve.length < 3) continue;
      if (!start) start = turned ? curve[Math.max(0, firstJoin - 1)] : curve[0];
      const path = new Path64();
      for (const p of curve) path.push(new Point64(Math.round(p.x * scale), Math.round(p.y * scale)));
      raw.push(path);
    }
  }
  const c = new Clipper64();
  c.preserveCollinear = true;
  c.addSubjectPaths(raw);
  const out = new Paths64();
  c.execute(ClipType.Union, FillRule.Positive, out);
  const polys2 = fromPaths(out);
  return start ? polys2.map((p) => ({ outer: startNear(clockwise(p.outer), start!), holes: p.holes })) : polys2;
}

/** The area of polygons, holes taken out. */
export function area(polys: readonly Polygon[]): number {
  let a = 0;
  for (const p of polys) {
    a += Math.abs(signedArea(p.outer)) / 2;
    for (const h of p.holes) a -= Math.abs(signedArea(h)) / 2;
  }
  return a;
}

export function polygonArea(p: Polygon): number {
  return area([p]);
}

/** The largest of polygons by area, or undefined. */
export function largest(polys: readonly Polygon[]): Polygon | undefined {
  let best: Polygon | undefined;
  let bestArea = -Infinity;
  // Swift's max(by:) keeps the first of equal ones.
  for (const p of polys) {
    const a = polygonArea(p);
    if (a > bestArea) {
      best = p;
      bestArea = a;
    }
  }
  return best;
}

export { scale };
