// The description of a connected piece of road: what a person or an agent
// writes and corrects, and all the builder reads. Every measured number says
// how it is known. `docs/roads.md` is the format.

import { type Bridge, bridgeKinds } from "./Bridge.ts";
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
  body?: { thickness: number; /** Its upper edges are rounded off, as on a large bridge seen from near. */ rounded?: boolean; rails?: ("left" | "right")[]; rail?: { height: number } };
}

/** A surface with no line of its own, as where streets cross. On it u and v are x and y. */
export interface Area { id: string; level: number; surface?: DeckSurface; ring: XY[]; holes?: XY[][]; /** The height of each corner, or one of all of it: a flat one is drawn with fewer corners at the coarser zooms. */ z: number[] | number; marks?: Mark[]; hatches?: Hatch[] }
export interface Pier { id: string; kind: "pier"; under: string; v: number; u?: number; size: XY; foot?: number }

/** One end carried on by the ends of others, left to right as v grows, or by an area. */
export interface Joint { id: string; one: RoadEnd; many?: RoadEnd[]; area?: string; lines?: { from: LineOf; to: LineOf }[] }

export interface RoadDescription {
  format: 1;
  id: string;
  origin: XY;
  ground: { z: number };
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
  const marks = (where: string, of: { marks?: Mark[]; hatches?: Hatch[] }) => {
    for (const m of of.marks ?? []) {
      if (!markKinds.includes(m.kind)) problems.push(`${where}: a mark of kind "${m.kind}", and there are ${markKinds.join(", ")}`);
      if (m.kind === "text" && m.text !== "BUS ONLY") problems.push(`${where}: a mark of text says "${m.text ?? ""}", and the map can draw BUS ONLY alone`);
    }
    for (const h of of.hatches ?? []) {
      if (!road.hatchStyles?.[h.style]) problems.push(`${where}: no hatch style "${h.style}"`);
      if (h.ring.length < 3 || h.ring.length > most.hatchPoints) problems.push(`${where}: a hatch's ring of ${h.ring.length} points, and it has 3 to ${most.hatchPoints}`);
    }
  };
  for (const x of [...road.roads, ...(road.areas ?? [])]) if (x.surface && !deckSurfaces.includes(x.surface)) problems.push(`${x.id}: laid with "${x.surface}", and there are ${deckSurfaces.join(", ")}`);
  for (const b of road.bridges ?? []) {
    for (const p of b.parts) {
      if (!bridgeKinds.includes(p.kind)) problems.push(`${b.id}/${p.id}: a part of kind "${p.kind}", and there are ${bridgeKinds.join(", ")}`);
      for (const osm of p.replaces ?? []) {
        if (!/^(way|relation|node)\/\d+$/.test(osm)) problems.push(`${b.id}/${p.id}: replaces "${osm}", and a building is named way/123`);
        if (replaced.has(osm)) problems.push(`${osm} is replaced by two parts`);
        replaced.add(osm);
      }
      if ("step" in p && !(p.step > 0.5)) problems.push(`${b.id}/${p.id}: "step" is over half a metre`);
      if (p.kind === "truss" && !(p.panel > 0.5)) problems.push(`${b.id}/${p.id}: "panel" is over half a metre`);
    }
  }
  for (const o of road.open ?? []) if (!o.why || o.ring.length < 3) problems.push(`"open": a ring, and "why" it is not settled`);
  for (const [id, s] of Object.entries(road.styles)) {
    if (!(s.from >= 14 && s.from <= 16)) problems.push(`style "${id}": "from" is the zoom it is drawn from, 14 to 16`);
    if ((s.dash === undefined) !== (s.gap === undefined)) problems.push(`style "${id}": a broken line has both "dash" and "gap"`);
    // The tile has whole millimetres and centimetres, and a dash rounded would drift along the road.
    if ([s.width * 1000, (s.pair ?? 0) * 1000, (s.dash ?? 1) * 100, (s.gap ?? 1) * 100].some((x, i) => Math.abs(x - Math.round(x)) > 1e-6 || (i !== 1 && x < 1))) problems.push(`style "${id}": widths are whole millimetres, dashes and gaps whole centimetres`);
  }
  for (const r of road.roads) {
    const lines = new Set((r.lines ?? []).map((l) => l.id));
    for (const l of r.lines ?? []) if (!road.styles[l.style]) problems.push(`${r.id}: no line style "${l.style}"`);
    for (const l of r.lanes ?? []) for (const side of l.between) if (!lines.has(side)) problems.push(`${r.id}: lane "${l.id}" is beside a line "${side}" that is not there`);
    for (const s of r.sections) if (!(s.right > s.left)) problems.push(`${r.id}: at v ${s.v} the right edge is not right of the left one`);
    marks(r.id, r);
  }
  for (const a of road.areas ?? []) {
    if (typeof a.z !== "number" && (a.holes?.length || a.z.length !== a.ring.length)) problems.push(`${a.id}: a height for each corner of its ring, or one for all where it has holes`);
    marks(a.id, a);
  }
  if (problems.length) throw new RoadRefusal(problems);
  return { road, known };
}
