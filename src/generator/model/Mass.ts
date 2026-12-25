// A mass of a recipe built, TileKit's `Model+Mass`: its body a closed solid
// from base to top (the walls with their openings, plain strips behind the
// plinth and the cornice, a floor and a ceiling), then the plinth, the
// cornice's three steps, the glazing, pilasters and string courses as closed
// solids of their own, and its roof. And a band, a closed ring of material
// around a body, cut in pieces around the openings it would cross.

import type { Mass } from "../LandmarkRecipe.ts";
import { Caricature } from "../Caricature.ts";
import { type P2, add2, len2, mul2, sub2, div2 } from "../Vec.ts";
import { ccw, grown, outward } from "../Plan.ts";
import { boundaryDistance, polygon } from "../geometry/Planar.ts";
import { Palette } from "../../palette/Palette.ts";
import type { Model } from "./Model.ts";
import { type WallCut, place, prism, walls } from "./Walls.ts";
import { glazing, pilasters } from "./Glazing.ts";
import { roof } from "./Roofs.ts";

export function mass(m: Model, ring: readonly P2[], ms: Mass): void {
  const plinth = ms.plinth ? Math.min(Math.max(ms.plinth.height, Caricature.plinthHeight), (ms.top - ms.base) * 0.4) : 0;
  const cornice = ms.cornice ? Math.min(Math.max(ms.cornice.height, Caricature.corniceHeight), (ms.top - ms.base) * 0.3) : 0;
  const lo = ms.base + plinth;
  const hi = ms.top - cornice;
  const doors = place(ms.doors ?? [], ring);
  m.begin();
  // The wall from the mass's foot, its doors cut from the ground through
  // the plinth, its windows laid from the plinth's top.
  const cuts = walls(m, ring, ms.base, hi, ms.colour, ms.windows, doors, lo);
  if (cornice > 0) walls(m, ring, hi, ms.top, ms.colour);
  m.cap(ring, ms.base, false, ms.colour);
  const flat = ms.roof === undefined || ms.roof.shape === "flat";
  m.cap(ring, ms.top, true, flat ? (ms.roof?.colour ?? "lm_roof") : ms.colour);
  // The plinth, broken where a door goes through it.
  if (ms.plinth && plinth > 0) {
    band(m, ring, grown(ring, Math.max(ms.plinth.depth ?? 0.15, Caricature.proud)), ms.base, lo, ms.plinth.colour ?? "lm_stone", cuts);
  }
  if (ms.cornice && cornice > 0) {
    // A profile of steps up and out: a bed moulding, a corona, a cymatium.
    const depth = Math.max(ms.cornice.depth ?? 0.4, Caricature.corniceDepth);
    let z = hi;
    for (const step of Caricature.corniceSteps) {
      const z1 = Math.min(ms.top, z + cornice * step.height);
      band(m, ring, grown(ring, depth * step.depth), z, z1, ms.cornice.colour ?? "lm_white");
      z = z1;
    }
  }
  if (Palette.isGlass(ms.colour)) {
    const storey = ms.windows ? Math.max(2, (hi - lo) / ms.windows.storeys) : Caricature.glazingStorey;
    glazing(m, ring, lo, hi, storey, ms.mullions, ms.frame);
  }
  if (ms.pilasters) pilasters(m, ring, lo, hi, ms.pilasters, cuts, ms.colour);
  const b = ms.bands;
  const w = ms.windows;
  if (b && w && w.storeys >= 2) {
    const storey = (hi - lo) / w.storeys;
    const out = grown(ring, Math.max(b.depth ?? 0.15, Caricature.proud));
    const height = Math.max(b.height, Caricature.bandHeight);
    for (let k = 1; k < w.storeys; k++) {
      const z = lo + storey * k - height / 2;
      band(m, ring, out, z, z + height, b.colour ?? "lm_white", cuts);
    }
  }
  roof(m, ring, ms.top, ms.roof, ms.colour);
}

/** A closed ring of material around a body, from `inner` out to `outer`,
 * `z0` to `z1`: a plinth, a cornice, a string course. Cut around the
 * openings it would cross: the band in pieces, one a wall between its
 * openings, a piece at a wall's end reaching past the corner so the pieces
 * of two walls overlap there and the union joins them. */
export function band(
  m: Model, inner: readonly P2[], outer: readonly P2[], z0: number, z1: number, colour: string,
  cuts: readonly WallCut[] = [], top?: string,
): void {
  const crossing = cuts.filter((c) => c.z1 > z0 && c.z0 < z1);
  if (crossing.length > 0) {
    const depth = boundaryDistance(polygon(outer), inner[0]!);
    if (!(depth > 0.02)) return;
    for (let i = 0; i < inner.length; i++) {
      const a = inner[i]!;
      const b = inner[(i + 1) % inner.length]!;
      const len = len2(sub2(b, a));
      if (!(len > 1e-6)) continue;
      const d = div2(sub2(b, a), len);
      const o = outward(a, b);
      const o2 = { x: o.x, y: o.y };
      const spans = crossing
        .filter((c) => c.edge === i)
        .map((c) => [Math.max(0, c.t0 - 0.25), Math.min(len, c.t1 + 0.25)] as const)
        .sort((x, y) => x[0] - y[0]);
      let from = 0;
      const pieces: [number, number][] = [];
      for (const sp of spans) {
        if (sp[0] - from > 0.05) pieces.push([from, sp[0]]);
        from = Math.max(from, sp[1]);
      }
      if (len - from > 0.05) pieces.push([from, len]);
      for (const [t0, t1] of pieces) {
        const s0 = t0 < 1e-6 ? -depth : t0;
        const s1 = t1 > len - 1e-6 ? len + depth : t1;
        const p0 = add2(a, mul2(d, s0));
        const p1 = add2(a, mul2(d, s1));
        prism(m, ccw([p0, p1, add2(p1, mul2(o2, depth)), add2(p0, mul2(o2, depth))]), z0, z1, colour);
      }
    }
    return;
  }
  m.begin();
  walls(m, outer, z0, z1, colour);
  walls(m, [...inner].reverse(), z0, z1, colour);
  m.cap(outer, z1, true, top ?? colour, [inner]);
  m.cap(outer, z0, false, colour, [inner]);
}
