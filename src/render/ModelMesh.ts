// What a render draws: a landmark's triangles in the view's axes (X east,
// Y up, -Z north), each corner with its face's normal and colour, and the
// bounds the cameras frame. Read from a model.glb (each part in its
// palette colour, as the editor's `LandmarkTones`) or made of the
// landmark's OSM buildings as boxes, the editor's `TileLandmark.boxes`
// (its parts when it has any, else its outlines, from min_height to
// height, walls light and roofs grey).

import { shadeAt, type Gradient } from "./Gradient.ts";
import earcut from "earcut";
import { readModelTriangles } from "../archive/ModelTriangles.ts";
import { readModelGlb } from "../generator/ModelGlb.ts";
import type { LandmarkSource } from "../generator/LandmarkSource.ts";
import type { V3 as P3 } from "../generator/Vec.ts";
import { rgb, type Palette } from "../palette/Palette.ts";
import type { V3 } from "./Camera.ts";
import { roomFinder, signAddress } from "./Rooms.ts";
import { isAccent } from "./Accents.ts";
import { uplightByte, uplightFor } from "./Uplight.ts";
import { sheetBars, wallCells, wallSteps, type Storeys } from "./DrawnWalls.ts";
import { lightCodes } from "./WindowLights.ts";
import { isWindow, windowLight } from "./WindowLight.ts";

export interface Mesh {
  /** Three floats a corner, every triangle's own corners. */
  positions: Float32Array;
  normals: Float32Array;
  /** Red, green, blue a corner, 0 to 1. */
  colours: Float32Array;
  /** Room addresses, or for drawn windows the cell coordinates and light override (-1 for the building's profile). */
  lights?: Float32Array;
  /** Window byte and glass RGB at each corner, packed as in the map shader. */
  windows?: Uint32Array;
  lo: V3;
  hi: V3;
}

export function triangles(mesh: Mesh): number {
  return mesh.positions.length / 9;
}

export function centreOf(mesh: Mesh): V3 {
  return [(mesh.lo[0] + mesh.hi[0]) / 2, (mesh.lo[1] + mesh.hi[1]) / 2, (mesh.lo[2] + mesh.hi[2]) / 2];
}

export function sizeOf(mesh: Mesh): V3 {
  return [mesh.hi[0] - mesh.lo[0], mesh.hi[1] - mesh.lo[1], mesh.hi[2] - mesh.lo[2]];
}

/** Triangles in the build's axes (east, north, up), three corners each, with a colour each. */
function make(tris: { corners: readonly P3[]; normals?: readonly P3[] | undefined; colour: [number, number, number] }[]): Mesh {
  const count = tris.reduce((n, t) => n + t.corners.length, 0);
  const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3), colours = new Float32Array(count * 3);
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  let o = 0;
  for (const t of tris) {
    for (let k = 0; k + 2 < t.corners.length; k += 3) {
      // The build's east, north, up to the view's east, up, south.
      const p = [0, 1, 2].map((j) => {
        const c = t.corners[k + j]!;
        return [c.x, c.z, -c.y] as V3;
      });
      const u = [p[1]![0] - p[0]![0], p[1]![1] - p[0]![1], p[1]![2] - p[0]![2]];
      const v = [p[2]![0] - p[0]![0], p[2]![1] - p[0]![1], p[2]![2] - p[0]![2]];
      const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      const l = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
      for (const [j, q] of p.entries()) {
        positions.set(q, o);
        // The corner's own normal where the file has one: a smooth form's.
        const own = t.normals?.[k + j];
        normals.set(own ? [own.x, own.z, -own.y] : [n[0]! / l, n[1]! / l, n[2]! / l], o);
        colours.set(t.colour, o);
        for (let a = 0; a < 3; a++) {
          lo[a] = Math.min(lo[a]!, q[a]!);
          hi[a] = Math.max(hi[a]!, q[a]!);
        }
        o += 3;
      }
    }
  }
  return { positions, normals, colours, lo, hi };
}

const unit = (hex: string): [number, number, number] => rgb(hex).map((c) => c / 255) as [number, number, number];

/** The colours as the model's gradient has them, the view's second axis being up. */
function darkenFoot(positions: Float32Array, colours: Float32Array, gradient: Gradient): void {
  for (let o = 0; o < colours.length; o += 3) {
    const shade = shadeAt(gradient, positions[o + 1]!);
    for (let k = 0; k < 3; k++) colours[o + k]! *= shade;
  }
}

/** The colours the rooms are told apart by (`showRooms`), and the glass no room was said for. */
const roomColours = ["#E6194B", "#3CB44B", "#FFE119", "#4363D8", "#F58231", "#42D4F4", "#F032E6", "#BFEF45", "#FABED4", "#469990", "#9A6324", "#800000"].map(unit);
const roomless = unit("#FFFFFF");

/** A model.glb's triangles, each part in its palette colour; with `showRooms`, the glass of each room in a colour of its own, what is not said white, and all the rest dark. */
export function meshFromGlb(glb: Uint8Array, palette: Palette, modelId?: string, showRooms = false, storeys?: Storeys): Mesh {
  const { parts, rooms, gradient, accents, uplights, drawn } = readModelGlb(glb);
  const mesh = make(parts.map((p) => ({ corners: p.tris, normals: p.normals, colour: unit(palette.hexAny(p.colour) ?? "#D4D0CA") })));
  if (showRooms) {
    const roomOf = roomFinder(rooms);
    let face = 0;
    for (const part of parts) {
      for (let t = 0; t < part.tris.length; t += 3, face++) {
        const room = isWindow(part.colour) ? roomOf([0, 1, 2].map((c) => [part.tris[t + c]!.x, part.tris[t + c]!.y, part.tris[t + c]!.z] as const)) : null;
        const colour = room === null ? [0.3, 0.3, 0.32] : room < 0 ? roomless : roomColours[room % roomColours.length]!;
        for (let c = 0; c < 9; c++) mesh.colours[face * 9 + c] = colour[c % 3]!;
      }
    }
  }
  if (!showRooms && (modelId !== undefined || storeys)) {
    const glass: number[] = [], trim: number[] = [], names: string[] = [];
    // Both layouts use the model's east, north, up axes.
    const wash = modelId !== undefined && uplights.length ? uplightFor(uplights) : undefined;
    const xyz = new Float32Array(wash || parts.some((p) => isWindow(p.colour)) ? mesh.positions.length : 0);
    let face = 0;
    for (const part of parts) {
      const pane = isWindow(part.colour);
      for (let j = 0; j < part.tris.length; j += 3, face++) {
        if (pane) glass.push(face);
        else if (accents.length && isAccent(accents, part.colour, part.tris[j]!.z, part.tris[j + 1]!.z, part.tris[j + 2]!.z)) trim.push(face);
        if (!wash && !pane) continue;
        names[face] = part.colour;
        for (let c = 0; c < 3; c++) {
          const v = part.tris[j + c]!, o = face * 9 + c * 3;
          xyz[o] = v.x;
          xyz[o + 1] = v.y;
          xyz[o + 2] = v.z;
        }
      }
    }
    const layout = wallCells(xyz, glass, names, modelId ?? "", drawn, rooms, storeys ?? {});
    mesh.lights = modelId === undefined ? new Float32Array(mesh.positions.length) :
      windowLight(modelId, mesh.positions, glass.filter((t) => !layout.has(t)), rooms);
    for (const t of trim) for (let c = 0; c < 3; c++) mesh.lights[t * 9 + 3 * c + 2] = signAddress - 1 - lightCodes.sign;
    if (layout.size || wash) {
      mesh.windows = new Uint32Array(mesh.positions.length / 3);
      if (wash) for (let t = 0; t < face; t++) {
        if (mesh.lights[t * 9 + 2] !== 0 || layout.has(t)) continue;
        const light = wash(names[t]!, xyz, t * 9, 0);
        if (!light) continue;
        const tint = light.tint;
        for (let c = 0; c < 3; c++) {
          const i = t * 3 + c;
          mesh.windows[i] = uplightByte | (tint[0]! << 8) | (tint[1]! << 16) | (tint[2]! << 24);
          mesh.lights[i * 3 + 1] = light.rows[c]! / wallSteps;
        }
      }
      for (const [t, wall] of layout) {
        const [r, g, b] = rgb(palette.hexAny(names[t]!) ?? "#D4D0CA");
        const bars = wall.wall ? unit(palette.hexAny(wall.wall) ?? "#D4D0CA") : [r, g, b].map((v) => Math.round(v * sheetBars) / 255);
        for (let c = 0; c < 3; c++) {
          const i = t * 3 + c;
          mesh.windows[i] = wall.window | (r << 8) | (g << 16) | (b << 24);
          mesh.colours.set(bars, i * 3);
          mesh.lights.set([wall.cells[c * 2]! / wallSteps, wall.cells[c * 2 + 1]! / wallSteps, wall.light ?? -1], i * 3);
        }
      }
    }
  }
  if (gradient && !showRooms) darkenFoot(mesh.positions, mesh.colours, gradient);
  return mesh;
}

/**
 * A model file's triangles in the colours the file itself gives its materials: a model of the library seen by
 * anyone, with no project and so no palette of its tile (the catalogue's page, models/main.ts).
 */
export function meshFromModel(glb: Uint8Array): Mesh {
  const { corners, normals: given, material, materials, gradient } = readModelTriangles(glb);
  const count = corners.length / 3;
  const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3), colours = new Float32Array(count * 3);
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < count / 3; t++) {
    const o = t * 9;
    // The build's east, north, up to the view's east, up, south.
    for (let c = 0; c < 3; c++) {
      const q: V3 = [corners[o + c * 3]!, corners[o + c * 3 + 2]!, -corners[o + c * 3 + 1]!];
      positions.set(q, o + c * 3);
      for (let a = 0; a < 3; a++) {
        lo[a] = Math.min(lo[a]!, q[a]!);
        hi[a] = Math.max(hi[a]!, q[a]!);
      }
    }
    const base = materials[material[t]!]?.base ?? [212, 208, 202];
    for (let c = 0; c < 3; c++) {
      normals.set([given[o + c * 3]!, given[o + c * 3 + 2]!, -given[o + c * 3 + 1]!], o + c * 3);
      colours.set([base[0] / 255, base[1] / 255, base[2] / 255], o + c * 3);
    }
  }
  if (gradient) darkenFoot(positions, colours, gradient);
  return { positions, normals, colours, lo, hi };
}

/** The landmark's OSM buildings as boxes: walls light, roofs grey. */
export function meshFromBoxes(source: LandmarkSource): Mesh {
  const { parts } = source;
  const walls: P3[] = [], roofs: P3[] = [];
  for (const b of parts.length ? parts : source.buildings) {
    const base = b.base, top = Math.max(b.height ?? (b.part ? 10 : 12), base + 0.5);
    for (const rings of b.polygons) {
      const kept = rings.filter((r) => r.length >= 3);
      if (kept.length === 0) continue;
      // Each ring's walls, facing out whichever way it is wound.
      for (const ring of kept) {
        let s = 0;
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i]!, c = ring[(i + 1) % ring.length]!;
          s += a.x * c.y - a.y * c.x;
        }
        const outer = ring === kept[0];
        const ccw = s > 0 === outer;
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i]!, c = ring[(i + 1) % ring.length]!;
          if (a.x === c.x && a.y === c.y) continue;
          const [p, q] = ccw ? [a, c] : [c, a];
          walls.push({ x: p.x, y: p.y, z: base }, { x: q.x, y: q.y, z: base }, { x: q.x, y: q.y, z: top });
          walls.push({ x: p.x, y: p.y, z: base }, { x: q.x, y: q.y, z: top }, { x: p.x, y: p.y, z: top });
        }
      }
      // The top and the foot, triangulated with the holes.
      const flat: number[] = [], holes: number[] = [];
      const all = kept.flat();
      kept.forEach((r, k) => {
        if (k > 0) holes.push(flat.length / 2);
        for (const p of r) flat.push(p.x, p.y);
      });
      const idx = earcut(flat, holes);
      for (let i = 0; i + 2 < idx.length; i += 3) {
        const [a, c, d] = [all[idx[i]!]!, all[idx[i + 1]!]!, all[idx[i + 2]!]!];
        const up = (c.x - a.x) * (d.y - a.y) - (c.y - a.y) * (d.x - a.x) > 0;
        const [p, q, r] = up ? [a, c, d] : [a, d, c];
        roofs.push({ x: p.x, y: p.y, z: top }, { x: q.x, y: q.y, z: top }, { x: r.x, y: r.y, z: top });
        roofs.push({ x: p.x, y: p.y, z: base }, { x: r.x, y: r.y, z: base }, { x: q.x, y: q.y, z: base });
      }
    }
  }
  return make([{ corners: walls, colour: [0.86, 0.84, 0.8] }, { corners: roofs, colour: [0.66, 0.66, 0.7] }]);
}

/** The ground under a model: a square a little below its foot, its corners as two triangles. */
export function ground(mesh: Mesh): Float32Array {
  const c = centreOf(mesh);
  const r = Math.max(mesh.hi[0] - mesh.lo[0], mesh.hi[2] - mesh.lo[2]) * 1.5 + 40;
  const y = mesh.lo[1] - 0.02;
  const out: number[] = [];
  for (const [x, z] of [[-1, -1], [-1, 1], [1, 1], [-1, -1], [1, 1], [1, -1]] as const) out.push(c[0] + x * r, y, c[2] + z * r);
  return Float32Array.from(out);
}
