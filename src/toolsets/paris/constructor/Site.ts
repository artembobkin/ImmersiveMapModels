// Where a building stands: its outline with its courtyards, and of each side whether it looks on a street, on a
// yard, or is shut against the neighbour. All of it is the map's, so nobody has to say it.

import { contains } from "../../../generator/geometry/Measures.ts";
import { polygon, type Polygon } from "../../../generator/geometry/Planar.ts";
import { signedArea, type P2 } from "../../../generator/Vec.ts";
import type { Ground } from "../../Toolset.ts";
import type { Side } from "./Language.ts";

export interface Site extends Ground {
  /** Its storeys, the one in the roof too, as the map counts them or its height gives. */
  levels: number;
  onStreet: boolean;
  /** What a stretch of wall from a to b is, the building to its left. */
  side(a: P2, b: P2, yard: boolean): Side;
  /** A number from 0 to 1 that is the building's own, another for each `n`. */
  seed(n: number): number;
}

export function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** How far along a ray from p by d the segment a b is met, none when it is not. */
function met(p: P2, d: P2, a: P2, b: P2): number {
  const ex = b.x - a.x, ey = b.y - a.y, k = d.x * ey - d.y * ex;
  if (Math.abs(k) < 1e-9) return Infinity;
  const t = ((a.x - p.x) * ey - (a.y - p.y) * ex) / k, s = ((a.x - p.x) * d.y - (a.y - p.y) * d.x) / k;
  return t > 0 && s >= 0 && s <= 1 ? t : Infinity;
}

export function siteOf(ground: Ground): Site {
  const { outer, neighbours, streets, tags } = ground;
  const xs = outer.map((p) => p.x), ys = outer.map((p) => p.y), room = 60;
  const box = { x0: Math.min(...xs) - room, x1: Math.max(...xs) + room, y0: Math.min(...ys) - room, y1: Math.max(...ys) + room };
  const near = neighbours.filter((r) => r.length >= 3 && r.some((p) => p.x > box.x0 && p.x < box.x1 && p.y > box.y0 && p.y < box.y1)).map((r) => ({ ring: r, shape: polygon(r) as Polygon }));
  const lines = streets.flatMap((l) => l.slice(1).map((q, i) => [l[i]!, q] as const));
  const side = (a: P2, b: P2, yard: boolean): Side => {
    const len = Math.hypot(b.x - a.x, b.y - a.y), n = { x: (b.y - a.y) / len, y: -(b.x - a.x) / len };
    const at = (t: number, out: number): P2 => ({ x: a.x + (b.x - a.x) * t + n.x * out, y: a.y + (b.y - a.y) * t + n.y * out });
    const shares = [0.1, 0.3, 0.5, 0.7, 0.9];
    if (shares.filter((t) => near.some((o) => contains(o.shape, at(t, 0.9)))).length >= 3) return "party";
    if (yard) return "court";
    const free = shares.slice(1, 4).map((t) => {
      const p = at(t, 0.5), all = [...near.map((o) => o.ring), outer];
      return Math.min(60, ...all.flatMap((r) => r.map((q, i) => met(p, n, q, r[(i + 1) % r.length]!))));
    }).sort((p, q) => p - q)[1]!;
    const street = Math.min(...lines.map(([p, q]) => met(at(0.5, -1), n, p, q)));
    return free >= 45 || (street < 40 && street < free) ? "street" : "court";
  };
  const onStreet = outer.some((a, i) => {
    const b = outer[(i + 1) % outer.length]!;
    return Math.hypot(b.x - a.x, b.y - a.y) > 4 && side(a, b, false) === "street";
  });
  const count = Number(tags["building:levels"]), size = Math.abs(signedArea(outer)) / 2;
  const levels = Number.isFinite(count) && count >= 1 ? Math.round(count)
    : ground.height !== undefined && ground.height > 3 ? Math.max(1, Math.round(ground.height / 3.5))
    : size < 60 ? 1 : onStreet ? 6 : size < 150 ? 2 : 4;
  return { ...ground, levels: Math.min(40, levels), onStreet, side, seed: (n) => hash(`${ground.id}/${n}`) };
}
