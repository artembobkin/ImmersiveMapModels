// A landmark model read and painted, the editor's `readModel`: placed the
// way the engine's baker places one (its origin moved to its coordinate,
// its metres scaled by the Mercator scale there against the projection's
// centre's, standing on the ground), each face its palette colour (a
// generated model names it in the face's material; any other face takes
// its panel's colour nearest to the palette's landmark colours), with its
// signs' pictures. What a landmark's pieces are baked from (`Pieces.ts`).
//
// Not ported: the editor's repainting of a downloaded model by its texture
// atlas and the windows it makes of the atlas (`wallWindows`, the grid
// and bay windows), and the per-model settings of the data folder's
// landmarks/models.json. This project's models are generated from recipes,
// or modelled freely, with their own windows, so the editor takes none of
// those paths for them either.

import type { Gradient } from "../render/Gradient.ts";
import type { Palette } from "../palette/Palette.ts";
import type { Point, TileProjection } from "../osm/TileProjection.ts";
import { materialOf, readModelTriangles, type ModelSign } from "./ModelTriangles.ts";
import type { Room } from "../render/Rooms.ts";
import type { DrawnWall, Storeys } from "../render/DrawnWalls.ts";
import { isWindow } from "../render/WindowLight.ts";
import type { Accent } from "../render/Accents.ts";
import type { Uplight } from "../render/Uplight.ts";
import { family, groups } from "./Panels.ts";

/** Cosine: neighbours turned less than about 25 degrees from each other are one panel. */
const panelAngle = 0.9;
/** Metres: a taller model has bright blue glass. */
const skyscraper = 100;

/** A level count without a height still needs a single reference across
 * all zooms. Measure the finest glazed facade once, ignoring roofs and spires. */
export function measuredStoreys(storeys: Storeys, finest?: Uint8Array): Storeys {
  if (!storeys.levels || storeys.roof || !finest) return storeys;
  const model = readModelTriangles(finest);
  let roof = 0;
  for (let t = 0; t < model.material.length; t++) {
    if (!isWindow(materialOf(model, t).name ?? "")) continue;
    for (let k = 2; k < 9; k += 3) {
      const i = t * 9 + k;
      if (Math.abs(model.normals[i]!) < 0.6) roof = Math.max(roof, model.corners[i]!);
    }
  }
  return roof ? { ...storeys, roof } : storeys;
}

export interface LandmarkModel {
  id: string;
  origin: Point;
  /** Nine numbers a face, its corners in the tile's metres, +Z up. */
  corners: Float64Array;
  /** Three a face, its unit normal (or the raw cross product of a degenerate face). */
  normals: Float64Array;
  /** Nine a face, its corners' normals: the face's own, or its surface's where it is smooth (`Smooth.ts`). */
  cornerNormals: Float64Array;
  /** Each face's palette colour. */
  family: string[];
  /** The glass of a skyscraper, else undefined: lm_glass stays. */
  glass: string | undefined;
  /** Its signs' pictures, their corners in the tile's metres. */
  signs: ModelSign[];
  /** What is behind its glass, in its own metres about its origin. */
  rooms: Room[];
  gradient: Gradient | undefined;
  /** The bands whose windows the map draws, in its own metres about its origin, Z up from its ground. */
  drawn: DrawnWall[];
  accents: Accent[];
  uplights: Uplight[];
}

/** Where a model stands: its id, whether the generator made it (its faces named by their palette colours), its origin in the projection's metres, its latitude and height. */
export interface ModelPlace {
  id: string;
  generated: boolean;
  origin: Point;
  latitude: number;
  altitude: number;
}

/** A model read and painted, placed in `projection`'s metres at `place`'s origin, scaled by the Mercator scale there against its centre's. */
export function readModel(place: ModelPlace, glb: string, bytes: Uint8Array, projection: Pick<TileProjection, "centre">, palette: Palette): LandmarkModel {
  const read = readModelTriangles(bytes, glb);
  const count = read.material.length;
  const scale = Math.cos((projection.centre.latitude * Math.PI) / 180) / Math.cos((place.latitude * Math.PI) / 180);
  const corners = new Float64Array(count * 9);
  for (let i = 0; i < count * 3; i++) {
    corners[i * 3] = read.corners[i * 3]! * scale + place.origin.x;
    corners[i * 3 + 1] = read.corners[i * 3 + 1]! * scale + place.origin.y;
    corners[i * 3 + 2] = read.corners[i * 3 + 2]! * scale + place.altitude;
  }
  const normals = new Float64Array(count * 3);
  for (let t = 0; t < count; t++) {
    const c = (k: number) => corners[t * 9 + k]!;
    const [ux, uy, uz] = [c(3) - c(0), c(4) - c(1), c(5) - c(2)];
    const [vx, vy, vz] = [c(6) - c(0), c(7) - c(1), c(8) - c(2)];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const l = Math.hypot(n[0]!, n[1]!, n[2]!);
    for (let k = 0; k < 3; k++) normals[t * 3 + k] = l > 1e-12 ? n[k]! / l : n[k]!;
  }
  const named = (t: number) => {
    const name = materialOf(read, t).name;
    return name !== undefined && (palette.names.has(name) || palette.names.has(name + ".lit")) ? name : undefined;
  };
  const fam: (string | undefined)[] = Array.from({ length: count }, (_, t) => (place.generated ? named(t) : undefined));
  if (fam.some((f) => f === undefined)) {
    // Votes per panel by area, in the order the colours came, so a tie goes to the first.
    const group = groups(corners, normals, panelAngle);
    const votes = new Map<number, [string, number][]>();
    for (let t = 0; t < count; t++) {
      const f = family(palette, materialOf(read, t).base);
      const c = (k: number) => corners[t * 9 + k]!;
      const cx = (c(4) - c(1)) * (c(8) - c(2)) - (c(5) - c(2)) * (c(7) - c(1));
      const cy = (c(5) - c(2)) * (c(6) - c(0)) - (c(3) - c(0)) * (c(8) - c(2));
      const cz = (c(3) - c(0)) * (c(7) - c(1)) - (c(4) - c(1)) * (c(6) - c(0));
      const area = Math.hypot(cx, cy, cz) / 2;
      const list = votes.get(group[t]!) ?? [];
      const k = list.findIndex((v) => v[0] === f);
      if (k >= 0) list[k]![1] += area;
      else list.push([f, area]);
      votes.set(group[t]!, list);
    }
    const chosen = new Map<number, string>();
    for (const [g, list] of votes) {
      let best = list[0]!;
      for (const v of list.slice(1)) if (v[1] > best[1]) best = v;
      chosen.set(g, best[0]);
    }
    for (let t = 0; t < count; t++) fam[t] ??= chosen.get(group[t]!)!;
  }
  let height = 0;
  for (let i = 0; i < count * 3; i++) height = Math.max(height, corners[i * 3 + 2]!);
  // The signs placed as the faces are.
  const signs = read.signs.map((s) => ({
    ...s,
    corners: s.corners.map((v, i) => (i % 3 === 0 ? v * scale + place.origin.x : i % 3 === 1 ? v * scale + place.origin.y : v * scale + place.altitude)),
  }));
  const glass = count > 0 && height - place.altitude > skyscraper && !fam.includes("lm_sky_glass") ? "lm_sky_glass" : undefined;
  return {
    id: place.id, origin: place.origin, corners, normals, cornerNormals: read.normals, family: fam as string[],
    // A modeller using both glasses chose contrasting facets. Only upgrade a single plain glass.
    glass, signs, rooms: read.rooms, gradient: read.gradient, accents: read.accents, uplights: read.uplights,
    drawn: glass ? read.drawn.map((w) => w.glass === "lm_glass" ? { ...w, glass } : w) : read.drawn,
  };
}
