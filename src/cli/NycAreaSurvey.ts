// Freeze a survey separately from the designs: the map's data of the
// district, the buildings to leave as they are, and the city's records.
import { inNewYork, isPlace, validName, type Place } from "../architecture/Project.ts";
import { tileAt, tileRing, type TileKey } from "../map/TileGrid.ts";
import { mapFile, readMapData } from "../osm/MapData.ts";
import { readJSON } from "../project/Files.ts";
import type { DiskFiles } from "./Disk.ts";
import { kept, polygonsOf } from "./NycMap.ts";
import { keepCity } from "./NycCity.ts";

export interface Survey {
  name: string;
  boundary: Place[];
  tiles: TileKey[];
}
export function district(name: unknown) {
  if (!validName(name)) throw new Error("Give the name of the surveyed NYC area.");
  return name + ".area/";
}

export function covers(boundary: Place[], lat: number, lon: number) {
  let inside = false;
  for (let j = boundary.length - 1, i = 0; i < boundary.length; j = i++) {
    const [y, x] = boundary[i]!, [b, a] = boundary[j]!;
    if ((y > lat) !== (b > lat) && lon < x + (lat - y) * (a - x) / (b - y)) inside = !inside;
  }
  return inside;
}

export function surveyTiles(boundary: Place[]) {
  if (!Array.isArray(boundary) || boundary.length < 3 || boundary.length > 4096 ||
      !boundary.every(p => isPlace(p) && inNewYork(p))) throw new Error("Use an NYC polygon of [latitude, longitude] pairs.");
  const keys = boundary.map(p => tileAt(...p));
  const xs = keys.map(p => p.x), ys = keys.map(p => p.y);
  const tiles: TileKey[] = [];
  for (let y = Math.min(...ys); y <= Math.max(...ys); y++) for (let x = Math.min(...xs); x <= Math.max(...xs); x++) {
    const ring = tileRing({ x, y });
    if (ring.some(p => covers(boundary, p.latitude, p.longitude)) || boundary.some(([a, b], k) => {
      // A side may cross the tile even if no corner of either polygon is inside.
      const [c, d] = boundary[(k + 1) % boundary.length]!;
      let lo = 0, hi = 1;
      function crosses(p: number, q: number, l: number, h: number) {
        if (p === q) return p >= l && p <= h;
        const f = (l - p) / (q - p), g = (h - p) / (q - p);
        lo = Math.max(lo, Math.min(f, g));
        hi = Math.min(hi, Math.max(f, g));
        return lo <= hi;
      }
      return crosses(a, c, ring[2]!.latitude, ring[0]!.latitude) && crosses(b, d, ring[0]!.longitude, ring[2]!.longitude);
    })) tiles.push({ x, y });
  }
  if (!tiles.length || tiles.length > 128) throw new Error("Use a district of at most 128 source tiles.");
  return tiles;
}

/** The data of the map a survey keeps, in the district's folder: `map.geojson` with the buildings and the streets. */
export const surveyData = (dir: string) => dir + "data/";

export async function nycAreaSurvey(files: DiskFiles, args: Record<string, unknown>) {
  const { name, osm, keep, city_buildings, lots } = args, dir = district(name);
  if (!validName(name) || Object.keys(args).some(k => !["name", "boundary", "osm", "keep", "city_buildings", "lots"].includes(k)))
    throw new Error("nyc_area_survey takes name, boundary and an optional list keep, with --file osm=map.json and optional files city_buildings and lots.");
  const boundary = (args.boundary ?? (await readJSON<Survey>(files, dir + "survey.json"))?.boundary) as Place[];
  const tiles = surveyTiles(boundary), spared = kept(keep);
  if (osm === undefined) throw new Error("Give the map's data of the district: --file osm=map.json. See nyc_help.");
  // What stands across the boundary is a neighbour of what is inside: its whole tiles are kept.
  const rings = tiles.map(t => tileRing(t)), inTiles = (lon: number, lat: number) =>
    rings.some(([nw, , se]) => lon >= nw!.longitude && lon <= se!.longitude && lat <= nw!.latitude && lat >= se!.latitude);
  const map = readMapData(osm);
  map.features = map.features.filter(f => {
    const t = f.properties ?? {}, g = f.geometry;
    if (!t.building && !t["building:part"] && !t.highway) return false;
    const points = (g?.type.endsWith("Polygon") ? polygonsOf(f).flatMap(p => p[0] ?? []) : g?.type === "LineString" ? g.coordinates : []) as number[][];
    return points.some(p => inTiles(p[0]!, p[1]!));
  });
  const buildings = map.features.filter(f => polygonsOf(f).length && !f.properties?.highway).length;
  if (!buildings) throw new Error("The map's data given has no building in this district: check the file and the order of the boundary, [latitude, longitude].");
  await files.write(surveyData(dir) + mapFile, JSON.stringify(map));
  await files.write(surveyData(dir) + "keep.json", JSON.stringify([...spared]));
  const rows = await keepCity(files, surveyData(dir), city_buildings, lots);
  await files.write(dir + "survey.json", JSON.stringify({ name, boundary, tiles } satisfies Survey));
  console.log(buildings + " building volumes and " + (map.features.length - buildings) + " ways in " + tiles.length + " tiles. City records: " + rows + ".\nSaved " + files.at(dir + "survey.json"));
}
