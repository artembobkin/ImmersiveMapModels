// The lights of a model's windows baked into its piece. What the agent's previews work out as
// they draw (`render/SoftwareRenderer.ts`) is said here once and for all: the code of a
// light for each window, read by the engines from each corner of the glass and looked up in their
// style's table of when it is on and in what colour.
//
// A window is of one light and its faces take it as they are. A sheet of
// glass is many rooms: each lit one is a pane of its own laid a little
// before the sheet, in the same glass, so the day looks as it did, no wall
// is cut and an unlit room costs nothing.

import { codeOf, isKept, type Room } from "../render/Rooms.ts";
import { isWindow, windowLight } from "../render/WindowLight.ts";
import { lightCodes, roomGap as gap, roomHash, roomLight } from "../render/WindowLights.ts";
import { isAccent, type Accent } from "../render/Accents.ts";
import type { WindowProfile } from "../render/WindowProfile.ts";
import type { ModelZoom } from "./ModelZooms.ts";

/** The share of the lit rooms kept at each zoom: from afar fewer lights, not larger ones. */
const keptAt: Readonly<Record<ModelZoom, number>> = { 16: 1, 15: 1, 14: 0.7, 13: 0.45 };
/** The most triangles the panes of light add at zoom 13, where a whole model has 50: a few lights, the same ones each time. */
const farthestLights = 12;
/** The narrowest strip of a room lit, of the room: what a sheet's edge leaves of one is no window. */
const narrowest = 0.12;
/** How far before the glass a pane of light lies, in metres: more where the map is coarser. */
const offs: Readonly<Record<ModelZoom, number>> = { 16: 0.06, 15: 0.08, 14: 0.16, 13: 0.3 };

export interface Faces {
  /** Nine a triangle: its corners in the model's own metres, Z up, and their normals. */
  pos: number[];
  nor: number[];
  names: string[];
}

/** The faces that take a light, with its code a triangle. */
export interface LitFaces extends Faces {
  codes: number[];
}

/** A corner of a pane being cut: its room's address, then its place and normal. */
type Corner = number[];

/** What is left of a convex polygon where the k-th number of its corners is over (or under) a value. */
function kept(polygon: Corner[], k: number, value: number, over: boolean): Corner[] {
  const out: Corner[] = [];
  const side = (c: Corner) => (over ? c[k]! - value : value - c[k]!);
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length]!, da = side(a), db = side(b);
    if (da >= 0) out.push(a);
    if (da * db < 0) out.push(a.map((v, n) => v + ((b[n]! - v) * da) / (da - db)));
  });
  return out;
}

/**
 * The model's faces parted into those with no light and those of a light. `up` is the height its ground stands at.
 * `rooms` are those the model says.
 */
export function litWindows(faces: Faces, id: string, profile: WindowProfile, zoom: ModelZoom, up = 0, rooms: readonly Room[] = [], accents: readonly Accent[] = []): { unlit: Faces; lit: LitFaces } {
  const glass = faces.names.flatMap((name, t) => (isWindow(name) ? [t] : []));
  const lit: LitFaces = { pos: [], nor: [], names: [], codes: [] };
  if ((!glass.length && !accents.length) || profile === "off") return { unlit: faces, lit };
  // The addresses are worked out in the GLB's own axes, Y up, as the previews have them.
  const turned = new Float32Array(faces.pos.length);
  for (let i = 0; i < faces.pos.length; i += 3) turned.set([faces.pos[i]!, faces.pos[i + 2]! - up, -faces.pos[i + 1]!], i);
  const address = windowLight(id, turned, glass, rooms);
  const unlit: Faces = { pos: [], nor: [], names: [] };
  const copy = (to: Faces, t: number) => {
    for (let i = t * 9; i < t * 9 + 9; i++) {
      to.pos.push(faces.pos[i]!);
      to.nor.push(faces.nor[i]!);
    }
    to.names.push(faces.names[t]!);
  };
  const off = offs[zoom];
  const isGlass = new Set(glass);
  // The panes of light, by their room, and how wide and high the glass shows each room.
  const found: { t: number; code: number; room: string; corners: Corner[]; sides: boolean[] }[] = [];
  const extents = new Map<string, [number, number, number, number]>();
  for (let t = 0; t < faces.names.length; t++) {
    const o = t * 9, wall = address[o + 2]!;
    if (accents.length && !isGlass.has(t) && isAccent(accents, faces.names[t]!, turned[o + 1]!, turned[o + 4]!, turned[o + 7]!)) {
      copy(lit, t);
      lit.codes.push(lightCodes.sign);
      continue;
    }
    const said = isGlass.has(t) ? codeOf(wall) : null;
    if (said !== null && (said === lightCodes.stairs || isKept(address[o]!, address[o + 1]!, keptAt[zoom]))) {
      copy(lit, t);
      lit.codes.push(said);
      continue;
    }
    if (!isGlass.has(t) || wall <= 0) {
      copy(unlit, t);
      continue;
    }
    const varies = [0, 1].map((k) => address[o + k] !== address[o + 3 + k] || address[o + k] !== address[o + 6 + k]);
    if (profile === "retail" || (!varies[0] && !varies[1])) {
      const code = roomLight(profile, address[o]!, address[o + 1]!, wall, keptAt[zoom]);
      if (code === null) copy(unlit, t);
      else {
        copy(lit, t);
        lit.codes.push(code);
      }
      continue;
    }
    copy(unlit, t);
    const corners: Corner[] = [0, 1, 2].map((c) => [
      address[o + c * 3]!, address[o + c * 3 + 1]!,
      ...faces.pos.slice(t * 9 + c * 3, t * 9 + c * 3 + 3), ...faces.nor.slice(t * 9 + c * 3, t * 9 + c * 3 + 3),
    ]);
    const first = [0, 1].map((k) => Math.floor(Math.min(...corners.map((c) => c[k]!))));
    const last = [0, 1].map((k) => Math.floor(Math.max(...corners.map((c) => c[k]!))));
    for (let x = first[0]!; x <= last[0]!; x++) {
      const column = varies[0] ? kept(kept(corners, 0, x + gap[0], true), 0, x + 1 - gap[0], false) : corners;
      if (column.length < 3) continue;
      for (let y = first[1]!; y <= last[1]!; y++) {
        const code = roomLight(profile, x + 0.5, y + 0.5, wall, keptAt[zoom]);
        if (code === null) continue;
        const room = varies[1] ? kept(kept(column, 1, y + gap[1], true), 1, y + 1 - gap[1], false) : column;
        if (room.length < 3) continue;
        const key = `${wall},${x},${y}`, e = extents.get(key) ?? [Infinity, -Infinity, Infinity, -Infinity];
        for (const c of room) {
          e[0] = Math.min(e[0], c[0]!);
          e[1] = Math.max(e[1], c[0]!);
          e[2] = Math.min(e[2], c[1]!);
          e[3] = Math.max(e[3], c[1]!);
        }
        extents.set(key, e);
        found.push({ t, code, room: key, corners: room, sides: varies });
      }
    }
  }
  if (zoom === 13) {
    const order = (room: string) => {
      const [wall, x, y] = room.split(",").map(Number) as [number, number, number];
      return roomHash(y, x, wall);
    };
    found.sort((a, b) => order(a.room) - order(b.room) || (a.room < b.room ? -1 : a.room > b.room ? 1 : 0));
  }
  let added = 0, last = "";
  for (const [i, { t, code, room, corners, sides }] of found.entries()) {
    // A room is lit whole or not at all: its pieces are counted before the first of them.
    if (zoom === 13 && room !== last) {
      let own = 0;
      for (let k = i; found[k]?.room === room; k++) own += found[k]!.corners.length - 2;
      if (added + own > farthestLights) continue;
      added += own;
      last = room;
    }
    const e = extents.get(room)!;
    if ((sides[0] && e[1] - e[0] < narrowest) || (sides[1] && e[3] - e[2] < narrowest)) continue;
    for (let i = 2; i < corners.length; i++) {
      const three = [corners[0]!, corners[i - 1]!, corners[i]!];
      const pos = three.flatMap((c) => [0, 1, 2].map((k) => Math.round((c[2 + k]! + c[5 + k]! * off) * 1000) / 1000));
      if (areaOf(pos) < 1e-4) continue;
      lit.pos.push(...pos);
      lit.nor.push(...three.flatMap((c) => c.slice(5, 8)));
      lit.names.push(faces.names[t]!);
      lit.codes.push(code);
    }
  }
  return { unlit, lit };
}

function areaOf(p: readonly number[]): number {
  const [ux, uy, uz] = [p[3]! - p[0]!, p[4]! - p[1]!, p[5]! - p[2]!], [vx, vy, vz] = [p[6]! - p[0]!, p[7]! - p[1]!, p[8]! - p[2]!];
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
}
