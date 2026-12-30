import { readJSON, type Files } from "../project/Files.ts";
import type { FeatureCollection } from "../osm/TileOsm.ts";
import { mapFile } from "../osm/MapData.ts";
import { isBuilding, isVolume, length, minHeight } from "../osm/OsmBuilding.ts";
import { TileProjection } from "../osm/TileProjection.ts";
import { polygonsOf, streets } from "./NycMap.ts";
import { covers, district, surveyData, type Survey } from "./NycAreaSurvey.ts";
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
  const data = surveyData(folder), map = await readJSON<FeatureCollection>(files, data + mapFile);
  if (!map) throw new Error("This district was surveyed by an earlier generator. Run nyc_area_survey again with --file osm=map.json.");
  const keep = new Set(await readJSON<string[]>(files, data + "keep.json") ?? []), roads = new Grid<Road>(35);
  for (const r of streets(map, frame, true)) roads.put(bounds([r.a, r.b]), r, 45);
  const city = await cityRecords(files, data, frame);
  const sources: Footprint[] = [], missing: string[] = [], protectedIds: string[] = [], skipped: string[] = [];
  const seen = new Set<string>();
  for (const record of map.features) {
    const tags = record.properties as Tags ?? {}, osm = record.id, shapes = polygonsOf(record);
    if (typeof osm !== "string" || !/^(way|relation)\/[1-9]\d*$/.test(osm) || seen.has(osm) || !shapes.length || !(isBuilding(tags) || isVolume(tags))) continue;
    seen.add(osm);
    const polygons = shapes.map(rings => {
      const parts = rings.map((r, i) => cleanRing(r.map(p => frame.metres(p[1]!, p[0]!)), !!i));
      return { outer: parts[0]!, holes: parts.slice(1).filter(r => r.length) };
    }).filter(p => p.outer?.length);
    if (!polygons.length) { missing.push(osm); continue; }
    const f = footprint(osm, polygons, tags, !isBuilding(tags), minHeight(tags), length(tags.height) ?? 0);
    const [lon, lat] = frame.lonLat(centre(f.bounds));
    if (!covers(spec.boundary, lat, lon)) continue;
    if (keep.has(osm) || tags.bridge && tags.bridge !== "no") protectedIds.push(osm);
    else if (excluded(tags)) skipped.push(osm);
    f.city = city(f);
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
