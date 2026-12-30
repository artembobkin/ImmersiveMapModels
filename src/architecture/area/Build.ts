import { tileOf } from "../../map/TileGrid.ts";
import type { TileProjection } from "../../osm/TileProjection.ts";
import { pointSegmentDistance } from "../../generator/geometry/Measures.ts";
import type { Polygon } from "../../generator/geometry/Planar.ts";
import type { P2 } from "../../generator/Vec.ts";
import { Elevation, Mesh } from "./Mesh.ts";
import { centre, Grid, has, simplify, type Road, type Footprint, type Structure } from "./Plan.ts";
import { design, mix, paintOf, type Design } from "./Style.ts";
import { fixtures, roof, roofRise } from "./Roof.ts";
import { facade } from "./Facade.ts";

export const levels = [13, 14, 15, 16, 17] as const;
export type Level = typeof levels[number];
const error = { 13: 1.4, 14: 0.8, 15: 0.35, 16: 0.15, 17: 0.07 };

export function neighbours(houses: Structure[]) {
  const grid = new Grid<Footprint>(22);
  for (const b of houses) for (const v of b.solids) grid.put(v.bounds, v);
  return grid;
}
function facing(f: Elevation, source: Footprint, roads: Grid<Road>) {
  let score = 0;
  const centre = f.at(f.width / 2, 0);
  const street = (source.tags["addr:street"] ?? "").toLowerCase();
  for (const { a, b, name, major } of roads.at(centre)) {
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
    const parallel = Math.abs((dx * f.dx + dy * f.dy) / len);
    if (parallel < 0.69) continue;
    const ahead = (a.x - centre.x) * f.dy - (a.y - centre.y) * f.dx;
    if (ahead < 0.5) continue;
    const distance = pointSegmentDistance(centre, a, b);
    if (distance > 44) continue;
    const address = street && name.toLowerCase() === street;
    const s = parallel * parallel * (major ? 1.15 : 1) * (address ? 1.55 : 1) * Math.min(1, f.width * 0.22) / (distance + 3.5);
    if (score < s) score = s;
  }
  return score;
}

// Suppress a covered party wall only for the height covered along its
// entire length. Retain upper storeys and windowless return walls.
function visibleBase(f: Elevation, v: Footprint, city: Grid<Footprint>) {
  let base = Infinity;
  for (const fraction of [0.5, 0.07, 0.93]) {
    const p = f.at(f.width * fraction, 0.105);
    let low = v.min;
    for (const other of city.at(p)) {
      if (other !== v && other.min <= v.min + 0.12 && other.height > low && has(other, p)) low = other.height;
    }
    if (low === v.min) return v.min;
    base = Math.min(base, low);
  }
  return base;
}

function volume(mesh: Mesh, body: Footprint, structure: Structure, theme: Design, z: Level,
    roads: Grid<Road>, city: Grid<Footprint>) {
  const v = body;
  const t = v.tags, id = Number(v.osm.split("/")[1]);
  const wall = paintOf(t["building:colour"] ?? t["building:color"]) ?? theme.wall;
  const cap = paintOf(t["roof:colour"] ?? t["roof:color"]) ?? (v === structure.source ? theme.roof : mix(theme.roof, wall, 0.23));
  const canopy = t.building === "roof" || t["building:part"] === "roof" || t.amenity === "shelter";
  let first = true;
  for (const polygon of v.polygons) {
    const p: Polygon = { outer: simplify(polygon.outer, error[z]), holes: polygon.holes.map(h => simplify(h, error[z])) };
    const rise = roofRise(v, p, theme), top = v.height - rise;
    roof(mesh, v, p, rise, cap, z);
    if (v.min > 0.1 && z >= 15) mesh.cap(p, v.min, mix(wall, 0x292739, 0.28), true);
    if (!rise && first && structure.solids.length === 1 && !canopy) fixtures(mesh, p, v, theme, z);
    first = false;
    let best = -1, score = 0;
    const sides: { f: Elevation; base: number; rank: number }[] = [];
    for (const ring of [p.outer, ...p.holes]) for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      const f = new Elevation(mesh, a, b);
      if (f.width < 0.005) continue;
      if (canopy && !rise) {
        f.panel(0, f.width, 0, Math.max(v.min, top - 0.35), top, wall);
        if (!v.min && z >= 15 && i < 12) f.box(0, 0.16, -0.16, 0, 0, Math.max(0, top - 0.35), theme.edge, true);
        continue;
      }
      const base = visibleBase(f, v, city);
      // Keep every building complete when viewed without its neighbour.
      // Set the blind party wall slightly inwards to avoid coplanar faces.
      if (base > v.min + 0.01) f.panel(0, f.width, -0.025, v.min, Math.min(base, top), mix(wall, 0x655948, 0.18));
      if (base > top - 0.01) continue;
      // A low roof upstand separates terraces and keeps the party line
      // readable from above even when adjacent roofs share a colour.
      if (!rise && z >= 16 && f.width > 2.4 && v.height > 6 && !canopy &&
          v.area > 45 && structure.solids.length < 7 && theme.kind !== "chapel") {
        const h = theme.curtain ? 0.23 : 0.31;
        const coping = mix(wall, theme.trim, 0.47);
        f.panel(0, f.width, 0, top, top + h, wall);
        const l = f.at(0, -0.17), r = f.at(f.width, -0.17);
        mesh.wall(r, l, top, top + h, theme.edge);
        if (z >= 17) {
          mesh.triangle([a.x, a.y, top + h], [b.x, b.y, top + h], [r.x, r.y, top + h], coping);
          mesh.triangle([r.x, r.y, top + h], [l.x, l.y, top + h], [a.x, a.y, top + h], coping);
        }
      }
      const rank = z >= 16 && ring === p.outer && f.width > 2.4 && (base < 2 || v.min > 1) ?
        facing(f, structure.source, roads) : 0;
      if (rank > score) { score = rank; best = sides.length; }
      sides.push({ f, base, rank });
    }
    if (canopy && !rise && !v.min && z >= 15) mesh.cap(p, Math.max(0, top - 0.35), cap, true);
    for (let k = 0; k < sides.length; k++) {
      const { f, base, rank } = sides[k]!;
      const street = k === best || (rank > 0.036 && rank > score * 0.62);
      facade(f, v, theme, wall, z, base, top, street, k === best, id + k * 31);
    }
  }
}
export interface Position { latitude: number; longitude: number; origin: P2; scale: number }
export function locate(structure: Structure, frame: TileProjection): Position {
  const origin = centre(structure.source.bounds);
  const [longitude, latitude] = frame.lonLat(origin);
  const scale = Math.cos(latitude * Math.PI / 180) / Math.cos(frame.centre.latitude * Math.PI / 180);
  return { origin, latitude, longitude, scale };
}

export function build(id: string, position: Position, structure: Structure, z: Level, roads: Grid<Road>, city: Grid<Footprint>) {
  const mesh = new Mesh(position.origin, position.scale);
  const style = design(structure.source);
  for (const v of structure.solids) volume(mesh, v, structure, style, z, roads, city);
  const piece = mesh.bake(id, structure.replaces, position.latitude, position.longitude, z);
  return { piece, triangles: mesh.triangles };
}

// Match the decoder's culling grid. Batches adjacent in this order share
// the same coarse tiles and keep the number of remote reads down.
export function order(pos: Position) {
  const { x, y } = tileOf(pos.latitude, pos.longitude, 22);
  let value = 0;
  for (let i = 0; i < 22; i++) value += ((x >> i) & 1) * 4 ** i + (1 - ((y >> i) & 1)) * 2 * 4 ** i;
  return value;
}
