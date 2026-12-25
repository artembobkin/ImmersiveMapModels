// A mass's roof, TileKit's `roof`, `vault` and `loft` of `Model+Roofs`: a
// flat roof's parapet with its light rim, a loft of a profile (dome, onion,
// spire, pyramid), a barrel vault along the outline's long side (glazed with
// ribs and rails in a glass colour), and the pitched roofs of `Planes.ts`.

import type { Roof } from "../LandmarkRecipe.ts";
import { Caricature } from "../Caricature.ts";
import { type P2, type V3, add2, add3, len2, mean2, mul2, mul3, sub2 } from "../Vec.ts";
import { grown, outward } from "../Plan.ts";
import { centroid, polygon } from "../geometry/Planar.ts";
import { minimumRotatedRectangle } from "../geometry/Hull.ts";
import { Palette } from "../../palette/Palette.ts";
import type { Model } from "./Model.ts";
import { prism } from "./Walls.ts";
import { band } from "./Mass.ts";
import { hipped, planes } from "./Planes.ts";
import { sweep, tube } from "./Round.ts";
import { roundHalfAway } from "./Windows.ts";

const sameRing = (a: readonly P2[], b: readonly P2[]) => a.length === b.length && a.every((p, i) => p.x === b[i]!.x && p.y === b[i]!.y);

/** The roof over a mass: flat (a parapet always), a loft, a vault, or
 * planes with eaves reaching `overhang` beyond the walls and a fascia.
 * `plain` is its shape alone, for the farthest zoom: no parapet, no eaves, a
 * dome and an onion of fewer rings. */
export function roof(m: Model, ring: readonly P2[], top: number, r: Roof | undefined, wall: string, plain = false): void {
  if (!r || r.shape === "flat") {
    if (plain) return;
    // The body's own ceiling is the flat roof. A parapet is a band on it,
    // its top a light rim that outlines the building from above.
    const p = Math.max(r?.parapet ?? 0, Caricature.parapet);
    const inner = grown(ring, -0.45);
    if (inner.length >= 3 && !sameRing(inner, ring)) band(m, inner, ring, top, top + p, wall, [], "rim");
    else prism(m, ring, top, top + p, wall);
    return;
  }
  const colour = r.colour ?? "lm_green";
  const c = centroid(polygon(ring));
  const rad = ring.map((q) => len2(sub2(q, c))).reduce((s, v) => s + v, 0) / ring.length;
  switch (r.shape) {
    case "dome": {
      const h = r.height ?? rad;
      loft(m, ring, c, top, (plain ? [0, 2.5, 5] : [0, 1, 2, 3, 4, 5]).map((k) => {
        const a = ((Math.PI / 2) * k) / 5;
        return [Math.cos(a), h * Math.sin(a)] as const;
      }), colour);
      break;
    }
    case "onion": {
      const h = r.height ?? rad * 2.2;
      const prof = plain ? ([[1, 0], [1.2, 0.35], [0, 1]] as const) : ([[1, 0], [1.25, 0.22], [1.2, 0.42], [0.85, 0.6], [0.45, 0.76], [0.15, 0.9], [0, 1]] as const);
      loft(m, ring, c, top, prof.map(([s, k]) => [s, k * h] as const), colour);
      break;
    }
    case "spire":
      loft(m, ring, c, top, [[1, 0], [0, r.height ?? rad * 4]], colour);
      break;
    case "pyramidal":
      loft(m, ring, c, top, [[1, 0], [0, r.height ?? rad * 0.8]], colour);
      break;
    case "vault":
      vault(m, ring, top, r.height, colour);
      break;
    case "gabled":
    case "skillion": {
      // The roof a closed solid: its slopes and gables over a flat underside,
      // with a fascia around the eaves when they overhang.
      m.begin();
      const over = !plain && (r.overhang ?? 0.6) > 0.05 ? Math.max(r.overhang ?? 0.6, Caricature.eaves) : 0;
      if (!(over > 0.05)) {
        planes(m, ring, top, r.shape, r.height, colour, wall, top);
        return;
      }
      planes(m, grown(ring, over), top + Caricature.fascia, r.shape, r.height, colour, wall, top);
      break;
    }
    default: {
      // Hipped and mansard: every edge of the outline an eave.
      const over = !plain && (r.overhang ?? 0.6) > 0.05 ? Math.max(r.overhang ?? 0.6, Caricature.eaves) : 0;
      const eave = over > 0.05 ? grown(ring, over) : [...ring];
      const fascia = over > 0.05 ? Caricature.fascia : 0;
      hipped(m, eave, top + fascia, r.height, r.shape === "mansard", colour, top);
    }
  }
}

/** A barrel vault along the outline's long side: a half-ellipse across its
 * smallest rectangle, one closed solid on the flat underside, in a glass
 * colour with an arch of ribs every few metres and rails along it. */
export function vault(m: Model, ring: readonly P2[], top: number, height: number | undefined, colour: string): void {
  const rect = minimumRotatedRectangle(ring);
  if (rect.length !== 4) {
    m.cap(ring, top, true, colour);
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
  const h = Math.max(0.5, height ?? hw);
  const n = 12;
  const profile = (x: number): V3[] => {
    const out: V3[] = [];
    for (let k = 0; k <= n; k++) {
      const a = (Math.PI * k) / n;
      const p = add2(add2(c, mul2(u, x)), mul2(v, hw * Math.cos(a)));
      out.push({ x: p.x, y: p.y, z: top + h * Math.sin(a) });
    }
    return out;
  };
  sweep(m, [profile(-hl), profile(hl)], colour);
  if (!Palette.isGlass(colour)) return;
  const frame = "lm_dark";
  const r = Caricature.vaultRib;
  const count = Math.max(1, Math.trunc(roundHalfAway((2 * hl) / Caricature.vaultRibStep)));
  for (let k = 0; k <= count; k++) {
    const arc = profile(-hl + (2 * hl * k) / count);
    for (let j = 0; j < n; j++) tube(m, arc[j]!, arc[j + 1]!, r, r, frame, 6);
  }
  for (const a of [0, Math.PI / 2, Math.PI]) {
    const p0 = add2(sub2(c, mul2(u, hl)), mul2(v, hw * Math.cos(a)));
    const p1 = add2(add2(c, mul2(u, hl)), mul2(v, hw * Math.cos(a)));
    tube(m, { x: p0.x, y: p0.y, z: top + h * Math.sin(a) }, { x: p1.x, y: p1.y, z: top + h * Math.sin(a) }, r, r, frame, 6);
  }
}

/** Rings of the outline drawn in toward its centre, each (scale, rise),
 * joined by faces: a dome, an onion, a spire. A last scale of 0 is a point,
 * else the top is capped flat. */
export function loft(m: Model, ring: readonly P2[], c: P2, top: number, profile: readonly (readonly [number, number])[], colour: string): void {
  const at = (p: P2, k: number): V3 => {
    const q = add2(c, mul2(sub2(p, c), profile[k]![0]));
    return { x: q.x, y: q.y, z: top + profile[k]![1] };
  };
  m.begin();
  const first = profile[0]!;
  if (first[0] > 1e-6) m.cap(ring.map((p) => add2(c, mul2(sub2(p, c), first[0]))), top + first[1], false, colour);
  for (let k = 0; k < profile.length - 1; k++) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const hint = add3(mul3(outward(a, b), 1), { x: 0, y: 0, z: profile[k + 1]![0] < profile[k]![0] ? 0.2 : -0.2 });
      const pts: V3[] = [];
      for (const p of [at(a, k), at(b, k), at(b, k + 1), at(a, k + 1)]) {
        const last = pts[pts.length - 1];
        if (!last || Math.sqrt((last.x - p.x) ** 2 + (last.y - p.y) ** 2 + (last.z - p.z) ** 2) > 1e-6) pts.push(p);
      }
      m.face(pts, hint, colour);
    }
  }
  const last = profile[profile.length - 1];
  if (last && last[0] > 1e-6) m.cap(ring.map((p) => add2(c, mul2(sub2(p, c), last[0]))), top + last[1], true, colour);
}
