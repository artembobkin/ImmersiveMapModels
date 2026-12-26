// A tile's landmarks as folders of the project, `tiles/15/x/y/landmarks/<id>/`:
// listed by walking their folders (the tests: the page lists them from the
// project's state, `Context.listLandmarks`), made of OSM
// buildings (landmark.json and footprint.geojson in the editor's format,
// its `LandmarkCandidates.make`) and removed.

import { tileName, type TileKey } from "../map/TileGrid.ts";
import type { OsmBuilding } from "../osm/OsmBuilding.ts";
import { plotRadius } from "../osm/OsmBuilding.ts";
import type { Point, TileProjection } from "../osm/TileProjection.ts";
import { readJSON, writeJSON, type Files } from "../project/Files.ts";
import { slug } from "./Slug.ts";

export interface LandmarkEntry {
  readonly id: string;
  readonly name: string;
  readonly tile: TileKey;
  readonly folder: string;
  /** The OSM elements it is made of. */
  readonly buildings: string[];
  readonly centre: [number, number] | null;
  readonly hasModel: boolean;
  /** The model's path and the moment it was written, so a view of it loads again once it is rebuilt. */
  readonly model: { path: string; modified: string } | null;
  /** Whether the person's photos of it are kept with it (photos.json): it can be modelled from them. */
  readonly hasPhotos?: boolean;
  /** ISO time its task was made, its landmark's own for a task that does not say. */
  readonly created?: string;
  /** Whether its model was finished and accepted (the free modelling's work.json). */
  readonly accepted?: boolean;
  /** Whether the shared library has a model of one of its buildings, made by another landmark: modelling it makes the library's anew. */
  readonly inLibrary?: boolean;
  /** Whether a model of it is being made and not accepted yet (the free modelling's work.json and draft): its accepted one, when it has one, is of before. */
  readonly begun?: boolean;
}

export interface LandmarkBuilding {
  osm: string;
  part: boolean;
  tags: Record<string, string>;
  min_height_m: number;
  height_m?: number;
  outline: number[][][][];
  monument?: boolean;
  point?: boolean;
  plot_radius_m?: number;
}

export interface LandmarkJSON {
  id: string;
  name: string;
  tile: string;
  created: string;
  centre: [number, number];
  attribution: string;
  /** One that is no building and stands for none (a monument, a fountain, a sculpture): how far from its centre it may reach, in metres. Its one "building" is the plot it stands on. `described`: what the person wants to stand there, for a thing made up, which has no photos. */
  object?: { reach: number; described?: string };
  buildings: LandmarkBuilding[];
}

function tileFolder(tile: TileKey): string {
  return `tiles/${tileName(tile)}/`;
}

function landmarksFolder(tile: TileKey): string {
  return `${tileFolder(tile)}landmarks/`;
}

/** How many landmark.json files a listing reads at once. */
const readsAtOnce = 12;

/** The tile's landmarks, sorted by folder. */
export async function listLandmarks(files: Files, tile: TileKey): Promise<LandmarkEntry[]> {
  const root = landmarksFolder(tile);
  const entries = await files.list(root);
  const byId = new Map<string, Set<string>>();
  const modified = new Map<string, string>();
  for (const e of entries) {
    const rest = e.path.slice(root.length);
    const slash = rest.indexOf("/");
    if (slash <= 0) continue;
    const id = rest.slice(0, slash);
    if (!byId.has(id)) byId.set(id, new Set());
    byId.get(id)!.add(rest.slice(slash + 1));
    modified.set(e.path, e.modified);
  }
  const out: LandmarkEntry[] = [];
  const ids = [...byId.keys()].sort().filter((id) => byId.get(id)!.has("landmark.json"));
  // Every landmark.json is read, a few at once: one after another, a tile of some hundreds took a minute to list.
  const jsons = new Map<string, LandmarkJSON | null>();
  for (let i = 0; i < ids.length; i += readsAtOnce) {
    const batch = ids.slice(i, i + readsAtOnce);
    const read = await Promise.all(batch.map((id) => readJSON<LandmarkJSON>(files, `${root}${id}/landmark.json`)));
    batch.forEach((id, n) => jsons.set(id, read[n] ?? null));
  }
  for (const id of ids) {
    const names = byId.get(id)!;
    const folder = `${root}${id}/`;
    const json = jsons.get(id);
    if (!json) continue;
    const glb = [...names].filter((n) => !n.includes("/") && n.toLowerCase().endsWith(".glb")).sort()[0];
    const hasModel = glb !== undefined;
    const model = glb !== undefined ? { path: `${folder}${glb}`, modified: modified.get(`${folder}${glb}`) ?? "" } : null;
    const working = names.has("work.json") ? (await readJSON<{ accepted?: unknown }>(files, `${folder}work.json`))?.accepted : undefined;
    // The work is kept in the browser that did it (`ProjectFiles`): where there is none, a model on the server is the accepted one, since only an accepted model is written there.
    const accepted = hasModel && (working === true || !names.has("work.json"));
    const begun = working !== undefined && working !== true && names.has("draft/model.glb");
    const task = names.has("photos.json") ? await readJSON<{ created?: string }>(files, `${folder}photos.json`) : null;
    let name = json.name ?? id;
    if (name === "Landmark") name = `Landmark ${number(id)}`;
    out.push({
      id, name, tile, folder,
      buildings: (json.buildings ?? []).map((b) => b.osm),
      centre: json.centre ?? null,
      hasModel, model,
      hasPhotos: names.has("photos.json"), created: task?.created ?? json.created, accepted, begun,
    });
  }
  return out;
}

/** The number in a landmark's folder name: "landmark" 1, "landmark-7" 7, any other 0. */
export function number(id: string): number {
  if (id === "landmark") return 1;
  if (id.startsWith("landmark-")) {
    const n = Number(id.slice("landmark-".length));
    if (Number.isInteger(n)) return n;
  }
  return 0;
}

/** "Landmark N", N one past the tile's numbered landmarks. */
export function nextName(existing: LandmarkEntry[]): string {
  const used = existing.map((l) => {
    if (l.name.startsWith("Landmark ")) {
      const n = Number(l.name.slice("Landmark ".length));
      if (Number.isInteger(n)) return n;
    }
    return number(l.id);
  });
  return `Landmark ${Math.max(0, ...used) + 1}`;
}

/** A landmark of `buildings` named `name` as its landmark.json holds it, and its footprint, written nowhere. */
export function landmarkOf(id: string, name: string, buildings: readonly OsmBuilding[], projection: TileProjection, now = new Date()): { landmark: LandmarkJSON; footprint: unknown } {
  const tile = projection.tile;
  const ll = (p: Point): number[] => {
    const [lon, lat] = projection.lonLat(p);
    return [Math.round(lon * 1e8) / 1e8, Math.round(lat * 1e8) / 1e8];
  };
  const rings = (b: OsmBuilding) => b.polygons.map((poly) => poly.map((ring) => [...ring, ring[0]!].map(ll)));
  const all = buildings.flatMap((b) => b.polygons.flatMap((p) => p[0] ?? []));
  const n = Math.max(1, all.length);
  const centre = { x: all.reduce((s, p) => s + p.x, 0) / n, y: all.reduce((s, p) => s + p.y, 0) / n };
  const landmark: LandmarkJSON = {
    id, name, tile: tileName(tile), created: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
    centre: ll(centre) as [number, number],
    attribution: "© OpenStreetMap contributors, ODbL",
    buildings: buildings.map((b) => {
      const e: LandmarkBuilding = { osm: b.id, part: b.isPart, tags: b.tags, min_height_m: b.minHeight, outline: rings(b) };
      const h = b.height;
      if (h !== null) e.height_m = h;
      if (b.monument) e.monument = true;
      if (b.point) {
        e.point = true;
        e.plot_radius_m = plotRadius;
      }
      return e;
    }),
  };
  const footprint = {
    type: "FeatureCollection",
    features: buildings.map((b) => ({
      type: "Feature", id: b.id,
      properties: { ...b.tags, osm: b.tags["osm"] ?? b.id, part: b.tags["part"] ?? (b.isPart ? "yes" : "no") },
      geometry: { type: "MultiPolygon", coordinates: rings(b) },
    })),
  };
  return { landmark, footprint };
}

/** Writes a landmark of `buildings` named `name`. Returns its folder. */
export async function makeLandmark(
  files: Files, name: string, buildings: OsmBuilding[], projection: TileProjection, existing: LandmarkEntry[], now = new Date(),
): Promise<string> {
  const id = slug(name, new Set(existing.map((l) => l.id)));
  const folder = `${landmarksFolder(projection.tile)}${id}/`;
  const { landmark, footprint } = landmarkOf(id, name, buildings, projection, now);
  await writeJSON(files, `${folder}landmark.json`, landmark);
  await writeJSON(files, `${folder}footprint.geojson`, footprint);
  return folder;
}

