// The plane, reviewed extent and site revision travel with the editable
// description. Only a whole, surveyed cell can replace the flat base.
import { createHash } from "node:crypto";
import type { XY } from "../../roads/Curves.ts";
import { type RoadDescription, readRoads } from "../../roads/Description.ts";
import { bridgeZoom } from "../../roads/Build.ts";
import { Plane } from "../../roads/Plane.ts";
import type { ReferenceTask } from "../../tools/References.ts";
import type { DiskFiles } from "../Disk.ts";
import { readJSON, writeJSON } from "../../project/Files.ts";

export const shapeFile = "model.road.json",
  jobFile = "project.json";
export const roadFolder = /^road-\d{1,5}-\d{1,5}$/;
export const digest = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
export type Args = Record<string, unknown>;
export type Rectangle = readonly [number, number, number, number];
export interface Job {
  id: string;
  name: string;
  at: XY; // longitude, latitude
  site: string | null;
  version: string | null;
  cells: Rectangle; // west, north, east, south inclusive at zoom 16
}
export interface Observation {
  id: string;
  source: string;
  at?: XY;
  date?: string;
  note?: string;
  sha256?: string;
  credit?: string;
}
export interface CoverageReview {
  note: string;
  survey?: string;
  exceptions?: { guide: string; reason: string }[];
}
/** The file as it is kept and edited. Its numbers may still be in their notes, `{is, status, by}`:
 * take a measure from `readRoads(model).road`, and write to this one. `training` marks a practice model, which no site takes. */
export type Document = RoadDescription & { observations?: Observation[]; coverageReview?: CoverageReview; training?: boolean };

/** What the tools note on the parts they make, so that a later run replaces its own work alone. The builder
 * does not read them: `generated` names the tool, `stripeSource` the guide a painted slot is of, and `kerbGroup`
 * the roadbed a piece of pavement belongs to. */
export interface Made {
  generated?: "survey" | "lay";
  stripeSource?: string;
  kerbGroup?: string;
}
export const made = (part: object): Made => part;

export function position(a: unknown, b: unknown): XY {
  const lon = Number(b),
    lat = Number(a);
  if (!String(a ?? "").trim() || !String(b ?? "").trim() || !(Math.abs(lat) <= 85 && lon >= -180 && lon < 180))
    throw new Error("Give --at latitude,longitude on the flat map.");
  return [lon, lat];
}

export function cellAt([lon, lat]: XY): [number, number] {
  const n = 2 ** 16;
  return [Math.floor(((lon + 180) / 360) * n), Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n)];
}
export function roadId(at: XY): string {
  const [x, y] = cellAt(at);
  return `road-${x}-${y}`;
}

export function boxAround(at: XY, size?: string, bearing?: string): Rectangle {
  const [x, y] = cellAt(at);
  if (!size) {
    if (bearing !== undefined) throw new Error("--bearing needs --size LENGTHxWIDTH.");
    return [x, y, x, y];
  }
  const match = /^(\d+(?:\.\d+)?)[x×](\d+(?:\.\d+)?)$/i.exec(size);
  const [l, w] = [Number(match?.[1]), Number(match?.[2])],
    a = (Number(bearing ?? 0) * Math.PI) / 180;
  if (!(l >= 1 && w >= 1 && Number.isFinite(a)))
    throw new Error("Use --size LENGTHxWIDTH in metres and --bearing degrees clockwise from north.");
  const plane = new Plane(...at);
  const dx = (Math.abs(l * Math.sin(a)) + Math.abs(w * Math.cos(a))) / 2,
    dy = (Math.abs(l * Math.cos(a)) + Math.abs(w * Math.sin(a))) / 2;
  const [left, top] = plane.grid(16, -dx, dy),
    [right, bottom] = plane.grid(16, dx, -dy);
  return [Math.floor(left), Math.floor(top), Math.floor(right), Math.floor(bottom)];
}

/** A whole rectangular region exported by the road compiler. Never round
 * an arbitrary partial ring outwards to a collection of covered squares. */
export function modelCells(doc: Document): Rectangle | undefined {
  const ring = doc.whole?.[0];
  if (!ring || ring.length !== 4 || doc.whole?.length !== 1) return;
  const p = new Plane(...doc.origin);
  const points = ring.map(([x, y]) => p.grid(16, x, y));
  if (points.some((pair) => pair.some((n) => Math.abs(n - Math.round(n)) > 1e-4))) return;
  const xs = new Set(points.map((t) => Math.round(t[0]))),
    ys = new Set(points.map((t) => Math.round(t[1])));
  if (xs.size !== 2 || ys.size !== 2) return;
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs) - 1, Math.max(...ys) - 1];
}

export function checkCells(cells: Rectangle, at: XY) {
  const [l, n, r, s] = cells,
    [x, y] = cellAt(at);
  if (cells.length !== 4 || !cells.every((v) => Number.isInteger(v) && v >= 0 && v < 65536) || l > x || r < x || n > y || s < y)
    throw new Error("Include the selected point. Give [west,north,east,south] as inclusive tile numbers at z16.");
  if ((r - l + 1) * (s - n + 1) > 64)
    throw new Error("A road project covers up to 64 cells at z16. Model a smaller area or separate connected sections.");
}
export function outline(cells: Rectangle, p: Plane): XY[] {
  const [x, y, r, b] = cells;
  const west = p.column(16, x),
    south = p.row(16, b + 1),
    east = p.column(16, r + 1),
    north = p.row(16, y);
  return [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
  ];
}
export function extent(job: Job, doc: Document): XY[] {
  return outline(job.cells, new Plane(...doc.origin));
}
export function inJob(cells: Rectangle, z: number, x: number, y: number): boolean {
  const k = 2 ** (16 - z),
    [w, n, e, s] = cells;
  return x * k >= w && (x + 1) * k - 1 <= e && y * k >= n && (y + 1) * k - 1 <= s;
}

/** Whether the project sends a tile: a whole one inside its cells, and at the bridges' zoom any its cells are in. */
export function sends(cells: Rectangle, z: number, x: number, y: number): boolean {
  if (z !== bridgeZoom) return inJob(cells, z, x, y);
  const k = 2 ** (16 - z),
    [w, n, e, s] = cells;
  return x * k <= e && (x + 1) * k - 1 >= w && y * k <= s && (y + 1) * k - 1 >= n;
}

export function emptyDocument(job: Job): Document {
  return {
    format: 1,
    id: job.id,
    origin: job.at,
    ground: { z: 0, status: "assumed", why: "The flat map is the local datum." },
    observations: [],
    styles: {
      edge: { colour: "white", width: 0.18, from: 16 },
      divider: { colour: "white", width: 0.17, dash: 3, gap: 6, from: 16 },
      yellow: { colour: "yellow", width: 0.18, from: 16 },
      double: { colour: "yellow", width: 0.14, pair: 0.16, from: 16 },
    },
    hatchStyles: { island: { colour: "white", stripe: 0.38, gap: 1.55, turn: 45, from: 16 } },
    roads: [],
    areas: [],
    structures: [],
    bridges: [],
    joints: [],
    whole: [],
    open: [],
  } as Document;
}

export function parseModel(given: unknown): Document {
  const model = typeof given === "string" ? (JSON.parse(given.replace(/^\uFEFF/, "")) as Document) : (given as Document);
  if (
    !model ||
    model.format !== 1 ||
    typeof model.id !== "string" ||
    !model.id ||
    !Array.isArray(model.origin) ||
    model.origin.length !== 2 ||
    !model.origin.every(Number.isFinite) ||
    !model.ground ||
    !Array.isArray(model.roads) ||
    !model.styles
  )
    throw new Error("A .road.json needs format 1, id, origin [lon,lat], ground, styles and roads. See docs/roads.md.");
  position(model.origin[1], model.origin[0]);
  readRoads(model);
  return model;
}

// Search around a landmark on the route. Treating a whole tile as one
// building would look outside it for the facades of a city block.
export function photoTarget(job: Job, at: XY = job.at, size = 16, height = 5) {
  const plane = new Plane(...at),
    d = size / 2;
  const outline = (
    [
      [-d, -d],
      [d, -d],
      [d, d],
      [-d, d],
    ] as XY[]
  ).map((p) => plane.place(...p));
  return { object: { name: job.name, lon: at[0], lat: at[1] }, outline, top: height };
}

export async function projectFiles(files: DiskFiles, job: Job, model: Document) {
  checkCells(job.cells, job.at);
  const plane = new Plane(...model.origin),
    ring = extent(job, model).map(([x, y]) => plane.place(x, y));
  await writeJSON(files, "aoi.geojson", {
    type: "Feature",
    properties: { id: job.id, name: job.name, zoom: 16, cells: job.cells },
    geometry: { type: "Polygon", coordinates: [[...ring, ring[0]]] },
  });
  const task: ReferenceTask = {
    building: job.id,
    ...photoTarget(job),
    name: job.name,
    asked: new Date().toISOString(),
    done: false,
  };
  const reference = `references/${job.id}.json`;
  const old = await readJSON<ReferenceTask>(files, reference);
  await writeJSON(files, reference, { ...task, ...old, name: job.name });
  await writeJSON(files, jobFile, job);
}
export async function saveModel(files: DiskFiles, model: Document) {
  parseModel(model);
  const previous = await files.read(shapeFile);
  if (previous) await files.write(`history/${digest(previous)}.road.json`, previous);
  await writeJSON(files, shapeFile, model);
  await files.remove("review.json");
}
export async function loadJob(files: DiskFiles) {
  const job = await readJSON<Job>(files, jobFile);
  if (!job || !roadFolder.test(job.id) || job.id !== roadId(job.at))
    throw new Error("No road project here. Run immersive start --road NAME --at latitude,longitude.");
  checkCells(job.cells, job.at);
  const model = parseModel(await readJSON<Document>(files, shapeFile));
  return { job, model };
}
export function coord(p: unknown): XY {
  if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)) throw new Error("Give a pair [east,north] in metres.");
  return [p[0], p[1]];
}
export const rounded = (n: number) => Math.round(n * 1000) / 1000;
export const clean = ([x, y]: XY): [number, number] => [rounded(x), rounded(y)];
