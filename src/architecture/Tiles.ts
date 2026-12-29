// Each owner lives in the tile containing its own origin. A surveyed
// building also names its OSM footprint for the map's replacement marks.
import { bakeFaces } from "../archive/pkg/archive_wasm.js";
import { placement, type Place } from "./Project.ts";
import { extent, includeModelBounds, putTogether, readPiece } from "../archive/PieceTile.ts";
import { tileOf } from "../map/TileGrid.ts";
import type { V3 } from "../render/Camera.ts";
import { houseLimit, mapHouse, shadowOf, type HouseZoom, type NycZoom } from "./Compiler.ts";
import { instances, material, srgb, type Owner } from "./Instances.ts";
import type { House } from "./Layout.ts";
import { rotate, vertex, type Geometry } from "./Mesh.ts";

export interface Level { z: NycZoom; models: Geometry[] }
interface Located extends Owner { osm?: string; latitude: number; longitude: number; fallback: Geometry }
const circumference = 40_075_016.686, rad = Math.PI / 180;

function join(a: Uint8Array, b: Uint8Array) {
  const both = new Uint8Array(a.byteLength + b.byteLength);
  both.set(a);
  both.set(b, a.byteLength);
  return both;
}
function field(number: number, payload: Uint8Array) {
  const tag: number[] = [];
  function put(n: number) {
    while (n >= 128) { tag.push((n & 127) | 128); n >>>= 7; }
    tag.push(n);
  }
  put(number * 8 + 2);
  put(payload.length);
  return join(new Uint8Array(tag), payload);
}

// A porch, a fire escape or the rooftop equipment can stand outside
// the painted walls. Bound the real placements in tile coordinates.
function bounds(owners: Owner[]) {
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const owner of owners) for (const p of owner.geometry.parts) {
    const { origin, units } = owner, [ox, oy, oz] = rotate(owner, ...p.origin);
    const c = owner.cos * p.cos - owner.sin * p.sin, s = owner.sin * p.cos + owner.cos * p.sin;
    const positions = p.form.positions;
    for (let i = 0; i < positions.length; i += 3) {
      const a = positions[i]! * p.scale[0], b = positions[i + 2]! * p.scale[2];
      const x = origin[0] + units * (ox + a * c - b * s);
      const y = origin[1] - units * (oz + a * s + b * c);
      const z = origin[2] + units * (oy + positions[i + 1]! * p.scale[1]);
      lo[0] = Math.min(lo[0], x); lo[1] = Math.min(lo[1], y); lo[2] = Math.min(lo[2], z);
      hi[0] = Math.max(hi[0], x); hi[1] = Math.max(hi[1], y); hi[2] = Math.max(hi[2], z);
    }
  }
  return { lo, hi };
}

function compact(owner: Located, z: number, x: number, y: number) {
  // Only the small painted silhouette is baked. It remains the owner of
  // the model's bounds, visibility, selection and shadow in the map.
  const positions: number[] = [], normals: number[] = [], colours: number[] = [], lights: number[] = [];
  const walls: number[] = [], windows: number[] = [], glass: number[] = [], table: number[] = [];
  const palette = new Map<number, number>();
  const xyz = (v: V3): V3 => {
    const [east, up, south] = rotate(owner, ...v);
    return [east, -south, up];
  };
  for (const part of owner.fallback.parts) {
    const [shape, r, g, b] = material(part);
    for (const i of part.form.indices) {
      const { position, normal, colour, u, v } = vertex(part, i);
      positions.push(...xyz(position));
      normals.push(...xyz(normal));
      const key = (colour[0] << 16) | (colour[1] << 8) | colour[2];
      if (!palette.has(key)) {
        palette.set(key, palette.size);
        table.push(...colour.map((c) => srgb[c]!));
      }
      colours.push(palette.get(key)!);
      lights.push(part.lamp);
      // Quantize the same positive room coordinates used by the GPU.
      walls.push(...[u, v].map((c) => shape ? Math.round(c * 256) : 0));
      windows.push(shape);
      glass.push(r, g, b);
    }
  }
  // Surveyed lots already cast via their ordinary extrusion. Only a
  // freestanding design needs its own depth-only parts and v7 shadow.
  const shadow: number[] = [];
  for (const part of owner.caster?.parts ?? []) for (const i of part.form.indices) shadow.push(...xyz(vertex(part, i).position));
  const piece = readPiece(bakeFaces(z, x, y, owner.id, owner.latitude, owner.longitude, 15, owner.osm ? [owner.osm] : [],
    positions, normals, colours, new Uint8Array(colours.length).fill(255), lights, walls, windows, glass, table, shadow));
  if (owner.geometry !== owner.fallback) {
    const { lo, hi } = bounds([owner]);
    includeModelBounds(piece.models[0]!, lo, hi);
  }
  return piece;
}

/** A single library for all zooms of the offline WebGL viewer. */
export function viewerData(houses: House[], levels: Level[]) {
  const owners = levels.flatMap(({ z, models }) => houses.map((h, i): Owner => ({
    id: z + "/" + h.id, geometry: models[i]!, origin: [h.x, -(h.site?.south ?? 0), 0], units: 1,
    cos: Math.cos(h.site?.turn ?? 0), sin: Math.sin(h.site?.turn ?? 0), height: h.height,
  })));
  // The offline camera uses right, up, south.
  const { lo: a, hi: b } = bounds(owners);
  const lo: V3 = [a[0], a[2], -b[1]], hi: V3 = [b[0], b[2], -a[1]];
  const lib = instances(owners);
  return { lo, hi, instances: Buffer.from(lib.bytes).toString("base64") };
}

export function placed(house: House, name: string, at: Place, bearing: number) {
  return { house, ...placement(name, house, at, bearing) };
}
export type Placed = ReturnType<typeof placed>;

export function address(p: Placed, z: NycZoom) {
  const { x, y } = tileOf(p.latitude, p.longitude, z);
  return { z, x, y, cell: z + "/" + x + "/" + y };
}

// Keep neighbouring placements contiguous inside each prototype run.
// The renderer culls Morton-ordered cells (2, 4 or 8 per side). A single
// finer ordering has the same prefixes for all three and for quarters.
function spatialOrder([x, y]: V3) {
  const cell = (v: number) => Math.max(0, Math.min(7, Math.floor(8 * v / extent)));
  const col = cell(x), row = cell(y);
  let key = 0;
  for (let i = 0; i < 3; i++) key |= ((col >> i) & 1) << (2 * i) | ((row >> i) & 1) << (2 * i + 1);
  return key;
}

// One complete model field and one instance stream for all owners of the
// cell. The same writer serves the local export and the server's archive.
export function streams(cell: ReturnType<typeof address>, houses: { place: Placed; geometry: Geometry; fallback: Geometry }[]) {
  const { z, x, y } = cell, side = 2 ** z;
  if (houses.length > houseLimit(z)) throw new Error("Too many procedural houses in " + cell.cell);
  const owners = houses.map(({ place, geometry, fallback }): Located => {
    const { house, latitude, longitude, cos, sin, id, osm } = place;
    const u = (longitude + 180) / 360 * side - x;
    const v = (1 - Math.asinh(Math.tan(latitude * rad)) / Math.PI) * side * 0.5 - y;
    return { id, osm, geometry, fallback, latitude, longitude, cos, sin, height: house.height,
      caster: osm ? undefined : shadowOf(house, z === 13 ? 12 : z, geometry.forms), origin: [u * extent, (1 - v) * extent, 0],
      units: side * extent / (circumference * Math.cos(latitude * rad)) };
  });
  owners.sort((a, b) => spatialOrder(a.origin) - spatialOrder(b.origin));
  const models = putTogether(z, x, y, owners.map((h) => compact(h, z, x, y)))!;
  const { bytes, count, forms, vertices } = instances(owners);
  const shadows = owners.reduce((n, h) => n + (h.caster?.parts.length ?? 0), 0);
  return { path: "buildings/2/" + cell.cell + ".mvt", houses: owners.length, count: count - shadows, shadows, forms, vertices,
    models, instances: bytes };
}

export function pack(cell: Parameters<typeof streams>[0], houses: Parameters<typeof streams>[1]) {
  const { models, instances, ...stats } = streams(cell, houses);
  return { ...stats, data: join(field(16, models), field(17, instances)) };
}

/** At overview scales keep small houses in the ordinary blocks. Estimate
 * the roof and one wall in a 512-pixel Mercator tile. A long, narrow
 * shed should not qualify on its roof alone. Use the same threshold for
 * the entire building, including replacement marks across tile seams. */
export function firstHouseZoom({ house, latitude }: Placed): HouseZoom {
  const span = circumference * Math.cos(latitude * rad);
  const { width, depth, height } = house, side = Math.min(width, depth);
  const area = width * depth + side * height;
  for (const z of [13, 14, 15] as const) {
    const metres = span / (512 * 2 ** z);
    if (side >= 0.9 * metres && height >= 1.1 * metres && area >= 4.5 * metres * metres) return z;
  }
  return 16;
}

export function buildingTiles(name: string, houses: House[], levels: Level[], at: Place, bearing: number) {
  const places = houses.map((h) => placed(h, name, at, bearing));
  const result = [];
  for (const { z } of levels) {
    if (z === 12) continue;
    const cells = new Map<string, { key: ReturnType<typeof address>; items: Parameters<typeof pack>[1] }>();
    const fallback = levels.find((l) => l.z === (z === 13 ? 12 : 13))!.models;
    places.forEach((place, i) => {
      if (z < firstHouseZoom(place)) return;
      const key = address(place, z);
      if (!cells.has(key.cell)) cells.set(key.cell, { key, items: [] });
      cells.get(key.cell)!.items.push({ place, ...mapHouse(place.house, z, fallback[i]!.forms, fallback[i]!) });
    });
    for (const { key, items } of cells.values()) result.push(pack(key, items));
  }
  return result;
}
