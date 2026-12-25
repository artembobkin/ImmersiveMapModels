// A recipe's shapes, TileKit's `Model+Shapes`: boxes, cylinders, cones,
// spheres, domes, prisms, lofts, rings and lettering, each placed by its
// frame (where it stands, which way it faces, how it leans), with its copies
// in a row or around a point, and a ring or a sphere under emphasis a size up.

import type { Font } from "opentype.js";
import type { Shape } from "../LandmarkRecipe.ts";
import type { LandmarkSource } from "../LandmarkSource.ts";
import { Caricature, windowDepth } from "../Caricature.ts";
import { type P2, type V3, add2, add3, mean3, mul2, mul3, neg3, sub3, len3 } from "../Vec.ts";
import { ccw } from "../Plan.ts";
import { centroid, polygon } from "../geometry/Planar.ts";
import { constrainedDelaunay } from "../geometry/Triangulate.ts";
import { glyphs } from "../Letters.ts";
import { Palette } from "../../palette/Palette.ts";
import type { Model } from "./Model.ts";
import { place, prism, walls } from "./Walls.ts";
import { glazing } from "./Glazing.ts";
import { loft } from "./Roofs.ts";
import { box, torus } from "./Round.ts";

/** A shape's local frame: its origin at its place on its base, U along its
 * heading, V to the left, W up, tipped by its pitch. */
export interface Frame {
  o: V3;
  U: V3;
  V: V3;
  W: V3;
}

const fp = (f: Frame, a: number, b: number, c: number): V3 => add3(add3(add3(f.o, mul3(f.U, a)), mul3(f.V, b)), mul3(f.W, c));
const fdir = (f: Frame, a: number, b: number, c: number): V3 => add3(add3(mul3(f.U, a), mul3(f.V, b)), mul3(f.W, c));

export function frame(at: P2, base: number, heading: number, pitch: number): Frame {
  const h = (heading * Math.PI) / 180;
  const p = (pitch * Math.PI) / 180;
  const u: V3 = { x: Math.sin(h), y: Math.cos(h), z: 0 };
  const v: V3 = { x: -Math.cos(h), y: Math.sin(h), z: 0 };
  const w: V3 = { x: 0, y: 0, z: 1 };
  return { o: { x: at.x, y: at.y, z: base }, U: add3(mul3(u, Math.cos(p)), mul3(w, Math.sin(p))), V: v, W: sub3(mul3(w, Math.cos(p)), mul3(u, Math.sin(p))) };
}

/** Consecutive points apart by more than `eps`, the rest dropped. */
function distinct(points: readonly V3[], eps: number): V3[] {
  const out: V3[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || len3(sub3(last, p)) > eps) out.push(p);
  }
  return out;
}

/** A shape, with its copies in a row or around a point. */
export function shape(m: Model, s: Shape, source: LandmarkSource, font: Font | undefined): void {
  const at: P2 = s.at && s.at.length === 2 ? { x: s.at[0]!, y: s.at[1]! } : { x: 0, y: 0 };
  let places: [P2, number, number][] = [[at, s.heading ?? 0, 0]];
  const a = s.around;
  if (a && a.count >= 1 && a.centre.length === 2) {
    const c = { x: a.centre[0]!, y: a.centre[1]! };
    places = [];
    for (let k = 0; k < a.count; k++) {
      const turn = (2 * Math.PI * k) / a.count;
      const d = { x: at.x - c.x, y: at.y - c.y };
      const q = add2(c, { x: d.x * Math.cos(turn) + d.y * Math.sin(turn), y: -d.x * Math.sin(turn) + d.y * Math.cos(turn) });
      places.push([q, (s.heading ?? 0) + (turn * 180) / Math.PI, 0]);
    }
  }
  const r = s.repeat;
  if (r && r.count >= 1 && r.step.length === 3) {
    places = places.flatMap((pl) => {
      const out: [P2, number, number][] = [];
      for (let k = 0; k < r.count; k++) out.push([add2(pl[0], mul2({ x: r.step[0]!, y: r.step[1]! }, k)), pl[1], pl[2] + r.step[2]! * k]);
      return out;
    });
  }
  for (const [p, heading, rise] of places) one(m, s, source, font, p, heading, (s.base ?? 0) + rise);
}

function one(m: Model, given: Shape, source: LandmarkSource, font: Font | undefined, at: P2, heading: number, base: number): void {
  m.begin();
  const s: Shape = { ...given };
  // Only a finial standing free, a ring or a ball, grows about its foot.
  if (s.emphasis === true && ["ring", "sphere"].includes(s.kind)) {
    const k = m.emphasis;
    if (s.size) s.size = s.size.map((v) => v * k);
    if (s.radius !== undefined) s.radius *= k;
    if (s.radius_top !== undefined) s.radius_top *= k;
    if (s.height !== undefined) s.height *= k;
    if (s.profile) s.profile = s.profile.map((q) => (q.length === 2 ? [q[0]!, q[1]! * k] : q));
  }
  const colour = s.colour ?? "lm_stone";
  const n = Math.max(3, Math.min(64, s.segments ?? 16));
  const f = frame(at, base, heading, s.pitch ?? 0);
  const circle = (r: number): P2[] => {
    const out: P2[] = [];
    for (let k = 0; k < n; k++) {
      const t = (2 * Math.PI * k) / n;
      out.push({ x: r * Math.cos(t), y: r * Math.sin(t) });
    }
    return out;
  };
  const flat = (q: P2, z = 0): P2 => {
    const w = fp(f, q.x, q.y, z);
    return { x: w.x, y: w.y };
  };
  const ownRing = (): P2[] | undefined => {
    if (s.outline !== undefined) {
      const r = source.ring(s.outline);
      if (r) return ccw(r);
    }
    const poly = s.polygon?.filter((q) => q.length === 2).map((q) => ({ x: q[0]!, y: q[1]! }));
    if (poly && poly.length >= 3) return ccw(poly);
    return undefined;
  };
  switch (s.kind) {
    case "text": {
      if (s.text === undefined || s.height === undefined || !(s.height > 0) || !font) return;
      letters(m, font, s.text, s.height, Math.max(0.1, s.depth ?? 0.4), f, colour);
      break;
    }
    case "ring": {
      // Upright, its face toward the heading, its lowest point on the base.
      const radius = s.radius;
      if (radius === undefined || !(radius > 0)) return;
      const thick = Math.max(0.1, s.depth ?? radius * 0.1);
      torus(m, fp(f, 0, 0, radius + thick), f.V, f.W, radius, thick, colour, n, Math.max(4, Math.min(12, Math.trunc(n / 2))));
      break;
    }
    case "box": {
      const size = s.size;
      if (!size || size.length !== 3) return;
      const a = size[0]! / 2, b = size[1]! / 2, c = size[2]!;
      const corners: [number, number][] = [[-a, -b], [a, -b], [a, b], [-a, b]];
      const upright = (s.pitch ?? 0) === 0;
      const ring = ccw(corners.map(([x, y]) => flat({ x, y })));
      if (upright && (s.doors !== undefined || s.windows !== undefined)) {
        // A podium, a porch or a wing drawn as a box takes doors and windows as a mass does.
        walls(m, ring, base, base + c, colour, s.windows, place(s.doors ?? [], ring));
        m.cap(ring, base, false, colour);
        m.cap(ring, base + c, true, colour);
      } else {
        m.face(corners.map(([x, y]) => fp(f, x, y, 0)), fdir(f, 0, 0, -1), colour);
        m.face(corners.map(([x, y]) => fp(f, x, y, c)), fdir(f, 0, 0, 1), colour);
        for (let k = 0; k < 4; k++) {
          const p0 = corners[k]!;
          const p1 = corners[(k + 1) % 4]!;
          const mid = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2] as const;
          m.face([fp(f, p0[0], p0[1], 0), fp(f, p1[0], p1[1], 0), fp(f, p1[0], p1[1], c), fp(f, p0[0], p0[1], c)], fdir(f, mid[0], mid[1], 0), colour);
        }
      }
      // An upright glass box is glazed: a bay, a curtain wall.
      if (Palette.isGlass(colour) && upright) glazing(m, ring, base, base + c, undefined, s.mullions, s.frame);
      break;
    }
    case "cylinder":
    case "cone": {
      if (s.radius === undefined || s.height === undefined) return;
      let r = s.radius;
      let h = s.height;
      let rt = s.kind === "cone" ? (s.radius_top ?? 0) : (s.radius_top ?? r);
      if (s.kind === "cone") {
        // A pinnacle, not a spike: wide enough at the foot, blunt at the tip, not too tall.
        r = Math.max(r, Caricature.spireRadius);
        rt = Math.max(rt, r * Caricature.spireTip);
        h = Math.min(h, r * Caricature.spireAspect);
      }
      const lo = circle(r);
      const hi = circle(rt);
      const w = s.windows;
      if (s.kind === "cylinder" && (s.pitch ?? 0) === 0 && Math.abs(r - rt) < 1e-6 && w && w.storeys >= 1 && h > 1) {
        // A round bay with a ribbon of windows a storey between its parapets.
        const storey = h / w.storeys;
        const bandH = Math.min(Math.max(w.height * Caricature.windowRise, 1.2), storey * 0.65);
        const ring = ccw(lo.map((q) => flat(q)));
        const inner = ccw(circle(Math.max(r - windowDepth, r * 0.6)).map((q) => flat(q)));
        const glass = `${colour}.glass`;
        const post = w.colour ?? "lm_white";
        const postSide = Caricature.mullion;
        for (let k = 0; k < w.storeys; k++) {
          const z0 = base + storey * k, z1 = z0 + storey - bandH, z2 = z0 + storey;
          prism(m, ring, z0, z1, colour);
          prism(m, inner, z1, z2, glass);
          for (const p of inner) box(m, p, { x: 1, y: 0 }, { x: 0, y: 1 }, postSide, postSide, z1, z2, post);
        }
        return;
      }
      for (let k = 0; k < n; k++) {
        const p0 = lo[k]!, p1 = lo[(k + 1) % n]!;
        const q0 = hi[k]!, q1 = hi[(k + 1) % n]!;
        const mid = mul2(add2(p0, p1), 0.5);
        const quad = [fp(f, p0.x, p0.y, 0), fp(f, p1.x, p1.y, 0), fp(f, q1.x, q1.y, h), fp(f, q0.x, q0.y, h)];
        m.face(distinct(quad, 1e-9), fdir(f, mid.x, mid.y, ((r - rt) / Math.max(h, 1e-9)) * r), colour);
      }
      m.face([...lo].reverse().map((q) => fp(f, q.x, q.y, 0)), fdir(f, 0, 0, -1), colour);
      if (rt > 1e-6) m.face(hi.map((q) => fp(f, q.x, q.y, h)), fdir(f, 0, 0, 1), colour);
      // An upright glass cylinder is glazed: a rotunda, a mullion at every segment.
      if (Palette.isGlass(colour) && s.kind === "cylinder" && Math.abs(r - rt) < 1e-6 && (s.pitch ?? 0) === 0) {
        const ring = ccw(lo.map((q) => flat(q)));
        glazing(m, ring, base, base + h, undefined, s.mullions ?? (2 * Math.PI * r) / n, s.frame);
      }
      break;
    }
    case "sphere":
    case "dome": {
      const r = s.radius;
      if (r === undefined) return;
      const bands = Math.max(2, Math.trunc(n / 2));
      const whole = s.kind === "sphere";
      const centre = fp(f, 0, 0, whole ? r : 0);
      const pt = (i: number, j: number): V3 => {
        const phi = whole ? -Math.PI / 2 + (Math.PI * i) / bands : ((Math.PI / 2) * i) / bands;
        const theta = (2 * Math.PI * j) / n;
        return fp(f, r * Math.cos(phi) * Math.cos(theta), r * Math.cos(phi) * Math.sin(theta), (whole ? r : 0) + r * Math.sin(phi));
      };
      for (let i = 0; i < bands; i++) {
        for (let j = 0; j < n; j++) {
          const pts: V3[] = [];
          for (const p of [pt(i, j), pt(i, j + 1), pt(i + 1, j + 1), pt(i + 1, j)]) {
            if (pts.every((q) => len3(sub3(q, p)) > 1e-9)) pts.push(p);
          }
          if (pts.length < 3) continue;
          m.face(pts, sub3(mean3(pts), centre), colour);
        }
      }
      if (!whole) {
        const bottom: V3[] = [];
        for (let j = n - 1; j >= 0; j--) bottom.push(pt(0, j));
        m.face(bottom, fdir(f, 0, 0, -1), colour);
      }
      break;
    }
    case "prism": {
      const outer = ownRing();
      const top = s.top;
      if (!outer || top === undefined || !(top > base)) return;
      const holes = (s.holes ?? []).map((h) => ccw(h.filter((q) => q.length === 2).map((q) => ({ x: q[0]!, y: q[1]! })))).filter((h) => h.length >= 3);
      walls(m, outer, base, top, colour, s.windows, place(s.doors ?? [], outer));
      for (const hole of holes) walls(m, [...hole].reverse(), base, top, colour);
      m.cap(outer, top, true, colour, holes);
      m.cap(outer, base, false, colour, holes);
      break;
    }
    case "loft": {
      const profile = s.profile?.filter((q) => q.length === 2);
      if (!profile || profile.length < 2) return;
      let rr: P2[];
      let c: P2;
      const own = ownRing();
      if (own) {
        rr = own;
        c = centroid(polygon(own));
      } else if (s.radius !== undefined && s.radius > 0) {
        rr = circle(s.radius).map((q) => add2(at, q));
        c = at;
      } else return;
      loft(m, rr, c, base, profile.map((q) => [q[0]!, q[1]!] as const), colour);
      break;
    }
    default:
      break;
  }
}

/** A text's letters as solids, extruded `depth` thick, standing upright on
 * the frame's base and facing its heading, the whole centred on its origin. */
function letters(m: Model, font: Font, text: string, height: number, depth: number, f: Frame, colour: string): void {
  const gs = glyphs(font, text, height);
  const width = gs.reduce((s, g) => s + g.advance, 0);
  let pen = -width / 2;
  // Along the text is the frame's left, up its up, the front toward its heading.
  const p = (u: number, v: number, w: number): V3 => add3(add3(add3(f.o, mul3(f.V, u)), mul3(f.W, v)), mul3(f.U, w));
  for (const g of gs) {
    for (const { outer, holes } of g.letters) {
      m.begin();
      const ring = outer.map((q) => ({ x: q.x + pen, y: q.y }));
      const hs = holes.map((h) => h.map((q) => ({ x: q.x + pen, y: q.y })));
      for (const t of constrainedDelaunay(ring, hs)) {
        m.tri(p(t[0].x, t[0].y, depth), p(t[1].x, t[1].y, depth), p(t[2].x, t[2].y, depth), f.U, colour);
        m.tri(p(t[0].x, t[0].y, 0), p(t[1].x, t[1].y, 0), p(t[2].x, t[2].y, 0), neg3(f.U), colour);
      }
      for (const r of [ring, ...hs]) {
        for (let i = 0; i < r.length; i++) {
          const a = r[i]!;
          const b = r[(i + 1) % r.length]!;
          const d = { x: b.x - a.x, y: b.y - a.y };
          if (!(Math.sqrt(d.x * d.x + d.y * d.y) > 1e-9)) continue;
          // Outward of a counter-clockwise outer ring is its right, and the holes run clockwise.
          const hint = sub3(mul3(f.V, d.y), mul3(f.W, d.x));
          m.face([p(a.x, a.y, 0), p(b.x, b.y, 0), p(b.x, b.y, depth), p(a.x, a.y, depth)], hint, colour);
        }
      }
    }
    pen += g.advance;
  }
}
