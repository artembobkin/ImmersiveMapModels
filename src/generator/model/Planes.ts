// The pitched roofs, TileKit's `hipped` and `planes` of `Model+Roofs`: a
// hipped or mansard roof rising inward from every edge of any outline (the
// ring drawn in to its inset, the band between triangulated, so the creases
// are its hips and valleys), and gabled or skillion roofs (and the fallback
// of a hipped one) as planes over the outline's smallest rectangle, each
// slope clipped to the outline and closed with its fascia and gables.

import { type P2, type V3, add2, dot2, len2, mul2, sub2, signedArea, mean2 } from "../Vec.ts";
import { ccw, outward } from "../Plan.ts";
import { boundaryDistance, buffer, intersection, polygon, polygonArea, type Polygon } from "../geometry/Planar.ts";
import { constrainedDelaunay } from "../geometry/Triangulate.ts";
import { minimumRotatedRectangle } from "../geometry/Hull.ts";
import type { Model } from "./Model.ts";
import { walls } from "./Walls.ts";

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** A hipped or mansard roof over any outline: one closed solid of the
 * slopes, the flat tops, the underside and a fascia around the eaves. */
export function hipped(m: Model, ring: readonly P2[], top: number, height: number | undefined, mansard: boolean, colour: string, bottom: number): void {
  const outer = polygon(ring);
  const inset = (d: number): P2[][] =>
    buffer([outer], -d, "mitre").filter((p) => polygonArea(p) > 0.05).map((p) => ccw(p.outer));
  // The deepest inset the outline allows, by halving.
  let lo = 0;
  let hi = Math.max(1, ...ring.map((p) => len2(sub2(p, ring[0]!))));
  for (let k = 0; k < 14; k++) {
    const mid = (lo + hi) / 2;
    if (inset(mid).length === 0) hi = mid;
    else lo = mid;
  }
  const deepest = lo;
  if (!(deepest > 0.3)) {
    planes(m, ring, top, "hipped", height, colour, colour, bottom);
    return;
  }
  const h = height ?? deepest * (mansard ? 1.2 : 0.7);
  const d = mansard ? Math.min(deepest * 0.9, Math.max(0.5, Math.min(deepest * 0.35, h * 0.4))) : deepest * 0.92;
  const inner = inset(d);
  if (inner.length === 0) {
    planes(m, ring, top, "hipped", height, colour, colour, bottom);
    return;
  }
  m.begin();
  const z = (p: P2) => top + h * clamp01(boundaryDistance(outer, p) / d);
  // The slopes: the band from the eaves in to the inset.
  for (const t of constrainedDelaunay(ring, inner)) {
    m.tri({ x: t[0].x, y: t[0].y, z: z(t[0]) }, { x: t[1].x, y: t[1].y, z: z(t[1]) }, { x: t[2].x, y: t[2].y, z: z(t[2]) }, { x: 0, y: 0, z: 1 }, colour);
  }
  for (const r of inner) m.cap(r, top + h, true, colour);
  m.cap(ring, bottom, false, colour);
  // The fascia: the eaves' edge from the underside up to the slope.
  if (top > bottom + 1e-6) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      m.face([{ x: a.x, y: a.y, z: bottom }, { x: b.x, y: b.y, z: bottom }, { x: b.x, y: b.y, z: top }, { x: a.x, y: a.y, z: top }], outward(a, b), colour);
    }
  }
}

type Region = { poly: P2[]; rise: (p: P2) => number };

/** A roof of planes over the outline's smallest rectangle, every clipped
 * slope a closed solid of its own: its slope on top, the flat underside at
 * `bottom`, and a wall on each of its edges up to the slope (a fascia under
 * the eaves, a gable where it rises over the outline's edge). */
export function planes(m: Model, ring: readonly P2[], top: number, shape: string, height: number | undefined, colour: string, wall: string, bottom: number): void {
  const outline: Polygon = polygon(ring);
  const rect = minimumRotatedRectangle(ring);
  if (rect.length !== 4) {
    m.cap(ring, top, true, colour);
    m.cap(ring, bottom, false, colour);
    if (top > bottom + 1e-6) walls(m, ring, bottom, top, colour);
    return;
  }
  const c = mean2(rect);
  let u = sub2(rect[1]!, rect[0]!);
  let v = sub2(rect[2]!, rect[1]!);
  if (len2(u) < len2(v)) [u, v] = [v, u];
  const hl = len2(u) / 2;
  const hw = len2(v) / 2;
  u = mul2(u, 1 / (hl * 2));
  v = mul2(v, 1 / (hw * 2));
  const h = height ?? hw * (shape === "mansard" ? 0.9 : 0.7);
  const big = 1.001;
  const P = (x: number, y: number): P2 => ({ x, y });
  let regions: Region[];
  switch (shape) {
    case "skillion":
      regions = [{ poly: [P(-hl, -hw), P(hl, -hw), P(hl, hw), P(-hl, hw)], rise: (q) => (hw - q.y) / (2 * hw) }];
      break;
    case "gabled":
      regions = [
        { poly: [P(-hl, 0), P(hl, 0), P(hl, hw), P(-hl, hw)], rise: (q) => (hw - Math.abs(q.y)) / hw },
        { poly: [P(-hl, -hw), P(hl, -hw), P(hl, 0), P(-hl, 0)], rise: (q) => (hw - Math.abs(q.y)) / hw },
      ];
      break;
    default: {
      const s = shape === "mansard" ? Math.min(hw * 0.35, h * 0.4) : hw;
      regions = [
        { poly: [P(-hl, hw), P(-hl + s, hw - s), P(hl - s, hw - s), P(hl, hw)], rise: (q) => (hw - q.y) / s },
        { poly: [P(-hl, -hw), P(hl, -hw), P(hl - s, -hw + s), P(-hl + s, -hw + s)], rise: (q) => (hw + q.y) / s },
        { poly: [P(hl, -hw), P(hl, hw), P(hl - s, hw - s), P(hl - s, -hw + s)], rise: (q) => (hl - q.x) / s },
        { poly: [P(-hl, -hw), P(-hl + s, -hw + s), P(-hl + s, hw - s), P(-hl, hw)], rise: (q) => (hl + q.x) / s },
      ];
      if (s < hw - 1e-6) {
        regions.push({ poly: [P(-hl + s, -hw + s), P(hl - s, -hw + s), P(hl - s, hw - s), P(-hl + s, hw - s)], rise: () => 1 });
      }
    }
  }
  const world = (q: P2): P2 => add2(add2(c, mul2(u, q.x * big)), mul2(v, q.y * big));
  const local = (p: P2): P2 => ({ x: dot2(sub2(p, c), u), y: dot2(sub2(p, c), v) });
  for (const region of regions) {
    const poly = region.poly.map(world);
    if (!(Math.abs(signedArea(poly)) > 1e-6)) continue;
    const clipped = intersection([outline], [polygon(poly)]);
    const z = (p: P2) => top + h * clamp01(region.rise(local(p)));
    for (const part of clipped) {
      const r = ccw(part.outer);
      if (!(r.length >= 3 && Math.abs(signedArea(r)) > 0.01)) continue;
      m.begin();
      for (const t of constrainedDelaunay(r)) {
        m.tri({ x: t[0].x, y: t[0].y, z: z(t[0]) }, { x: t[1].x, y: t[1].y, z: z(t[1]) }, { x: t[2].x, y: t[2].y, z: z(t[2]) }, { x: 0, y: 0, z: 1 }, colour);
        m.tri({ x: t[0].x, y: t[0].y, z: bottom }, { x: t[1].x, y: t[1].y, z: bottom }, { x: t[2].x, y: t[2].y, z: bottom }, { x: 0, y: 0, z: -1 }, colour);
      }
      for (let i = 0; i < r.length; i++) {
        const a = r[i]!;
        const b = r[(i + 1) % r.length]!;
        if (!(z(a) > bottom + 1e-6 || z(b) > bottom + 1e-6)) continue;
        const o = outward(a, b);
        const onEdge = boundaryDistance(outline, mul2(add2(a, b), 0.5)) < 1e-4;
        const gable = onEdge && (z(a) > top + 1e-3 || z(b) > top + 1e-3);
        const pts: V3[] = [];
        for (const p of [{ x: a.x, y: a.y, z: bottom }, { x: b.x, y: b.y, z: bottom }, { x: b.x, y: b.y, z: z(b) }, { x: a.x, y: a.y, z: z(a) }]) {
          const last = pts[pts.length - 1];
          if (!last || Math.sqrt((last.x - p.x) ** 2 + (last.y - p.y) ** 2 + (last.z - p.z) ** 2) > 1e-9) pts.push(p);
        }
        m.face(pts, o, gable ? wall : colour);
      }
    }
  }
}
