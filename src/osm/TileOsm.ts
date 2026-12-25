// A tile's OSM as the backend cuts it (a GeoJSON FeatureCollection, ids
// "way/123"), read into its buildings, parts and monuments and its named
// streets, in the tile's metres: the editor's `TileBuildings`.

import { BuildingNote } from "../landmarks/BuildingNote.ts";
import { isBuilding, isVolume, OsmBuilding, plotRadius, type Tags } from "./OsmBuilding.ts";
import type { Point, TileProjection } from "./TileProjection.ts";

type Position = number[];

export interface Feature {
  type: "Feature";
  id?: string | number;
  properties: Record<string, unknown> | null;
  geometry: { type: string; coordinates: unknown } | null;
}

export interface FeatureCollection {
  type: "FeatureCollection";
  features: Feature[];
}

export interface Street {
  readonly name: string;
  readonly points: Point[];
}

export class TileOsm {
  constructor(readonly projection: TileProjection, readonly buildings: OsmBuilding[], readonly streets: Street[]) {}

  static read(projection: TileProjection, collection: FeatureCollection): TileOsm {
    const buildings: OsmBuilding[] = [];
    const nodes: OsmBuilding[] = [];
    const streets: Street[] = [];
    const ring = (r: Position[]): Point[] => {
      const pts = r.map((p) => projection.metres(p[1]!, p[0]!));
      const first = pts[0], last = pts[pts.length - 1];
      if (first && last && pts.length > 1 && first.x === last.x && first.y === last.y) pts.pop();
      return pts;
    };
    for (const f of collection.features) {
      if (!f.geometry || f.id === undefined) continue;
      const id = String(f.id);
      const tags = stringTags(f.properties);
      const g = f.geometry;
      if (g.type === "Polygon" || g.type === "MultiPolygon") {
        const part = isVolume(tags);
        const building = part || isBuilding(tags);
        const monument = !building && BuildingNote.isMonument(tags);
        if (!building && !monument) continue;
        const polys = (g.type === "Polygon" ? [g.coordinates] : g.coordinates) as Position[][][];
        const polygons = polys.map((rings) => rings.map(ring)).filter((rings) => (rings[0]?.length ?? 0) >= 3);
        if (polygons.length > 0) buildings.push(new OsmBuilding(id, tags, polygons, part, monument));
      } else if (g.type === "Point" && BuildingNote.isMonument(tags)) {
        const p = g.coordinates as Position;
        const c = projection.metres(p[1]!, p[0]!);
        const disc = Array.from({ length: 16 }, (_, k) => {
          const a = (k / 16) * 2 * Math.PI;
          return { x: c.x + plotRadius * Math.cos(a), y: c.y + plotRadius * Math.sin(a) };
        });
        nodes.push(new OsmBuilding(id, tags, [[disc]], false, true, true));
      } else if (g.type === "LineString" && tags["highway"] !== undefined && tags["name"] !== undefined) {
        const points = (g.coordinates as Position[]).map((p) => projection.metres(p[1]!, p[0]!));
        if (points.length >= 2) streets.push({ name: tags["name"], points });
      }
    }
    // One tagged as a building and as a part of one is a building of its own, and a part when it stands in
    // a larger one.
    const wholes = buildings.filter((b) => isBuilding(b.tags));
    for (const [i, b] of buildings.entries()) {
      if (!b.isPart || !isBuilding(b.tags) || wholes.some((o) => o.id !== b.id && o.area > b.area && o.contains(b.middle))) continue;
      buildings[i] = new OsmBuilding(b.id, b.tags, b.polygons, false);
    }
    // The nodes in the order of their ids, as the editor adds them.
    nodes.sort((a, b) => idNumber(a.id) - idNumber(b.id));
    return new TileOsm(projection, [...buildings, ...nodes], streets);
  }

  /** The named street nearest to a point within `within` metres. */
  nearestStreet(p: Point, within = 200): string | undefined {
    let best: { name: string; d: number } | undefined;
    for (const street of this.streets) {
      for (let k = 0; k + 1 < street.points.length; k++) {
        const a = street.points[k]!, b = street.points[k + 1]!;
        const abx = b.x - a.x, aby = b.y - a.y, len2 = abx * abx + aby * aby;
        const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2)) : 0;
        const d = Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t));
        if (d < within && d < (best?.d ?? Infinity)) best = { name: street.name, d };
      }
    }
    return best?.name;
  }

  /**
   * Everything that is one building with this one, the outline that holds it all first, the rest as its parts: OSM maps
   * a house as an outline and the volumes in it, and at times as buildings that stand in one another. Of two that
   * overlap the smaller belongs to the larger once half of it is inside. Houses that only touch stay apart, and what is
   * under the ground, a garage below a whole block, joins none.
   */
  group(building: OsmBuilding): OsmBuilding[] {
    const solid = this.buildings.filter((b) => !b.point && !b.monument && !b.underground);
    if (!solid.includes(building)) return [building];
    const within = (b: OsmBuilding, o: OsmBuilding) => o.id !== b.id && o.area > b.area && (b.isPart ? o.contains(b.middle) : b.standsIn(o));
    let whole = building;
    for (;;) {
      const over = solid.filter((o) => !o.isPart && within(whole, o)).sort((a, b) => b.area - a.area)[0];
      if (!over) break;
      whole = over;
    }
    const all = [whole];
    // What stands in one that stands in it is of it too.
    for (const o of all) for (const b of solid) if (!all.some((a) => a.id === b.id) && within(b, o)) all.push(b);
    return all.map((b) => (b === whole || b.isPart ? b : new OsmBuilding(b.id, b.tags, b.polygons, true)));
  }

  /** The whole building under a point: the smallest outline holding it and every part standing in that outline. */
  whole(p: Point): OsmBuilding[] {
    const outlines = this.buildings.filter((b) => !b.isPart);
    const smallest = (list: OsmBuilding[]) => list.reduce<OsmBuilding | undefined>((m, b) => (!m || b.area < m.area ? b : m), undefined);
    let outline = smallest(outlines.filter((b) => b.contains(p)));
    if (!outline) {
      const part = smallest(this.buildings.filter((b) => b.contains(p)));
      if (!part) return [];
      outline = smallest(outlines.filter((b) => b.contains(part.middle)));
      if (!outline) return [part];
    }
    const o = outline;
    return [o, ...this.buildings.filter((b) => b.isPart && o.contains(b.middle))];
  }
}

function stringTags(properties: Record<string, unknown> | null): Tags {
  const tags: Tags = {};
  for (const [k, v] of Object.entries(properties ?? {})) if (typeof v === "string") tags[k] = v;
  return tags;
}

function idNumber(id: string): number {
  return Number(id.slice(id.indexOf("/") + 1)) || 0;
}
