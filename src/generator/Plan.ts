// The plan's small helpers, TileKit's `LandmarkGenerator+Plan`: a ring
// counter-clockwise, chamfered, grown, and which way an edge looks.

import { type P2, type V3, signedArea } from "./Vec.ts";
import { buffer, largest, polygon } from "./geometry/Planar.ts";

/** A ring counter-clockwise, its closing point dropped. */
export function ccw(ring: readonly P2[]): P2[] {
  const r = [...ring];
  if (r.length > 1) {
    const a = r[0]!;
    const b = r[r.length - 1]!;
    if (Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2) < 1e-9) r.pop();
  }
  return signedArea(r) < 0 ? r.reverse() : r;
}

/** A counter-clockwise ring with every convex corner turning more than 25
 * degrees cut across, `c` along each of its edges (a third of the shorter
 * edge at most). A concave corner is left as it is. */
export function chamfered(ring: readonly P2[], c: number): P2[] {
  const n = ring.length;
  if (n < 3 || c <= 0.01) return [...ring];
  const out: P2[] = [];
  for (let i = 0; i < n; i++) {
    const p = ring[(i + n - 1) % n]!;
    const q = ring[i]!;
    const r = ring[(i + 1) % n]!;
    const a = { x: q.x - p.x, y: q.y - p.y };
    const b = { x: r.x - q.x, y: r.y - q.y };
    const la = Math.sqrt(a.x * a.x + a.y * a.y);
    const lb = Math.sqrt(b.x * b.x + b.y * b.y);
    if (!(la > 1e-6 && lb > 1e-6)) {
      out.push(q);
      continue;
    }
    const cross = a.x * b.y - a.y * b.x;
    const turn = (Math.atan2(cross, a.x * b.x + a.y * b.y) * 180) / Math.PI;
    if (!(turn > 25)) {
      out.push(q);
      continue;
    }
    const d = Math.min(c, la / 3, lb / 3);
    if (!(d > 0.05)) {
      out.push(q);
      continue;
    }
    out.push({ x: q.x - (a.x / la) * d, y: q.y - (a.y / la) * d });
    out.push({ x: q.x + (b.x / lb) * d, y: q.y + (b.y / lb) * d });
  }
  return out;
}

/** A counter-clockwise ring grown outward by `d`, mitred at its corners. */
export function grown(ring: readonly P2[], d: number): P2[] {
  const g = largest(buffer([polygon(ring)], d, "mitre"));
  return g ? ccw(g.outer) : [...ring];
}

/** Which way an edge of a counter-clockwise ring looks: its right. */
export function outward(a: P2, b: P2): V3 {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = Math.max(Math.sqrt(dx * dx + dy * dy), 1e-9);
  return { x: dy / l, y: -dx / l, z: 0 };
}

