// One building, building part or monument of OpenStreetMap as a tile has
// it: its element, all its tags, its outline in the tile's metres. The
// editor's `OsmBuilding`, with TileKit's reading of lengths and heights.

import type { Point } from "./TileProjection.ts";

export type Tags = Record<string, string>;

/** The plot round a monument mapped as a node, in metres. */
export const plotRadius = 5;

/** A length tag in metres: "12", "12.5 m", "12,5". null if unreadable. */
export function length(value: string | undefined): number | null {
  if (value === undefined) return null;
  let text = value.trim().toLowerCase().replaceAll(",", ".");
  for (const unit of ["m", "meters", "metres"]) {
    if (text.endsWith(unit)) text = text.slice(0, -unit.length).trim();
  }
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/** Where a building or part starts above the ground, metres. */
export function minHeight(tags: Tags): number {
  const h = length(tags["min_height"]);
  if (h !== null) return h;
  const level = length(tags["building:min_level"]);
  return level !== null ? level * 3.4 : 0;
}

const tagged = (tags: Tags, key: string) => tags[key] !== undefined && tags[key] !== "no";
export const isBuilding = (tags: Tags): boolean => tagged(tags, "building");
/** Whether it is a volume of a building: a building:part, or a building that is its own part too (`building=university`, `building:part=base`). */
export const isVolume = (tags: Tags): boolean => tagged(tags, "building:part");

export function signedArea(ring: Point[]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** The winding number of a ring round a point. */
function winding(ring: Point[], p: Point): number {
  let w = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const cross = (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y);
    if (a.y <= p.y) {
      if (b.y > p.y && cross > 0) w += 1;
    } else if (b.y <= p.y && cross < 0) {
      w -= 1;
    }
  }
  return w;
}

export class OsmBuilding {
  constructor(
    /** "way/123", "relation/123" or "node/123". */
    readonly id: string,
    readonly tags: Tags,
    /** Its polygons, each its outer ring then its holes, open (the first point not repeated). */
    readonly polygons: Point[][][],
    /** A building:part, not a whole building. One tagged as both is whole unless it stands in another (`TileOsm.read`). */
    readonly isPart: boolean,
    /** A statue, memorial or obelisk, not a building. */
    readonly monument = false,
    /** An OSM node, its polygon a plot of `plotRadius` round it. */
    readonly point = false,
  ) {}

  get name(): string | undefined {
    return this.tags["name"] ?? this.tags["name:en"];
  }

  /** Its street and number, "Main Street, 12". */
  get address(): string | undefined {
    const street = this.tags["addr:street"], number = this.tags["addr:housenumber"];
    return street !== undefined && number !== undefined ? `${street}, ${number}` : undefined;
  }

  /** What the page calls it: its name, else its address, else "The building". */
  get label(): string {
    return this.name ?? this.address ?? "The building";
  }

  /** Its height in metres, by `height` or `building:levels`. */
  get height(): number | null {
    const h = length(this.tags["height"]);
    if (h !== null) return h;
    const levels = length(this.tags["building:levels"]);
    return levels !== null ? levels * 3.4 : null;
  }

  get minHeight(): number {
    return minHeight(this.tags);
  }

  get area(): number {
    return this.polygons.reduce(
      (sum, rings) => sum + Math.abs(signedArea(rings[0] ?? [])) - rings.slice(1).reduce((s, r) => s + Math.abs(signedArea(r)), 0),
      0,
    );
  }

  contains(p: Point): boolean {
    return this.polygons.some((rings) => rings.reduce((w, r) => w + winding(r, p), 0) !== 0);
  }

  /** Whether it is below the ground. */
  get underground(): boolean {
    return this.tags["location"] === "underground" || (length(this.tags["layer"]) ?? 0) < 0;
  }

  /** Whether at least half of it is inside another, by points spread over it. */
  standsIn(other: OsmBuilding): boolean {
    const corners = (b: OsmBuilding) => b.polygons.flatMap((rings) => rings[0] ?? []), box = (points: Point[]) => {
      const [x, y] = [points.map((p) => p.x), points.map((p) => p.y)];
      return { w: Math.min(...x), e: Math.max(...x), s: Math.min(...y), n: Math.max(...y) };
    };
    const a = box(corners(this)), b = box(corners(other)), steps = 16;
    if (a.w >= b.e || a.e <= b.w || a.s >= b.n || a.n <= b.s) return false;
    let own = 0, shared = 0;
    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < steps; j++) {
        const p = { x: a.w + ((a.e - a.w) * (i + 0.5)) / steps, y: a.s + ((a.n - a.s) * (j + 0.5)) / steps };
        if (!this.contains(p)) continue;
        own++;
        if (other.contains(p)) shared++;
      }
    }
    return own > 0 && shared * 2 >= own;
  }

  /** The middle of its outer rings' corners: where a part stands, to tell the building it belongs to. */
  get middle(): Point {
    const pts = this.polygons.flatMap((rings) => rings[0] ?? []);
    if (pts.length === 0) return { x: 0, y: 0 };
    return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  }

  /** The centroid of its largest outer ring. */
  get centroid(): Point {
    const rings = this.polygons.map((r) => r[0] ?? []);
    let ring: Point[] | undefined;
    for (const r of rings) if (!ring || Math.abs(signedArea(r)) > Math.abs(signedArea(ring))) ring = r;
    if (!ring || ring.length < 3) return this.middle;
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
      const w = p.x * q.y - q.x * p.y;
      a += w;
      cx += (p.x + q.x) * w;
      cy += (p.y + q.y) * w;
    }
    return Math.abs(a) < 1e-9 ? this.middle : { x: cx / (3 * a), y: cy / (3 * a) };
  }
}
