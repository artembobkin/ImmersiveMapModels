// A building's scene out of the map's data round it.

import type { FeatureCollection, Feature } from "../../osm/TileOsm.ts";
import { OsmBuilding } from "../../osm/OsmBuilding.ts";
import { tileAt, type TileKey } from "../../map/TileGrid.ts";
import { contains, StreetScene, type LonLatRing } from "./StreetScene.ts";

type Position = [number, number];

function outerRings(f: Feature): LonLatRing[] {
  const g = f.geometry as { type: string; coordinates: unknown } | null;
  if (!g) return [];
  const polys = (g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : []) as Position[][][];
  return polys.map((rings) => {
    const r = (rings[0] ?? []).map((p) => [p[0], p[1]] as [number, number]);
    if (r.length > 1 && r[0]![0] === r[r.length - 1]![0] && r[0]![1] === r[r.length - 1]![1]) r.pop();
    return r;
  }).filter((r) => r.length >= 3);
}

const tagsOf = (f: Feature) => Object.fromEntries(Object.entries(f.properties ?? {}).map(([k, v]) => [k, String(v)]));

/**
 * The scene of a building from the OSM of the tiles round it: the building (its parts standing in it too) and its
 * height, `members` being all that is one with it, and the other buildings within `reach` metres. `outline` stands in when the tiles do not have it.
 */
export async function sceneOf(building: string, members: readonly string[], outline: LonLatRing, cut: (tile: TileKey) => Promise<FeatureCollection | null>, reach = 550): Promise<StreetScene> {
  const lons = outline.map((p) => p[0]), lats = outline.map((p) => p[1]);
  const lon = (Math.min(...lons) + Math.max(...lons)) / 2, lat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const dLat = reach / 110_574, dLon = reach / (111_320 * Math.cos((lat * Math.PI) / 180));
  const nw = tileAt(lat + dLat, lon - dLon), se = tileAt(lat - dLat, lon + dLon);
  const keys: TileKey[] = [];
  for (let x = nw.x; x <= se.x; x++) for (let y = nw.y; y <= se.y; y++) keys.push({ x, y });
  const features = (await Promise.all(keys.map((k) => cut(k).catch(() => null)))).flatMap((c) => c?.features ?? []);
  const seen = new Set<string>();
  const near = (r: LonLatRing) => r.some(([x, y]) => Math.abs(x - lon) <= dLon && Math.abs(y - lat) <= dLat);
  let own: LonLatRing[] = [];
  const parts: { rings: LonLatRing[]; height: number | null }[] = [];
  const others: LonLatRing[] = [];
  let top: number | null = null;
  let ownTags: Record<string, string> = {};
  for (const f of features) {
    const id = String(f.id);
    if (seen.has(id)) continue;
    seen.add(id);
    const tags = tagsOf(f);
    const part = tags["building:part"] !== undefined && tags["building:part"] !== "no";
    const isBuilding = tags["building"] !== undefined && tags["building"] !== "no";
    if (!part && !isBuilding) continue;
    const rings = outerRings(f);
    const height = new OsmBuilding(id, tags, [], part).height;
    if (id === building) {
      own = rings;
      ownTags = tags;
      if (height !== null) top = Math.max(top ?? 0, height);
    } else if (part || members.includes(id)) parts.push({ rings, height });
    else if (rings.some(near)) others.push(...rings);
  }
  if (own.length === 0) own = [outline];
  // Its parts: those whose middle stands in it, for its height.
  for (const p of parts) {
    const mid = p.rings[0]?.reduce((s, q) => [s[0] + q[0] / p.rings[0]!.length, s[1] + q[1] / p.rings[0]!.length], [0, 0]);
    if (!mid || !own.some((r) => contains(r.map(([x, y]) => ({ x, y })), { x: mid[0], y: mid[1] }))) continue;
    if (p.height !== null) top = Math.max(top ?? 0, p.height);
  }
  const scene = new StreetScene(own, others, top);
  scene.tags = ownTags;
  return scene;
}

/** The scene of an object, on a plot the map's data does not have: the buildings round it, all but one it stands on or in. */
export async function objectScene(plot: LonLatRing, top: number | null, cut: (tile: TileKey) => Promise<FeatureCollection | null>): Promise<StreetScene> {
  const { others } = await sceneOf("", [], plot, cut);
  const alone = new StreetScene([plot], [], top), middle = { x: 0, y: 0 };
  return new StreetScene([plot], others.filter((o) => !contains(o.ring, middle)).map((o) => o.ring.map((p) => alone.lonLat(p))), top);
}

/** Metres from the building's centre to its farthest wall. */
export function reachOf(scene: StreetScene): number {
  return Math.max(...scene.facades.flatMap((f) => f.samples.map((s) => Math.hypot(s.p.x, s.p.y))));
}

/** The radius a building is searched within by default: its farthest wall and 80 m beyond, 120 m at least, 400 at most (a long building's far facade would else be out of reach). */
export function searchRadius(scene: StreetScene): number {
  return Math.round(Math.min(400, Math.max(120, reachOf(scene) + 80)));
}
