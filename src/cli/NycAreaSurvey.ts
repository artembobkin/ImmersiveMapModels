// Freeze a survey separately from the designs. The site supplies OSM facts
// and the public map supplies the exact identities to keep or replace.
import { inNewYork, isPlace, validName, type Place } from "../architecture/Project.ts";
import { tileAt, tileRing, type TileKey } from "../map/TileGrid.ts";
import { readJSON } from "../project/Files.ts";
import type { DiskFiles } from "./Disk.ts";
import type { FeatureCollection } from "../osm/TileOsm.ts";
import { fromMap } from "./NycSurvey.ts";
import { citySurvey } from "./NycCity.ts";
import { modelled, tileCut } from "./Site.ts";

export interface Survey {
  name: string;
  boundary: Place[];
  tiles: TileKey[];
  city?: false;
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

export async function nycAreaSurvey(files: DiskFiles, args: Record<string, unknown>) {
  const { name, refresh = false, city = true } = args;
  const dir = district(name);
  if (!validName(name) || typeof city !== "boolean" || typeof refresh !== "boolean" || Object.keys(args).some(k => !["name", "boundary", "refresh", "city"].includes(k)))
    throw new Error("nyc_area_survey takes name, boundary and optional booleans city and refresh.");
  const previous = await readJSON<Survey>(files, dir + "survey.json");
  const boundary = (args.boundary ?? previous?.boundary) as Place[];
  const tiles = surveyTiles(boundary);
  const spec: Survey = { name, boundary, tiles };
  if (!city) spec.city = false;
  const pending = tiles.slice();
  const found = new Set<string>();
  let count = 0;
  async function work() {
    while (pending.length) {
      const tile = pending.shift()!;
      const id = tile.x + "-" + tile.y;
      for (const layer of ["buildings", "roads"] as const) {
        const file = dir + "data/" + layer + "-" + id + ".mvt";
        if (!refresh && await files.read(file)) continue;
        const data = await fromMap((layer === "roads" ? "20260922" : "buildings/2") + "/15/" + tile.x + "/" + tile.y + ".mvt");
        await files.write(file, data);
      }
      const file = dir + "data/osm-" + id + ".json";
      let data = refresh ? null : await readJSON<FeatureCollection>(files, file);
      if (!data) {
        const cut = await tileCut(tile);
        data = cut ?? { type: "FeatureCollection", features: [] };
        await files.write(file, JSON.stringify(data));
      }
      for (const f of data.features) {
        if (typeof f.id !== "string" || !/^(way|relation)\/[1-9]\d*$/.test(f.id) ||
          !f.geometry?.type.endsWith("Polygon") || !f.properties?.building && !f.properties?.["building:part"]) continue;
        const range = (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) as number[][][][];
        const points = range.flatMap(a => a[0] ?? []);
        const xs = points.map(p => p[0]!), ys = points.map(p => p[1]!);
        if (covers(boundary, (Math.min(...ys) + Math.max(...ys)) / 2, (Math.min(...xs) + Math.max(...xs)) / 2)) found.add(f.id);
      }
      console.log("Surveyed " + ++count + "/" + tiles.length + " (15/" + tile.x + "/" + tile.y + ")");
    }
  }
  await Promise.all([work(), work(), work()]);
  // Some authored landmarks have no mesh at z15. A missing z15 mark
  // by itself never grants permission to replace one.
  const ids = [...found].sort(), reserved: string[] = [];
  for (let start = 0; start < ids.length; start += 2500) {
    const occupied = await modelled(ids.slice(start, start + 2500));
    reserved.push(...Object.keys(occupied));
    console.log("Checked " + Math.min(ids.length, start + 2500) + "/" + ids.length + " source identities.");
  }
  await files.write(dir + "data/occupied.json", JSON.stringify(reserved));
  if (city) await citySurvey(files, dir, boundary, refresh || previous?.city === false ||
    JSON.stringify(previous?.boundary) !== JSON.stringify(boundary));
  await files.write(dir + "survey.json", JSON.stringify(spec));
  console.log("Saved " + files.at(dir + "survey.json"));
}
