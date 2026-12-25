// The editor's lighting trial. Work in the model's own metres (Y up) so
// turning the camera, changing zoom or reading the GLB again cannot shuffle
// the lights. A small window has one address. On a sheet of glass the GPU
// interpolates the address across it, dividing it into rooms without cutting
// the original triangles or changing what the daytime pass draws.

import { groups } from "../archive/Panels.ts";
import { roomAddress, roomFinder, type Room } from "./Rooms.ts";
import { Palette } from "../palette/Palette.ts";

/** The material names used by the generator, including the older sided tones. */
export function isWindow(name: string): boolean {
  const plain = Palette.plain(name);
  return Palette.isGlass(plain) || plain.endsWith(".glass");
}

interface Pane {
  faces: number[];
  area: number;
  // Unit horizontal normal and distance of the wall from the model origin.
  nx: number;
  nz: number;
  depth: number;
  // Extents along the wall and up it.
  left: number;
  right: number;
  bottom: number;
  top: number;
}

/** Only neighbouring glass faces in the same plane can make up one pane. */
function panes(positions: Float32Array, glass: readonly number[]): Pane[] {
  const points = new Float64Array(glass.length * 9), normals = new Float64Array(glass.length * 3), area = new Float64Array(glass.length);
  for (let i = 0; i < glass.length; i++) {
    const o = glass[i]! * 9;
    points.set(positions.subarray(o, o + 9), i * 9);
    const x = positions[o]!, y = positions[o + 1]!, z = positions[o + 2]!;
    const ax = positions[o + 3]! - x, ay = positions[o + 4]! - y, az = positions[o + 5]! - z;
    const bx = positions[o + 6]! - x, by = positions[o + 7]! - y, bz = positions[o + 8]! - z;
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const l = Math.hypot(nx, ny, nz);
    area[i] = l / 2;
    // Allow slightly tilted facades, but stop where the glazing curves
    // into the roof. The ribs on a curved roof are not separate rooms.
    if (l > 1e-8 && Math.abs(ny) < 0.2 * l) normals.set([nx / l, ny / l, nz / l], i * 3);
  }
  const ids = groups(points, normals, 0.9999, true);
  const byId = new Map<number, Pane>();
  for (let i = 0; i < glass.length; i++) {
    const id = ids[i]!, face = glass[i]!;
    let pane = byId.get(id);
    if (!pane) {
      const x = normals[id * 3]!, z = normals[id * 3 + 2]!, l = Math.hypot(x, z);
      if (!l) continue;
      const nx = x / l, nz = z / l;
      const depth = positions[face * 9]! * nx + positions[face * 9 + 2]! * nz;
      pane = { faces: [], area: 0, nx, nz, depth, left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity };
      byId.set(id, pane);
    }
    pane.faces.push(face);
    pane.area += area[i]!;
    for (let o = face * 9; o < face * 9 + 9; o += 3) {
      const s = positions[o]! * pane.nz - positions[o + 2]! * pane.nx;
      pane.left = Math.min(pane.left, s);
      pane.right = Math.max(pane.right, s);
      pane.bottom = Math.min(pane.bottom, positions[o + 1]!);
      pane.top = Math.max(pane.top, positions[o + 1]!);
    }
  }
  return [...byId.values()];
}

const frame = 0.3;
const maxWidth = 5.5, maxHeight = 5;
/** Trial dimensions in metres for glass with no frame to mark a room. */
const sectionWidth = 3.6, storeyHeight = 3.6;

/** Join panes across a mullion or transom, without linking a whole row
 * through a succession of narrow frames. Sweep each wall from left to right. */
function windows(panes: Pane[]): Pane[] {
  const walls = new Map<string, Pane[]>(), result: Pane[] = [];
  for (const p of panes) {
    const width = p.right - p.left, height = p.top - p.bottom;
    // Exclude thin returns, narrow vertical fins and small cut-out shapes.
    // Some models even use tinted glass as the colour of individual letters.
    if (width < 0.12 || height < 0.12 || (width < 1.35 && height > maxHeight)) continue;
    if (p.area < width * height * (height <= maxHeight ? 0.72 : 0.25)) continue;
    if (width > maxWidth || height > maxHeight) {
      result.push(p);
      continue;
    }
    const key = `${Math.round(p.nx * 64)},${Math.round(p.nz * 64)}`;
    const wall = walls.get(key) ?? [];
    wall.push(p);
    walls.set(key, wall);
  }
  for (const wall of walls.values()) {
    const active = new Set<Pane>();
    for (const p of wall.sort((a, b) => a.left - b.left || a.bottom - b.bottom)) {
      // Completing the second column of a four-pane window also joins
      // it to the first. Check the enlarged rectangle for another match.
      let joined: boolean;
      do {
        joined = false;
        for (const w of active) {
          if (p.left - w.right > frame) {
            active.delete(w);
            result.push(w);
            continue;
          }
          if (Math.abs(p.depth - w.depth) > 0.18) continue;
          const left = Math.min(w.left, p.left), right = Math.max(w.right, p.right);
          const top = Math.max(w.top, p.top), bottom = Math.min(w.bottom, p.bottom);
          if (right - left > maxWidth || top - bottom > maxHeight) continue;
          const across = Math.abs(p.bottom - w.bottom) < frame && Math.abs(p.top - w.top) < frame;
          const above = Math.abs(p.left - w.left) < frame && Math.abs(p.right - w.right) < frame &&
            Math.max(p.bottom - w.top, w.bottom - p.top) < frame;
          if (!across && !above) continue;
          p.left = left;
          p.right = right;
          p.top = top;
          p.bottom = bottom;
          for (const face of w.faces) p.faces.push(face);
          active.delete(w);
          joined = true;
          break;
        }
      } while (joined);
      active.add(p);
    }
    for (const p of active) result.push(p);
  }
  return result;
}

/** Three floats per vertex. The first two count sections along the facade
 * and floors above ground. The last is the wall's seed, zero for unlit materials
 * and negative for a sign that keeps its own colour or a light said outright (`Rooms.ts`).
 * The glass of the `rooms` the model says is theirs, and only the rest is divided here. */
export function windowLight(id: string, positions: Float32Array, all: readonly number[], rooms: readonly Room[] = []): Float32Array {
  const data = new Float32Array(positions.length);
  const addresses = rooms.map((room) => roomAddress(id, room));
  const roomOf = roomFinder(rooms);
  const glass = rooms.length === 0 ? all : all.filter((face) => {
    // The rooms are in the model's axes: x east, y north, z up.
    const room = roomOf([0, 3, 6].map((c) => [positions[face * 9 + c]!, -positions[face * 9 + c + 2]!, positions[face * 9 + c + 1]!] as const));
    if (room < 0) return true;
    for (let c = 0; c < 9; c += 3) data.set(addresses[room]!, face * 9 + c);
    return false;
  });
  let seed = 0;
  for (let i = 0; i < id.length; i++) seed = Math.imul(seed, 31) + id.charCodeAt(i);
  for (const p of windows(panes(positions, glass))) {
    const width = p.right - p.left, height = p.top - p.bottom;
    // Balcony rails and strips of decorative glass are not lit rooms.
    if (height < 1.05 || width < 0.35) continue;
    // Keep the seed exactly representable as a float. Quantise the wall
    // loosely to allow for a window recess disappearing at a farther zoom.
    const wall = 1 + ((seed ^ Math.imul(Math.round(p.depth / 4), 317) ^
      Math.imul(Math.round(p.nx * 8), 971) ^ Math.imul(Math.round(p.nz * 8), 1733)) & 0x7fffff);
    // Constant addresses sit safely inside a cell, even after interpolation.
    const s = Math.floor((p.left + p.right) / (2 * sectionWidth)) + 0.5;
    const y = Math.floor((p.bottom + p.top) / (2 * storeyHeight)) + 0.5;
    for (const face of p.faces) {
      for (let o = face * 9; o < face * 9 + 9; o += 3) {
        data[o] = width > maxWidth ? (positions[o]! * p.nz - positions[o + 2]! * p.nx) / sectionWidth : s;
        data[o + 1] = height > maxHeight ? positions[o + 1]! / storeyHeight : y;
        data[o + 2] = wall;
      }
    }
  }
  return data;
}
