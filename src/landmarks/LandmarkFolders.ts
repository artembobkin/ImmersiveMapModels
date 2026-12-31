// A tile's landmarks as folders of the project, `tiles/15/x/y/landmarks/<id>/`:
// listed by walking their folders.

import { tileName, type TileKey } from "../map/TileGrid.ts";
import type { OsmBuilding } from "../osm/OsmBuilding.ts";
import { plotRadius } from "../osm/OsmBuilding.ts";
import type { Point, TileProjection } from "../osm/TileProjection.ts";
import { readJSON, type Files } from "../project/Files.ts";

export interface LandmarkEntry {
  readonly id: string;
  readonly name: string;
  readonly tile: TileKey;
  readonly folder: string;
  /** The OSM elements it is made of. */
  readonly buildings: string[];
  readonly centre: [number, number] | null;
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

/** The tile's landmarks, sorted by folder. */
export async function listLandmarks(files: Files, tile: TileKey): Promise<LandmarkEntry[]> {
  const root = landmarksFolder(tile), out: LandmarkEntry[] = [];
  const ids = (await files.list(root)).flatMap((e) => /^([^/]+)\/landmark\.json$/.exec(e.path.slice(root.length))?.[1] ?? []).sort();
  for (const id of ids) {
    const folder = `${root}${id}/`, json = await readJSON<LandmarkJSON>(files, `${folder}landmark.json`);
    if (!json) continue;
    out.push({ id, name: json.name, tile, folder, buildings: json.buildings.map((b) => b.osm), centre: json.centre });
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
