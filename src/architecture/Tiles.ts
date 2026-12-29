// Local building tiles. No archive credentials, publication or replacement
// of map buildings. Each owner lives in the tile containing its own origin.
import { bakeFaces, loadArchiveWasm } from "../archive/ArchiveWasm.ts";
import { extent, includeModelBounds, putTogether, readPiece } from "../archive/PieceTile.ts";
import { tileOf } from "../archive/Pieces.ts";
import type { V3 } from "../render/Camera.ts";
import { shadowOf, type NycZoom } from "./Compiler.ts";
import { instances, material, srgb, type Owner } from "./Instances.ts";
import type { House } from "./Layout.ts";
import { rotate, vertex, type Geometry } from "./Mesh.ts";

export interface Level { z: NycZoom; models: Geometry[] }
interface Located extends Owner { latitude: number; longitude: number; fallback: Geometry; caster: Geometry }
const circumference = 40_075_016.686, rad = Math.PI / 180;

function field(number: number, payload: Uint8Array) {
  const tag: number[] = [];
  function put(n: number) {
    while (n >= 128) { tag.push((n & 127) | 128); n >>>= 7; }
    tag.push(n);
  }
  put(number * 8 + 2);
  put(payload.length);
  return Buffer.concat([Buffer.from(tag), payload]);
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
  // Legacy readers get the same inexpensive shadow as an ordinary v7
  // shadow mesh. Metal draws only the placements for an instanced owner.
  const shadow: number[] = [];
  for (const part of owner.caster.parts) for (const i of part.form.indices) shadow.push(...xyz(vertex(part, i).position));
  const piece = readPiece(bakeFaces(z, x, y, owner.id, owner.latitude, owner.longitude, 15, [],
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
    id: z + "/" + h.id, geometry: models[i]!, origin: [h.x, 0, 0], units: 1, cos: 1, sin: 0, height: h.height,
  })));
  // The offline camera uses right, up, south.
  const { lo: a, hi: b } = bounds(owners);
  const lo: V3 = [a[0], a[2], -b[1]], hi: V3 = [b[0], b[2], -a[1]];
  const lib = instances(owners);
  return { lo, hi, instances: Buffer.from(lib.bytes).toString("base64") };
}

export async function buildingTiles(name: string, houses: House[], levels: Level[], at: [number, number], bearing: number) {
  await loadArchiveWasm();
  const [lat, lon] = at, cos = Math.cos(bearing * rad), sin = Math.sin(bearing * rad);
  const metres = circumference * Math.cos(lat * rad);
  const latY = Math.asinh(Math.tan(lat * rad));
  const result = [];
  for (const { z, models } of levels) {
    const side = 2 ** z;
    const cells = new Map<string, { x: number; y: number; owners: Located[] }>();
    const fallback = levels.find((l) => l.z === Math.min(z, 13))!.models;
    houses.forEach((h, i) => {
      const longitude = lon + 360 * h.x * cos / metres;
      const latitude = Math.atan(Math.sinh(latY - 2 * Math.PI * h.x * sin / metres)) / rad;
      const { x, y } = tileOf(latitude, longitude, z);
      const u = (longitude + 180) / 360 * side - x;
      const v = (1 - Math.asinh(Math.tan(latitude * rad)) / Math.PI) * side * 0.5 - y;
      const key = z + "/" + x + "/" + y;
      if (!cells.has(key)) cells.set(key, { x, y, owners: [] });
      cells.get(key)!.owners.push({
        id: "nyc/" + name + "/" + h.id, geometry: models[i]!, fallback: fallback[i]!, latitude, longitude,
        caster: shadowOf(h, z, models[i]!.forms), cos, sin, origin: [u * extent, (1 - v) * extent, 0], height: h.height,
        units: side * extent / (circumference * Math.cos(latitude * rad)),
      });
    });
    for (const [cell, { x, y, owners }] of cells) {
      const immt = putTogether(z, x, y, owners.map((h) => compact(h, z, x, y)))!;
      const { bytes, count, forms, vertices } = instances(owners);
      const shadows = owners.reduce((n, h) => n + h.caster.parts.length, 0);
      result.push({ path: "buildings/2/" + cell + ".mvt", houses: owners.length, count: count - shadows, shadows, forms, vertices,
        data: Buffer.concat([field(16, immt), field(17, bytes)]) });
    }
  }
  return result;
}
