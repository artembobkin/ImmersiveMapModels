import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { readJSON, type Files } from "../project/Files.ts";
import type { Feature, FeatureCollection } from "../osm/TileOsm.ts";
import { TileProjection } from "../osm/TileProjection.ts";
import { covers, district, type Survey } from "./NycAreaSurvey.ts";
import { cityRecords } from "./NycCity.ts";
import { cleanRing, centre, bounds, footprint, structures, Grid, type Road, type Footprint, type Tags } from "../architecture/area/Plan.ts";

export function areaPlanId(name: string, osm: string) {
  return "area/" + name + "/" + osm[0] + osm.split("/")[1];
}

function excluded(t: Tags) {
  return ["ship", "bridge", "triumphal_arch", "ruins", "proposed", "no"].includes(t.building?.toLowerCase() ?? "") ||
    ["memorial", "monument", "ship", "ruins"].includes(t.historic ?? "") || t.man_made === "bridge" ||
    t.tourism === "artwork" || t.location === "underground" || t.building === "construction" && t.construction === "no";
}

export async function areaPlan(files: Files, name: string) {
  const folder = district(name), spec = await readJSON<Survey>(files, folder + "survey.json");
  if (!spec || spec.name !== name || !spec.tiles.length) throw new Error("First run nyc_area_survey for " + name);
  const frame = new TileProjection(spec.tiles[Math.floor(spec.tiles.length / 2)]!);
  const records = new Map<string, Feature>();
  const stats = new Map<string, { height: number; min: number; part: boolean }>();
  const occupied = new Set(await readJSON<string[]>(files, folder + "data/occupied.json") ?? []), roads = new Grid<Road>(35);
  for (const tile of spec.tiles) {
    const id = tile.x + "-" + tile.y;
    const osm = await readJSON<FeatureCollection>(files, folder + "data/osm-" + id + ".json");
    if (!osm) throw new Error("Missing survey for " + id);
    for (const f of osm.features) {
      if (typeof f.id !== "string" || !f.geometry) continue;
      if (f.geometry.type === "Polygon" || f.geometry.type === "MultiPolygon") records.set(f.id, f);
    }
    const streets = await files.read(folder + "data/roads-" + id + ".mvt");
    if (!streets) throw new Error("Missing road tile " + id);
    const network = new VectorTile(new Pbf(streets)).layers.roads;
    if (network) for (let k = 0; k < network.length; k++) {
      const line = network.feature(k), t = line.properties;
      if (line.type !== 2 || !t.name || t.is_tunnel || t.is_bridge ||
        !["minor_road", "major_road", "path"].includes(String(t.kind))) continue;
      for (const path of line.loadGeometry()) {
        const pts = path.map(p => ({
          x: (tile.x - frame.tile.x + p.x / network.extent - 0.5) * frame.size,
          y: (frame.tile.y - tile.y + 0.5 - p.y / network.extent) * frame.size,
        }));
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1]!, b = pts[i]!;
          if (Math.hypot(a.x - b.x, a.y - b.y) < 0.2) continue;
          roads.put(bounds([a, b]), { a, b, name: String(t.name), major: t.kind === "major_road" }, 45);
        }
      }
    }
    const bytes = await files.read(folder + "data/buildings-" + id + ".mvt");
    if (!bytes) throw new Error("Missing building tile " + id);
    const layer = new VectorTile(new Pbf(bytes)).layers.buildings;
    if (!layer) continue;
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      if (f.type !== 3 || !f.id || !Number.isSafeInteger(f.id)) continue;
      const kind = Math.floor(f.id / 2 ** 44);
      if (kind !== 2 && kind !== 3) continue;
      const osm = (kind === 2 ? "way/" : "relation/") + f.id % 2 ** 44;
      const p = f.properties;
      if (p.bridge || (p.model && !String(p.model).startsWith("area/" + name + "/"))) occupied.add(osm);
      stats.set(osm, { min: Number(p.min_height) || 0, height: Number(p.height) || 0, part: p.kind === "building_part" });
    }
  }

  const city = spec.city === false ? undefined : await cityRecords(files, folder, frame);
  const sources: Footprint[] = [], missing: string[] = [], protectedIds: string[] = [], skipped: string[] = [];
  for (const [osm, item] of stats) {
    const record = records.get(osm), g = record?.geometry;
    if (!g) { missing.push(osm); continue; }
    const tags = record.properties as Tags ?? {};
    const coords = (g.type === "Polygon" ? [g.coordinates] : g.coordinates) as number[][][][];
    const polygons = coords.map(rings => {
      const parts = rings.map((r, i) => cleanRing(r.map(p => frame.metres(p[1]!, p[0]!)), !!i));
      return { outer: parts[0]!, holes: parts.slice(1).filter(r => r.length) };
    }).filter(p => p.outer?.length);
    if (!polygons.length) { missing.push(osm); continue; }
    const f = footprint(osm, polygons, tags, item.part, item.min, item.height);
    const [lon, lat] = frame.lonLat(centre(f.bounds));
    if (!covers(spec.boundary, lat, lon)) continue;
    if (occupied.has(osm)) protectedIds.push(osm);
    else if (excluded(tags)) skipped.push(osm);
    f.city = city?.(f);
    const floors = Number(tags["building:levels"]) || f.city?.floors;
    if (!f.height) {
      const roof = tags.building === "roof" || tags.amenity === "shelter";
      const main = !roof && f.area >= 55 && !f.part && !["service", "shed", "kiosk", "garage"].includes(tags.building ?? "");
      const h = main && f.city?.height;
      f.height = h && h > 1 && h < 600 ? h : main && floors && floors <= 120 ? floors * 3.1 + 0.65 :
        f.min + (roof ? 3.5 : f.area < 20 || f.part ? 3.2 : f.area < 70 ? 6.4 : 10);
    }
    // Some imported upper volumes put their own thickness in height.
    if (f.height <= f.min) f.height += f.min;
    if (!(f.height > f.min && f.min >= 0 && f.height <= 1000)) throw new Error("Check the height of " + osm);
    sources.push(f);
  }
  const blocked = new Set([...protectedIds, ...skipped]);
  const { buildings, protectedGroup } = structures(sources, blocked);
  return { buildings, roads, frame, spec, audit: { total: sources.length, missing, skipped, protectedIds, protectedGroup } };
}
