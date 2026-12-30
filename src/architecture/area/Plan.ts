// District geometry is measured once in a common east/north frame. Only
// the final mesh is transformed to the individual owner's local metres.
import { p2, signedArea, type P2 } from "../../generator/Vec.ts";
import { contains, area, type Polygon } from "../../generator/geometry/Planar.ts";
import { pointSegmentDistance } from "../../generator/geometry/Measures.ts";

export type Tags = Record<string, string>;
export interface Bounds { x0: number; x1: number; y0: number; y1: number }
export interface Address {
  bin?: string;
  address?: string;
  year?: number;
  floors?: number;
  height?: number;
  use?: string;
  land?: number;
  district?: string;
}
export interface Footprint {
  osm: string;
  tags: Tags;
  polygons: Polygon[];
  bounds: Bounds;
  area: number;
  part: boolean;
  min: number;
  height: number;
  city?: Address;
}
export interface Structure {
  source: Footprint;
  replaces: string[];
  solids: Footprint[];
  bounds: Bounds;
}
export interface Road { a: P2; b: P2; name: string; major: boolean }

export function bounds(points: P2[]): Bounds {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
  }
  return { x0, y0, x1, y1 };
}
export const centre = (b: Bounds) => p2((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
export const corners = (b: Bounds) => [p2(b.x0, b.y0), p2(b.x1, b.y1)];
export const extentOf = (p: Polygon[]) => bounds(p.flatMap(v => v.outer));
export const has = (f: Footprint, p: P2) => p.x >= f.bounds.x0 && p.x <= f.bounds.x1 &&
  p.y >= f.bounds.y0 && p.y <= f.bounds.y1 && f.polygons.some(s => contains(s, p));
export const clamp = (low: number, x: number, high: number) => Math.max(low, Math.min(x, high));

/** A bucket index for exact tests on the few adjacent street segments, lots and walls. */
export class Grid<T> {
  private readonly cells = new Map<number, T[]>();
  constructor(private readonly step: number) {}
  private cell(x: number) { return Math.floor(x / this.step); }
  put(b: Bounds, item: T, pad = 0) {
    for (let x = this.cell(b.x0 - pad); x <= this.cell(b.x1 + pad); x++)
      for (let y = this.cell(b.y0 - pad); y <= this.cell(b.y1 + pad); y++) {
        const id = x * 1_000_000 + y;
        let a = this.cells.get(id);
        if (!a) this.cells.set(id, a = []);
        a.push(item);
      }
  }
  at(p: P2): readonly T[] { return this.cells.get(this.cell(p.x) * 1_000_000 + this.cell(p.y)) ?? []; }
}

export function cleanRing(raw: P2[], hole: boolean) {
  const ring = raw.filter((a, i) => {
    const b = raw[(i + 1) % raw.length]!;
    return Math.hypot(b.x - a.x, b.y - a.y) > 0.002;
  });
  const a = signedArea(ring);
  if (ring.length < 3 || Math.abs(a) < 0.002) return [];
  return (a > 0) === hole ? ring.reverse() : ring;
}

/** Simplify in metres, retaining the jogs and courtyards at street zooms. */
export function simplify(ring: P2[], tolerance: number) {
  if (ring.length < 5) return ring;
  const kept = ring.slice();
  for (let i = 0; i < kept.length && kept.length > 4;) {
    const p = kept[i]!, a = kept[(i + kept.length - 1) % kept.length]!, b = kept[(i + 1) % kept.length]!;
    if (pointSegmentDistance(p, a, b) <= tolerance) kept.splice(i, 1);
    else i++;
  }
  const a = signedArea(kept) / signedArea(ring);
  return a > 0.86 && a < 1.14 ? kept : ring;
}

function match(part: Footprint, outlines: Grid<Footprint>) {
  const at = centre(part.bounds);
  let found: Footprint | undefined;
  for (const b of outlines.at(at)) {
    // An air-rights cantilever can sit over a different, much lower lot.
    if (b.height > 0 && part.min > b.height + 1) continue;
    if (b.area < 0.8 * part.area || (found && found.area < b.area)) continue;
    const { x0, x1, y0, y1 } = part.bounds, box = b.bounds;
    if (x0 < box.x0 - 2 || x1 > box.x1 + 2 || y0 < box.y0 - 2 || y1 > box.y1 + 2) continue;
    let hits = 0, n = 0;
    for (const poly of part.polygons) for (const p of poly.outer) {
      n++;
      const q = p2(p.x + (at.x - p.x) * 0.016, p.y + (at.y - p.y) * 0.016);
      if (has(b, q) || b.polygons.some(o => o.outer.some((a, j) =>
        pointSegmentDistance(p, a, o.outer[(j + 1) % o.outer.length]!) < 0.22))) hits++;
    }
    if (hits >= 0.8 * n) found = b;
  }
  return found;
}

// Sample the union rather than adding areas of overlapping parts. A
// continuous podium and a tower on top of it must count only once.
function coverage(b: Footprint, parts: Footprint[]) {
  const ground = parts.filter(p => p.min <= 0.05);
  if (!ground.length || ground.reduce((s, p) => s + p.area, 0) < b.area * 0.80) return 0;
  const { x0, x1, y0, y1 } = b.bounds;
  let inside = 0, covered = 0;
  for (let i = 1; i <= 768 && inside < 256; i++) {
    const p = p2(x0 + (x1 - x0) * ((i * 0.754877666) % 1), y0 + (y1 - y0) * ((i * 0.569840291) % 1));
    if (!has(b, p)) continue;
    inside++;
    if (ground.some(v => has(v, p))) covered++;
  }
  return covered / Math.max(1, inside);
}

export function structures(volumes: Footprint[], blocked: Set<string>) {
  const grid = new Grid<Footprint>(30);
  for (const v of volumes) if (!v.part) grid.put(v.bounds, v, 2);
  const groups = new Map<Footprint, Footprint[]>();
  for (const v of volumes) {
    const base = v.part ? match(v, grid) ?? v : v;
    if (!groups.has(base)) groups.set(base, []);
    if (base !== v) groups.get(base)!.push(v);
  }
  const buildings: Structure[] = [], protectedGroup: string[] = [];
  for (const [source, parts] of groups) {
    const all = [source, ...parts];
    if (all.some(v => blocked.has(v.osm))) {
      protectedGroup.push(...all.filter(v => !blocked.has(v.osm)).map(v => v.osm));
      continue;
    }
    const solids = parts.slice();
    if (!parts.length || coverage(source, parts) < 0.90) {
      let height = source.height;
      const upper = parts.filter(p => p.min > 0 && p.area > source.area * 0.08);
      if (upper.length) height = Math.min(height, ...upper.map(p => p.min));
      else if (parts.some(p => !p.min && p.area > source.area * 0.18 && p.height < height * 0.8))
        height = Math.min(height, ...parts.filter(p => !p.min && p.area > source.area * 0.1).map(p => p.height));
      solids.unshift(height > source.min + 0.1 && height < source.height ? { ...source, height } : source);
    }
    buildings.push({ source, replaces: all.map(v => v.osm), solids, bounds: bounds(all.flatMap(v => corners(v.bounds))) });
  }
  return { buildings, protectedGroup };
}

export function footprint(osm: string, polygons: Polygon[], tags: Tags, part: boolean, min: number, height: number): Footprint {
  return { osm, polygons, tags, part, area: area(polygons), bounds: extentOf(polygons), min, height };
}
