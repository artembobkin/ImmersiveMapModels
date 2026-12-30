// The map's data as a file gives it: what stands and runs round the place
// that is modelled. Two kinds are read, GeoJSON (ids "way/123", as
// osmtogeojson and overpass-turbo write them) and OpenStreetMap's own JSON
// (Overpass, or the API's `map.json`), and both become one GeoJSON
// collection. Nothing is fetched here: whoever models brings the file.

import { readJSON, writeJSON, type Files } from "../project/Files.ts";
import type { Feature, FeatureCollection } from "./TileOsm.ts";

type Position = [number, number];
type Tags = Record<string, string>;

interface Element {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  tags?: Tags;
  nodes?: number[];
  geometry?: ({ lat: number; lon: number } | null)[];
  members?: { type: string; ref: number; role: string; geometry?: ({ lat: number; lon: number } | null)[] }[];
}

/** Where a project keeps the data it was begun with. */
export const mapFile = "map.geojson";

const same = (a: Position | undefined, b: Position | undefined) => !!a && !!b && a[0] === b[0] && a[1] === b[1];
const yes = (tag: string | undefined) => tag !== undefined && tag !== "no";

/** Whether a closed way is a surface and not a line that comes back to its start, as a roundabout does. */
const isArea = (tags: Tags) => yes(tags["area:highway"]) || tags["area"] === "yes" || (tags["area"] !== "no" && tags["highway"] === undefined && tags["barrier"] === undefined);

function contains(ring: readonly Position[], [x, y]: Position): boolean {
  let yes = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) yes = !yes;
  }
  return yes;
}

/** Lines joined end to end into closed rings; null when one stays open. */
function ringsOf(lines: Position[][]): Position[][] | null {
  const left = lines.filter((l) => l.length > 1).map((l) => [...l]), rings: Position[][] = [];
  while (left.length) {
    const ring = left.shift()!;
    while (!same(ring[0], ring.at(-1))) {
      const end = ring.at(-1), i = left.findIndex((l) => same(l[0], end) || same(l.at(-1), end));
      if (i < 0) return null;
      const [next] = left.splice(i, 1);
      ring.push(...(same(next![0], end) ? next! : next!.reverse()).slice(1));
    }
    if (ring.length > 3) rings.push(ring);
  }
  return rings;
}

function fromElements(elements: readonly Element[]): Feature[] {
  const nodes = new Map<number, Position>(), ways = new Map<number, Element>(), out: Feature[] = [];
  for (const e of elements) {
    if (e.type === "node" && e.lon !== undefined && e.lat !== undefined) nodes.set(e.id, [e.lon, e.lat]);
    if (e.type === "way") ways.set(e.id, e);
  }
  /** A line's places, null when the file lacks some of them. */
  const line = (geometry: Element["geometry"], refs: number[] | undefined): Position[] | null => {
    const points = geometry ? geometry.map((p): Position | undefined => (p ? [p.lon, p.lat] : undefined)) : (refs ?? []).map((id) => nodes.get(id));
    return points.length > 1 && points.every((p) => p !== undefined) ? (points as Position[]) : null;
  };
  const add = (e: Element, type: string, coordinates: unknown) => out.push({ type: "Feature", id: `${e.type}/${e.id}`, properties: { ...e.tags }, geometry: { type, coordinates } });
  for (const e of elements) {
    const tags = e.tags;
    if (!tags || !Object.keys(tags).length) continue;
    if (e.type === "node" && nodes.has(e.id)) add(e, "Point", nodes.get(e.id));
    else if (e.type === "way") {
      const points = line(e.geometry, e.nodes);
      if (points) {
        const area = same(points[0], points.at(-1)) && points.length > 3 && isArea(tags);
        add(e, area ? "Polygon" : "LineString", area ? [points] : points);
      } else if (tags["highway"] || tags["area:highway"] || tags["building"] || tags["building:part"]) {
        throw new Error(`Way ${e.id} has a missing node. Ask Overpass for "out geom", or add its nodes to the file.`);
      }
    } else if (e.type === "relation" && tags["type"] === "multipolygon") {
      const of = (inner: boolean) => (e.members ?? []).filter((m) => m.type === "way" && (m.role === "inner") === inner).map((m) => line(m.geometry ?? ways.get(m.ref)?.geometry, ways.get(m.ref)?.nodes));
      const outer = of(false), inner = of(true);
      // One the file has only in part cannot be drawn whole, and half of it would be wrong.
      if ([...outer, ...inner].some((l) => l === null)) continue;
      const rings = ringsOf(outer as Position[][]), holes = ringsOf(inner as Position[][]);
      if (!rings?.length || !holes) continue;
      add(e, "MultiPolygon", rings.map((ring) => [ring, ...holes.filter((h) => contains(ring, h[0]!))]));
    }
  }
  return out;
}

/** A feature's tags as words, those an export keeps in a `tags` of their own among them. */
function tagsOf(properties: Record<string, unknown> | null): Tags {
  const { tags, ...rest } = properties ?? {}, out: Tags = {};
  for (const [k, v] of Object.entries({ ...rest, ...(tags && typeof tags === "object" ? tags : {}) })) if (["string", "number", "boolean"].includes(typeof v)) out[k] = String(v);
  return out;
}

/** The map's data out of a file's text, or out of the JSON it holds. */
export function readMapData(given: unknown): FeatureCollection {
  let data: { features?: Feature[]; elements?: Element[]; remark?: string } | null;
  try {
    data = (typeof given === "string" ? JSON.parse(given.replace(/^\uFEFF/, "")) : given) as typeof data;
  } catch (e) {
    throw new Error("The map's data is not JSON. Give GeoJSON, or OpenStreetMap's JSON (Overpass with [out:json], or the API's map.json).", { cause: e });
  }
  // Overpass says so in a remark when it ran out of time and gave a part.
  if (data?.remark) throw new Error(`The map's data is incomplete: ${data.remark.slice(0, 200)}`);
  if (Array.isArray(data?.elements)) return { type: "FeatureCollection", features: fromElements(data.elements) };
  if (!Array.isArray(data?.features)) throw new Error("The map's data is a GeoJSON FeatureCollection, or OpenStreetMap's JSON with its `elements`.");
  return {
    type: "FeatureCollection",
    features: data.features.map((f) => {
      const properties = tagsOf(f.properties), id = [f.id, properties["@id"], properties["id"]].map(String).find((v) => /^(node|way|relation)\/\d+$/.test(v)) ?? f.id;
      return { type: "Feature", ...(id === undefined ? {} : { id }), properties, geometry: f.geometry };
    }),
  };
}

export const keepMap = (files: Files, map: FeatureCollection): Promise<void> => writeJSON(files, mapFile, map);
export const keptMap = (files: Files): Promise<FeatureCollection | null> => readJSON<FeatureCollection>(files, mapFile);

/** What of the data comes within `radius` metres of a place: a file may be of a whole city. */
export function mapAround(map: FeatureCollection, lat: number, lon: number, radius: number): FeatureCollection {
  const north = radius / 110_574, east = radius / (Math.cos((lat * Math.PI) / 180) * 111_320);
  const near = (coordinates: unknown): boolean => {
    let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
    const walk = (c: unknown): void => {
      if (!Array.isArray(c)) return;
      if (typeof c[0] === "number" && typeof c[1] === "number") [w, s, e, n] = [Math.min(w, c[0]), Math.min(s, c[1]), Math.max(e, c[0]), Math.max(n, c[1])];
      else for (const part of c) walk(part);
    };
    walk(coordinates);
    return w <= lon + east && e >= lon - east && s <= lat + north && n >= lat - north;
  };
  return { type: "FeatureCollection", features: map.features.filter((f) => f.geometry && near(f.geometry.coordinates)) };
}
