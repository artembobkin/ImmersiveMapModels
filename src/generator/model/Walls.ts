// A model's walls, TileKit's `Model+Walls`: the walls of a ring with their
// openings cut in (the rows' windows, hand-placed windows, doors cut from the
// mass's foot through its plinth), each opening's reveals, sill and glass or
// leaf, the portals around the doors and the sills and surrounds around the
// windows. A closed prism, and a block standing proud of a wall.

import type { Door, Windows } from "../LandmarkRecipe.ts";
import { Caricature, glazedArea, openingDepth, windowDepth } from "../Caricature.ts";
import { type P2, type V3, add2, dot2, len2, mean2, mul2, sub2, div2 } from "../Vec.ts";
import { ccw, outward } from "../Plan.ts";
import { constrainedDelaunay } from "../geometry/Triangulate.ts";
import { Palette } from "../../palette/Palette.ts";
import type { Model } from "./Model.ts";
import { facadeWindows, opening } from "./Windows.ts";
import { glazing } from "./Glazing.ts";

/** An opening cut into a wall, in (along, up): its ring, how deep, what is at its back. */
interface Opening {
  ring: P2[];
  depth: number;
  back: string;
  /** What stands around it along the wall (a door's portal). */
  margin: number;
  /** A window's, which takes a sill and a surround. */
  pane: boolean;
  /** Its reveals' colour on every side, where they are not a window's (a pane of a frame). */
  reveal?: string;
}

/** Whether two openings' rectangles share more than an edge. */
function overlap(a: P2[], b: P2[]): boolean {
  return Math.min(maxX(a), maxX(b)) - Math.max(minX(a), minX(b)) > 1e-6 && Math.min(maxY(a), maxY(b)) - Math.max(minY(a), minY(b)) > 1e-6;
}

/**
 * Openings that overlap made one, the rectangle round them. Openings that only touch stay apart: those
 * triangulate.
 */
function merged(openings: Opening[]): Opening[] {
  const out = [...openings];
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < out.length && !changed; i++) {
      for (let j = i + 1; j < out.length && !changed; j++) {
        const a = out[i]!, b = out[j]!;
        if (!overlap(a.ring, b.ring)) continue;
        const [x0, x1] = [Math.min(minX(a.ring), minX(b.ring)), Math.max(maxX(a.ring), maxX(b.ring))];
        const [y0, y1] = [Math.min(minY(a.ring), minY(b.ring)), Math.max(maxY(a.ring), maxY(b.ring))];
        out[i] = { ring: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], depth: Math.max(a.depth, b.depth), back: a.back, margin: Math.max(a.margin, b.margin), pane: a.pane && b.pane };
        out.splice(j, 1);
        changed = true;
      }
    }
  }
  return out;
}

/** Twice the area of a ring, positive when it runs counter-clockwise. */
function area2(r: readonly P2[]): number {
  let s = 0;
  for (let k = 0; k < r.length; k++) s += r[k]!.x * r[(k + 1) % r.length]!.y - r[(k + 1) % r.length]!.x * r[k]!.y;
  return s;
}

/** A door's place on a ring: the edge nearest it and where along. */
export interface DoorAt {
  edge: number;
  t: number;
  door: Door;
}

/** An opening's place on a wall: its edge, its span along it and up. */
export interface WallCut {
  edge: number;
  t0: number;
  t1: number;
  z0: number;
  z1: number;
}

/** Each door on the edge nearest its `at`, never a chamfer's edge. */
export function place(doors: readonly Door[], ring: readonly P2[]): DoorAt[] {
  const out: DoorAt[] = [];
  for (const d of doors) {
    if (d.at.length !== 2) continue;
    const p = { x: d.at[0]!, y: d.at[1]! };
    let best: [number, number, number] | undefined;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const len = len2(sub2(b, a));
      if (!(len > 2)) continue;
      const t = Math.max(0, Math.min(len, dot2(sub2(p, a), sub2(b, a)) / len));
      const dist = len2(sub2(add2(a, mul2(sub2(b, a), t / len)), p));
      if (best === undefined || dist < best[2]) best = [i, t, dist];
    }
    if (best) out.push({ edge: best[0], t: best[1], door: d });
  }
  return out;
}

const minX = (r: readonly P2[]) => Math.min(...r.map((p) => p.x));
const maxX = (r: readonly P2[]) => Math.max(...r.map((p) => p.x));
const minY = (r: readonly P2[]) => Math.min(...r.map((p) => p.y));
const maxY = (r: readonly P2[]) => Math.max(...r.map((p) => p.y));

/** A rectangle of a wall in another colour, flush with it or sunk in: from t0 to t1 along the wall, z0 to z1 up. */
export interface WallPane {
  edge: number; t0: number; t1: number; z0: number; z1: number; colour: string;
  /** How far it is sunk into a wall that is not `flat`, its reveals in the wall's own colour: a pane inside a frame. */
  depth?: number;
}

/** Walls of a ring from `z0` to `z1`, looking out (a counter-clockwise
 * ring's right), with their windows and doors cut in. `windowsFrom` is
 * where the rows of windows and a hand-placed window's sill count from (the
 * plinth's top), while the wall and its doors start at `z0`. `flat` draws
 * each opening's glass or leaf flush with the wall, with no reveals, sills,
 * surrounds or portals: a picture of the window.
 * `mergeOverlaps` makes openings that overlap one and never loses a wall to
 * its triangulation: the agent's walls take it, the recipes' stay as the
 * editor builds them. `drawn` are rectangles of another colour drawn in the
 * wall where they are given, for `flat` walls. */
export function walls(
  m: Model, ring: readonly P2[], z0: number, z1: number, colour: string,
  windows?: Windows, doors: readonly DoorAt[] = [], windowsFrom?: number, flat = false, mergeOverlaps = false,
  drawn: readonly WallPane[] = [],
): WallCut[] {
  if (!(z1 > z0)) return [];
  const foot = Math.max(z0, Math.min(z1 - 0.5, windowsFrom ?? z0));
  const cuts: WallCut[] = [];
  const facade = windows ? facadeWindows(ring, foot, z1, windows) : new Map<number, P2[][]>();
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const len = len2(sub2(b, a));
    if (!(len > 1e-6)) continue;
    const d = div2(sub2(b, a), len);
    const o = outward(a, b);
    const o2 = { x: o.x, y: o.y };
    const p = (t: number, z: number, depth = 0): V3 => {
      const q = sub2(add2(a, mul2(d, t)), mul2(o2, depth));
      return { x: q.x, y: q.y, z };
    };
    const openings: Opening[] = [];
    const spans: [number, number, number][] = [];
    for (const at of doors) {
      if (at.edge !== i) continue;
      const window = (at.door.sill ?? 0) > 0.01;
      const sill = window ? Math.max(0.02, foot - z0 + Math.min(at.door.sill ?? 0, z1 - foot - 1)) : 0.02;
      const w = Math.min(at.door.width ?? (window ? 1.6 : 2.4), len * 0.6);
      const h = Math.min(at.door.height ?? (window ? 2.4 : 4), (z1 - z0 - sill) * 0.95);
      const t = Math.max(w / 2 + 0.3, Math.min(len - w / 2 - 0.3, at.t));
      if (!(t - w / 2 >= 0.2 && t + w / 2 <= len - 0.2 && h > 0.5)) continue;
      const glazed = w * h >= glazedArea;
      openings.push({
        ring: opening(t, z0 + sill, w, h, at.door.arched === true),
        depth: openingDepth(at.door),
        back: at.door.colour ?? (window ? (glazed ? "lm_glass" : `${colour}.glass`) : at.door.glass === true ? "lm_glass" : "lm_dark"),
        margin: window ? 0 : Math.max(at.door.portal ?? 0.35, Caricature.portalWidth),
        pane: window,
      });
      spans.push([t - w / 2, t + w / 2, z0 + sill + h]);
    }
    // The free modelling's panes, as given: a far level's bands of windows, a glass solid's panes inside its frame.
    for (const q of drawn) {
      if (q.edge !== i) continue;
      const t0 = Math.max(0.02, q.t0), t1 = Math.min(len - 0.02, q.t1), b0 = Math.max(z0 + 0.02, q.z0), b1 = Math.min(z1 - 0.02, q.z1);
      if (!(t1 - t0 > 0.05 && b1 - b0 > 0.05)) continue;
      openings.push({ ring: opening((t0 + t1) / 2, b0, t1 - t0, b1 - b0, false), depth: q.depth ?? 0, back: q.colour, margin: 0, pane: false, reveal: colour });
    }
    // The windows' openings (the rows' and the hand-placed), for their sills and surrounds.
    // The free kit already knows which holes are windows. Matching by
    // horizontal centre alone would give every storey the first sill again.
    let panes: P2[][] = mergeOverlaps ? openings.filter((op) => op.pane).map((op) => op.ring) : [];
    if (!mergeOverlaps) for (const at of doors) {
      if (!(at.edge === i && (at.door.sill ?? 0) > 0.01)) continue;
      const op = openings.find((q) => q.margin === 0 && Math.abs(minX(q.ring) + maxX(q.ring) - 2 * at.t) < 1);
      if (op) panes.push(op.ring);
    }
    if (windows) {
      for (const r of facade.get(i) ?? []) {
        const t0 = minX(r), t1 = maxX(r), bottom = minY(r);
        // Not over a door, nor on a window placed by hand.
        if (spans.some((s) => t1 > s[0] - 0.5 && t0 < s[1] + 0.5 && bottom < s[2] + 0.3)) continue;
        openings.push({ ring: r, depth: windowDepth, back: `${colour}.glass`, margin: 0, pane: true });
        panes.push(r);
      }
    }
    if (mergeOverlaps) {
      const one = merged(openings);
      if (one.length < openings.length) {
        openings.splice(0, openings.length, ...one);
        panes = openings.filter((q) => q.pane && q.margin === 0).map((q) => q.ring);
      }
    }
    for (const op of openings) {
      cuts.push({ edge: i, t0: minX(op.ring) - op.margin, t1: maxX(op.ring) + op.margin, z0: minY(op.ring), z1: maxY(op.ring) + op.margin });
    }
    if (openings.length === 0) {
      m.face([p(0, z0), p(len, z0), p(len, z1), p(0, z1)], o, colour);
      continue;
    }
    const outer = [{ x: 0, y: z0 }, { x: len, y: z0 }, { x: len, y: z1 }, { x: 0, y: z1 }];
    const triangles = constrainedDelaunay(outer, openings.map((q) => q.ring));
    // The wall's area less its openings': a triangulation that lost the wall (openings past its edge) draws it whole instead, never a hole.
    const expected = Math.abs(area2(outer)) - openings.reduce((n, q) => n + Math.abs(area2(q.ring)), 0);
    const got = triangles.reduce((n, t) => n + Math.abs(area2([t[0], t[1], t[2]])), 0);
    if (mergeOverlaps && Math.abs(got - expected) > Math.max(0.01, expected * 0.01)) {
      m.face([p(0, z0), p(len, z0), p(len, z1), p(0, z1)], o, colour);
      continue;
    }
    for (const t of triangles) {
      m.tri(p(t[0].x, t[0].y), p(t[1].x, t[1].y), p(t[2].x, t[2].y), o, colour);
    }
    if (flat) {
      for (const op of openings) m.face(op.ring.map((q) => p(q.x, q.y)), o, op.back);
      continue;
    }
    for (const op of openings) {
      const hole = op.ring;
      const c = mean2(hole);
      for (let k = 0; k < hole.length; k++) {
        const e0 = hole[k]!;
        const e1 = hole[(k + 1) % hole.length]!;
        const sill = Math.abs(e0.y - e1.y) < 1e-9 && e0.y < c.y;
        const dir = sub2(c, mul2(add2(e0, e1), 0.5));
        m.face([p(e0.x, e0.y), p(e1.x, e1.y), p(e1.x, e1.y, op.depth), p(e0.x, e0.y, op.depth)],
          { x: d.x * dir.x, y: d.y * dir.x, z: dir.y }, op.reveal ?? (sill ? "rim" : `${colour}.reveal`));
      }
      m.face(hole.map((q) => p(q.x, q.y, op.depth)), o, op.back);
    }
    // Portals and surrounds are solids of their own. The wall's goes on after them.
    const wallSolid = m.solid;
    for (const at of doors) {
      if (!(at.edge === i && (at.door.sill ?? 0) <= 0.01)) continue;
      const w = Math.min(at.door.width ?? 2.4, len * 0.6);
      const h = Math.min(at.door.height ?? 4, (z1 - z0) * 0.9);
      const t = Math.max(w / 2 + 0.3, Math.min(len - w / 2 - 0.3, at.t));
      const pw = Math.max(at.door.portal ?? 0.35, Caricature.portalWidth);
      if (!(pw > 0.01 && t - w / 2 >= 0.2 && t + w / 2 <= len - 0.2 && h > 1)) continue;
      const top = Math.min(z0 + h + pw, z1);
      proud(m, a, d, o2, t - w / 2 - pw, t - w / 2, z0, top, Caricature.proud, colour);
      proud(m, a, d, o2, t + w / 2, t + w / 2 + pw, z0, top, Caricature.proud, colour);
      proud(m, a, d, o2, t - w / 2, t + w / 2, z0 + h, top, Caricature.proud, colour);
    }
    // Every window's sill and surround, unless the wall is told plain.
    if (windows?.surround !== false) {
      const light = windows?.colour ?? "lm_white";
      const sw = Caricature.surroundWidth;
      for (const pane of panes) {
        const t0 = minX(pane), t1 = maxX(pane), bottom = minY(pane), top = maxY(pane);
        if (!(t0 - sw >= 0.05 && t1 + sw <= len - 0.05 && bottom - Caricature.sillHeight > z0 + 0.05 && top + sw < z1 - 0.05)) continue;
        proud(m, a, d, o2, t0 - sw, t1 + sw, bottom - Caricature.sillHeight, bottom, Caricature.sillDepth, light);
        proud(m, a, d, o2, t0 - sw, t0, bottom, top, Caricature.surroundDepth, light);
        proud(m, a, d, o2, t1, t1 + sw, bottom, top, Caricature.surroundDepth, light);
        proud(m, a, d, o2, t0 - sw, t1 + sw, top, top + sw, Caricature.surroundDepth, light);
      }
    }
    m.solid = wallSolid;
  }
  return cuts;
}

/** A closed prism: its own solid. One of glass is glazed. */
export function prism(m: Model, ring: readonly P2[], z0: number, z1: number, colour: string): void {
  m.begin();
  walls(m, ring, z0, z1, colour);
  m.cap(ring, z1, true, colour);
  m.cap(ring, z0, false, colour);
  if (Palette.isGlass(colour)) glazing(m, ring, z0, z1);
}

/** A block standing proud of a wall (from `a` along `d`, looking `o`), from
 * `t0` to `t1` along it and `z0` to `z1` up, `depth` out, sunk 2 cm in. */
export function proud(m: Model, a: P2, d: P2, o: P2, t0: number, t1: number, z0: number, z1: number, depth: number, colour: string): void {
  if (!(t1 > t0 && z1 > z0)) return;
  const ring = [
    sub2(add2(a, mul2(d, t0)), mul2(o, 0.02)),
    sub2(add2(a, mul2(d, t1)), mul2(o, 0.02)),
    add2(add2(a, mul2(d, t1)), mul2(o, depth)),
    add2(add2(a, mul2(d, t0)), mul2(o, depth)),
  ];
  prism(m, ccw(ring), z0, z1, colour);
}
