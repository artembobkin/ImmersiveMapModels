// Edges that look round for a few triangles. An edge is cut by one narrow bevel, and the light goes over it
// from wall to wall while the walls stay flat (`Smooth.ts`, "soft"). `b.soft` is a solid lit so, and
// `b.slab` a plate whose edges are bevelled for it, as finely as each zoom shows.

import { ccw, chamfered } from "../../generator/Plan.ts";
import { sweep } from "../../generator/model/Round.ts";
import type { P2 } from "../../generator/Vec.ts";
import type { Hand } from "../Toolset.ts";

/** A solid through rings of points, or around points, or Manifold's own, its bevels lit as round edges. */
export function soft(hand: Hand, given: unknown): void {
  const a = hand.object(given, "soft"), colour = hand.colour(a["colour"], "soft"), rings = a["rings"], solid = a["solid"];
  if (solid !== undefined) {
    if (solid === null || typeof (solid as { getMesh?: unknown }).getMesh !== "function") throw new Error("soft: solid is a Manifold solid (b.geo.Manifold...)");
    hand.lit("soft", () => hand.add(solid as Parameters<Hand["add"]>[0], colour));
    return;
  }
  if (!Array.isArray(rings) || rings.length < 2 || rings.some((r) => !Array.isArray(r) || r.length < 3 || r.length !== (rings[0] as unknown[]).length)) {
    throw new Error("soft: give `rings`, two at least, each of the same three or more points [[x, y, z], ...], or `solid`");
  }
  const points = rings.map((r) => (r as unknown[]).map((p) => hand.point(p, "soft: rings")));
  if (points.length > 2) {
    hand.lit("soft", () => sweep(hand.model, points, colour));
    return;
  }
  // Between two rings the convex solid is the same form of fewer triangles.
  const hull = hand.wasm.Manifold.hull(points.flat().map((p) => [p.x, p.y, p.z] as [number, number, number]));
  try {
    hand.lit("soft", () => hand.add(hull, colour));
  } finally {
    hull.delete();
  }
}

/** A convex ring drawn in by `by` from every side, corner for corner. */
function drawnIn(ring: readonly P2[], by: number): P2[] {
  const sides = ring.map((p, i) => {
    const q = ring[(i + 1) % ring.length]!, length = Math.hypot(q.x - p.x, q.y - p.y), n = { x: -(q.y - p.y) / length, y: (q.x - p.x) / length };
    return { n, d: n.x * p.x + n.y * p.y + by };
  });
  return sides.map((b, i) => {
    const a = sides[(i + sides.length - 1) % sides.length]!, k = a.n.x * b.n.y - a.n.y * b.n.x;
    return { x: (a.d * b.n.y - b.d * a.n.y) / k, y: (a.n.x * b.d - b.n.x * a.d) / k };
  });
}

/** A plate on a convex plan, its edges round by `round` metres: all of them up close, from zoom 14 not the lower ones,
 * which are not seen from above, and at 13 none. */
export function slab(hand: Hand, given: unknown): void {
  const a = hand.object(given, "slab"), base = hand.number(a["base"], "slab: base"), top = hand.number(a["top"], "slab: top"), round = hand.number(a["round"], "slab: round");
  if (!Array.isArray(a["ring"]) || a["ring"].length < 3) throw new Error("slab: ring is its plan, [[x, y], ...] of three points at least");
  const ring = ccw(a["ring"].map((p) => {
    const q = hand.point([...(Array.isArray(p) ? p : []), 0], "slab: ring");
    return { x: q.x, y: q.y };
  }));
  const turns = (i: number) => {
    const [p, q, r] = [0, 1, 2].map((k) => ring[(i + k) % ring.length]!) as [P2, P2, P2];
    return (q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x);
  };
  if (ring.some((_, i) => turns(i) < 1e-6)) throw new Error("slab: ring is a convex plan, no corner turned in and none on a straight side");
  const shortest = Math.min(...ring.map((p, i) => Math.hypot(ring[(i + 1) % ring.length]!.x - p.x, ring[(i + 1) % ring.length]!.y - p.y)));
  if (!(round > 0 && round * 2 < top - base && round * 4 < shortest)) throw new Error("slab: round is over 0 and under half its height and a quarter of its shortest side, in metres");
  const at = (plan: readonly P2[], z: number) => plan.map((p) => [p.x, p.y, z]);
  // Drawn in evenly from every side, the corners' bevels too, the edge runs round a corner at one width.
  const plan = hand.zoom === 13 ? ring : chamfered(ring, round), inner = hand.zoom === 13 ? ring : drawnIn(plan, round);
  const rings = hand.zoom === 13 ? [at(plan, base), at(plan, top)]
    : [...(hand.zoom === 14 ? [at(plan, base)] : [at(inner, base), at(plan, base + round)]), at(plan, top - round), at(inner, top)];
  soft(hand, { rings, colour: a["colour"] });
}
