// The frame of a glass solid and a wall's pilasters, TileKit's `glazing`
// and `pilasters` of `Model+Walls`: a glass mass, box or cylinder framed at
// the caricature's scale (rails at its foot and top, a band a storey, a post
// at every corner, mullions between), and vertical strips standing proud of
// a wall, never on an opening.

import type { Pilasters } from "../LandmarkRecipe.ts";
import { Caricature } from "../Caricature.ts";
import { type P2, len2, sub2, div2 } from "../Vec.ts";
import { grown, outward } from "../Plan.ts";
import { Palette } from "../../palette/Palette.ts";
import type { Model } from "./Model.ts";
import { type WallCut, proud } from "./Walls.ts";
import { band } from "./Mass.ts";
import { roundHalfAway } from "./Windows.ts";

/** The glazing of a glass solid: solids of their own, so the union joins them to the glass. */
export function glazing(
  m: Model, ring: readonly P2[], z0: number, z1: number,
  storey: number = Caricature.glazingStorey, spacing?: number, frame?: string,
): void {
  if (!(z1 - z0 > 0.5 && ring.length >= 3)) return;
  const colour = (frame !== undefined && !Palette.isGlass(frame) ? frame : undefined) ?? "lm_dark";
  const step = Math.max(0.5, spacing ?? Caricature.mullionStep);
  const mull = Caricature.mullion;
  const out = Caricature.mullionProud;
  const rail = Math.min(Caricature.glassRail, (z1 - z0) / 4);
  const outer = grown(ring, out);
  // The frame: a rail along the foot and the top, a band at every storey line between.
  band(m, ring, outer, z0, z0 + rail, colour);
  band(m, ring, outer, z1 - rail, z1, colour);
  const bands = Math.max(0, Math.trunc(Math.floor((z1 - z0) / storey)));
  for (let k = 1; k <= Math.max(1, bands); k++) {
    if (!(k <= bands && z0 + storey * k < z1 - rail - mull)) continue;
    const z = z0 + storey * k;
    band(m, ring, outer, z - mull / 2, z + mull / 2, colour);
  }
  // A post at every corner, mullions between: a corner of a round ring is a mullion.
  const round = ring.length > 8;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const len = len2(sub2(b, a));
    if (!(len > 1e-6)) continue;
    const d = div2(sub2(b, a), len);
    const o = outward(a, b);
    const o2 = { x: o.x, y: o.y };
    const post = round ? mull : Caricature.glassPost;
    proud(m, a, d, o2, 0, Math.min(len, post / 2), z0, z1, out, colour);
    proud(m, a, d, o2, Math.max(0, len - post / 2), len, z0, z1, out, colour);
    const n = Math.max(1, Math.trunc(roundHalfAway(len / step)));
    for (let k = 1; k < n; k++) {
      const t = (len * k) / n;
      proud(m, a, d, o2, t - mull / 2, t + mull / 2, z0, z1, out, colour);
    }
  }
}

/** Pilasters along every wall long enough: between the windows when they
 * share the spacing, else spaced from the middle, moved into the nearest
 * gap between the openings they fit in. */
export function pilasters(m: Model, ring: readonly P2[], lo: number, hi: number, p: Pilasters, cuts: readonly WallCut[], wall: string): void {
  if (!(p.spacing > 0.5)) return;
  const width = Math.max(p.width ?? 1.0, Caricature.pilasterWidth);
  const depth = Math.max(p.depth ?? 0.3, Caricature.proud);
  const colour = p.colour ?? wall;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const len = len2(sub2(b, a));
    if (!(len > p.spacing + width)) continue;
    const d = div2(sub2(b, a), len);
    const o = outward(a, b);
    const o2 = { x: o.x, y: o.y };
    const n = Math.trunc((len - 1) / p.spacing);
    const ops = cuts.filter((c) => c.edge === i).map((c) => [c.t0 - 0.3, c.t1 + 0.3] as const).sort((x, y) => x[0] - y[0]);
    const gaps: [number, number][] = [];
    let from = 0.2;
    for (const op of ops) {
      if (op[0] - from >= width) gaps.push([from, op[0]]);
      from = Math.max(from, op[1]);
    }
    if (len - 0.2 - from >= width) gaps.push([from, len - 0.2]);
    const count = Math.max(n, 1);
    const placed: number[] = [];
    const fit = (g: readonly [number, number], ideal: number) => Math.max(g[0] + width / 2, Math.min(g[1] - width / 2, ideal));
    for (let k = 0; k < count; k++) {
      const ideal = len / 2 + (k - (count - 1) / 2) * p.spacing;
      let gap: [number, number] | undefined;
      for (const g of gaps) if (!gap || Math.abs(fit(g, ideal) - ideal) < Math.abs(fit(gap, ideal) - ideal)) gap = g;
      if (!gap) continue;
      const t = fit(gap, ideal);
      if (!(Math.abs(t - ideal) <= p.spacing * 0.5 && !placed.some((q) => Math.abs(q - t) < width + 0.3))) continue;
      placed.push(t);
    }
    for (const t of placed) proud(m, a, d, o2, t - width / 2, t + width / 2, lo, hi, depth, colour);
  }
}
