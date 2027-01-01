// Guard the map-scale view, using actual geometry rather than guessing
// what the agent's JavaScript means. A glazed roof is not a window row.

import type { ModelZoom } from "../archive/ModelZooms.ts";
import { cross3, dot3, len3, sub3, type P2 } from "../generator/Vec.ts";
import { outward } from "../generator/Plan.ts";
import type { Face } from "../generator/model/Model.ts";
import { isWindow } from "../render/WindowLight.ts";
import type { Built } from "./Assemble.ts";

/** A large glazed elevation must not disappear behind the total area of
 * the other sides. Allow adjacent bearings to share a pane at corners. */
const directions = ["east", "north-east", "north", "north-west", "west", "south-west", "south", "south-east"];
function glassArea(model: Built) {
  let area = 0;
  const sides = directions.map(() => 0);
  for (const [colour, vertices] of model.tris) {
    if (!isWindow(colour)) continue;
    for (let i = 0; i < vertices.length; i += 3) {
      const a = vertices[i]!;
      const n = cross3(sub3(vertices[i + 1]!, a), sub3(vertices[i + 2]!, a));
      const upright = Math.hypot(n.x, n.y);
      if (upright <= 2 * Math.abs(n.z)) continue;
      area += upright / 2;
      const index = (Math.round(Math.atan2(n.y, n.x) * 4 / Math.PI) + 8) % 8;
      sides[index] = sides[index]! + upright / 2;
    }
  }
  return { area, sides };
}

export function missingGlazing(models: ReadonlyMap<ModelZoom, Built>): string[] {
  const near = glassArea(models.get(16)!);
  if (near.area < 8) return []; // One small pane, a lantern or a sign can disappear.
  const issues: string[] = [];
  for (const zoom of [13, 14, 15] as const) {
    const far = glassArea(models.get(zoom)!);
    const missing = directions.filter((_, i) => {
      const area = near.sides[i]!;
      if (area < Math.max(24, 0.12 * near.area)) return false;
      const neighbours = far.sides[(i + 7) % 8]! + far.sides[i]! + far.sides[(i + 1) % 8]!;
      return neighbours < 0.04 * area;
    });
    if (far.area < near.area * 0.04 || missing.length) {
      const where = missing.length ? " on the " + missing.join(", ") + " side" : "";
      issues.push(`zoom ${zoom} loses the facade glazing${where}. Keep the body and openings from zoom 13. Give repeated groups once for all zooms, without a b.zoom >= 15 guard`);
    }
  }
  return issues;
}

/** The common mistake of sticking small glass boxes on a wall. Look at
 * whole solids before union so that a window cut into a bay, the edge of
 * a curtain wall and a projecting shopfront do not count as such a row. */
export function raisedPanes(faces: readonly Face[], outline: readonly P2[], balconies: ReadonlySet<number>): number[] {
  const panes = new Map<number, Face[]>();
  for (const face of faces) {
    if (!isWindow(face.colour) || balconies.has(face.solid)) continue;
    const solid = panes.get(face.solid);
    if (solid) solid.push(face);
    else panes.set(face.solid, [face]);
  }
  if (panes.size < 3) return [];
  for (const face of faces) if (!isWindow(face.colour)) panes.delete(face.solid);
  const counts = new Map<number, number>();
  const walls = outline.map((p, i) => {
    const q = outline[(i + 1) % outline.length]!;
    return { p, normal: outward(p, q), length: Math.hypot(q.x - p.x, q.y - p.y) };
  });
  for (const pane of panes.values()) {
    if (pane.length !== 12) continue;
    const points = pane.flatMap((f) => [f.a, f.b, f.c]);
    const z = points.map((p) => p.z);
    const height = Math.max(...z) - Math.min(...z);
    if (height < 0.7 || height > 4.5) continue;
    for (const [index, { p, normal: n, length }] of walls.entries()) {
      const depth = (q: P2) => (q.x - p.x) * n.x + (q.y - p.y) * n.y;
      if (Math.abs(depth(points[0]!)) > 0.55) continue;
      const d = points.map(depth), front = Math.max(...d), back = Math.min(...d);
      if (front < 0.08 || front > 0.55 || back > 0.12 || front - back > 0.45) continue;
      const s = points.map((q) => (q.y - p.y) * n.x - (q.x - p.x) * n.y);
      const left = Math.min(...s), right = Math.max(...s);
      if (left < 0 || right > length || right - left < 0.5 || right - left > 3.5) continue;
      counts.set(index, (counts.get(index) ?? 0) + 1);
      break;
    }
  }
  return [...counts].filter(([, count]) => count >= 3).map(([wall]) => wall);
}

/** From these a wall with nothing on it is bare: how long it runs and how high it stands, in metres. */
const bareLength = 12, bareHeight = 4;
/** How far a window or a pilaster reaches: a wall this near to one is not bare, along it and up it. */
const reach = { along: 5, up: 6 };
/** Thinner than this, in metres, a solid is a wall and not a house. */
const wallThickness = 7;

/**
 * The stretches of wall with nothing drawn on them, in words, whatever side they are on, a courtyard's
 * too. Anything at all is enough: glass, a door, a panel of another colour, a niche, a pilaster. A
 * cornice or a plinth along the whole wall is not. A wall that stands by itself, a fortress's, is no
 * side of a house, and is left as it is. `finest` is zoom 16's model where `model` is zoom 14's.
 */
export function bareWalls(model: Built, finest?: Built): string[] {
  // An iron tower or a spire, with no glass up close, is a plain solid at zoom 14: it has no windows to lose.
  if (finest && glassArea(finest).area === 0) return [];
  interface Upright { colour: string; angle: number; d: number; h: number; t0: number; t1: number; z0: number; z1: number; area: number; p: [number, number][] }
  const steps = 72, byAngle = new Map<number, Upright[]>();
  for (const [colour, vertices] of model.tris) {
    for (let i = 0; i < vertices.length; i += 3) {
      const three = [vertices[i]!, vertices[i + 1]!, vertices[i + 2]!] as const;
      const n = cross3(sub3(three[1], three[0]), sub3(three[2], three[0])), flat = Math.hypot(n.x, n.y);
      if (flat < 1e-6 || flat <= 5 * Math.abs(n.z)) continue;
      const angle = ((Math.round((Math.atan2(n.y, n.x) * steps) / (2 * Math.PI)) % steps) + steps) % steps;
      const a = (angle * 2 * Math.PI) / steps, x = n.x / flat, y = n.y / flat;
      // Along the wall and up it, by the face's own direction: its angle is rounded only to put like with like.
      const p = three.map((q): [number, number] => [-q.x * Math.sin(a) + q.y * Math.cos(a), q.z]);
      const t = p.map((q) => q[0]), z = p.map((q) => q[1]);
      // How far out its plane is, a leaning wall's too, and how far out it stands on the ground, to say where.
      const l = len3(n), d = dot3(n, three[0]) / l;
      const face = { colour, angle, d, h: three[0].x * x + three[0].y * y, t0: Math.min(...t), t1: Math.max(...t), z0: Math.min(...z), z1: Math.max(...z), area: flat / 2, p };
      const same = byAngle.get(angle);
      if (same) same.push(face);
      else byAngle.set(angle, [face]);
    }
  }
  const found: string[] = [];
  for (const [angle, faces] of byAngle) {
    faces.sort((a, b) => a.d - b.d);
    for (let from = 0, to = 0; from < faces.length; from = to) {
      for (to = from + 1; to < faces.length && faces[to]!.d - faces[to - 1]!.d < 0.05; to++);
      const plane = faces.slice(from, to), areas = new Map<string, number>();
      for (const f of plane) if (!isWindow(f.colour)) areas.set(f.colour, (areas.get(f.colour) ?? 0) + f.area);
      const main = [...areas].sort((a, b) => b[1] - a[1])[0];
      if (!main || main[1] < bareLength * bareHeight) continue;
      const wall = plane.filter((f) => f.colour === main[0]), d = wall[0]!.d;
      const t0 = Math.min(...wall.map((f) => f.t0)), t1 = Math.max(...wall.map((f) => f.t1)), z0 = Math.min(...wall.map((f) => f.z0)), z1 = Math.max(...wall.map((f) => f.z1));
      const wide = Math.ceil(t1 - t0), high = Math.ceil(z1 - z0);
      if (wide < bareLength || high < bareHeight || wide * high > 1e6) continue;
      const cells = new Uint8Array(wide * high);
      const over = (a0: number, a1: number, b0: number, b1: number, mark: (cell: number, t: number, z: number) => void) => {
        for (let i = Math.max(0, Math.floor(a0 - t0)); i < Math.min(wide, Math.ceil(a1 - t0)); i++) {
          for (let k = Math.max(0, Math.floor(b0 - z0)); k < Math.min(high, Math.ceil(b1 - z0)); k++) mark(k * wide + i, t0 + i + 0.5, z0 + k + 0.5);
        }
      };
      for (const f of wall) {
        over(f.t0, f.t1, f.z0, f.z1, (cell, t, z) => {
          const sides = f.p.map(([x, y], i) => {
            const [u, v] = f.p[(i + 1) % 3]!;
            return (u - x) * (z - y) - (v - y) * (t - x);
          });
          if (sides.every((s) => s >= -1e-6) || sides.every((s) => s <= 1e-6)) cells[cell] = 1;
        });
      }
      for (const f of faces) {
        const off = f.d - d;
        if (off < -1.2 || off > 2 || (Math.abs(off) < 0.05 && f.colour === main[0])) continue;
        // A wall behind or before this one is no ornament of it, and a band along the whole of it leaves it as bare.
        if (!isWindow(f.colour) && (f.t1 - f.t0 > 10 || f.z1 - f.z0 < 0.5)) continue;
        over(f.t0 - reach.along, f.t1 + reach.along, f.z0 - reach.up, f.z1 + reach.up, (cell) => { cells[cell] = 0; });
      }
      // The longest run of columns bare for the height of a storey and more.
      let best = [0, 0], start = -1;
      for (let i = 0; i <= wide; i++) {
        let bare = 0;
        for (let k = 0; i < wide && k < high; k++) bare += cells[k * wide + i]!;
        if (bare >= bareHeight) {
          if (start < 0) start = i;
          if (i + 1 - start > best[1]! - best[0]!) best = [start, i + 1];
        } else start = -1;
      }
      const length = best[1]! - best[0]!;
      if (length < bareLength) continue;
      const a = (angle * 2 * Math.PI) / steps, t = t0 + (best[0]! + best[1]!) / 2;
      // Its other side close behind, looking the other way: along it the two run opposite ways.
      const back = (byAngle.get((angle + steps / 2) % steps) ?? []).filter((f) => f.colour === main[0] && d + f.d > 0.1 && d + f.d < wallThickness && f.t1 > -t - length / 2 && f.t0 < -t + length / 2);
      if (back.reduce((sum, f) => sum + f.area, 0) > 0.5 * length * bareHeight) continue;
      found.push(`${length} m of the wall facing ${directions[Math.round((angle * 8) / steps) % 8]} about x ${Math.round(wall[0]!.h * Math.cos(a) - t * Math.sin(a))}, y ${Math.round(wall[0]!.h * Math.sin(a) + t * Math.cos(a))}`);
    }
  }
  return found;
}
