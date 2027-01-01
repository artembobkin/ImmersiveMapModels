// `b.paint`: a flat patch of another colour on a face. What stands out of a wall by less than a metre is
// not seen from the map, and built as a solid it costs its sides and the cuts it makes in the wall.

import type { ModelZoom } from "../../archive/ModelZooms.ts";
import { constrainedDelaunay } from "../../generator/geometry/Triangulate.ts";
import { ccw } from "../../generator/Plan.ts";
import { type P2, type V3, add3, cross3, div3, dot3, len3, mul3, sub3 } from "../../generator/Vec.ts";
import type { Hand } from "../Toolset.ts";

/** How far off its face a painted patch lies by zoom, in metres. The map tells depths apart by some six millionths of
 * the distance and the camera is twice as far a zoom out, so a patch nearer than this would flicker through. */
const paintOff: Readonly<Record<ModelZoom, number>> = { 13: 0.4, 14: 0.2, 15: 0.1, 16: 0.05 };

/** An outline in the face's plane, its front where `out` points, `layer` how many patches it lies over. It is a face of
 * its own just off the one it lies on, as the sheets of windows are, with no sides and nothing cut. */
export function paint(hand: Hand, given: unknown): void {
  const a = hand.object(given, "paint"), colour = hand.colour(a["colour"], "paint");
  if (!Array.isArray(a["points"]) || a["points"].length < 3) throw new Error("paint: points is the patch's outline, three points at least, [[x, y, z], ...]");
  const layer = a["layer"] === undefined ? 0 : hand.number(a["layer"], "paint: layer");
  if (!Number.isInteger(layer) || layer < 0 || layer > 3) throw new Error("paint: layer is 0 to 3, how many patches this one lies over");
  const points = a["points"].map((p) => hand.point(p, "paint: points")), from = points[0]!;
  // Newell's normal: true of any flat outline, a hollow one too.
  const sum = points.reduce((s, p, i) => {
    const q = points[(i + 1) % points.length]!;
    return { x: s.x + (p.y - q.y) * (p.z + q.z - 2 * from.z), y: s.y + (p.z - q.z) * (p.x + q.x - 2 * from.x), z: s.z + (p.x - q.x) * (p.y + q.y - 2 * from.y) };
  }, { x: 0, y: 0, z: 0 });
  const size = len3(sum);
  if (!(size > 1e-6)) throw new Error("paint: the outline has no area");
  const side = Math.sign(dot3(sum, hand.point(a["out"], "paint: out")));
  if (side === 0) throw new Error("paint: out points away from the face, [x, y, z], and here it lies in it");
  const n = mul3(sum, side / size);
  if (points.some((p) => Math.abs(dot3(sub3(p, from), n)) > 0.02)) throw new Error("paint: the outline is not flat. Where the face bends, give a patch for each flat piece of it");
  // The plane's own axes, the first level.
  const level = Math.hypot(n.x, n.y), u: V3 = level > 1e-6 ? div3({ x: -n.y, y: n.x, z: 0 }, level) : { x: 1, y: 0, z: 0 }, v = cross3(n, u);
  const flat = ccw(points.map((p) => ({ x: dot3(sub3(p, from), u), y: dot3(sub3(p, from), v) })));
  const lifted = add3(from, mul3(n, paintOff[hand.zoom] * (layer + 1)));
  const at = (p: P2): V3 => add3(lifted, add3(mul3(u, p.x), mul3(v, p.y)));
  hand.model.begin();
  for (const t of constrainedDelaunay(flat)) hand.model.tri(at(t[0]), at(t[1]), at(t[2]), n, colour);
}
