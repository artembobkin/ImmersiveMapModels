// A landmark's OSM buildings as landmark.json holds them, in metres around
// its centre, TileKit's `LandmarkSource`: what a recipe's outlines refer to,
// the courtyards its parts leave open, and the starter recipe made from OSM
// alone. The facts the agent's get_landmark reads come from here.

import { isVolume } from "../osm/OsmBuilding.ts";
import { Palette, rgb } from "../palette/Palette.ts";
import type { LandmarkRecipe, Mass } from "./LandmarkRecipe.ts";
import { emptyRecipe, readRecipe } from "./LandmarkRecipe.ts";
import { fixed } from "./Format.ts";
import { type P2, signedArea, mean2 } from "./Vec.ts";
import { type Polygon, area, buffer, intersection, polygon, unaryUnion } from "./geometry/Planar.ts";
import { roofShape } from "./Words.ts";
import { osmLength } from "./Tags.ts";

export interface Building {
  osm: string;
  part: boolean;
  tags: Record<string, string>;
  /** Its polygons, each its outer ring then its holes, in metres east and north of the centre. */
  polygons: P2[][][];
  base: number;
  height: number | undefined;
  /** A monument, not a building: a statue, a sculpture, a vehicle on a pedestal. */
  monument: boolean;
  /** Mapped as a node: its polygon is the plot round it, not a wall. */
  point: boolean;
  plotRadius: number | undefined;
}

/** A courtyard: a ring in metres the parts enclose, open to the sky above its floor. */
export interface Courtyard {
  ring: P2[];
  floor: number;
  /** Twice the ring's area, as the Swift's `abs(signedArea(ring))` gives it. */
  area: number;
  centre: P2;
}

function asObject(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

/** A value read as Swift's `as? [[[[Double]]]]`: the whole of it, or nothing. */
function asOutline(v: unknown): number[][][][] {
  const ok = (x: unknown, depth: number): boolean =>
    depth === 0 ? typeof x === "number" : Array.isArray(x) && x.every((e) => ok(e, depth - 1));
  return ok(v, 4) ? (v as number[][][][]) : [];
}

function asTags(v: unknown): Record<string, string> {
  const o = asObject(v);
  if (!o) return {};
  const entries = Object.entries(o);
  if (!entries.every(([, x]) => typeof x === "string")) return {};
  return Object.fromEntries(entries) as Record<string, string>;
}

const num = (v: unknown): number | undefined => (typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : undefined);

/** Twice the area of a building's outer rings. */
export function buildingArea(b: Building): number {
  return b.polygons.reduce((s, rings) => s + Math.abs(signedArea(rings[0] ?? [])), 0);
}

export class LandmarkSource {
  /** The largest parts a starter recipe takes. */
  static readonly starterMasses = 80;

  readonly name: string;
  /** Longitude and latitude. */
  readonly centre: readonly [number, number];
  readonly altitude: number;
  readonly buildings: readonly Building[];
  /** Said of an object that is no building: how far from its centre it may reach, in metres, and for a thing made up the person's words of it. */
  readonly object: { reach: number; described?: string } | undefined;
  private courtyardsCache: Courtyard[] | undefined;

  constructor(landmark: unknown) {
    const json = asObject(landmark) ?? {};
    this.name = typeof json["name"] === "string" ? json["name"] : "";
    const cRaw = json["centre"];
    const c = Array.isArray(cRaw) && cRaw.every((x) => typeof x === "number") && cRaw.length >= 2 ? (cRaw as number[]) : [0, 0];
    this.centre = [c[0]!, c[1]!];
    this.altitude = typeof json["altitude_m"] === "number" ? json["altitude_m"] : 0;
    const object = asObject(json["object"]), reach = num(object?.["reach"]), described = object?.["described"];
    this.object = reach === undefined ? undefined : { reach, ...(typeof described === "string" ? { described } : {}) };
    const k = Math.cos((c[1]! * Math.PI) / 180) * 111_320.0;
    const metres = (p: number[]): P2 => ({ x: (p[0]! - c[0]!) * k, y: (p[1]! - c[1]!) * 110_574 });
    const list = Array.isArray(json["buildings"]) && json["buildings"].every((b) => asObject(b)) ? (json["buildings"] as unknown[]) : [];
    this.buildings = list.map((raw) => {
      const b = asObject(raw)!;
      const outline = asOutline(b["outline"]);
      return {
        osm: typeof b["osm"] === "string" ? b["osm"] : "",
        part: b["part"] === true,
        tags: asTags(b["tags"]),
        polygons: outline.map((poly) => poly.map((ring) => ring.slice(0, -1).filter((p) => p.length >= 2).map(metres))),
        base: num(b["min_height_m"]) ?? 0,
        height: num(b["height_m"]),
        monument: b["monument"] === true,
        point: b["point"] === true,
        plotRadius: num(b["plot_radius_m"]),
      };
    });
  }

  /** Whether the landmark is a monument (every building of it one). */
  get isMonument(): boolean {
    return this.buildings.length > 0 && this.buildings.every((b) => b.monument);
  }

  /** Its parts, the building itself among them when OSM has it as one too. */
  get parts(): Building[] {
    return this.buildings.filter((b) => b.part || isVolume(b.tags));
  }

  /** An outline's outer ring by its OSM id: its largest polygon's. */
  ring(osm: string): P2[] | undefined {
    const b = this.buildings.find((x) => x.osm === osm);
    if (!b) return undefined;
    let best: P2[][] | undefined;
    for (const p of b.polygons) if (!best || Math.abs(signedArea(best[0]!)) < Math.abs(signedArea(p[0]!))) best = p;
    return best?.[0];
  }

  /** The courtyards: the holes in the union of the footprints of the parts
   * standing above each level (the parts when there are any, else the
   * outlines), the level the ground and then every part's top, a hole's
   * floor the level it first opens at (gaps under 0.6 m closed, a small or
   * narrow hole left out, one found at a level not found again above). */
  get courtyards(): Courtyard[] {
    if (this.courtyardsCache) return this.courtyardsCache;
    const { parts } = this;
    const footprints = parts.length === 0 ? this.buildings : parts;
    const shape = (b: Building): Polygon[] =>
      b.polygons.flatMap((rings) => {
        const outer = rings[0];
        if (!outer || outer.length < 3) return [];
        return [polygon(outer, rings.slice(1).filter((h) => h.length >= 3))];
      });
    const heights = footprints.map((b) => b.height).filter((h): h is number => h !== undefined);
    const tallest = heights.length ? Math.max(...heights) : 0;
    const levels = [0, ...[...new Set(heights)].sort((a, b) => a - b).filter((h) => h < tallest - 3)];
    const found: Courtyard[] = [];
    for (const level of levels) {
      const above = footprints.filter((b) => (b.height ?? 0) > level + 0.5).flatMap(shape);
      if (above.length === 0) continue;
      const joined = buffer(buffer(unaryUnion(above), 0.3), -0.3);
      for (const hole of joined.flatMap((p) => p.holes)) {
        // As GEOS gives a hole: counter-clockwise.
        const ring = signedArea(hole) < 0 ? [...hole].reverse() : hole;
        const open = polygon(ring);
        if (!(Math.abs(signedArea(ring)) >= 60 && area(buffer([open], -4)) > 0)) continue;
        // The same courtyard opens wider at every level above its floor.
        if (found.some((f) => area(intersection([open], [polygon(f.ring)])) > area([open]) * 0.5)) continue;
        found.push({ ring, floor: level, area: Math.abs(signedArea(ring)), centre: mean2(ring) });
      }
    }
    this.courtyardsCache = found;
    return found;
  }

  /** A first recipe from OSM alone: a mass for every part (or outline when
   * there are no parts) from its base to its height, its roof by
   * roof:shape, its colours the palette's nearest to building:colour and
   * roof:colour, windows by its levels, and for a monument a figure on a pedestal. */
  starterRecipe(palette: Palette): LandmarkRecipe {
    const { parts } = this;
    if (this.isMonument) {
      const hs = this.buildings.map((b) => b.height).filter((h): h is number => h !== undefined);
      const h = hs.length ? Math.max(...hs) : 6;
      const json = `{"features": [{"kind": "statue", "shape": "figure", "at": [0, 0], "heading": 180, "base": 0, "pedestal": ${fixed(Math.min(3, h * 0.4), 1)}, "height": ${fixed(Math.max(1, h * 0.6), 1)}, "colour": "lm_dark", "emphasis": true}]}`;
      try {
        return readRecipe(JSON.parse(json));
      } catch {
        return emptyRecipe();
      }
    }
    const taken = [...(parts.length === 0 ? this.buildings : parts)]
      .sort((a, b) => buildingArea(b) - buildingArea(a))
      .slice(0, LandmarkSource.starterMasses);
    const r = emptyRecipe();
    r.masses = taken.map((b) => {
      const top = b.height ?? (b.part ? 10 : 12);
      const m: Mass = {
        id: b.osm,
        outline: b.osm,
        base: b.base,
        top: Math.max(top, b.base + 0.5),
        colour: landmarkColour(b.tags["building:colour"], palette) ?? "lm_cream",
      };
      const osm = b.tags["roof:shape"];
      if (osm !== undefined) {
        const shape = roofShape(osm);
        if (shape !== "flat") {
          const height = osmLength(b.tags["roof:height"]);
          m.roof = { shape, ...(height !== undefined ? { height } : {}), colour: landmarkColour(b.tags["roof:colour"], palette) ?? "lm_green" };
        }
      }
      const levels = osmLength(b.tags["building:levels"]);
      if (levels !== undefined && levels >= 1 && top - b.base > 4) {
        m.windows = { storeys: Math.trunc(levels), spacing: 3.5, width: 1.4, height: 2.2 };
      }
      return m;
    });
    return r;
  }
}

/** The palette's landmark colour nearest to an OSM colour (a name or #hex), never glass: the tag is a wall's or a roof's. */
export function landmarkColour(value: string | undefined, palette: Palette): string | undefined {
  const v = value?.toLowerCase();
  if (!v) return undefined;
  const named: Record<string, string> = {
    white: "#FFFFFF", beige: "#E8D6B2", cream: "#F0E2C0", yellow: "#E8C860",
    orange: "#E39A50", red: "#B54A3C", brown: "#8A5A3C", pink: "#E0A0A0",
    green: "#5E8C74", darkgreen: "#3E5E52", gold: "#D8A93F", grey: "#A8A8A8",
    gray: "#A8A8A8", black: "#303030", silver: "#C0C0C0", blue: "#6080B0",
  };
  const hex = v.startsWith("#") ? v : named[v];
  if (hex === undefined) return undefined;
  const [r, g, b] = rgb(hex);
  const d = (h: string) => {
    const [x, y, z] = rgb(h);
    return (x - r) * (x - r) + (y - g) * (y - g) + (z - b) * (z - b);
  };
  let best: string | undefined;
  let bestD = Infinity;
  for (const [name, h] of palette.landmark) {
    if (Palette.isGlass(name)) continue;
    const dd = d(h);
    if (dd < bestD) {
      best = name;
      bestD = dd;
    }
  }
  return best;
}
