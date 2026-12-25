// The windows a far level draws and does not model. A far level lays a band over a row of windows, one
// flat sheet on the wall. The band is no longer a strip of glass: the map draws each window of the row
// inside it, the wall's colour between them, from where each of its corners stands counted in windows.
// What the kit knows of a band is said here, kept in the model's own file beside the rooms (the
// scene's `extras`), and given to each corner when the model is baked into its piece
// (`archive/Pieces.ts`). The engine's side of it is `compact.rs` of the model tile and
// `model-tile.wgsl`.
//
// A wall of glass is drawn too, at every zoom. A sheet of glass two storeys high and more is no
// window: it is told at the bake by its size alone, and the map draws it as storeys and bays of glass
// (`glassSheets`).

import type { Building } from "../generator/LandmarkSource.ts";
import { groups } from "../archive/Panels.ts";
import { numberOf, roomFinder, type Room } from "./Rooms.ts";
import { lightCodes, roomHash } from "./WindowLights.ts";
import { roundHalfAway } from "../generator/model/Windows.ts";

/** A band whose windows are drawn. */
export interface DrawnWall {
  /** The band's sheet: the corner its count begins at, in the model's own metres (X east, Y north, Z up), the turn of its run from east in radians, how long and how high it is. */
  box: [number, number, number, number, number, number];
  /** Where the corner stands counted in windows, along and up, and how many metres a window's cell is along and up. */
  grid: [number, number, number, number];
  /** The window's byte, as the model tile has it (`windowByte`). */
  window: number;
  /** When only the floor count is known, resolve vertical spacing from the
   * finest model at bake time. Keep the actual bar width for that calculation. */
  autoMullion?: number;
  /** The wall's colour between the windows, and the glass: both names of the palette. */
  wall: string;
  glass: string;
}

/**
 * A window's byte: in its low four bits how wide it is in sixteenths of its
 * cell, in the next three how tall, `(2 + n) / 10` of the cell, in the top
 * bit whether its head is an arch. Never 0, which is a face with no windows
 * (the core's `CompactTile::window`).
 */
export function windowByte(width: number, height: number, arched: boolean): number {
  const wide = Math.min(15, Math.max(1, roundHalfAway(width * 16)));
  const tall = Math.min(7, Math.max(0, roundHalfAway(height * 10 - 2)));
  return wide | (tall << 4) | (arched ? 128 : 0);
}

/** The share of its cell a window's byte says, along and up. */
export const windowShare = (byte: number): [number, number] => [(byte & 15) / 16, (2 + ((byte >> 4) & 7)) / 10];

/** The steps of a cell a corner's place is counted in, and the most there are. */
export const wallSteps = 256, mostSteps = 65535;

/** The windows of a band as they stand on the wall: from t0 to t1 along it, z0 to z1 up. */
export interface WindowAt { t0: number; t1: number; z0: number; z1: number; arched?: boolean }

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1]!;
/** How many separate places the numbers stand at, two closer than `gap` being one. */
const places = (values: number[], gap: number): number => [...values].sort((a, b) => a - b).reduce((n, v, i, all) => n + (i === 0 || v - all[i - 1]! > gap ? 1 : 0), 0);

/**
 * The grid of a band from `t0` to `t1` along the wall and `z0` to `z1` up it, holding `windows`: as many columns
 * and rows as the windows stand in, each of the size most of them are, the first and the last touching the band's
 * edges. `seed` moves the count's start, so two walls light different windows at night.
 */
export function bandGrid(t0: number, t1: number, z0: number, z1: number, windows: readonly WindowAt[], seed: number): { grid: DrawnWall["grid"]; window: number } {
  const width = Math.min(t1 - t0, median(windows.map((w) => w.t1 - w.t0))), height = Math.min(z1 - z0, median(windows.map((w) => w.z1 - w.z0)));
  const columns = places(windows.map((w) => (w.t0 + w.t1) / 2), 0.25), rows = places(windows.map((w) => (w.z0 + w.z1) / 2), 0.25);
  // A cell is the step from one window to the next, however narrow the wall between them: a wider one would lose
  // a storey of a tall wall. A band of one column or row is a little more than its window.
  const along = columns > 1 ? Math.max((t1 - t0 - width) / (columns - 1), width) : width / (15 / 16);
  const up = rows > 1 ? Math.max((z1 - z0 - height) / (rows - 1), height) : height / 0.9;
  const window = windowByte(width / along, height / up, windows.filter((w) => w.arched).length * 2 > windows.length);
  // The first window's middle is the middle of the first cell.
  const start = (size: number, step: number): number => 0.5 - size / 2 / step;
  const [first, floor] = [1 + (Math.abs(Math.trunc(seed)) % 61), 1 + (Math.abs(Math.trunc(seed / 61)) % 61)];
  return { grid: [first + start(width, along), floor + start(height, up), along, up], window };
}

/** The drawn walls a model's file says, none for a file without them. What is not one is left out. */
export function drawnOf(gltf: unknown): DrawnWall[] {
  const given = (gltf as { scenes?: { extras?: { drawn?: unknown } }[] } | null)?.scenes?.[0]?.extras?.drawn;
  if (!Array.isArray(given)) return [];
  const numbers = (v: unknown, count: number): v is number[] => Array.isArray(v) && v.length === count && v.every(Number.isFinite);
  return given.flatMap((d: Partial<DrawnWall> | null): DrawnWall[] =>
    d && numbers(d.box, 6) && numbers(d.grid, 4) && d.grid[2]! > 0 && d.grid[3]! > 0 && Number.isInteger(d.window) && d.window! > 0 && d.window! < 256 && typeof d.wall === "string" && typeof d.glass === "string"
      ? [{ box: d.box as DrawnWall["box"], grid: d.grid as DrawnWall["grid"], window: d.window!, wall: d.wall, glass: d.glass,
        ...(typeof d.autoMullion === "number" && Number.isFinite(d.autoMullion) && d.autoMullion > 0 ? { autoMullion: d.autoMullion } : {}) }]
      : []);
}

/** How far off a band's sheet a corner may lie and still be of it, in metres: the union's snapping and the file's millimetres. */
const near = 0.06;

/**
 * Finds the band a triangle of glass is of. Given the triangle's nine numbers (its corners in the model's own
 * metres, Z up from its ground) and its colour, answers the band and where each corner stands counted in windows,
 * in steps of `wallSteps`: six numbers. Null for a triangle of no band.
 */
export function drawnFinder(walls: readonly DrawnWall[]): (corners: ArrayLike<number>, at: number, colour: string) => { wall: DrawnWall; cells: number[] } | null {
  const turned = walls.map((wall) => ({ wall, c: Math.cos(wall.box[3]), s: Math.sin(wall.box[3]) }));
  return (corners, at, colour) => {
    for (const { wall, c, s } of turned) {
      if (wall.glass !== colour) continue;
      const [x, y, z, , length, height] = wall.box, [bay, storey, along, up] = wall.grid;
      const cells: number[] = [];
      for (let i = 0; i < 3; i++) {
        const dx = corners[at + i * 3]! - x, dy = corners[at + i * 3 + 1]! - y, dz = corners[at + i * 3 + 2]! - z;
        const run = dx * c + dy * s, off = dy * c - dx * s;
        if (Math.abs(off) > near || run < -near || run > length + near || dz < -near || dz > height + near) break;
        cells.push(Math.min(mostSteps, Math.max(0, Math.round((bay + run / along) * wallSteps))), Math.min(mostSteps, Math.max(0, Math.round((storey + dz / up) * wallSteps))));
      }
      if (cells.length === 6) return { wall, cells };
    }
    return null;
  };
}

/** A sheet of glass as wide and as high as this, in metres, and more is a wall of glass and no window: two storeys and more behind it. */
export const sheetFrom = { wide: 6, high: 7 };
/** Glass that turns by less than this from one triangle to the next is of one sheet, and no triangle of a sheet is turned from the whole by more than `sheetBend`: cosines, of 10 and of 14 degrees. */
const sheetTurn = 0.985, sheetBend = 0.97;
/** A curtain wall's bay in metres. The map filters the same grid at every distance. */
export const sheetBay = 2;
/** A storey's height where the building's number of storeys is not known, and the least and the most a known one is taken as, in metres. */
export const sheetStorey = { usual: 4, least: 2.7, most: 6 };

/**
 * How high a storey of a model's walls of glass is: the height its glass rises to, shared among the
 * storeys its building is said to have.
 */
export function storeyOf(glassTop: number, levels: number | undefined): number {
  return levels && levels >= 1 && glassTop > 0 ? Math.min(sheetStorey.most, Math.max(sheetStorey.least, glassTop / levels)) : sheetStorey.usual;
}
/** The glass of a bay of a wall of glass: nearly all of its cell, the rest the bars between. */
export const sheetWindow = windowByte(15 / 16, 0.9, false);
/** What the bars between the glass are: the glass's own colour, as much darker. */
export const sheetBars = 0.7;

/** The roof and storey count of the same building or part, shared by all four meshes. */
export interface Storeys {
  levels?: number;
  roof?: number;
}

/** Read the same dimensions from landmark.json in the viewer and the tile baker. */
export function landmarkStoreys(buildings: readonly { part?: boolean; tags?: Record<string, string>; height_m?: number; min_height_m?: number }[]): Storeys {
  return storeysOf(buildings.map((b) => ({
    part: b.part === true, tags: b.tags ?? {}, height: b.height_m, base: b.min_height_m ?? (Number(b.tags?.["min_height"]) || 0),
  })));
}

/** OSM counts skipped levels too. A platform at levels 140 to 141 only
 * spans one storey. Prefer a whole building, then the largest occupied span. */
export function storeysOf(buildings: readonly Pick<Building, "part" | "height" | "base" | "tags">[]): Storeys {
  const candidates = buildings.flatMap(({ part, tags, height, base }) => {
    const levels = Number(tags["building:levels"]);
    if (!Number.isFinite(levels) || levels < 1) return [];
    const roof = height ?? Number(tags["height"]);
    const skipped = Number(tags["building:min_level"] ?? (base > 0 && roof > 0 ? levels * base / roof : 0));
    const span = levels - (Number.isFinite(skipped) && skipped > 0 ? skipped : 0);
    if (span <= 0) return [];
    return [{ part: part === true, span, levels, roof }];
  });
  const best = candidates.sort((a, b) => Number(a.part) - Number(b.part) || b.span - a.span || b.levels - a.levels)[0];
  if (!best) return {};
  return { levels: best.levels, ...(Number.isFinite(best.roof) && best.roof > 0 ? { roof: best.roof } : {}) };
}

/** Leave one cell for rounding an offset up into the unsigned 8.8 range. */
export const maxCells = Math.floor(mostSteps / wallSteps) - 1;

/** An integral offset changes the light pattern without moving any frame.
 * Use the facing, never triangle order or the zoom-dependent edge of a sheet. */
export function bayGrid(left: number, right: number, dx: number, dy: number, seed: number, bay: number): [number, number] {
  const step = Math.max(bay, (right - left) / maxCells);
  const offset = 96 + roomHash(Math.round(dx * 4), Math.round(dy * 4), seed) % 64;
  const first = Math.max(Math.ceil(-left / step), Math.min(offset, Math.floor(maxCells + 1 - right / step)));
  return [first, step];
}

/**
 * The walls of glass among a model's triangles of glass. Given all the corners (nine numbers a triangle, the
 * model's own metres, Z up from its ground) and which triangles are glass, answers for each triangle of a sheet
 * as large as `sheetFrom` where its corners stand counted in bays and storeys, in steps of `wallSteps`: six
 * numbers. A sheet is glass joined edge to edge, of one plane or of a face that twists a little.
 * Count bays from the model's origin and storeys from the ground. Cutting a sheet into panels or
 * simplifying the silhouette at another zoom must not move the mullions or reshuffle the lights.
 */
export function glassSheets(corners: ArrayLike<number>, glass: readonly number[], id: string, { levels, roof }: Storeys = {}): Map<number, number[]> {
  const points = new Float64Array(glass.length * 9), normals = new Float64Array(glass.length * 3);
  glass.forEach((t, i) => {
    for (let k = 0; k < 9; k++) points[i * 9 + k] = corners[t * 9 + k]!;
    const [x, y, z] = [points[i * 9]!, points[i * 9 + 1]!, points[i * 9 + 2]!];
    const a = [points[i * 9 + 3]! - x, points[i * 9 + 4]! - y, points[i * 9 + 5]! - z], b = [points[i * 9 + 6]! - x, points[i * 9 + 7]! - y, points[i * 9 + 8]! - z];
    const n = [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!], l = Math.hypot(...n);
    // A roof or a floor of glass has no storeys: its normal is left nothing, and it joins no sheet.
    if (l > 1e-8 && Math.abs(n[2]!) < 0.6 * l) normals.set(n.map((v) => v / l), i * 3);
  });
  const gathered = (ids: Int32Array, among?: readonly number[]): number[][] => {
    const lists = new Map<number, number[]>();
    for (const i of among ?? ids.keys()) {
      if (normals[i * 3] === 0 && normals[i * 3 + 1] === 0) continue;
      const list = lists.get(ids[i]!);
      if (list) list.push(i);
      else lists.set(ids[i]!, [i]);
    }
    return [...lists.values()];
  };
  const mean = (members: readonly number[]): number[] => {
    const n = [0, 1, 2].map((k) => members.reduce((sum, i) => sum + normals[i * 3 + k]!, 0)), l = Math.hypot(...n) || 1;
    return n.map((v) => v / l);
  };
  // A face that twists as it rises is two triangles of two planes, and still one sheet: its glass is joined where it
  // turns by a few degrees. Glass that goes on turning, round a tower, is parted into its planes again.
  const planes = groups(points, normals, 0.9999, true);
  const sheets = gathered(groups(points, normals, sheetTurn)).flatMap((members) => {
    const n = mean(members);
    return members.every((i) => normals[i * 3]! * n[0]! + normals[i * 3 + 1]! * n[1]! + normals[i * 3 + 2]! * n[2]! > sheetBend) ? [members] : gathered(planes, members);
  });
  const found = new Map<number, number[]>();
  const extent = (members: readonly number[], of: (i: number, c: number) => number): [number, number] => {
    let low = Infinity, high = -Infinity;
    for (const i of members) for (let c = 0; c < 3; c++) {
      low = Math.min(low, of(i, c));
      high = Math.max(high, of(i, c));
    }
    return [low, high];
  };
  const height = (i: number, c: number) => points[i * 9 + c * 3 + 2]!;
  // The sheets as large as a wall, each with its run: level, along it.
  const walls = sheets.flatMap((members) => {
    const n = mean(members), flat = Math.hypot(n[0]!, n[1]!), along = [-n[1]! / flat, n[0]! / flat];
    const run = (i: number, c: number) => points[i * 9 + c * 3]! * along[0]! + points[i * 9 + c * 3 + 1]! * along[1]!;
    const [left, right] = extent(members, run), [foot, head] = extent(members, height);
    return right - left < sheetFrom.wide || head - foot < sheetFrom.high ? [] : [{ members, run, along, left, right, head }];
  });
  const top = Math.max(0, ...walls.map((w) => w.head));
  const storey = Math.max(storeyOf(roof ?? top, levels), top / maxCells);
  const seed = numberOf(id);
  const steps = (v: number) => Math.min(mostSteps, Math.max(0, Math.round(v * wallSteps)));
  for (const { members, run, along, left, right } of walls) {
    const [first, step] = bayGrid(left, right, along[0]!, along[1]!, seed, sheetBay);
    for (const i of members) {
      found.set(glass[i]!, [0, 1, 2].flatMap((c) => [steps(first + run(i, c) / step), steps(1 + Math.max(0, height(i, c)) / storey)]));
    }
  }
  return found;
}

/** One triangle of a band or a curtain wall. With no wall material the
 * mullions are a darker shade of the glass. With no light the profile decides. */
export interface WallCells {
  cells: number[];
  window: number;
  wall?: string;
  light?: number;
}

/** A shorter prism in a simplified model loses rows above its top. Its
 * remaining floors must match the taller prism, including their room ids. */
function resolveFrames(drawn: readonly DrawnWall[], { levels, roof }: Storeys): readonly DrawnWall[] {
  if (!levels || !roof || !drawn.some((d) => d.autoMullion)) return drawn;
  const up = Math.max(storeyOf(roof, levels), roof / maxCells);
  return drawn.map((wall): DrawnWall => {
    const mull = wall.autoMullion;
    if (!mull) return wall;
    const [bay, , step] = wall.grid;
    return { ...wall, grid: [bay, 1 + wall.box[2] / up, step, up], window: windowByte(1 - mull / step, 1 - mull / up, false) };
  });
}

/** Model-space layout shared by the map bake and the agent's renders.
 * A measured band takes precedence over the automatic curtain grid. */
export function wallCells(corners: ArrayLike<number>, glass: readonly number[], names: readonly string[], id: string, drawn: readonly DrawnWall[], rooms: readonly Room[], storeys: Storeys): Map<number, WallCells> {
  const walls = new Map<number, WallCells>(), find = drawnFinder(resolveFrames(drawn, storeys));
  const plain: number[] = [];
  for (const t of glass) {
    const band = find(corners, t * 9, names[t]!);
    if (band) walls.set(t, { cells: band.cells, window: band.wall.window, wall: band.wall.wall });
    else plain.push(t);
  }
  for (const [t, cells] of glassSheets(corners, plain, id, storeys)) walls.set(t, { cells, window: sheetWindow });
  if (rooms.length) {
    const roomOf = roomFinder(rooms);
    for (const [t, wall] of walls) {
      const room = roomOf([0, 3, 6].map((k) => [corners[t * 9 + k]!, corners[t * 9 + k + 1]!, corners[t * 9 + k + 2]!] as const));
      const light = rooms[room]?.light;
      if (light === "dark") wall.light = 255;
      else if (light === "stairs" || light === "office" || light === "shop") wall.light = lightCodes[light];
    }
  }
  return walls;
}
