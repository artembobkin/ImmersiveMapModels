// The streets and the shops of the map's data as the NYC surveys read them,
// in the metres of one frame.
import type { Road } from "../architecture/area/Plan.ts";
import type { FeatureCollection, Feature } from "../osm/TileOsm.ts";
import type { Point, TileProjection } from "../osm/TileProjection.ts";

const major = new Set(["trunk", "primary", "secondary", "tertiary"]);
const minor = new Set(["residential", "unclassified", "living_street", "service", "road"]);
const paths = new Set(["pedestrian", "footway", "path", "cycleway", "steps"]);
const on = (tag: unknown) => tag !== undefined && tag !== "no";
const amenities = new Set(["cafe", "fast_food", "restaurant", "bar", "pub", "ice_cream", "pharmacy"]);
const notShops = new Set(["no", "vacant"]);

/** The rings of a surface, each [longitude, latitude] points, its polygons apart. */
export function polygonsOf(f: Feature): number[][][][] {
  const g = f.geometry;
  return g?.type === "Polygon" ? [g.coordinates as number[][][]] : g?.type === "MultiPolygon" ? (g.coordinates as number[][][][]) : [];
}

/** The named streets on the ground, a piece for each of their straight runs; the named paths too when asked. */
export function streets(map: FeatureCollection, frame: TileProjection, withPaths = false): Road[] {
  const out: Road[] = [];
  for (const { properties: t, geometry: g } of map.features) {
    const kind = String(t?.highway ?? "").replace(/_link$/, "");
    if (!t?.name || on(t.tunnel) || on(t.bridge) || !(major.has(kind) || minor.has(kind) || withPaths && paths.has(kind))) continue;
    const lines = (g?.type === "LineString" ? [g.coordinates] : g?.type === "MultiLineString" ? g.coordinates : []) as number[][][];
    for (const line of lines) {
      const points = line.map(p => frame.metres(p[1]!, p[0]!));
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!, b = points[i]!;
        if (Math.hypot(a.x - b.x, a.y - b.y) >= 0.2) out.push({ a, b, name: String(t.name), major: major.has(kind) });
      }
    }
  }
  return out;
}

/** Where a shop or a cafe is: its point, or the middle of its outline. */
export function shops(map: FeatureCollection, frame: TileProjection): Point[] {
  return map.features.flatMap(f => {
    const t = f.properties ?? {};
    if (!(t.shop !== undefined && !notShops.has(String(t.shop))) && !amenities.has(String(t.amenity))) return [];
    const ring = f.geometry?.type === "Point" ? [f.geometry.coordinates as number[]] : polygonsOf(f)[0]?.[0]?.slice(1);
    if (!ring?.length) return [];
    const mean = (k: number) => ring.reduce((sum, p) => sum + p[k]!, 0) / ring.length;
    return [frame.metres(mean(1), mean(0))];
  });
}

/** The buildings a survey is told to leave as they are: a list of OSM ids. */
export function kept(given: unknown): Set<string> {
  if (given === undefined) return new Set();
  if (!Array.isArray(given) || !given.every(v => typeof v === "string" && /^(way|relation)\/[1-9]\d*$/.test(v)))
    throw new Error('Give keep as a list of OSM ids: ["way/123"].');
  return new Set(given as string[]);
}
