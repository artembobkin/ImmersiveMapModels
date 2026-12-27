// The description of a connected piece of road: what a person or an agent
// writes and corrects, and all the builder reads. Every measured number says
// how it is known. `docs/roads.md` is the format.

import { type Bridge, type BridgePart, bridgeKinds } from "./Bridge.ts";
import type { LineStep, XY } from "./Curves.ts";
import { most } from "./RoadTile.ts";

export const statuses = ["measured", "interpolated", "assumed"] as const;
export type Status = (typeof statuses)[number];

export const markKinds = ["arrow-through", "arrow-left", "arrow-right", "arrow-through-left", "arrow-through-right", "stop-line", "crosswalk", "text"] as const;
export type MarkKind = (typeof markKinds)[number];

export type End = "start" | "end";
export type RoadEnd = readonly [road: string, end: End];
export type LineOf = readonly [road: string, line: string];

/** How a painted line looks. `from` is the zoom it is drawn from; `pair` is the clear space between the two of a double line. */
export interface LineStyle { colour: "white" | "yellow"; width: number; dash?: number; gap?: number; pair?: number; from: number }
/** Slanting stripes over an area: their width, the clear space between and the angle from the road's direction, degrees clockwise. */
export interface HatchStyle { colour: "white" | "yellow"; stripe: number; gap: number; turn: number; from: number }

export interface PaintedLine { id: string; style: string; u: readonly (readonly [v: number, u: number])[]; phase?: number; from?: number }
/** `size` is across the road and along it; `turn` is degrees clockwise from the road's direction. */
export interface Mark { kind: MarkKind; v: number; u: number; size: XY; turn?: number; /** A crosswalk's bar and the space after it. */ step?: number; text?: string; from?: number }
export const deckSurfaces = ["asphalt", "concrete", "boards", "cycle-lane", "tunnel"] as const;
export type DeckSurface = (typeof deckSurfaces)[number];
export interface Hatch { style: string; ring: readonly (readonly [v: number, u: number])[]; from?: number }
/** A strip bounded by the same solid lines as the lanes. A null side follows the corresponding kerb. */
export interface HatchBand { style: string; between: readonly [string | null, string | null]; range: XY; wholeStripes?: boolean; from?: number }

export interface Road {
  id: string;
  level: number;
  kind: string;
  /** What it is laid with, asphalt unless told. */
  surface?: DeckSurface;
  line: LineStep[];
  profile: { v: number; z: number; straight?: boolean }[];
  /** `tilt` is the rise of the surface for each metre to the right, a fraction. */
  sections: { v: number; left: number; right: number; tilt?: number; straight?: boolean }[];
  lanes?: { id: string; between: readonly [string, string] }[];
  lines?: PaintedLine[];
  marks?: Mark[];
  hatches?: Hatch[];
  bands?: HatchBand[];
  body?: { thickness: number; /** Its upper edges are rounded off, as on a large bridge seen from near. */ rounded?: boolean; rails?: ("left" | "right")[]; rail?: { height: number } };
}

/** A surveyed surface. By default u is x and v is y. With a paint axis,
 * v is along the axis from its first point and u is to the right. */
export interface Area {
  id: string; level: number; surface?: DeckSurface; ring: XY[]; holes?: XY[][];
  /** The height of each corner, or one for all of it. */
  z: number[] | number;
  paintAxis?: readonly [XY, XY];
  lines?: PaintedLine[]; marks?: Mark[]; hatches?: Hatch[];
}
/** A column under a deck. The flared head widens across the road over its last metres at zoom 16. */
export interface Pier {
  id: string; kind: "pier"; under: string; v: number; u?: number; size: XY; foot?: number;
  from?: 14 | 15 | 16;
  cap?: { width: number; height: number };
}

/** One end carried on by the ends of others, left to right as v grows, or by an area. */
export interface Joint { id: string; one: RoadEnd; many?: RoadEnd[]; area?: string; lines?: { from: LineOf; to: LineOf }[] }

export interface RoadDescription {
  format: 1;
  id: string;
  origin: XY;
  ground: { z: number };
  /** Allow up to 5 cm of chord error on stylized roads at the finest zoom. */
  edgeTolerance16?: number;
  styles: Record<string, LineStyle>;
  hatchStyles?: Record<string, HatchStyle>;
  roads: Road[];
  areas?: Area[];
  joints?: Joint[];
  structures?: Pier[];
  bridges?: Bridge[];
  /**
   * The ground every road of which is described, and places on it that are not settled. The map draws none of its own roads
   * where it has a road tile, so a tile is written only when its whole square is described and nothing in it is open.
   */
  whole?: XY[][];
  open?: { ring: XY[]; why: string }[];
}

/** What is wrong with a description, all of it at once. */
export class RoadRefusal extends Error {
  constructor(readonly problems: readonly string[]) {
    super(problems.join("\n"));
  }
}

export interface Read { road: RoadDescription; known: Record<Status, number> }

/** The parts whose numbers must say how they are known, and the names among them that are no measure of the road. */
const told = ["ground", "roads", "areas", "structures", "bridges"], untold = new Set(["level", "phase", "from", "turn", "by"]);

const pair = (p: unknown): p is XY => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
/** Whether the zoom a thing is drawn from is one the roads have, or is left to its style. */
const zoomOrNone = (from: unknown, zooms: readonly number[] = [14, 15, 16]) => from === undefined || zooms.includes(from as number);

/** What is wrong with the paint of a road or an area. */
function paintProblems(where: string, of: { marks?: Mark[]; hatches?: Hatch[]; lines?: PaintedLine[] }, road: RoadDescription): string[] {
  const problems: string[] = [], names = new Set<string>();
  for (const l of of.lines ?? []) {
    if (names.has(l.id)) problems.push(`${where}: duplicate line "${l.id}"`);
    names.add(l.id);
    if (!road.styles[l.style]) problems.push(`${where}: no line style "${l.style}"`);
    if (!Array.isArray(l.u) || l.u.length < 2 || !l.u.every(pair) || l.u.some(([v], i) => i > 0 && v <= l.u[i - 1]![0])) problems.push(`${where}/${l.id}: a line needs increasing v and finite offsets`);
    if (!zoomOrNone(l.from)) problems.push(`${where}/${l.id}: draw from zoom 14, 15 or 16`);
    if (l.phase !== undefined && !Number.isFinite(l.phase)) problems.push(`${where}/${l.id}: a phase needs a finite distance`);
  }
  for (const m of of.marks ?? []) {
    if (!markKinds.includes(m.kind)) problems.push(`${where}: a mark of kind "${m.kind}", and there are ${markKinds.join(", ")}`);
    if (!pair(m.size) || m.size.some((x) => x <= 0) || ![m.u, m.v, m.turn ?? 0].every(Number.isFinite)) problems.push(`${where}: a mark needs a finite position, angle and positive dimensions`);
    if (m.step !== undefined && !(Number.isFinite(m.step) && m.step > 0)) problems.push(`${where}: the step of a crossing must be positive`);
    if (m.kind === "text" && m.text !== "BUS ONLY") problems.push(`${where}: a mark of text says "${m.text ?? ""}", and the map can draw BUS ONLY alone`);
  }
  for (const h of of.hatches ?? []) {
    if (!road.hatchStyles?.[h.style]) problems.push(`${where}: no hatch style "${h.style}"`);
    if (!Array.isArray(h.ring) || h.ring.length < 3 || h.ring.length > most.hatchPoints || !h.ring.every(pair)) problems.push(`${where}: a hatch's ring needs 3 to ${most.hatchPoints} finite points`);
  }
  return problems;
}

/** What is wrong with a road's hatched bands: each lies between two single solid lines of the road, or its kerbs. */
function bandProblems(r: Road, road: RoadDescription): string[] {
  const problems: string[] = [];
  for (const b of r.bands ?? []) {
    if (!road.hatchStyles?.[b.style]) problems.push(`${r.id}: no hatch style "${b.style}"`);
    if (b.wholeStripes !== undefined && typeof b.wholeStripes !== "boolean") problems.push(`${r.id}: wholeStripes must be a boolean`);
    if (!zoomOrNone(b.from)) problems.push(`${r.id}: draw from zoom 14, 15 or 16`);
    if (!pair(b.range) || !(b.range[0] >= 0 && b.range[0] < b.range[1])) problems.push(`${r.id}: a hatch band needs its start and end v in order`);
    if (!Array.isArray(b.between) || b.between.length !== 2) {
      problems.push(`${r.id}: a hatch band needs two boundaries`);
      continue;
    }
    for (const name of b.between) {
      if (name === null) continue;
      const named = (r.lines ?? []).filter((l) => l.id === name), style = road.styles[named[0]?.style ?? ""];
      if (named.length !== 1) problems.push(`${r.id}: hatch boundary "${name}" must name exactly one line`);
      else if (!style || style.dash || style.pair) problems.push(`${r.id}: hatch boundary "${name}" must be a single solid line`);
    }
  }
  return problems;
}

/** What is wrong with the sizes of a bridge's part. */
function partProblems(name: string, p: BridgePart): string[] {
  const problems: string[] = [];
  if ("step" in p && !(p.step > 0.5)) problems.push(`${name}: "step" is over half a metre`);
  if (p.kind === "tower") {
    if (!zoomOrNone(p.openFrom, [14, 15])) problems.push(`${name}: openFrom must be 14 or 15`);
    for (const block of p.blocks) {
      const top = block.top ?? block.size, sideOn = !!block.sideOpenings;
      // An opening goes through the block's depth and lies along its span.
      const depth = sideOn ? 0 : 1, span = sideOn ? 1 : 0, centre = (sideOn ? block.s : block.t) ?? 0;
      if (block.openings && block.sideOpenings) problems.push(`${name}: choose openings or sideOpenings for one block`);
      if (block.chamfer !== undefined && (!(block.chamfer > 0 && block.chamfer * 2 < Math.min(...block.size, ...top)) || block.openings || block.sideOpenings)) {
        problems.push(`${name}: chamfer must be positive, less than half the shortest side and on a solid block`);
      }
      for (const o of block.sideOpenings ?? block.openings ?? []) {
        const fits = o.bevel === undefined || (o.bevel > 0 && 2 * o.bevel < Math.min(block.size[depth], top[depth]) && o.crown + o.bevel < block.to
          && Math.abs(o.t - centre) + o.width / 2 + o.bevel < Math.min(block.size[span], top[span]) / 2);
        if (!fits) problems.push(`${name}: bevel must be positive and fit inside the block`);
      }
    }
  }
  if (p.kind === "girder" && !(p.to > p.from && p.size[0] > 0 && p.size[1] > 0)) problems.push(`${name}: a girder needs a positive length, width and height`);
  if ((p.kind === "cable" || p.kind === "hangers") && p.section !== undefined && p.section !== "square") problems.push(`${name}: section must be square when given`);
  if (p.kind === "cable") for (const key of ["thick13", "thick14", "thick15"] as const) {
    const width = p[key];
    if (width !== undefined && !(Number.isFinite(width) && width > 0)) problems.push(`${name}: ${key} needs a positive thickness`);
  }
  if (p.kind === "hangers") for (const key of ["at14", "at15"] as const) {
    const c = p[key];
    if (c && !(Number.isSafeInteger(c.every) && c.every >= 2 && Number.isFinite(c.thick) && c.thick > 0)) problems.push(`${name}: ${key} needs an integer interval of at least two hangers and a positive thickness`);
    if (c?.offset !== undefined && !(Number.isSafeInteger(c.offset) && c.offset >= 0 && c.offset < c.every)) problems.push(`${name}: ${key} offset must be an integer in [0, every)`);
  }
  if (p.kind === "truss" && !(p.panel > 0.5)) problems.push(`${name}: "panel" is over half a metre`);
  return problems;
}

/** A description out of its JSON: numbers taken out of their notes and counted by how they are known. */
export function readRoads(json: unknown): Read {
  const problems: string[] = [], known: Record<Status, number> = { measured: 0, interpolated: 0, assumed: 0 };
  const plain = (node: unknown, status: Status | null, path: string): unknown => {
    if (typeof node === "number") {
      if (status) known[status]++;
      else problems.push(`${path}: does not say how it is known ("status")`);
      return node;
    }
    if (Array.isArray(node)) return node.map((x, i) => plain(x, status, `${path}[${typeof x === "object" && x && "id" in x ? String(x.id) : i}]`));
    if (typeof node !== "object" || !node) return node;
    const o = node as Record<string, unknown>;
    if (o.status !== undefined) {
      if (!statuses.includes(o.status as Status)) problems.push(`${path}: status "${String(o.status)}" is none of ${statuses.join(", ")}`);
      else status = o.status as Status;
      if (status === "assumed" && !o.why) problems.push(`${path}: what is assumed says "why"`);
      if (o.status === "measured" && !(Array.isArray(o.by) && o.by.length)) problems.push(`${path}: what is measured names its observations ("by")`);
    }
    if ("is" in o) return plain(o.is, status, path);
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, untold.has(k) || k === "error" ? x : plain(x, status, `${path}.${k}`)]));
  };
  const all = json as Record<string, unknown>;
  if (all?.format !== 1) throw new RoadRefusal([`a road description of format 1 is read, and this is of ${String(all?.format)}`]);
  const road = Object.fromEntries(Object.entries(all).map(([k, x]) => [k, told.includes(k) ? plain(x, null, k) : x])) as unknown as RoadDescription;
  const edge = road.edgeTolerance16;
  if (edge !== undefined && !(typeof edge === "number" && edge >= 0.02 && edge <= 0.05)) problems.push("edgeTolerance16 must be between 0.02 and 0.05 metres");

  const observed = new Set(((all.observations as { id: string }[]) ?? []).map((o) => o.id));
  const named = (node: unknown): void => {
    if (typeof node !== "object" || !node) return;
    for (const [k, x] of Object.entries(node)) {
      if (k === "by" && Array.isArray(x)) for (const id of x) if (!observed.has(id)) problems.push(`no observation "${id}"`);
      named(x);
    }
  };
  for (const k of told) named(all[k]);

  const ids = new Set<string>(), replaced = new Set<string>();
  // A bridge's part is an object of its own beside the roads: no two objects of a tile share a name.
  for (const x of [...road.roads, ...(road.areas ?? []), ...(road.structures ?? []), ...(road.bridges ?? []).flatMap((b) => b.parts.map((p) => ({ id: `${b.id}/${p.id}` })))]) {
    if (ids.has(x.id)) problems.push(`two are named "${x.id}"`);
    ids.add(x.id);
  }
  for (const x of [...road.roads, ...(road.areas ?? [])]) if (x.surface && !deckSurfaces.includes(x.surface)) problems.push(`${x.id}: laid with "${x.surface}", and there are ${deckSurfaces.join(", ")}`);
  for (const b of road.bridges ?? []) for (const p of b.parts) {
    const name = `${b.id}/${p.id}`;
    if (!bridgeKinds.includes(p.kind)) problems.push(`${name}: a part of kind "${p.kind}", and there are ${bridgeKinds.join(", ")}`);
    for (const osm of p.replaces ?? []) {
      if (!/^(way|relation|node)\/\d+$/.test(osm)) problems.push(`${name}: replaces "${osm}", and a building is named way/123`);
      if (replaced.has(osm)) problems.push(`${osm} is replaced by two parts`);
      replaced.add(osm);
    }
    problems.push(...partProblems(name, p));
  }
  for (const p of road.structures ?? []) {
    if (!(p.size[0] > 0 && p.size[1] > 0)) problems.push(`${p.id}: a pier needs a positive width and length`);
    if (!zoomOrNone(p.from)) problems.push(`${p.id}: a pier is drawn from zoom 14, 15 or 16`);
    if (p.cap && !(p.cap.height > 0 && p.cap.width >= p.size[0])) problems.push(`${p.id}: a cap has positive height and is at least as wide as the pier`);
  }
  for (const o of road.open ?? []) if (!o.why || o.ring.length < 3) problems.push(`"open": a ring, and "why" it is not settled`);
  for (const [id, s] of Object.entries(road.styles)) {
    if (!(s.from >= 14 && s.from <= 16)) problems.push(`style "${id}": "from" is the zoom it is drawn from, 14 to 16`);
    if ((s.dash === undefined) !== (s.gap === undefined)) problems.push(`style "${id}": a broken line has both "dash" and "gap"`);
    // The tile has whole millimetres and centimetres, and a dash rounded would drift along the road.
    if ([s.width * 1000, (s.pair ?? 0) * 1000, (s.dash ?? 1) * 100, (s.gap ?? 1) * 100].some((x, i) => !Number.isFinite(x) || Math.abs(x - Math.round(x)) > 1e-6 || x < (i === 1 ? 0 : 1))) problems.push(`style "${id}": widths are whole millimetres, dashes and gaps whole centimetres`);
  }
  for (const [id, h] of Object.entries(road.hatchStyles ?? {})) {
    if (!(h.stripe > 0 && h.gap > 0 && Number.isFinite(h.stripe + h.gap) && Number.isFinite(h.turn))) problems.push(`hatch "${id}" needs positive stripe and gap widths and a finite angle`);
  }
  for (const r of road.roads) {
    const lines = new Set((r.lines ?? []).map((l) => l.id));
    problems.push(...bandProblems(r, road));
    for (const l of r.lanes ?? []) for (const side of l.between) if (!lines.has(side)) problems.push(`${r.id}: lane "${l.id}" is beside a line "${side}" that is not there`);
    for (const s of r.sections) if (!(s.right > s.left)) problems.push(`${r.id}: at v ${s.v} the right edge is not right of the left one`);
    problems.push(...paintProblems(r.id, r, road));
  }
  for (const a of road.areas ?? []) {
    const axis = a.paintAxis;
    if (axis !== undefined && !(Array.isArray(axis) && axis.length === 2 && pair(axis[0]) && pair(axis[1]) && Math.hypot(axis[1][0] - axis[0][0], axis[1][1] - axis[0][1]) > 0.01)) problems.push(`${a.id}: paint axis needs two distinct points`);
    if (typeof a.z !== "number" && (a.holes?.length || a.z.length !== a.ring.length)) problems.push(`${a.id}: a height for each corner of its ring, or one for all where it has holes`);
    problems.push(...paintProblems(a.id, a, road));
  }
  if (problems.length) throw new RoadRefusal(problems);
  return { road, known };
}
