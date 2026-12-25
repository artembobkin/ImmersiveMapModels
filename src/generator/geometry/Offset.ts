// The raw offset curve of a ring as GEOS's OffsetSegmentGenerator draws it
// for a buffer of `quadSegs: 1`, the only one the generator asks for: every
// edge moved `d` to its right (outward for a counter-clockwise ring, inward
// for a clockwise hole), an outside corner joined by a mitre (bevelled at
// the mitre limit's distance past it, as GEOS's limited mitre) or by a round
// join of one segment a quadrant (a bevel, with one middle point past a turn
// of 135 degrees), an inside corner through the corner itself. The rings
// drawn here are then united with the positive fill rule (Planar.ts), which
// leaves the buffer. (clipper2-js's own offset is wrong in 1.2.4: a square
// grown by a mitre comes back with a corner missing.)

import type { P2 } from "../Vec.ts";
import { intersectSegments } from "./Robust.ts";

export type OffsetJoin = "round" | "mitre";

export function offsetRingCounted(ring: readonly P2[], d: number, join: OffsetJoin, mitreLimit: number): { curve: P2[]; firstJoin: number } {
  const result = offsetRingInner(ring, d, join, mitreLimit);
  return result;
}

function offsetRingInner(ring: readonly P2[], d: number, join: OffsetJoin, mitreLimit: number): { curve: P2[]; firstJoin: number } {
  // Repeated points out: an edge of no length has no direction.
  const pts: P2[] = [];
  for (const p of ring) {
    const last = pts[pts.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) pts.push(p);
  }
  while (pts.length > 1 && pts[0]!.x === pts[pts.length - 1]!.x && pts[0]!.y === pts[pts.length - 1]!.y) pts.pop();
  const n = pts.length;
  if (n < 3) return { curve: [], firstJoin: 0 };
  const normals: P2[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const l = Math.sqrt(dx * dx + dy * dy);
    normals.push({ x: dy / l, y: -dx / l });
  }
  const out: P2[] = [];
  const at = (p: P2, nn: P2, k: number): P2 => ({ x: p.x + nn.x * k, y: p.y + nn.y * k });
  let firstJoin = 0;
  for (let i = 0; i < n; i++) {
    if (i === 1) firstJoin = out.length;
    const p = pts[i]!;
    const n1 = normals[(i + n - 1) % n]!;
    const n2 = normals[i]!;
    const a = at(p, n1, d);
    const b = at(p, n2, d);
    // The edges' directions are the normals turned back: e = (-n.y, n.x).
    const cross = n1.x * n2.y - n1.y * n2.x;
    const cos = n1.x * n2.x + n1.y * n2.y;
    if (Math.abs(cross) < 1e-12 && cos > 0) {
      out.push(a);
      continue;
    }
    // A left turn grows outward for d > 0: an outside corner, joined.
    const outside = cross * d < 0 ? false : true;
    if (!outside) {
      // GEOS's inside turn: where the two offset edges cross, that point;
      // else toward the corner by half (its closing segments, factor 1).
      const prevPt = pts[(i + n - 1) % n]!;
      const nextPt = pts[(i + 1) % n]!;
      const s0 = at(prevPt, n1, d);
      const e1 = at(nextPt, n2, d);
      const cross0 = crossing(s0, a, b, e1);
      if (cross0) out.push(cross0);
      else if (Math.hypot(a.x - b.x, a.y - b.y) < Math.abs(d) * 1e-3) out.push(a);
      else out.push(a, { x: (a.x + p.x) / 2, y: (a.y + p.y) / 2 }, { x: (b.x + p.x) / 2, y: (b.y + p.y) / 2 }, b);
      continue;
    }
    if (join === "mitre") {
      const ratio = 1 / Math.sqrt((1 + cos) / 2);
      if (cos > -1 + 1e-12 && ratio <= mitreLimit) {
        out.push(at(p, { x: n1.x + n2.x, y: n1.y + n2.y }, d / (1 + cos)));
      } else {
        // Bevelled at the mitre limit's distance along the bisector.
        const s = Math.sign(d);
        let wx = n1.x + n2.x, wy = n1.y + n2.y;
        const wl = Math.sqrt(wx * wx + wy * wy);
        if (wl < 1e-12) {
          wx = -n1.y;
          wy = n1.x;
        } else {
          wx /= wl;
          wy /= wl;
        }
        const limit = mitreLimit * Math.abs(d);
        const mid = { x: p.x + wx * limit * s, y: p.y + wy * limit * s };
        // Half the interior angle's sine is the turn's half cosine.
        const half = Math.abs(d) - limit * Math.sqrt(Math.max(0, (1 + cos) / 2));
        const t = { x: -wy, y: wx };
        const e1 = { x: mid.x + t.x * half, y: mid.y + t.y * half };
        const e2 = { x: mid.x - t.x * half, y: mid.y - t.y * half };
        const near = (q: P2) => (q.x - a.x) ** 2 + (q.y - a.y) ** 2;
        if (near(e1) <= near(e2)) out.push(e1, e2);
        else out.push(e2, e1);
      }
      continue;
    }
    // Round, one segment a quadrant: GEOS's fillet of int(angle / quantum + 0.5) segments.
    const angle = Math.atan2(Math.abs(cross), cos);
    const segs = Math.trunc(angle / (Math.PI / 2) + 0.5);
    out.push(a);
    if (segs >= 2) {
      const step = angle / segs;
      const dir = cross > 0 ? 1 : -1;
      for (let k = 1; k < segs; k++) {
        const r = dir * k * step;
        const nn = { x: n1.x * Math.cos(r) - n1.y * Math.sin(r), y: n1.x * Math.sin(r) + n1.y * Math.cos(r) };
        out.push(at(p, nn, d));
      }
    }
    out.push(b);
  }
  return { curve: out, firstJoin: n === 1 ? out.length : firstJoin };
}

/** Where segment p1-p2 crosses segment q1-q2, if it does (ends included). */
function crossing(p1: P2, p2: P2, q1: P2, q2: P2): P2 | undefined {
  const li = intersectSegments(p1, p2, q1, q2);
  return li.count >= 1 ? li.points[0] : undefined;
}
