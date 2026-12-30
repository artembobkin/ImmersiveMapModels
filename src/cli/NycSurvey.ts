import { type Footprint, planBlock } from "../architecture/Block.ts";
import { inNewYork, isPlace, validName, type Place } from "../architecture/Project.ts";
import { tileAt } from "../map/TileGrid.ts";
import { mapAround, readMapData } from "../osm/MapData.ts";
import { isBuilding, isVolume, length, minHeight, type Tags } from "../osm/OsmBuilding.ts";
import { TileProjection } from "../osm/TileProjection.ts";
import type { FeatureCollection } from "../osm/TileOsm.ts";
import { kept, polygonsOf, shops, streets } from "./NycMap.ts";

// The map's data has complete, separate footprints with their heights and
// stable ids, and the streets they front. A building named in `keep` stays
// as it is: it is a neighbour, and no house is made of it.
export function survey(given: FeatureCollection, at: Place, radius: number, keep: ReadonlySet<string>) {
  const map = mapAround(given, ...at, radius + 57), frame = new TileProjection(tileAt(...at));
  const buildings = map.features.flatMap((f): Footprint[] => {
    const tags = (f.properties ?? {}) as Tags, polygons = polygonsOf(f), outline = polygons[0]?.[0];
    if (typeof f.id !== "string" || !outline || outline.length < 4 || !(isBuilding(tags) || isVolume(tags))) return [];
    const levels = length(tags["building:levels"]);
    return [{ osm: f.id, ring: outline.slice(0, -1).map((p) => frame.metres(p[1]!, p[0]!)),
      height: length(tags["height"]) ?? (levels ? levels * 3.1 + 0.65 : undefined), part: !isBuilding(tags),
      protected: keep.has(f.id) || tags["building"] === "bridge" || tags["man_made"] === "bridge",
      simple: polygons.length === 1 && polygons[0]!.length === 1 && !minHeight(tags) }];
  });
  return { at, roads: streets(map, frame), shops: shops(map, frame), buildings };
}

export function block(args: Record<string, unknown>) {
  const { name, at, radius = 65, limit = 24, street, osm, keep, ...preview } = args;
  if (!validName(name) || !isPlace(at) || !inNewYork(at) || typeof radius !== "number" || !(radius >= 10 && radius <= 300) ||
      typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 48 ||
      (street !== undefined && (typeof street !== "string" || !street.trim())) ||
      Object.keys(preview).some((k) => !["viewer", "size", "zoom", "darkness", "yaw", "pitch"].includes(k)))
    throw new Error("nyc_block needs name, NYC at [lat,lon], radius 10–300 metres, limit 1–48 and an optional street name.");
  if (osm === undefined) throw new Error("Give the map's data round the block: --file osm=map.json. See nyc_help.");
  const result = planBlock(survey(readMapData(osm), at, radius, kept(keep)), name, radius, limit, street?.trim());
  const { recipe, bearing, sites } = result.project;
  console.log("OSM survey © OpenStreetMap contributors. Selected " + Object.keys(sites!).length +
    ", other eligible houses " + result.remaining + ". Skipped " + JSON.stringify(result.counts));
  return { args: { name, recipe, at, bearing, ...preview }, sites: sites! };
}
