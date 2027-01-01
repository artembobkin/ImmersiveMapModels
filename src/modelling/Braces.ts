// A lattice made of bars is refused. On the map hundreds of crossing bars are a shimmer, whatever they
// cost, and a stylised model tells an iron tower by its legs, arches and platforms as closed solids. A
// bar is known by its shape: long, thin and sloping, as a lattice's braces are. Columns stand, rails
// and mullions lie, and a few struts or a roof's hips are no lattice.

import type { V3 } from "../generator/Vec.ts";
import { cross3, dot3, len3, sub3 } from "../generator/Vec.ts";
import type { Face } from "../generator/model/Model.ts";

/** The most thin sloping bars a model may have. */
export const mostBraces = 24;

/** A bar is this long at least in metres, this many times as long as it is thick, and leans by between these sines. */
const long = 3, slender = 6, leaning = [0.2, 0.97] as const;

/** How many solids are thin sloping bars. */
export function braces(faces: readonly Face[]): number {
  const solids = new Map<number, Face[]>();
  for (const face of faces) {
    const solid = solids.get(face.solid);
    if (solid) solid.push(face);
    else solids.set(face.solid, [face]);
  }
  let count = 0;
  for (const solid of solids.values()) {
    // A bar is a few flat sides. What has many is a form of its own.
    if (solid.length > 60) continue;
    const points = solid.flatMap((f) => [f.a, f.b, f.c]), from = points[0]!;
    const farthest = (p: V3) => points.reduce((best, q) => (len3(sub3(q, p)) > len3(sub3(best, p)) ? q : best), p);
    const end = farthest(from), axis = sub3(farthest(end), end), length = len3(axis);
    if (length < long) continue;
    const lean = Math.abs(axis.z) / length;
    if (lean < leaning[0] || lean > leaning[1]) continue;
    const volume = Math.abs(solid.reduce((sum, f) => sum + dot3(sub3(f.a, from), cross3(sub3(f.b, from), sub3(f.c, from))), 0)) / 6;
    // A wide plate is thin one way alone: a panel on a wall, no bar.
    const reach = Math.max(...points.map((p) => len3(cross3(sub3(p, end), axis)) / length));
    if (length > slender * Math.sqrt(volume / length) && reach < length / slender) count++;
  }
  return count;
}
