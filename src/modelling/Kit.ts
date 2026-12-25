// The free modelling kit: what an agent's JavaScript builds a building from. The agent places every
// solid itself, in metres, in the world or on a wall; each is built by the generator's own builders
// (walls with openings cut in, prisms, round solids, roofs, letters) or by Manifold directly, and all
// are united into one shell as a recipe's are. Only the palette is held: a colour is one of the map's
// landmark colours by name.
//
// The kit's functions take what untyped code gives them, so every argument
// is checked and a wrong one refused with a message the agent can act on.

import type { ManifoldToplevel, Manifold } from "manifold-3d";
import type { Font } from "opentype.js";
import type { Door, Feature, Roof, Shape, Windows } from "../generator/LandmarkRecipe.ts";
import type { LandmarkSource } from "../generator/LandmarkSource.ts";
import { ccw, grown, outward } from "../generator/Plan.ts";
import type { P2, V3 } from "../generator/Vec.ts";
import { constrainedDelaunay } from "../generator/geometry/Triangulate.ts";
import { feature } from "../generator/model/Features.ts";
import { Model } from "../generator/model/Model.ts";
import { roof } from "../generator/model/Roofs.ts";
import { kitLevel, type ModelZoom } from "../archive/ModelZooms.ts";
import { ball, box, sweep, tube } from "../generator/model/Round.ts";
import { shape } from "../generator/model/Shapes.ts";
import { proud, walls, type DoorAt, type WallPane } from "../generator/model/Walls.ts";
import { Caricature, openingDepth } from "../generator/Caricature.ts";
import { Palette } from "../palette/Palette.ts";
import { numberOf, type Room } from "../render/Rooms.ts";
import type { Accent } from "../render/Accents.ts";
import type { Uplight } from "../render/Uplight.ts";
import { darkestFoot } from "../render/Gradient.ts";
import { form, lattice, type FormKit } from "./Forms.ts";
import { GlassRooms, saidRoom, type Said } from "./GlassRooms.ts";
import { pierGap, softCorners, windowRow } from "./FacadeStyle.ts";
import { bandGrid, bayGrid, maxCells, storeyOf, storeysOf, windowByte, type DrawnWall } from "../render/DrawnWalls.ts";

/** A level of detail: 1 far (the silhouette), 2 middle (the facades), 3 close (everything). */
/** The bright glass of a tower, the height in metres a solid in it has at least, and the glass a lower one is drawn in. */
const skyGlass = "lm_sky_glass", plainGlass = "lm_glass";
export const skyGlassFrom = 15;

export type Level = 1 | 2 | 3;

/** What a colour's walls are made of, drawn on them at no cost in triangles. */
export interface Material {
  kind: "brick" | "courses" | "blocks";
  /** One brick's or block's size in metres as it should read on the map, and the joint's width. */
  length: number;
  course: number;
  joint: number;
}

export interface WallInfo {
  index: number;
  side: string;
  length: number;
  /** The compass bearing the wall faces. */
  bearing: number;
}

export interface KitOptions {
  /** The zoom the model is built for, 16 unless given. */
  zoom?: ModelZoom;
}

type Loose = Record<string, unknown>;

const sides = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"] as const;
const defaults: Record<Material["kind"], [number, number, number]> = { brick: [0.6, 0.2, 0.035], courses: [1, 0.2, 0.035], blocks: [1.2, 0.6, 0.05] };

function num(v: unknown, what: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${what} must be a number, got ${JSON.stringify(v)}`);
  return v;
}

function optional(v: unknown, what: string, fallback: number): number {
  return v === undefined || v === null ? fallback : num(v, what);
}

function numbers(v: unknown, count: number, what: string): number[] {
  if (!Array.isArray(v) || v.length < count) throw new Error(`${what} must be ${count} numbers, got ${JSON.stringify(v)}`);
  return v.slice(0, count).map((x) => num(x, what));
}

function loose(v: unknown, what: string): Loose {
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error(`${what} takes one object of named values, {…}`);
  return v as Loose;
}

/** How far a far level's band of windows stands off its wall: enough not to flicker with it. */
const bandOff = 0.025;
/** The widest pier between two windows of a storey that a far level's band runs over, to begin with. */
const bandGap = 4;

/** A far level's strip of glass on a wall: from t0 to t1 along it, z0 to z1 up. */
interface Band { edge: number; t0: number; t1: number; z0: number; z1: number; colour?: string; arched?: boolean }

/** Keep the footprint and the total glass area of a very long regular
 * row. Replacing every floor with a single stripe loses the whole rhythm
 * of a house. Never bridge an entrance, a different floor or a long pier. */
function spacedRuns(single: Band[], stride: number, minimum: number, maxPitch = Infinity): Band[] {
  const sorted = [...single].sort((a, b) => a.edge - b.edge || a.z0 - b.z0 || a.t0 - b.t0);
  const out: Band[] = [];
  for (let i = 0; i < sorted.length;) {
    const first = sorted[i]!;
    let end = i + 1;
    const width = first.t1 - first.t0;
    const pitch = (sorted[end]?.t0 ?? first.t0) - first.t0;
    while (end < sorted.length) {
      const q = sorted[end]!;
      if (q.edge !== first.edge || q.colour !== first.colour || q.z0 !== first.z0 || q.z1 !== first.z1
        || pitch < width || pitch - width > 6 || Math.abs(q.t1 - q.t0 - width) > 0.05
        || Math.abs(q.t0 - sorted[end - 1]!.t0 - pitch) > 0.05) break;
      end++;
    }
    const count = end - i;
    if (count < minimum || pitch > maxPitch) out.push(...sorted.slice(i, end));
    else {
      const n = Math.max(2, Math.floor(count / stride));
      const step = pitch * count / n;
      const w = Math.min(step * 0.67, width * count / n);
      const left = first.t0 - (pitch - width) / 2;
      for (let j = 0; j < n; j++) {
        const s = left + (j + 0.5) * step;
        out.push({ ...first, t0: s - w / 2, t1: s + w / 2 });
      }
    }
    i = end;
  }
  return out;
}

/** Group matching bays across consecutive floors before thinning a long
 * wall again. Leave tall storeys, interruptions and changes of colour alone. */
function distantGroups(single: Band[], zoom: ModelZoom, limit: number): Band[] {
  if (single.length <= limit && zoom !== 13) return single;
  const turn = (q: Band): Band => ({ ...q, t0: q.z0, t1: q.z1, z0: q.t0, z1: q.t1 });
  const stride = Math.max(2, Math.ceil(single.length / limit));
  const rows = spacedRuns(single.map(turn), stride, 6, 4.5).map(turn);
  return rows.length > limit ? spacedRuns(rows, stride, 4) : rows;
}

/** The far level's windows of a solid's walls: the windows given, placed as the walls place them, and those of one storey
 * (their heights overlapping by half) with no more than a gap between them merged into one band. The gap is `bandGap`,
 * doubled while the bands are more than `bandsMost` (sparse windows on a tall body). Doors are left out. */
export function windowBands(r: readonly P2[], base: number, top: number, openings: readonly DoorAt[], initialGap = bandGap, zoom: ModelZoom = 14): Band[] {
  // Two triangles per pane. At zoom 13 a whole model has 50 triangles.
  const bandsMost = zoom === 13 ? farthestPanes : 80;
  const single = singleWindows(r, base, top, openings);
  const grouped = distantGroups(single, zoom, bandsMost);
  const merge = (gap: number): Band[] => mergedBands(grouped, gap);
  let gap = initialGap, bands = merge(gap);
  // Merging on would leave stripes as wide as the facade.
  if (zoom === 13 && bands.length > bandsMost) return tallPanes(single, bandsMost);
  while (bands.length > bandsMost && gap < 1000) {
    gap = Math.max(0.5, gap * 2);
    bands = merge(gap);
  }
  return bands;
}

/** The windows given, each as a band of its own, placed as the walls place them. Doors are left out. */
export function singleWindows(r: readonly P2[], base: number, top: number, openings: readonly DoorAt[]): Band[] {
  const single: Band[] = [];
  for (const o of openings) {
    const sill = o.door.sill ?? 0;
    if (!(sill > 0.01) || o.edge < 0 || o.edge >= r.length) continue;
    const a = r[o.edge]!, b = r[(o.edge + 1) % r.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const w = Math.min(o.door.width ?? 1.6, len * 0.6);
    const t = Math.max(w / 2 + 0.3, Math.min(len - w / 2 - 0.3, o.t));
    const z0 = base + Math.max(0.02, Math.min(sill, top - base - 1));
    const z1 = Math.min(z0 + Math.min(o.door.height ?? 2.4, (top - z0) * 0.95), top - 0.05);
    if (!(t - w / 2 >= 0.2 && t + w / 2 <= len - 0.2 && z1 - z0 > 0.3)) continue;
    const band: Band = { edge: o.edge, t0: t - w / 2, t1: t + w / 2, z0, z1 };
    if (o.door.colour) band.colour = o.door.colour;
    if (o.door.arched) band.arched = true;
    single.push(band);
  }
  return single;
}

/** The bands of one storey (their heights overlapping by half) with no more than `gap` between them merged into one. */
function mergedBands(grouped: readonly Band[], gap: number): Band[] {
  const bands = [...grouped];
  const together = (p: Band, q: Band): boolean => {
    if (p.edge !== q.edge || (p.colour ?? "") !== (q.colour ?? "")) return false;
    const shared = Math.min(p.z1, q.z1) - Math.max(p.z0, q.z0);
    return shared >= 0.5 * Math.min(p.z1 - p.z0, q.z1 - q.z0) && Math.max(p.t0, q.t0) - Math.min(p.t1, q.t1) <= gap;
  };
  for (let merged = true; merged;) {
    merged = false;
    for (let i = 0; i < bands.length && !merged; i++) {
      for (let j = i + 1; j < bands.length; j++) {
        const p = bands[i]!, q = bands[j]!;
        if (!together(p, q)) continue;
        bands[i] = { ...p, t0: Math.min(p.t0, q.t0), t1: Math.max(p.t1, q.t1), z0: Math.min(p.z0, q.z0), z1: Math.max(p.z1, q.z1) };
        bands.splice(j, 1);
        merged = true;
        break;
      }
    }
  }
  return bands;
}

/** The most panes a solid has at zoom 13, 24 of the 50 triangles a model may have there. */
const farthestPanes = 12;

/**
 * A solid's glass in a few tall panes, where its storeys alone are more than there may be: each wall with glass has one,
 * those of the most glass first, and the rest go to the walls with the most of it a pane. A wall's panes run from its
 * lowest window to its highest, with piers between them, so the facade reads as glazed and not as striped.
 */
function tallPanes(single: readonly Band[], most: number): Band[] {
  const walls = new Map<number, { area: number; box: Band; count: number }>();
  for (const q of single) {
    const area = (q.t1 - q.t0) * (q.z1 - q.z0), w = walls.get(q.edge);
    if (!w) walls.set(q.edge, { area, box: { ...q }, count: 0 });
    else {
      w.area += area;
      w.box = { ...w.box, t0: Math.min(w.box.t0, q.t0), t1: Math.max(w.box.t1, q.t1), z0: Math.min(w.box.z0, q.z0), z1: Math.max(w.box.z1, q.z1) };
    }
  }
  const glazed = [...walls.values()].sort((a, b) => b.area - a.area).slice(0, most);
  for (const w of glazed) w.count = 1;
  // No pane narrower than 3 m with its pier: it would be less than a pixel.
  for (let left = most - glazed.length; left > 0; left--) {
    const next = glazed.filter((w) => (w.box.t1 - w.box.t0) / (w.count + 1) >= 3).sort((a, b) => b.area / b.count - a.area / a.count)[0];
    if (!next) break;
    next.count++;
  }
  return glazed.flatMap(({ box, count }) => {
    const step = (box.t1 - box.t0) / count, half = (step * (count === 1 ? 1 : 0.6)) / 2;
    return Array.from({ length: count }, (_, i) => ({ ...box, t0: box.t0 + (i + 0.5) * step - half, t1: box.t0 + (i + 0.5) * step + half }));
  });
}

/** A measured frame keeps its dimensions at every zoom. */
function frameGrid(f: Loose, usual: number) {
  const storey = Math.max(1, optional(f["storey"], "prism: frame: storey", usual));
  const step = Math.max(0.5, optional(f["step"], "prism: frame: step", Caricature.mullionStep));
  const mullion = optional(f["mullion"], "prism: frame: mullion", Caricature.mullion);
  if (!(mullion > 0 && mullion < Math.min(step, storey))) throw new Error("prism: frame: mullion must be positive and smaller than step and storey");
  return { storey, step, mull: mullion };
}

/** Legacy solid panelling on a non-glass prism. */
function framePanes(r: readonly P2[], z0: number, z1: number, grid: ReturnType<typeof frameGrid>, colour: string, depth: number, zoom: ModelZoom): WallPane[] {
  const group = 2 ** (16 - zoom);
  const storey = grid.storey * group, step = grid.step * group, mull = grid.mull * group;
  const rail = Math.min(Math.max(Caricature.glassRail, mull), (z1 - z0) / 4);
  const rows: [number, number][] = [];
  let from = z0 + rail;
  for (let k = 1; z0 + storey * k < z1 - rail - mull; k++) {
    if (z0 + storey * k - mull / 2 <= from + 0.05) continue;
    rows.push([from, z0 + storey * k - mull / 2]);
    from = z0 + storey * k + mull / 2;
  }
  rows.push([from, z1 - rail]);
  const panes: WallPane[] = [];
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!, b = r[(i + 1) % r.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const corner = r.length > 8 ? Caricature.mullion : Caricature.glassPost;
    if (len <= corner + 0.1) continue;
    const post = Math.min(len / 4, Math.max(corner, mull) / 2);
    // Rounding up on a short facet must leave glass between wide bars.
    const columns = Math.max(1, Math.min(Math.round(len / step), Math.floor(len / (mull + 0.1))));
    // At the closest zoom remove about one column in five in symmetric
    // pairs. Keep the storeys, bar width and a centre post or pane.
    const n = zoom === 16 ? columns - 2 * Math.round(columns / 10) : columns;
    for (let k = 0; k < n; k++) {
      const t0 = k === 0 ? post : (len * k) / n + mull / 2, t1 = k === n - 1 ? len - post : (len * (k + 1)) / n - mull / 2;
      for (const [lo, hi] of rows) panes.push({ edge: i, t0, t1, z0: lo, z1: hi, colour, depth });
    }
  }
  return panes;
}

/** How many points a bent beam's curve has between two of its path's, at each level. */
const bendSteps: Record<Level, number> = { 1: 2, 2: 4, 3: 8 };
/** The most rings a bent beam is swept through. */
const bendRingsAtMost = 400;

const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const scaled = (a: V3, k: number): V3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const plus = (a: V3, b: V3): V3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const unit = (a: V3): V3 => {
  const l = Math.hypot(a.x, a.y, a.z) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};

/** The curve through a path's points (Catmull-Rom, as the rooms' tube has it), `steps` points a span; the points themselves when `steps` is 1. */
export function curveThrough(path: readonly V3[], steps: number, closed: boolean): V3[] {
  let pts = [...path];
  if (steps > 1 && pts.length >= 3) {
    const n = pts.length, pick = (i: number) => (closed ? pts[((i % n) + n) % n]! : pts[Math.max(0, Math.min(n - 1, i))]!);
    const fine: V3[] = [];
    const along = (a: number, b: number, c: number, d: number, f: number) => 0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f * f + (3 * b - a - 3 * c + d) * f * f * f);
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const p0 = pick(i - 1), p1 = pick(i), p2 = pick(i + 1), p3 = pick(i + 2);
      for (let k = 0; k < steps; k++) {
        const f = k / steps;
        fine.push({ x: along(p0.x, p1.x, p2.x, p3.x, f), y: along(p0.y, p1.y, p2.y, p3.y, f), z: along(p0.z, p1.z, p2.z, p3.z, f) });
      }
    }
    if (!closed) fine.push(pts[n - 1]!);
    pts = fine;
  }
  pts = pts.filter((q, i) => i === 0 || Math.hypot(q.x - pts[i - 1]!.x, q.y - pts[i - 1]!.y, q.z - pts[i - 1]!.z) > 1e-5);
  // A closed path whose last point is its first again has it once.
  if (closed && pts.length > 2 && Math.hypot(pts[0]!.x - pts[pts.length - 1]!.x, pts[0]!.y - pts[pts.length - 1]!.y, pts[0]!.z - pts[pts.length - 1]!.z) <= 1e-5) pts.pop();
  return pts;
}

/** A value along the way through `values`, `f` from 0 at the first to 1 at the last (or round to the first again), a smooth curve through them. */
export function along(values: readonly number[], f: number, closed: boolean): number {
  const n = values.length;
  if (n === 1) return values[0]!;
  const x = Math.max(0, Math.min(1, f)) * (closed ? n : n - 1), i = Math.min(Math.floor(x), closed ? n - 1 : n - 2), t = x - i;
  const pick = (k: number) => (closed ? values[((k % n) + n) % n]! : values[Math.max(0, Math.min(n - 1, k))]!);
  const [a, b, c, d] = [pick(i - 1), pick(i), pick(i + 1), pick(i + 2)];
  return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
}

/**
 * The rings a section is swept through along a path: `section` gives the section's corners about a point as offsets
 * [across, up] in metres. At each point the ring stands in the plane that halves the bend there, widened so the bar
 * keeps its thickness round a sharp corner. A bar that nowhere stands upright keeps its across level all the way (a
 * handrail's flat top stays up); one that does is carried along its curve without a twist of its own, and a closed
 * one's leftover twist is spread along it.
 */
export function ringsAlong(path: readonly V3[], section: readonly (readonly [number, number])[], closed: boolean): V3[][] {
  const n = path.length;
  const dirIn = (i: number): V3 | null => (i > 0 || closed ? unit(sub(path[i]!, path[(i - 1 + n) % n]!)) : null);
  const dirOut = (i: number): V3 | null => (i < n - 1 || closed ? unit(sub(path[(i + 1) % n]!, path[i]!)) : null);
  const tangents = path.map((_, i) => {
    const a = dirIn(i), b = dirOut(i);
    const t = a && b ? plus(a, b) : (a ?? b)!;
    return Math.hypot(t.x, t.y, t.z) > 1e-6 ? unit(t) : (b ?? a)!;
  });
  const levelAll = tangents.every((t) => Math.hypot(t.x, t.y) > 0.15);
  const frames: { across: V3; up: V3 }[] = [];
  const levelFrame = (t: V3) => {
    const flat = Math.hypot(t.x, t.y);
    const across = flat > 1e-6 ? { x: t.y / flat, y: -t.x / flat, z: 0 } : { x: 1, y: 0, z: 0 };
    return { across, up: cross(across, t) };
  };
  tangents.forEach((t, i) => {
    if (levelAll || i === 0) return frames.push(levelFrame(t));
    // Carried from the ring before: its across with what lies along the new tangent taken out.
    const before = frames[i - 1]!.across;
    let across = sub(before, scaled(t, dot(before, t)));
    if (Math.hypot(across.x, across.y, across.z) < 1e-6) across = levelFrame(t).across;
    across = unit(across);
    return frames.push({ across, up: cross(across, t) });
  });
  // A closed bar carried round comes back turned by some angle: spread along it, so its last ring meets its first.
  let twist = 0;
  if (closed && !levelAll && n > 2) {
    const t = tangents[0]!, last = frames[n - 1]!.across;
    const back = unit(sub(last, scaled(t, dot(last, t))));
    twist = Math.atan2(dot(cross(back, frames[0]!.across), t), dot(back, frames[0]!.across));
  }
  return path.map((p, i) => {
    const f = frames[i]!, t = tangents[i]!;
    const a = dirIn(i), b = dirOut(i);
    // Where the path bends, the ring is stretched along the bend so the bar is as thick past the corner as before it.
    const bend = a && b ? sub(b, a) : null;
    const sharp = bend ? Math.hypot(bend.x, bend.y, bend.z) : 0;
    const cosHalf = a && b ? Math.sqrt(Math.max(0, (1 + dot(a, b)) / 2)) : 1;
    const stretch = sharp > 1e-6 ? Math.min(3, 1 / Math.max(cosHalf, 1e-3)) - 1 : 0;
    const along = sharp > 1e-6 ? unit(bend!) : null;
    const turn = twist * (i / n), cos = Math.cos(turn), sin = Math.sin(turn);
    const across = turn ? plus(scaled(f.across, cos), scaled(f.up, sin)) : f.across, up = turn ? cross(across, t) : f.up;
    return section.map(([u, v]) => {
      let o = plus(scaled(across, u), scaled(up, v));
      if (along && stretch > 0) o = plus(o, scaled(along, dot(o, along) * stretch));
      return plus(p, o);
    });
  });
}

/** A window or a door of a solid, with what was said of the room behind it. */
type Opening = DoorAt & { said: Said | null };

export interface Kit {
  /** What the agent's code gets as `b`. */
  b: Loose;
  model: Model;
  outline: readonly P2[];
  balconySolids: Set<number>;
  materials: Record<string, Material>;
  walls: WallInfo[];
  /** What is behind the glass, as it was said. */
  rooms: Room[];
  /** The far levels' bands whose windows the map draws (`DrawnWalls.ts`). */
  drawn: DrawnWall[];
  accents: Accent[];
  uplights: Uplight[];
  /** How dark the model's foot was asked to be, 1 for no gradient. */
  foot(): number;
}

/** The building's size, the longest of its outline's sides and its height, in metres. */
export function buildingSize(source: LandmarkSource): number {
  const building = source.buildings.find((x) => !x.part) ?? source.buildings[0];
  const ring = (building && source.ring(building.osm)) ?? [];
  const across = (k: "x" | "y") => (ring.length ? Math.max(...ring.map((p) => p[k])) - Math.min(...ring.map((p) => p[k])) : 0);
  return Math.max(building?.height ?? 0, across("x"), across("y"));
}

/** In place of a word the kit has no more: what to do about a part that uses it. */
const gone = (word: string) => (): never => {
  throw new Error(`b.${word} is no more. Make the thing of the kit's solids or Manifold (b.geo), or leave it out. When several parts use it, remove_part each of them first, then give them again`);
};

/** The kit for one build of one building for one zoom. */
export function makeKit(wasm: ManifoldToplevel, source: LandmarkSource, palette: Palette, font: Font, options: KitOptions = {}): Kit {
  const m = new Model(palette, 1);
  const zoom: ModelZoom = options.zoom ?? 16;
  // How finely it is drawn there goes by its size: a tower at zoom 14 as a house at 15.
  const level: Level = kitLevel(zoom, buildingSize(source));
  const building = source.buildings.find((x) => !x.part) ?? source.buildings[0];
  const ring = building ? source.ring(building.osm) : undefined;
  if (!building || !ring) throw new Error("the building has no outline");
  const outline = ccw(ring);
  const height = building.height ?? 0;
  const storeys = storeysOf(source.buildings);
  const names = new Set([...palette.landmark.map((c) => c[0]), ...Palette.glassColours]);
  const centre = outline.reduce((s, p) => ({ x: s.x + p.x / outline.length, y: s.y + p.y / outline.length }), { x: 0, y: 0 });
  const materials: Record<string, Material> = {};
  const glass = new GlassRooms();
  const drawn: DrawnWall[] = [];
  const accents: Accent[] = [];
  const uplights: Uplight[] = [];
  const balconySolids = new Set<number>();
  let foot = 1;

  const colour = (c: unknown, what: string): string => {
    if (typeof c !== "string" || !names.has(c)) throw new Error(`${what}: the colour ${JSON.stringify(c)} is not in the map's palette. Use one of: ${[...names].join(", ")}`);
    return c;
  };
  /**
   * A solid's glass: the bright glass of a tower, lm_sky_glass, is a tower's alone, and a low thing
   * asked in it is drawn in the map's plain glass, lm_glass. Drawn so, not refused: a model made before
   * still builds.
   */
  const glassOf = (c: string, tall: number): string => (c === skyGlass && tall < skyGlassFrom ? plainGlass : c);
  const edge = (r: readonly P2[], i: number) => {
    const a = r[i]!, b2 = r[(i + 1) % r.length]!;
    const len = Math.hypot(b2.x - a.x, b2.y - a.y);
    const d = { x: (b2.x - a.x) / len, y: (b2.y - a.y) / len };
    const o = outward(a, b2);
    return { a, len, d, o: { x: o.x, y: o.y } };
  };
  const wallOf = (i: unknown) => {
    if (typeof i !== "number" || !Number.isInteger(i) || i < 0 || i >= outline.length) throw new Error(`no wall ${JSON.stringify(i)}: the walls are 0 to ${outline.length - 1}`);
    return edge(outline, i);
  };
  const bearingOf = (o: P2) => ((Math.atan2(o.x, o.y) * 180) / Math.PI + 360) % 360;
  const wallList: WallInfo[] = outline.map((_, i) => {
    const e = edge(outline, i);
    const mid = { x: e.a.x + (e.d.x * e.len) / 2 - centre.x, y: e.a.y + (e.d.y * e.len) / 2 - centre.y };
    return { index: i, side: sides[Math.round(bearingOf(mid) / 45) % 8]!, length: Math.round(e.len * 10) / 10, bearing: Math.round(bearingOf(e.o)) };
  });
  const ringOf = (points: unknown, what: string): P2[] => {
    if (!Array.isArray(points) || points.length < 3) throw new Error(`${what}: a ring is [[x, y], ...] of three points at least`);
    return ccw(points.map((p) => {
      const [x, y] = numbers(p, 2, what);
      return { x: x!, y: y! };
    }));
  };
  const point3 = (v: unknown, what: string): V3 => {
    const [x, y, z] = numbers(v, 3, what);
    return { x: x!, y: y!, z: z! };
  };

  /** Openings as the generator's hand-placed doors and windows on a ring's edges. */
  const cuts = (openings: unknown, base: number, what: string, onEdge?: number): Opening[] => {
    if (openings === undefined || openings === null) return [];
    if (!Array.isArray(openings)) throw new Error(`${what}: openings is a list`);
    return openings.map((raw, k) => {
      const o = loose(raw, `${what} opening ${k}`);
      const window = (o["kind"] ?? "window") !== "door";
      const door: Door = { at: [0, 0], width: num(o["width"], `${what} opening ${k}: width`), height: num(o["height"], `${what} opening ${k}: height`) };
      if (window) door.sill = Math.max(0.05, num(o["z"], `${what} opening ${k}: z`) - base);
      if (o["arched"] === true) door.arched = true;
      if (o["glass"] === true) door.glass = true;
      if (typeof o["depth"] === "number") door.depth = o["depth"];
      if (typeof o["portal"] === "number") door.portal = o["portal"];
      if (o["colour"] !== undefined) door.colour = glassOf(colour(o["colour"], what), 0);
      const at = onEdge ?? o["wall"];
      if (typeof at !== "number" || !Number.isInteger(at)) throw new Error(`${what} opening ${k}: wall must be a wall's number`);
      return { edge: at, t: num(o["s"], `${what} opening ${k}: s`), door, said: saidRoom(o["room"], o["light"], `${what} opening ${k}`) };
    });
  };

  /** A closed prism of a ring whose walls have the openings cut in. */
  const prismWith = (outline: readonly P2[], base: number, top: number, c: string, cuts: Opening[], surround: boolean, frame: string | undefined, bevel: number): readonly P2[] => {
    if (!(top > base)) throw new Error(`a solid's top (${top}) must be above its base (${base})`);
    for (const o of cuts) {
      if (o.edge < 0 || o.edge >= outline.length) throw new Error(`an opening's wall ${o.edge} is not a wall of this solid (0 to ${outline.length - 1})`);
    }
    const { ring: r, openings } = softCorners(outline, cuts, bevel, zoom);
    for (const { edge: at, t, door, said } of openings) {
      if (!said) continue;
      const e = edge(r, at);
      glass.opening(said, e.a, e.d, e.o, t, base + (door.sill ?? 0), door.width ?? 0, door.height ?? 0, openingDepth(door));
    }
    m.begin();
    // No rows of windows: only the openings given, with or without their surrounds. The far level has them
    // merged into bands, a storey's windows standing close together one strip of glass on the wall, the
    // middle one draws them flush with the wall, a picture of them, and the close one cuts them in.
    const rows: Windows = { storeys: 0, spacing: 1, width: 1, height: 1, surround };
    if (frame) rows.colour = frame;
    // Keep piers between spaced windows. Merge only tight groups. The two far levels' windows are drawn by
    // the map inside their bands: the wall stays whole, a band lies over its windows, and what a band
    // holds is said for the bake (`DrawnWalls.ts`). The bands merge as they did, so at the middle level,
    // where no pier is run over, every window is a band of its own, two triangles. Only the close level
    // cuts its windows. The doors of the middle level are still drawn flush.
    const bands = level <= 2 ? windowBands(r, base, top, openings, pierGap[zoom], zoom).map((q) => ({ ...q, colour: q.colour ?? `${c}.glass` })) : [];
    const singles = level <= 2 ? singleWindows(r, base, top, openings) : [];
    const doors = openings.filter((o) => !((o.door.sill ?? 0) > 0.01));
    shaded(r.length !== outline.length && zoom >= 15, () =>
      walls(m, r, base, top, c, rows, level >= 3 ? openings : level === 2 ? doors : [], base, level <= 2, true));
    m.cap(r, top, true, c);
    m.cap(r, base, false, c);
    // The bands are sheets of their own standing just off the wall, two triangles each, not cut into the shell: drawn in
    // the wall they cost a tall building more than the far level's whole budget where bays and piers cross them.
    for (const q of bands) {
      const e = edge(r, q.edge);
      const p = (t: number, z: number) => ({ x: e.a.x + e.d.x * t + e.o.x * bandOff, y: e.a.y + e.d.y * t + e.o.y * bandOff, z });
      m.begin();
      m.face([p(q.t0, q.z0), p(q.t1, q.z0), p(q.t1, q.z1), p(q.t0, q.z1)], { x: e.o.x, y: e.o.y, z: 0 }, q.colour);
      // The windows the band lies over: those of its wall whose middles are within it.
      const held = singles.filter((w) => w.edge === q.edge && (w.t0 + w.t1) / 2 >= q.t0 - 0.01 && (w.t0 + w.t1) / 2 <= q.t1 + 0.01 && (w.z0 + w.z1) / 2 >= q.z0 - 0.01 && (w.z0 + w.z1) / 2 <= q.z1 + 0.01);
      if (held.length === 0) continue;
      const start = p(q.t0, q.z0);
      const { grid, window } = bandGrid(q.t0, q.t1, q.z0, q.z1, held, drawn.length * 7 + q.edge * 13);
      drawn.push({ box: [start.x, start.y, q.z0, Math.atan2(e.d.y, e.d.x), q.t1 - q.t0, q.z1 - q.z0], grid, window, wall: c, glass: q.colour });
    }
    return r;
  };

  const roofOf = (v: unknown, what: string): Roof | undefined => {
    if (v === undefined || v === null || v === true) return undefined;
    const r = loose(v, what);
    const out: Roof = { shape: typeof r["shape"] === "string" ? r["shape"] : "flat" };
    if (typeof r["height"] === "number") out.height = r["height"];
    if (typeof r["overhang"] === "number") out.overhang = r["overhang"];
    if (typeof r["parapet"] === "number") out.parapet = r["parapet"];
    if (r["colour"] !== undefined) out.colour = colour(r["colour"], what);
    return out;
  };

  /** What `make` builds is smooth, a round form lit as one surface (`Smooth.ts`), or flat. */
  const shaded = (smooth: boolean, make: () => void): void => {
    const before = m.smooth;
    m.smooth = smooth;
    try {
      make();
    } finally {
      m.smooth = before;
    }
  };
  /** A builder's `shade`: "smooth" or "flat", `otherwise` when not said. */
  const smoothOf = (given: unknown, what: string, otherwise: boolean): boolean => {
    if (given === undefined) return otherwise;
    if (given !== "smooth" && given !== "flat") throw new Error(`${what}: shade is "smooth" or "flat"`);
    return given === "smooth";
  };

  const addSolid = (solid: Manifold, c: string): void => {
    const mesh = solid.getMesh();
    if (mesh.triVerts.length === 0) throw new Error("the solid is empty (a cut took everything, or its size is zero)");
    const v = (i: number): V3 => ({ x: mesh.vertProperties[i * mesh.numProp]!, y: mesh.vertProperties[i * mesh.numProp + 1]!, z: mesh.vertProperties[i * mesh.numProp + 2]! });
    m.begin();
    for (let i = 0; i + 2 < mesh.triVerts.length; i += 3) {
      const p = v(mesh.triVerts[i]!), q = v(mesh.triVerts[i + 1]!), r = v(mesh.triVerts[i + 2]!);
      const n = { x: (q.y - p.y) * (r.z - p.z) - (q.z - p.z) * (r.y - p.y), y: (q.z - p.z) * (r.x - p.x) - (q.x - p.x) * (r.z - p.z), z: (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x) };
      m.tri(p, q, r, n, c);
    }
  };

  /** What `Forms.ts` works with. A pane said to be in no room is a room of its own. */
  let inRoom = false;
  const forms: FormKit = { m, zoom, outline, colour, room: (box) => { if (!inRoom) glass.add({}, [box]); } };

  const b = {
    walls: wallList,
    height,
    colours: [...names],
    /** What the parts share: the "shared" part puts its constants and helpers here, the others read them. */
    shared: {} as Loose,
    /** The zoom of the map whose model is being built now, 13 to 16. */
    zoom,
    /** How finely the kit draws at this zoom: 1 the windows merged, 2 drawn on the walls, 3 cut in. */
    level,
    /** Runs `make` only at the zoom `from` and nearer. A number of the parts written when there were three levels, 1 to 3, is a level. */
    from(from: unknown, make: unknown): void {
      if (typeof make !== "function") throw new Error("from: give a zoom and a function, b.from(16, () => {...})");
      const least = num(from, "from: zoom");
      if ((least <= 3 ? level : zoom) >= least) (make as () => void)();
    },

    /**
     * What is behind the glass made inside: all of it is one room, lit as a whole or dark as a whole. An
     * opening that says its own keeps it.
     */
    room(given: unknown, make: unknown): unknown {
      const a = typeof given === "string" ? { name: given } : loose(given, "room");
      const said = saidRoom(a["name"], a["light"], "room");
      if (!said || typeof make !== "function") throw new Error('room: give what it is and a function that makes its glass, b.room({name: "balcony 3-2", light: "balcony"}, () => {...})');
      const from = m.faces.length;
      const keep = () => {
        const made = m.faces.slice(from);
        if (said.light === "balcony") for (const face of made) balconySolids.add(face.solid);
        if (glass.faces(said, made) === 0 && level === 3) throw new Error(`room${said.name ? ` "${said.name}"` : ""}: nothing made inside it has upright glass (lm_glass, lm_sky_glass, a tinted glass or a window)`);
      };
      const before = inRoom;
      inRoom = true;
      const done = () => { inRoom = before; };
      let made: unknown;
      try {
        made = (make as () => unknown)();
      } catch (e) {
        done();
        throw e;
      }
      if (made instanceof Promise) return made.finally(done).then(keep);
      done();
      keep();
      return undefined;
    },

    /** Illuminated architectural details, by material and height above ground. */
    illuminate(given: unknown): void {
      const a = loose(given, "illuminate");
      const name = colour(a["colour"], "illuminate");
      const base = num(a["base"], "illuminate: base"), top = num(a["top"], "illuminate: top");
      if (Palette.isGlass(name)) throw new Error("illuminate: for glass use b.room and its light");
      if (top <= base) throw new Error("illuminate: top must be above base");
      accents.push({ colour: name, base, top });
    },

    /** A night-time wall wash, global or limited to one solid material. */
    uplight(given: unknown): void {
      const a = loose(given, "uplight");
      const tint = a["colour"] ?? a["color"];
      const hex = typeof tint === "string" && /^#[\da-f]{6}$/i.test(tint) ? tint : palette.hexAny(colour(tint, "uplight"));
      if (!hex) throw new Error("uplight: give a palette colour or #RRGGBB");
      const height = num(a["height"], "uplight: height"), strength = optional(a["strength"], "uplight: strength", 0.65);
      if (height <= 0) throw new Error("uplight: height must be positive in metres");
      if (strength < 0 || strength > 1) throw new Error("uplight: strength must be between 0 and 1");
      const material = a["material"] === undefined ? undefined : colour(a["material"], "uplight: material");
      if (material && Palette.isGlass(material)) throw new Error("uplight: choose a solid wall material. For glass use b.room");
      // A later call for the same material replaces its earlier setting.
      const i = uplights.findIndex((u) => u.material === material);
      uplights[i < 0 ? uplights.length : i] = { colour: hex, height, strength, material };
    },

    /** What a colour's walls are made of, drawn on them (no geometry). */
    material(c: unknown, given: unknown = {}): void {
      const name = colour(c, "material");
      const g = loose(given, "material");
      const kind = g["pattern"] ?? "brick";
      if (kind === "plain") {
        delete materials[name];
        return;
      }
      if (kind !== "brick" && kind !== "courses" && kind !== "blocks") throw new Error('material: pattern is "brick", "courses", "blocks" or "plain"');
      const size = defaults[kind];
      materials[name] = { kind, length: optional(g["length"], "material: length", size[0]), course: optional(g["course"], "material: course", size[1]), joint: optional(g["joint"], "material: joint", size[2]) };
    },

    /** A measured repeated group, ready to spread into a block's openings. */
    windowRow(given: unknown) {
      const a = loose(given, "windowRow");
      const read = (k: string) => num(a[k], `windowRow: ${k}`);
      return windowRow(read("count"), read("from"), read("to"), read("width"), read("height"), read("z"), zoom, a["literal"] === true, a["arched"] === true)
        .map((w) => ({ ...a, ...w, kind: "window" }));
    },

    /** The building's body, or any prism with windows and doors cut into its walls. */
    block(given: unknown = {}): void {
      const a = loose(given, "block");
      const r = a["ring"] !== undefined ? ringOf(a["ring"], "block") : outline;
      const base = optional(a["base"], "block: base", 0), top = optional(a["top"], "block: top", height);
      const c = glassOf(colour(a["colour"] ?? "lm_cream", "block"), top - base);
      const shell = prismWith(r, base, top, c, cuts(a["openings"], base, "block"), a["surround"] !== false, a["frame"] === undefined ? undefined : colour(a["frame"], "block: frame"),
        optional(a["bevel"], "block: bevel", zoom === 13 ? 0 : Caricature.chamfer));
      if (a["roof"] !== false) roof(m, shell, top, roofOf(a["roof"], "block: roof"), c, zoom === 13);
    },

    /** A box standing out of a wall of the building, its front with its own openings. */
    bay(given: unknown): void {
      const a = loose(given, "bay");
      const e = wallOf(a["wall"]);
      const s = num(a["s"], "bay: s"), width = num(a["width"], "bay: width"), depth = num(a["depth"], "bay: depth");
      const base = optional(a["base"], "bay: base", 0), top = optional(a["top"], "bay: top", height);
      const c = glassOf(colour(a["colour"] ?? "lm_cream", "bay"), top - base);
      const at = (t: number, out: number): P2 => ({ x: e.a.x + e.d.x * t + e.o.x * out, y: e.a.y + e.d.y * t + e.o.y * out });
      // Counter-clockwise with the front first: the front runs left to right as the wall does.
      const r = [at(s - width / 2, depth), at(s + width / 2, depth), at(s + width / 2, -0.3), at(s - width / 2, -0.3)];
      const shell = prismWith(r, base, top, c, cuts(a["openings"], base, "bay", 0), a["surround"] !== false, a["frame"] === undefined ? undefined : colour(a["frame"], "bay: frame"),
        optional(a["bevel"], "bay: bevel", zoom === 13 ? 0 : Math.min(Caricature.chamfer, depth / 3)));
      if (a["roof"] !== undefined && a["roof"] !== false) roof(m, shell, top, roofOf(a["roof"], "bay: roof"), c, zoom === 13);
    },

    /** A block lying on a wall: a band, a sill, a canopy's slab, a signboard, an air conditioner. */
    onWall(given: unknown): void {
      const a = loose(given, "onWall");
      const e = wallOf(a["wall"]);
      const s = num(a["s"], "onWall: s"), z = num(a["z"], "onWall: z"), width = num(a["width"], "onWall: width");
      proud(m, e.a, e.d, e.o, s - width / 2, s + width / 2, z, z + num(a["height"], "onWall: height"), optional(a["depth"], "onWall: depth", 0.3), glassOf(colour(a["colour"], "onWall"), 0));
    },

    prism(given: unknown): void {
      const a = loose(given, "prism");
      const base = num(a["base"], "prism: base"), top = num(a["top"], "prism: top");
      if (!(top > base)) throw new Error("prism: top must be above base");
      const { ring: r } = softCorners(ringOf(a["ring"], "prism"), [], optional(a["bevel"], "prism: bevel", 0), zoom);
      const c = glassOf(colour(a["colour"], "prism"), top - base);
      // The solid alone: the generator's own prism frames every glass one by itself, and the agent's models
      // are what it says, no more.
      const curtain = Palette.isGlass(c);
      const framed = a["frame"] !== undefined && a["frame"] !== false && (curtain || level >= 2);
      const f = framed && a["frame"] !== true ? loose(a["frame"], "prism: frame") : {};
      const usual = curtain ? storeyOf(storeys.roof ?? top, storeys.levels) : Caricature.glazingStorey;
      const grid = framed ? frameGrid(f, usual) : undefined;
      const dark = f["colour"] === undefined ? "lm_dark" : colour(f["colour"], "prism: frame");
      // Carry the measured frame on the prism's original faces. Splitting it
      // into physical panes both loses floors at a distance and costs thousands of triangles.
      if (curtain && grid) {
        const seed = numberOf(building.osm), up = Math.max(grid.storey, top / maxCells);
        for (const [i, a] of r.entries()) {
          const b = r[(i + 1) % r.length]!, length = Math.hypot(b.x - a.x, b.y - a.y);
          if (length <= grid.mull + 0.1) continue;
          const dx = (b.x - a.x) / length, dy = (b.y - a.y) / length;
          const left = a.x * dx + a.y * dy;
          const [first, step] = bayGrid(left, left + length, dx, dy, seed, grid.step);
          drawn.push({
            box: [a.x, a.y, base, Math.atan2(dy, dx), length, top - base],
            grid: [first + left / step, 1 + base / up, step, up],
            ...(storeys.levels && !storeys.roof && f["storey"] === undefined ? { autoMullion: grid.mull } : {}),
            window: windowByte(1 - grid.mull / step, 1 - grid.mull / up, false), wall: dark, glass: c,
          });
        }
      }
      const depth = framed && !curtain && level === 3 ? Caricature.mullionProud : 0;
      const shell = depth ? grown(r, depth) : r;
      const panes = grid && !curtain ? framePanes(shell, base, top, grid, c, depth, zoom) : [];
      // A finely faceted round wall can have no room for even one pane.
      // Draw plain glass there instead of adding a bar on every facet.
      const body = panes.length ? shell : r;
      const surface = panes.length ? dark : c;
      shaded(smoothOf(a["shade"], "prism", !!a["bevel"] && zoom >= 15), () => {
        m.begin();
        if (panes.length) walls(m, body, base, top, surface, undefined, [], undefined, level === 2, true, panes);
        else walls(m, body, base, top, surface);
        m.cap(body, top, true, surface);
        m.cap(body, base, false, surface);
      });
    },

    box(given: unknown): void {
      const a = loose(given, "box");
      const [x, y] = numbers(a["at"], 2, "box: at");
      const [along, across, up] = numbers(a["size"], 3, "box: size");
      const base = num(a["base"], "box: base");
      const h = (optional(a["heading"], "box: heading", 0) * Math.PI) / 180;
      box(m, { x: x!, y: y! }, { x: Math.sin(h), y: Math.cos(h) }, { x: -Math.cos(h), y: Math.sin(h) }, along!, across!, base, base + up!, glassOf(colour(a["colour"], "box"), up!));
    },

    cylinder(given: unknown): void {
      const a = loose(given, "cylinder");
      const [x, y] = numbers(a["at"], 2, "cylinder: at");
      const base = num(a["base"], "cylinder: base"), radius = num(a["radius"], "cylinder: radius");
      const segments = a["segments"] === undefined ? (radius >= 0.12 ? 24 : 12) : num(a["segments"], "cylinder: segments");
      shaded(smoothOf(a["shade"], "cylinder", true), () => tube(m, { x: x!, y: y!, z: base }, { x: x!, y: y!, z: base + num(a["height"], "cylinder: height") }, radius, optional(a["radius_top"], "cylinder: radius_top", radius), glassOf(colour(a["colour"], "cylinder"), num(a["height"], "cylinder: height")), segments));
    },

    ball(given: unknown): void {
      const a = loose(given, "ball");
      shaded(smoothOf(a["shade"], "ball", true), () => ball(m, point3(a["at"], "ball: at"), num(a["radius"], "ball: radius"), glassOf(colour(a["colour"], "ball"), 2 * num(a["radius"], "ball: radius")), optional(a["segments"], "ball: segments", 20)));
    },

    /** Solid letters standing on a wall, centred at `s`, their feet at `z`. */
    text(given: unknown): void {
      const a = loose(given, "text");
      const e = wallOf(a["wall"]);
      const depth = optional(a["depth"], "text: depth", 0.25);
      const out = optional(a["out"], "text: out", 0) + depth / 2 + 0.03;
      const s = num(a["s"], "text: s");
      const made: Shape = { kind: "text", text: String(a["text"] ?? ""), at: [e.a.x + e.d.x * s + e.o.x * out, e.a.y + e.d.y * s + e.o.y * out], base: num(a["z"], "text: z"),
        height: num(a["height"], "text: height"), depth, heading: bearingOf(e.o), colour: colour(a["colour"], "text") };
      shape(m, made, source, font);
    },

    /** A signboard with solid letters. */
    sign(given: unknown): void {
      const a = loose(given, "sign");
      const z = num(a["z"], "sign: z"), h = num(a["height"], "sign: height"), depth = optional(a["depth"], "sign: depth", 0.2);
      b.onWall({ wall: a["wall"], s: a["s"], z, width: a["width"], height: h, depth, colour: a["colour"] ?? "lm_dark" });
      b.text({ wall: a["wall"], s: a["s"], z: z + h * 0.22, text: a["text"], height: h * 0.56, depth: 0.12, colour: a["text_colour"] ?? "lm_white", out: depth });
    },

    /**
     * A signboard with a picture, as the kit had it until 2026-12-24. An older recipe that asks for one
     * gets its bare board.
     */
    imageSign(given: unknown): void {
      if (level < 2) return;
      const a = loose(given, "imageSign");
      b.onWall({ wall: a["wall"], s: a["s"], z: a["z"], width: a["width"], height: a["height"], depth: optional(a["depth"], "imageSign: depth", 0.15), colour: a["colour"] ?? "lm_dark" });
    },

    // Solids in any direction: nothing here is bound to the vertical.

    /**
     * A bar in space, round (`radius`) or rectangular (`width`, `height`): straight between two points,
     * or, given `path`, ONE bar bent through its points, a smooth curve through them unless `smooth:
     * false` (sharp elbows), `closed` for a ring of it.
     */
    beam(given: unknown): void {
      const a = loose(given, "beam");
      const c = colour(a["colour"], "beam");
      if (a["path"] !== undefined) {
        if (!Array.isArray(a["path"]) || a["path"].length < 2) throw new Error("beam: path is two or more points in space, [[x, y, z], ...]");
        const closed = a["closed"] === true;
        const given3 = a["path"].map((v, i) => point3(v, `beam: path[${i}]`));
        // Fewer points on the curve from farther away, and never more rings than a long path can carry.
        const steps = a["smooth"] === false ? 1 : Math.max(2, Math.min(bendSteps[level], Math.floor(bendRingsAtMost / given3.length)));
        const path = curveThrough(given3, steps, closed);
        if (path.length < 2 || (closed && path.length < 3)) throw new Error(closed ? "beam: a closed path is three points at least, not in one place" : "beam: the path's points are one place");
        let section: [number, number][];
        if (a["radius"] !== undefined) {
          const radius = num(a["radius"], "beam: radius");
          const round = a["segments"] === undefined ? (level === 1 ? 4 : level === 2 ? 6 : radius >= 0.12 ? 16 : 8) : Math.max(3, Math.min(48, Math.round(num(a["segments"], "beam: segments"))));
          section = Array.from({ length: round }, (_, k) => [radius * Math.cos((2 * Math.PI * k) / round), radius * Math.sin((2 * Math.PI * k) / round)]);
        } else {
          const w2 = num(a["width"], "beam: width") / 2, h2 = optional(a["height"], "beam: height", w2 * 2) / 2;
          section = [[-w2, -h2], [w2, -h2], [w2, h2], [-w2, h2]];
        }
        // A round bar is lit as one surface. A square one keeps its edges by itself, and runs smooth along its bend.
        shaded(smoothOf(a["shade"], "beam", true), () => sweep(m, ringsAlong(path, section, closed), c, closed));
        return;
      }
      const p = point3(a["from"], "beam: from"), q = point3(a["to"], "beam: to");
      if (a["radius"] !== undefined) {
        const radius = num(a["radius"], "beam: radius");
        shaded(smoothOf(a["shade"], "beam", true), () => tube(m, p, q, radius, radius, c, a["segments"] === undefined ? (radius >= 0.12 ? 24 : 10) : num(a["segments"], "beam: segments")));
        return;
      }
      const d = { x: q.x - p.x, y: q.y - p.y, z: q.z - p.z };
      const len = Math.hypot(d.x, d.y, d.z);
      if (!(len > 1e-6)) throw new Error("beam: from and to are one point");
      const t = { x: d.x / len, y: d.y / len, z: d.z / len };
      // Across: level and square to the bar. The other side: square to both (up, for a level bar).
      const flat = Math.hypot(t.x, t.y);
      const across = flat > 1e-6 ? { x: t.y / flat, y: -t.x / flat, z: 0 } : { x: 1, y: 0, z: 0 };
      const up = { x: across.y * t.z - across.z * t.y, y: across.z * t.x - across.x * t.z, z: across.x * t.y - across.y * t.x };
      const w2 = num(a["width"], "beam: width") / 2, h2 = optional(a["height"], "beam: height", w2 * 2) / 2;
      const section = (o: V3): V3[] => ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([i, j]) => ({ x: o.x + across.x * w2 * i + up.x * h2 * j, y: o.y + across.y * w2 * i + up.y * h2 * j, z: o.z + across.z * w2 * i + up.z * h2 * j }));
      sweep(m, [section(p), section(q)], c);
    },

    /**
     * A section carried along a path in space, growing, shrinking and turning on the way: the path a
     * smooth curve through its points unless `smooth: false`, the section round (`radius`) or an outline
     * [[across, up], ...] in metres about the path, `scale` its size along the way (numbers, or [across,
     * up] pairs, from the path's start to its end, as many as wanted), `twist` the degrees it turns about
     * the path by the end.
     */
    sweep(given: unknown): void {
      const a = loose(given, "sweep");
      const c = colour(a["colour"], "sweep");
      if (!Array.isArray(a["path"]) || a["path"].length < 2) throw new Error("sweep: path is two or more points in space, [[x, y, z], ...]");
      const closed = a["closed"] === true;
      const given3 = a["path"].map((v, i) => point3(v, `sweep: path[${i}]`));
      const steps = a["smooth"] === false ? 1 : Math.max(2, Math.min(bendSteps[level], Math.floor(bendRingsAtMost / given3.length)));
      const path = curveThrough(given3, steps, closed);
      if (path.length < 2 || (closed && path.length < 3)) throw new Error(closed ? "sweep: a closed path is three points at least, not in one place" : "sweep: the path's points are one place");
      let section: [number, number][];
      if (a["radius"] !== undefined) {
        const radius = num(a["radius"], "sweep: radius");
        const round = a["segments"] === undefined ? (level === 1 ? 8 : level === 2 ? 16 : 24) : Math.max(3, Math.min(64, Math.round(num(a["segments"], "sweep: segments"))));
        section = Array.from({ length: round }, (_, k) => [radius * Math.cos((2 * Math.PI * k) / round), radius * Math.sin((2 * Math.PI * k) / round)]);
      } else {
        if (!Array.isArray(a["section"]) || a["section"].length < 3) throw new Error("sweep: give `radius`, or `section`, an outline of three points at least, [[across, up], ...]");
        section = a["section"].map((p) => numbers(p, 2, "sweep: section") as [number, number]);
      }
      const sizes: [number, number][] = a["scale"] === undefined ? [[1, 1]] : !Array.isArray(a["scale"]) || a["scale"].length === 0 ? (() => { throw new Error("sweep: scale is numbers, or [across, up] pairs, from the path's start to its end"); })()
        : a["scale"].map((k) => (typeof k === "number" ? [k, k] : (numbers(k, 2, "sweep: scale") as [number, number])));
      const twist = (optional(a["twist"], "sweep: twist", 0) * Math.PI) / 180;
      // What the section's two axes are at each point of the path, the bend's widening with them.
      const across = ringsAlong(path, [[1, 0]], closed), up = ringsAlong(path, [[0, 1]], closed);
      const rings = path.map((p, i) => {
        const f = closed ? i / path.length : i / (path.length - 1);
        const [ka, ku] = [0, 1].map((k) => Math.max(0, along(sizes.map((s) => s[k]!), f, closed)));
        const cos = Math.cos(twist * f), sin = Math.sin(twist * f);
        const ea = sub(across[i]![0]!, p), eu = sub(up[i]![0]!, p);
        return section.map(([u, v]) => {
          const su = u * ka!, sv = v * ku!;
          return plus(p, plus(scaled(ea, su * cos - sv * sin), scaled(eu, su * sin + sv * cos)));
        });
      });
      shaded(smoothOf(a["shade"], "sweep", true), () => sweep(m, rings, c, closed));
    },

    /** An outline drawn in a vertical plane ([u along `heading` from `at`, z up]) and pushed `length` sideways, half each way. */
    extrude(given: unknown): void {
      const a = loose(given, "extrude");
      const c = colour(a["colour"], "extrude");
      if (!Array.isArray(a["profile"]) || a["profile"].length < 3) throw new Error("extrude: profile is [[u, z], ...] of three points at least");
      let outlineOf: P2[] = a["profile"].map((p) => {
        const [u, z] = numbers(p, 2, "extrude: profile");
        return { x: u!, y: z! };
      });
      const area = outlineOf.reduce((s, p, i) => s + p.x * outlineOf[(i + 1) % outlineOf.length]!.y - outlineOf[(i + 1) % outlineOf.length]!.x * p.y, 0);
      if (area < 0) outlineOf = outlineOf.reverse();
      const [ox, oy] = numbers(a["at"], 2, "extrude: at");
      const hr = (optional(a["heading"], "extrude: heading", 0) * Math.PI) / 180;
      const U = { x: Math.sin(hr), y: Math.cos(hr) }, W = { x: -Math.cos(hr), y: Math.sin(hr) };
      const half = num(a["length"], "extrude: length") / 2;
      const at3 = (p: P2, w: number): V3 => ({ x: ox! + U.x * p.x + W.x * w, y: oy! + U.y * p.x + W.y * w, z: p.y });
      m.begin();
      const before = m.smooth;
      m.smooth = smoothOf(a["shade"], "extrude", false);
      for (const tri of constrainedDelaunay(outlineOf)) {
        m.tri(at3(tri[0], half), at3(tri[1], half), at3(tri[2], half), { x: W.x, y: W.y, z: 0 }, c);
        m.tri(at3(tri[0], -half), at3(tri[1], -half), at3(tri[2], -half), { x: -W.x, y: -W.y, z: 0 }, c);
      }
      for (let i = 0; i < outlineOf.length; i++) {
        const p = outlineOf[i]!, q = outlineOf[(i + 1) % outlineOf.length]!;
        // Outward of a counter-clockwise outline.
        const n = { u: q.y - p.y, z: -(q.x - p.x) };
        m.face([at3(p, -half), at3(q, -half), at3(q, half), at3(p, half)], { x: U.x * n.u, y: U.y * n.u, z: n.z }, c);
      }
      m.smooth = before;
    },

    /** The same on a wall: the profile is [[out, z], ...], pushed `length` along the wall, centred at s. */
    profile(given: unknown): void {
      const a = loose(given, "profile");
      const e = wallOf(a["wall"]);
      const s = num(a["s"], "profile: s");
      b.extrude({ profile: a["profile"], at: [e.a.x + e.d.x * s, e.a.y + e.d.y * s], heading: bearingOf(e.o), length: a["length"], colour: a["colour"], shade: a["shade"] });
    },

    /** The convex solid around points in space. */
    hull(given: unknown): void {
      const a = loose(given, "hull");
      const c = colour(a["colour"], "hull");
      if (!Array.isArray(a["points"]) || a["points"].length < 4) throw new Error("hull: four points in space at least, [[x, y, z], ...]");
      const solid = wasm.Manifold.hull(a["points"].map((p) => numbers(p, 3, "hull: points") as [number, number, number]));
      try {
        shaded(smoothOf(a["shade"], "hull", false), () => addSolid(solid, c));
      } catch (e) {
        if (e instanceof Error && e.message.startsWith("hull: shade")) throw e;
        throw new Error("hull: the points lie in one plane");
      } finally {
        solid.delete();
      }
    },

    /** A solid drawn through rings of points in space, the same count each, in order. */
    loft(given: unknown): void {
      const a = loose(given, "loft");
      const rings = a["rings"];
      if (!Array.isArray(rings) || rings.length < 2 || rings.some((r) => !Array.isArray(r) || r.length < 3 || r.length !== (rings[0] as unknown[]).length)) {
        throw new Error("loft: two rings at least, each of the same three or more points [[x, y, z], ...]");
      }
      // Lit as one surface from ring to ring. The corners of a ring sharper than the crease stay edges by themselves.
      shaded(smoothOf(a["shade"], "loft", true), () => sweep(m, rings.map((r) => (r as unknown[]).map((p) => point3(p, "loft: rings"))), colour(a["colour"], "loft")));
    },

    /** One skin through a few sections, its faces coloured, pushed and divided into panels (`Forms.ts`). */
    form(given: unknown): void {
      form(forms, given);
    },

    /** A tower of bars told by a few thick ones. */
    lattice(given: unknown): void {
      lattice(forms, given);
    },

    /** The whole model darker at its foot, evenly to its own colours at its top. */
    gradient(given: unknown): void {
      const value = num(loose(given, "gradient")["foot"], "gradient: foot");
      if (value < darkestFoot || value > 1) throw new Error(`gradient: foot is ${darkestFoot} to 1, what the colours are multiplied by at the ground`);
      foot = value;
    },

    /** The whole Manifold module, for any solid at all: `const { Manifold, CrossSection } = b.geo`. */
    geo: wasm,

    /** Words the kit had until 2026-12-23, said to be gone to a recipe made with them. */
    sculpt: gone("sculpt"),
    cad: gone("cad"),

    /** A solid put into the model in a palette colour: Manifold's, lit as one surface with `{shade: "smooth"}`. */
    add(solid: unknown, c: unknown, options: unknown = {}): void {
      const name = colour(c, "add");
      const o = loose(options, "add");
      if (solid === null || typeof solid !== "object" || typeof (solid as { getMesh?: unknown }).getMesh !== "function") throw new Error("add: give a Manifold solid (b.geo.Manifold...) and a colour");
      shaded(smoothOf(o["shade"], "add", false), () => addSolid(solid as Manifold, name));
    },

    /** A solid modelled in a wall's own axes (x along it, −y out of it, z up) moved to its place on the wall. */
    place(solid: unknown, given: unknown): Manifold {
      if (solid === null || typeof solid !== "object" || typeof (solid as { rotate?: unknown }).rotate !== "function") throw new Error("place: give a Manifold solid and {wall, s, z, out}");
      const a = loose(given, "place");
      const e = wallOf(a["wall"]);
      const s = num(a["s"], "place: s"), out = optional(a["out"], "place: out", 0);
      const turn = (Math.atan2(e.d.y, e.d.x) * 180) / Math.PI;
      return (solid as Manifold).rotate([0, 0, turn]).translate([e.a.x + e.d.x * s + e.o.x * out, e.a.y + e.d.y * s + e.o.y * out, optional(a["z"], "place: z", 0)]);
    },

    /** A place before a wall in the world: [x, y, z]. */
    point(wall: unknown, s: unknown, z: unknown = 0, out: unknown = 0): [number, number, number] {
      const e = wallOf(wall);
      const along = num(s, "point: s"), o = num(out, "point: out");
      return [e.a.x + e.d.x * along + e.o.x * o, e.a.y + e.d.y * along + e.o.y * o, num(z, "point: z")];
    },

    /** Any shape or feature of the recipe's own words (a statue, a colonnade, steps, a dome...). */
    shape(given: unknown): void {
      const s = loose(given, "shape");
      if (s["colour"] !== undefined) colour(s["colour"], "shape");
      shape(m, s as unknown as Shape, source, font);
    },
    feature(given: unknown): void {
      const f = loose(given, "feature");
      if (f["colour"] !== undefined) colour(f["colour"], "feature");
      feature(m, f as unknown as Feature);
    },

    /** A roof on a ring at `top`, the recipe's roof words. */
    roof(given: unknown): void {
      const a = loose(given, "roof");
      roof(m, a["ring"] !== undefined ? ringOf(a["ring"], "roof") : outline, num(a["top"], "roof: top"), a["shape"] === undefined ? undefined : roofOf(a, "roof"), colour(a["wall_colour"] ?? "lm_cream", "roof"));
    },
  };
  return { b, model: m, outline, balconySolids, materials, walls: wallList, rooms: glass.rooms, drawn, accents, uplights, foot: () => foot };
}
