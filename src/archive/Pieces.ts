// A landmark's pieces: each level of its model baked, when the model is accepted,
// into a model tile of the engine's format holding it alone, of the archive tile its middle lies in at
// that level's zoom (high 16, medium 15, low 14, z13 13). The server puts the archive's tiles together
// from them (`PieceTile.ts`) without building anything again.
//
// A level is read as the tile build read a model: each face its palette colour, the corners on a
// millimetre grid, the triangles too small to draw left out. A piece replaces the landmark's own
// buildings and nothing else.

import { Palette, rgb } from "../palette/Palette.ts";
import { bakeFaces, loadArchiveWasm } from "./ArchiveWasm.ts";
import { litWindows, type Faces } from "./LitWindows.ts";
import { landmarkStoreys, sheetBars, wallCells, type DrawnWall, type Storeys } from "../render/DrawnWalls.ts";
import type { Room } from "../render/Rooms.ts";
import { isWindow } from "../render/WindowLight.ts";
import { lightCodes } from "../render/WindowLights.ts";
import { uplightByte, uplightFor, type Uplight } from "../render/Uplight.ts";
import { shadeAt, type Gradient } from "../render/Gradient.ts";
import { windowProfileOf, windowProfiles, type WindowProfile } from "../render/WindowProfile.ts";
import { measuredStoreys, readModel } from "./LandmarkModels.ts";
import { readJSON, type Files } from "../project/Files.ts";
import { modelFile, type ModelZoom } from "./ModelZooms.ts";
import { pieceLevels, pieceZooms, type PieceLevel } from "./PieceTile.ts";

/** The zoom of the map tiles whose buildings a model replaces: the basemap's deepest, where a building is one feature. */
const replacedZoom = 15;

/** The landmark a piece is of: its id in the archive, its middle and height, how its model was made, the buildings it stands for. */
export interface PieceSource {
  id: string;
  latitude: number;
  longitude: number;
  altitude: number;
  /** Made by the generator: its faces are named by their palette colours. */
  generated: boolean;
  /** Its own OSM buildings and parts, "way/123". */
  replaces: readonly string[];
  /** An object that is no building: it is shown from zoom 14 on, and its coarsest mesh is for its shadow alone, never a piece. */
  object?: boolean;
}

/** The tile of `zoom` a place lies in, as the baker reckons it. */
export function tileOf(latitude: number, longitude: number, zoom: number): { x: number; y: number } {
  const side = 2 ** zoom;
  const r = (latitude * Math.PI) / 180;
  return { x: Math.floor(((longitude + 180) / 360) * side), y: Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * side) };
}

const roundHalfAway = (v: number) => Math.sign(v) * Math.round(Math.abs(v));

export interface PieceOptions extends Storeys {
  /** Its windows light up as the evening comes, the windows as this kind of building's do (`LitWindows.ts`); without it nothing of it ever does. */
  windows?: WindowProfile;
  /** The coarse mesh that casts the shadow of an object, which has no building's box to cast it: a model's file, of which the corners alone are taken. A building's model has none. */
  shadow?: Uint8Array;
}

/** The model's faces, each its palette colour, on the millimetre grid, the ones too small to draw left out. */
function faces(corners: Float64Array, normals: Float64Array, family: readonly string[], glass: string | undefined, palette: Palette): { pos: number[]; nor: number[]; names: string[] } {
  const pos: number[] = [], nor: number[] = [], names: string[] = [];
  for (let t = 0; t < family.length; t++) {
    const fam = family[t]!;
    const name = fam === "lm_glass" ? (glass ?? fam) : fam;
    if (!palette.names.has(name) && !palette.names.has(name + ".lit")) throw new Error(`no colour ${name} in the palette`);
    const c = Array.from(corners.subarray(t * 9, t * 9 + 9), (v) => roundHalfAway(v * 1000) / 1000);
    const [ux, uy, uz] = [c[3]! - c[0]!, c[4]! - c[1]!, c[5]! - c[2]!];
    const [vx, vy, vz] = [c[6]! - c[0]!, c[7]! - c[1]!, c[8]! - c[2]!];
    if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2 < 1e-5) continue;
    pos.push(...c);
    nor.push(...normals.subarray(t * 9, t * 9 + 9));
    names.push(name);
  }
  return { pos, nor, names };
}

/** The faces as the baker takes them: numbers a corner, each colour in the table once. */
export interface BakerFaces {
  positions: Float32Array;
  normals: Float32Array;
  /** Each corner's place in `table`, what the colour is multiplied by (255 for 1, which every corner of a model with no `b.gradient` has), and the light it burns by, 255 for none. */
  colours: Uint8Array;
  shades: Uint8Array;
  lights: Uint8Array;
  /** The windows the map draws on a wall (`DrawnWalls.ts`): where each corner stands counted in windows, two numbers along and up in 256ths of a window's cell, the window's byte, 0 for a face with none, and the glass, red, green and blue. */
  walls: Uint16Array;
  windows: Uint8Array;
  glass: Uint8Array;
  /** Red, green and blue of each colour. */
  table: Uint8Array;
}

/** The faces whose windows the map draws, a band's or a wall of glass's: the wall's colour a triangle (for a wall of glass the colour itself, its bars'), with where its corners stand, six numbers a triangle, its window and its glass's name. */
interface DrawnFaces extends Faces {
  bars: ([number, number, number] | null)[];
  codes: number[];
  cells: number[];
  windows: number[];
  glasses: string[];
}

/** The faces parted into those of a band whose windows are drawn and the rest. A drawn face takes the wall's colour and the light of the building's windows, which the map gives to a share of them. */
function drawnFaces(mesh: Faces, drawn: readonly DrawnWall[], source: PieceSource, options: PieceOptions, rooms: readonly Room[], palette: Palette): { rest: Faces; walls: DrawnFaces } {
  const { windows: profile } = options;
  const walls: DrawnFaces = { pos: [], nor: [], names: [], bars: [], codes: [], cells: [], windows: [], glasses: [] };
  const glass = mesh.names.flatMap((name, t) => (isWindow(name) ? [t] : []));
  if (glass.length === 0) return { rest: mesh, walls };
  const rest: Faces = { pos: [], nor: [], names: [] };
  const code = profile === undefined || profile === "off" ? unlit : lightCodes[profile === "retail" ? "shop" : profile];
  // The bands and the rooms say their places above the model's own ground.
  const lowered = mesh.pos.map((v, i) => (i % 3 === 2 ? v - source.altitude : v));
  const layout = wallCells(lowered, glass, mesh.names, source.id, drawn, rooms, options);
  mesh.names.forEach((name, t) => {
    const face = layout.get(t), to = face ? walls : rest;
    for (let i = t * 9; i < t * 9 + 9; i++) {
      to.pos.push(mesh.pos[i]!);
      to.nor.push(mesh.nor[i]!);
    }
    to.names.push(face?.wall ?? name);
    if (!face) return;
    walls.bars.push(face.wall ? null : rgb(palette.hexAny(name) ?? "#FF00FF").map((v) => Math.round(v * sheetBars)) as [number, number, number]);
    walls.codes.push(code === unlit ? unlit : face.light ?? code);
    walls.cells.push(...face.cells);
    walls.windows.push(face.window);
    walls.glasses.push(name);
  });
  return { rest, walls };
}

/** What says a corner has no light of its own. */
const unlit = 255;

function bakerFaces(parts: readonly (Faces & { codes?: readonly number[] } & Partial<Pick<DrawnFaces, "bars" | "cells" | "windows" | "glasses">>)[], palette: Palette, gradient?: Gradient, ground = 0, uplights: readonly Uplight[] = []): BakerFaces {
  const wash = uplights.length ? uplightFor(uplights) : undefined;
  const count = parts.reduce((n, m) => n + m.names.length, 0) * 3;
  const out: BakerFaces = { positions: new Float32Array(count * 3), normals: new Float32Array(count * 3), colours: new Uint8Array(count), shades: new Uint8Array(count).fill(255), lights: new Uint8Array(count).fill(unlit), walls: new Uint16Array(count * 2), windows: new Uint8Array(count), glass: new Uint8Array(count * 3), table: new Uint8Array() };
  const table: number[] = [], places = new Map<string, number>(), named = new Map<string, number>();
  const placeOf = (name: string, said?: readonly number[] | null): number => {
    const known = said ? undefined : named.get(name);
    if (known !== undefined) return known;
    const colour = said ?? rgb(palette.hexAny(name) ?? "#FF00FF"), key = colour.join();
    const place = places.get(key) ?? places.size;
    if (place > 255) throw new Error("more than 256 colours in a model");
    if (!places.has(key)) {
      places.set(key, place);
      table.push(...colour);
    }
    if (!said) named.set(name, place);
    return place;
  };
  let corner = 0;
  for (const m of parts) {
    out.positions.set(m.pos, corner * 3);
    out.normals.set(m.nor, corner * 3);
    m.names.forEach((name, t) => {
      const place = placeOf(name, m.bars?.[t]);
      // Room, accent and drawn-wall lighting take precedence on their faces.
      const light = m.codes ? null : wash?.(name, m.pos, t * 9, ground);
      for (let i = 0; i < 3; i++, corner++) {
        out.colours[corner] = place;
        if (gradient) out.shades[corner] = Math.round(shadeAt(gradient, m.pos[t * 9 + i * 3 + 2]! - ground) * 255);
        if (m.codes) out.lights[corner] = m.codes[t]!;
        if (m.cells && m.windows && m.glasses) {
          out.walls.set([m.cells[t * 6 + i * 2]!, m.cells[t * 6 + i * 2 + 1]!], corner * 2);
          out.windows[corner] = m.windows[t]!;
          out.glass.set(rgb(palette.hexAny(m.glasses[t]!) ?? "#FF00FF"), corner * 3);
        } else if (light) {
          out.windows[corner] = uplightByte;
          out.walls[corner * 2 + 1] = light.rows[i]!;
          out.glass.set(light.tint, corner * 3);
        }
      }
    });
  }
  return { ...out, table: Uint8Array.from(table) };
}

/** A level of the landmark's model as the faces the baker takes, in its own metres about its middle; null when it has no face to draw. The pictures of an older model's signs are left out. */
export function pieceFaces(source: PieceSource, glb: Uint8Array, palette: Palette, name = "model.glb", options: PieceOptions & { zoom?: ModelZoom } = {}): BakerFaces | null {
  // Read as at a tile whose middle is the model's own: its metres unscaled, about its origin, standing at its height.
  const own = { centre: { latitude: source.latitude, longitude: source.longitude } };
  const place = { id: source.id, generated: source.generated, origin: { x: 0, y: 0 }, latitude: source.latitude, altitude: source.altitude };
  const model = readModel(place, name, glb, own, palette);
  const mesh = faces(model.corners, model.cornerNormals, model.family, model.glass, palette);
  if (mesh.names.length === 0) return null;
  // The bands whose windows the map draws are taken out first: they are walls, and no pane of light is laid on them.
  const { rest, walls } = drawnFaces(mesh, model.drawn, source, options, model.rooms, palette);
  if (options.windows === undefined) return bakerFaces([rest, walls], palette, model.gradient, source.altitude);
  const { unlit, lit } = litWindows(rest, source.id, options.windows, options.zoom ?? 16, source.altitude, model.rooms, model.accents);
  return bakerFaces([unlit, lit, walls], palette, model.gradient, source.altitude, options.windows === "off" ? [] : model.uplights);
}

/**
 * A level of the landmark's model baked into its piece: a model tile of the archive tile its middle lies in at that
 * level, holding it alone. Null when the level has no face to draw.
 */
export async function bakePiece(source: PieceSource, level: PieceLevel, glb: Uint8Array, palette: Palette, name = "model.glb", options: PieceOptions = {}): Promise<Uint8Array | null> {
  await loadArchiveWasm();
  const zoom = pieceZooms[level];
  const m = pieceFaces(source, glb, palette, name, { ...options, zoom });
  if (!m) return null;
  const tile = tileOf(source.latitude, source.longitude, zoom);
  const shadow = options.shadow ? (pieceFaces(source, options.shadow, palette, "shadow.glb", { zoom })?.positions ?? new Float32Array()) : new Float32Array();
  try {
    return bakeFaces(zoom, tile.x, tile.y, source.id, source.latitude, source.longitude, replacedZoom, [...new Set(source.replaces)], m.positions, m.normals, m.colours, m.shades, m.lights, m.walls, m.windows, m.glass, m.table, shadow);
  } catch (e) {
    // The format's own bounds, 65,535 vertices among them, which a heavy model of many separate faces can pass within its triangles.
    throw new Error(`The model for zoom ${zoom} does not fit a map tile (${e instanceof Error ? e.message : String(e)}). Its many small separate faces cost the most: make windows and ornaments fewer and larger there, or begin their parts at a closer zoom.`);
  }
}

/** The files of a landmark's pieces in its folder, by level. */
export const pieceFiles: Readonly<Record<PieceLevel, string>> = { high: "pieces/high.tile", medium: "pieces/medium.tile", low: "pieces/low.tile", z13: "pieces/z13.tile" };

/** How the person said a landmark's windows light up, `{"windows": "office"}`; without it, as its building's use says. */
export const lightingFile = "lighting.json";

/** The person's choice for a landmark's windows, null when there is none. */
export async function chosenLighting(files: Files, folder: string): Promise<WindowProfile | null> {
  const chosen = (await readJSON<{ windows?: unknown }>(files, `${folder}${lightingFile}`))?.windows;
  return windowProfiles.find((p) => p === chosen) ?? null;
}

/** A level's mesh in a landmark's folder: the finest its model, the middle its own else the finest, the farther ones their own alone. */
const levelMeshes: Readonly<Record<PieceLevel, readonly string[]>> = { high: ["model.glb"], medium: ["levels/medium.glb", "model.glb"], low: ["levels/low.glb"], z13: ["levels/z13.glb"] };

interface LandmarkFile {
  name?: unknown;
  centre?: unknown;
  altitude_m?: unknown;
  object?: unknown;
  buildings?: { osm?: unknown; part?: boolean; tags?: Record<string, string>; height_m?: number; min_height_m?: number }[];
}

export interface PieceInputs extends Storeys {
  source: PieceSource;
  windows: WindowProfile;
  meshes: { level: PieceLevel; name: string; glb: Uint8Array }[];
}

export type Pieces = Partial<Record<PieceLevel, Uint8Array>>;
export interface PieceProgress { zoom: ModelZoom; index: number; total: number; fraction: number }

/** The same room seed in the agent's previews and in the archive. A folder
 * name is unique within its tile of zoom 15. */
export function pieceId(folder: string): string {
  const place = /tiles\/15\/(\d+)\/(\d+)\/landmarks\/([^/]+)\/$/.exec(folder);
  if (!place) throw new Error(`${folder} is not a landmark's folder`);
  return `${place[1]}-${place[2]}-${place[3]}`;
}

/** For a new model use all four in-memory meshes, so a failed check cannot overwrite
 * any accepted level. When relighting, read the stored meshes with the legacy fallback. */
export async function pieceInputs(files: Files, folder: string, choice: WindowProfile | null, pending?: ReadonlyMap<ModelZoom, Uint8Array>): Promise<PieceInputs> {
  const id = pieceId(folder);
  const json = await readJSON<LandmarkFile>(files, `${folder}landmark.json`);
  const centre = json?.centre;
  if (!Array.isArray(centre) || centre.length !== 2 || !centre.every((c) => typeof c === "number")) throw new Error(`${folder}landmark.json has no centre`);
  const inside = pending ? [] : (await files.list(folder)).map((e) => e.path.slice(folder.length));
  const source: PieceSource = {
    id,
    longitude: centre[0] as number, latitude: centre[1] as number,
    altitude: typeof json?.altitude_m === "number" ? json.altitude_m : 0,
    generated: !!pending || inside.includes("recipe.json") || inside.includes("generated.json"),
    object: !!json?.object,
    // An object stands beside the map's buildings and for none of them.
    replaces: json?.object ? [] : (json?.buildings ?? []).map((b) => b.osm).filter((o): o is string => typeof o === "string"),
  };
  // How its windows light up: as the person chose in the task's viewer, else as its building's use says.
  const buildings = (json?.buildings ?? []).map((b) => ({ part: b.part === true, tags: b.tags ?? {} }));
  const windows = choice ?? windowProfileOf(typeof json?.name === "string" ? json.name : "", buildings);
  const meshes: PieceInputs["meshes"] = [];
  for (const level of pieceLevels) {
    const name = pending ? modelFile(pieceZooms[level]) : levelMeshes[level].find((m) => inside.includes(m));
    if (!name) continue;
    const glb = pending ? pending.get(pieceZooms[level]) : meshes.find((m) => m.name === name)?.glb ?? await files.read(folder + name);
    if (glb) meshes.push({ level, name, glb });
  }
  // pieceLevels runs from the finest available model to the coarsest.
  const storeys = measuredStoreys(landmarkStoreys(json?.buildings ?? []), meshes[0]?.glb);
  return { source, windows, ...storeys, meshes };
}

/** Bake without touching project files. The viewer can discard a superseded choice before writing any level. */
export async function bakePieces({ source, meshes, ...options }: PieceInputs, palette: Palette, report?: (step: PieceProgress) => void): Promise<Pieces> {
  const pieces: Pieces = {}, shadow = source.object ? meshes.find((m) => m.level === "z13")?.glb : undefined;
  if (source.object && !shadow) throw new Error("The object has no zoom 13 model to cast its shadow.");
  for (const [index, { level, name, glb }] of meshes.entries()) {
    // It is in the others, as their shadow.
    if (source.object && level === "z13") continue;
    const step = (fraction: number) => report?.({ zoom: pieceZooms[level], index, total: meshes.length, fraction });
    step(0);
    const piece = await bakePiece(source, level, glb, palette, name, shadow ? { ...options, shadow } : options);
    if (piece) pieces[level] = piece;
    step(1);
  }
  return pieces;
}

/** Replace the landmark's pieces, removing levels with no mesh or nothing to draw. */
export async function storePieces(files: Files, folder: string, pieces: Pieces): Promise<PieceLevel[]> {
  const written: PieceLevel[] = [];
  for (const level of pieceLevels) {
    const piece = pieces[level];
    if (piece) {
      await files.write(`${folder}${pieceFiles[level]}`, piece, "application/octet-stream");
      written.push(level);
    } else {
      await files.remove(`${folder}${pieceFiles[level]}`);
    }
  }
  return written;
}
