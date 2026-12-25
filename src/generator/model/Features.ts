// A recipe's features, TileKit's `Model+Features`: colonnades, pediments,
// statues (a size up under emphasis, and finer), boxes and steps.

import type { Feature } from "../LandmarkRecipe.ts";
import { Caricature } from "../Caricature.ts";
import { type P2, type V3, add2, add3, len2, mul2, neg3, sub2, sub3, div2 } from "../Vec.ts";
import { ccw, chamfered } from "../Plan.ts";
import type { Model } from "./Model.ts";
import { prism } from "./Walls.ts";
import { box } from "./Round.ts";
import { sculpture } from "./Sculptures.ts";

export function feature(m: Model, f: Feature): void {
  const colour = f.colour ?? "lm_white";
  const base = f.base ?? 0;
  const p2 = (v: number[] | undefined): P2 | undefined => (v && v.length === 2 ? { x: v[0]!, y: v[1]! } : undefined);
  switch (f.kind) {
    case "colonnade": {
      const a = p2(f.from);
      const b = p2(f.to);
      const height = f.height;
      if (!a || !b || height === undefined || !(height > 1)) return;
      const r = f.radius ?? 0.6;
      const len = len2(sub2(b, a));
      const n = Math.max(2, f.columns ?? Math.trunc(len / 3) + 1);
      const beam = Math.min(1.0, height * 0.12);
      const d = div2(sub2(b, a), Math.max(len, 1e-9));
      for (let i = 0; i < n; i++) {
        const c = add2(a, mul2(sub2(b, a), i / (n - 1)));
        const ring: P2[] = [];
        for (let k = 0; k < 8; k++) {
          const t = (k / 8) * 2 * Math.PI;
          ring.push(add2(c, mul2({ x: Math.cos(t), y: Math.sin(t) }, r)));
        }
        prism(m, ring, base, base + height - beam, colour);
      }
      const side = mul2({ x: -d.y, y: d.x }, r + 0.3);
      const along = mul2(d, r + 0.3);
      prism(m, ccw([sub2(sub2(a, along), side), sub2(add2(b, along), side), add2(add2(b, along), side), add2(sub2(a, along), side)]),
        base + height - beam, base + height, colour);
      break;
    }
    case "pediment": {
      const a = p2(f.from);
      const b = p2(f.to);
      const height = f.height;
      if (!a || !b || height === undefined || !(height > 0)) return;
      m.begin();
      const len = len2(sub2(b, a));
      const d = div2(sub2(b, a), Math.max(len, 1e-9));
      const n = mul2({ x: d.y, y: -d.x }, f.depth ?? 1.5);
      const mid = mul2(add2(a, b), 0.5);
      const v = (p: P2, z: number): V3 => ({ x: p.x, y: p.y, z });
      const up: V3 = { x: 0, y: 0, z: 1 };
      const dir: V3 = { x: d.x, y: d.y, z: 0 };
      const right: V3 = { x: n.x, y: n.y, z: 0 };
      const an = add2(a, n), bn = add2(b, n), mn = add2(mid, n);
      m.face([v(an, base), v(bn, base), v(mn, base + height)], right, colour);
      m.face([v(a, base), v(b, base), v(mid, base + height)], neg3(right), colour);
      m.face([v(a, base), v(an, base), v(mn, base + height), v(mid, base + height)], sub3(up, dir), colour);
      m.face([v(mid, base + height), v(mn, base + height), v(bn, base), v(b, base)], add3(up, dir), colour);
      m.face([v(a, base), v(b, base), v(bn, base), v(an, base)], neg3(up), colour);
      break;
    }
    case "statue": {
      const at = p2(f.at);
      if (!at) return;
      const k = f.emphasis === true ? m.emphasis : 1;
      const h = (f.height ?? 4) * k;
      const w = (f.width ?? (h * 0.6) / k) * k;
      const heading = ((f.heading ?? 180) * Math.PI) / 180;
      // Facing, and its left.
      const u = { x: Math.sin(heading), y: Math.cos(heading) };
      const v = { x: -u.y, y: u.x };
      let z = base;
      const pedestal = f.pedestal;
      if (pedestal !== undefined && pedestal > 0) {
        // A finial's pedestal is a post, a sculpture's a block.
        const post = ["star", "cross", "crescent", "flame"].includes(f.shape ?? "");
        const side = post ? Math.max(0.15, h * 0.06) : w;
        box(m, at, u, v, side, side, z, z + pedestal, colour);
        z += pedestal;
      }
      // Larger than life, finer: more sides to its round solids.
      m.roundSegments = k > 1 ? 16 : 10;
      sculpture(m, f.shape ?? "figure", at, u, v, z, h, w, colour);
      m.roundSegments = 10;
      break;
    }
    case "box": {
      const ring = (f.polygon ?? []).map(p2).filter((p): p is P2 => p !== undefined);
      const top = f.top;
      if (ring.length < 3 || top === undefined || !(top > base)) return;
      prism(m, chamfered(ccw(ring), Caricature.chamfer), base, top, colour);
      break;
    }
    case "steps": {
      const a = p2(f.from);
      const b = p2(f.to);
      const height = f.height;
      if (!a || !b || height === undefined || !(height > 0)) return;
      // A stack of slabs, the top one at the line, each a step deeper than the one above.
      const len = len2(sub2(b, a));
      const d = div2(sub2(b, a), Math.max(len, 1e-9));
      const n = { x: d.y, y: -d.x };
      const count = Math.max(1, f.count ?? Math.trunc(height / 0.16));
      const depth = f.depth ?? count * 0.35;
      for (let i = 0; i < count; i++) {
        const reach = (depth * (i + 1)) / count;
        const top = base + (height * (count - i)) / count;
        prism(m, ccw([a, b, add2(b, mul2(n, reach)), add2(a, mul2(n, reach))]), base, top, colour);
      }
      break;
    }
    default:
      break;
  }
}

