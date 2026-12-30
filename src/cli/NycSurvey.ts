import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { stat } from "node:fs/promises";
import { type Footprint, type Segment, planBlock } from "../architecture/Block.ts";
import { inNewYork, isPlace, validName, type Place } from "../architecture/Project.ts";
import { tileAt } from "../map/TileGrid.ts";
import { TileProjection, type Point } from "../osm/TileProjection.ts";
import type { DiskFiles } from "./Disk.ts";

const service = "https://tiles.immersivemap.dev/";
const roadArchive = "20260922";
const retail = new Set(["cafe", "fast_food", "restaurant", "bar", "pub", "bakery", "clothes", "florist",
  "coffee", "convenience", "supermarket", "books", "hairdresser", "salon", "pharmacy", "deli", "shoes",
  "ice_cream", "beauty", "electronics", "jewelry", "optician", "gift", "dry_cleaning", "laundry", "shop"]);
export async function fromMap(path: string) {
  let error: unknown;
  for (let i = 0; i < 3; i++) {
    try {
      const response = await fetch(service + path, { redirect: "error", signal: AbortSignal.timeout(18_000),
        headers: { "User-Agent": "ImmersiveMapModels/1" } });
      if (response.status === 204) return new Uint8Array();
      if (!response.ok) throw new Error("HTTP " + response.status);
      return new Uint8Array(await response.arrayBuffer());
    } catch (e) { error = e; }
  }
  throw new Error("Could not read " + path + " from the map. " + String(error));
}

async function source(files: DiskFiles, layer: "roads" | "buildings", x: number, y: number) {
  const path = "survey/" + layer + "-" + x + "-" + y + ".mvt";
  const mtime = await stat(files.at(path)).then((s) => s.mtimeMs, () => 0);
  let data = mtime > Date.now() - 15 * 60_000 ? await files.read(path) : null;
  if (!data) {
    data = await fromMap((layer === "roads" ? roadArchive : "buildings/2") + "/15/" + x + "/" + y + ".mvt");
    await files.write(path, data);
  }
  return new VectorTile(new Pbf(data)).layers;
}

// Public z15 buildings have complete, separate footprints, heights in
// metres, stable feature ids and model marks. The base map adds streets.
// A mark of the block's own earlier publication does not protect its lot:
// a block surveyed again keeps the houses it already has on the map.
async function survey(files: DiskFiles, at: Place, radius: number, name: string) {
  const own = "nyc/" + name + "/";
  const base = tileAt(...at), frame = new TileProjection(base), c = frame.metres(...at);
  const candidates = new Map<string, Footprint>(), protectedIds = new Set<string>(), roads: Segment[] = [], shops: Point[] = [];
  const reach = radius + 57, size = frame.size;
  const tile = (v: number) => Math.floor(0.5 + v / size);
  for (let dy = tile(-c.y - reach); dy <= tile(-c.y + reach); dy++) {
    for (let dx = tile(c.x - reach); dx <= tile(c.x + reach); dx++) {
      const x = base.x + dx, y = base.y + dy;
      for (const which of ["buildings", "roads"] as const) {
        const layers = await source(files, which, x, y), layer = layers[which];
        const pois = which === "roads" && layers.pois;
        if (pois) for (let i = 0; i < pois.length; i++) {
          const f = pois.feature(i);
          if (f.type !== 1 || !retail.has(String(f.properties.kind))) continue;
          const p = f.loadGeometry()[0]?.[0];
          if (p) shops.push({ x: (dx + p.x / pois.extent - 0.5) * size, y: (0.5 - dy - p.y / pois.extent) * size });
        }
        if (!layer) continue;
        const convert = (p: Point) => ({ x: (dx + p.x / layer.extent - 0.5) * size, y: (0.5 - dy - p.y / layer.extent) * size });
        for (let i = 0; i < layer.length; i++) {
          const f = layer.feature(i), tags = f.properties;
          if (which === "roads") {
            if (f.type !== 2 || !["minor_road", "major_road"].includes(String(tags.kind)) || !tags.name || tags.is_tunnel || tags.is_bridge) continue;
            for (const line of f.loadGeometry()) {
              const points = line.map(convert);
              for (let j = 1; j < points.length; j++)
                roads.push({ a: points[j - 1]!, b: points[j]!, name: String(tags.name), major: tags.kind === "major_road" });
            }
            continue;
          }
          if (f.type !== 3 || !f.id || !Number.isSafeInteger(f.id)) continue;
          const type = Math.floor(f.id / 2 ** 44), number = f.id % 2 ** 44;
          if (!number || (type !== 2 && type !== 3)) continue;
          const osm = (type === 2 ? "way/" : "relation/") + number;
          if (tags.bridge || (tags.model && !String(tags.model).startsWith(own))) protectedIds.add(osm);
          const polygons = f.loadGeometry(), outline = polygons[0];
          if (!outline || outline.length < 4) continue;
          const ring = outline.map(convert);
          const first = ring[0]!, last = ring[ring.length - 1]!;
          if (first.x === last.x && first.y === last.y) ring.pop();
          const edge = outline.some((p) => Math.min(p.x, p.y) <= -128 || Math.max(p.x, p.y) >= layer.extent + 128);
          const height = typeof tags.height === "number" ? tags.height : undefined;
          const simple = polygons.length === 1 && !edge && !tags.min_height;
          if (candidates.has(osm) && (!simple || candidates.get(osm)!.simple)) continue;
          candidates.set(osm, { osm, ring, height, part: tags.kind !== "building", protected: false, simple });
        }
      }
    }
  }
  for (const b of candidates.values()) b.protected = protectedIds.has(b.osm);
  return { at, roads, shops, buildings: [...candidates.values()] };
}

export async function block(files: DiskFiles, args: Record<string, unknown>) {
  const { name, at, radius = 65, limit = 24, street, ...preview } = args;
  if (!validName(name) || !isPlace(at) || !inNewYork(at) || typeof radius !== "number" || !(radius >= 10 && radius <= 300) ||
      typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 48 ||
      (street !== undefined && (typeof street !== "string" || !street.trim())) ||
      Object.keys(preview).some((k) => !["viewer", "size", "zoom", "darkness", "yaw", "pitch"].includes(k)))
    throw new Error("nyc_block needs name, NYC at [lat,lon], radius 10–300 metres, limit 1–48 and an optional street name.");
  const result = planBlock(await survey(files, at, radius, name), name, radius, limit, street?.trim());
  const { recipe, bearing, sites } = result.project;
  console.log("OSM survey © OpenStreetMap contributors. Selected " + Object.keys(sites!).length +
    ", other eligible houses " + result.remaining + ". Skipped " + JSON.stringify(result.counts));
  return { args: { name, recipe, at, bearing, ...preview }, sites: sites! };
}
