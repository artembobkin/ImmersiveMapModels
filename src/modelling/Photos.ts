// A person's own photos of a building as the modelling takes them: which building a set of photos
// shows, found by where each was taken and where its compass pointed, and each photo's camera about
// that building, from the phone's place, attitude and lens.
//
// A phone's place is a few metres off and its compass a few degrees, which
// is enough to tell the building and the wall, not to lay a photo over the
// model: the tools say so wherever they show the two together.

import type { LandmarkSource } from "../generator/LandmarkSource.ts";
import { ccw, outward } from "../generator/Plan.ts";
import { pictureAxes } from "./Compass.ts";
import type { BuildingPhoto } from "./Views.ts";

/** How deep inside an outline a photo's place is still taken as the phone's error, and how far before the wall it is then taken to stand, in metres: the site's own. */
const insideReach = 10, beforeWall = 2;

/**
 * Where a photo placed inside an outline stood in truth: out through the nearest wall, `beforeWall`
 * before it. Null for a place outside the ring, or deeper in than `insideReach`, where it may be a
 * courtyard. The same as the site's index of what a photo sees.
 */
export function movedOut(at: readonly [number, number], ring: readonly (readonly [number, number])[]): [number, number] | null {
  let inside = false, best = Infinity, near: [number, number] = [at[0], at[1]], wall: [number, number] = [0, 0];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    if (a[1] > at[1] !== b[1] > at[1] && at[0] < a[0] + ((b[0] - a[0]) * (at[1] - a[1])) / (b[1] - a[1])) inside = !inside;
    const sx = b[0] - a[0], sy = b[1] - a[1], l2 = sx * sx + sy * sy;
    if (l2 === 0) continue;
    const t = Math.min(1, Math.max(0, ((at[0] - a[0]) * sx + (at[1] - a[1]) * sy) / l2));
    const q: [number, number] = [a[0] + sx * t, a[1] + sy * t];
    const d = Math.hypot(q[0] - at[0], q[1] - at[1]);
    if (d < best) [best, near, wall] = [d, q, [sx, sy]];
  }
  if (!inside || best > insideReach) return null;
  // Out along the way to the wall. On the wall itself, square to it, to the side a step off which is outside.
  let out: [number, number] = [near[0] - at[0], near[1] - at[1]];
  if (best < 1e-6) {
    const l = Math.hypot(wall[0], wall[1]);
    out = [wall[1] / l, -wall[0] / l];
    if (movedOut([near[0] + out[0] * 0.01, near[1] + out[1] * 0.01], ring) !== null) out = [-out[0], -out[1]];
  }
  const l = Math.hypot(out[0], out[1]);
  return [near[0] + (out[0] / l) * beforeWall, near[1] + (out[1] / l) * beforeWall];
}

/** Where a photo was taken and how the phone was held, as the site's server gives it (`/api/internal/account/photos/poses`). */
export interface Pose {
  id: number;
  lat: number;
  lon: number;
  /** Where the camera looked, degrees clockwise from north. */
  heading: number;
  accuracy: number | null;
  headingAccuracy: number | null;
  /** The phone's attitude, a quaternion w, x, y, z in CoreMotion's frame of true north (X north, Y west, Z up). */
  attitude: [number, number, number, number];
  /** Degrees the lens sees across the picture's longer side. */
  fov: number | null;
  lens: string | null;
  width: number | null;
  height: number | null;
  /** Metres above the ground, of a photo from the air, whose pose is surveyed: unset for one shot from the ground. */
  up?: number;
  /** The compass's error as the photo's own lines told it (`Compass.ts`), degrees to add, clockwise: unset when they told none. */
  turn?: number;
}

/** How far a compass is tried off, in degrees: as the phone has it, and once the photo's lines set it right. */
const compassOff = 20, compassSetRight = 5;

interface Point {
  x: number;
  y: number;
}

/** A building's outline for the choosing: its id and its outer rings, in any metres the photos' places are in too. */
export interface Outline {
  id: string;
  rings: readonly (readonly Point[])[];
}

/** How far a photo is taken to look: a building farther off along its compass is not its subject. */
const reach = 150;

/** The building most of the photos look at: the first outline along each photo's compass, the nearer and the squarer the more. Null when none looks at any. */
export function facedBuilding(outlines: readonly Outline[], shots: readonly { at: Point; heading: number }[]): { id: string; photos: number } | null {
  const votes = new Map<string, { weight: number; photos: number }>();
  for (const shot of shots) {
    const b = (shot.heading * Math.PI) / 180;
    const d = { x: Math.sin(b), y: Math.cos(b) };
    let first: { t: number; id: string } | null = null;
    for (const o of outlines) {
      for (const ring of o.rings) {
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i]!, c = ring[(i + 1) % ring.length]!;
          const s = { x: c.x - a.x, y: c.y - a.y };
          const den = d.x * s.y - d.y * s.x;
          if (Math.abs(den) < 1e-9) continue;
          const w = { x: a.x - shot.at.x, y: a.y - shot.at.y };
          const t = (w.x * s.y - w.y * s.x) / den, u = (w.x * d.y - w.y * d.x) / den;
          if (t > 0 && t < reach && u >= 0 && u <= 1 && (!first || t < first.t)) first = { t, id: o.id };
        }
      }
    }
    if (!first) continue;
    const v = votes.get(first.id) ?? { weight: 0, photos: 0 };
    v.weight += 1 / (1 + first.t / 30);
    v.photos += 1;
    votes.set(first.id, v);
  }
  let best: { id: string; weight: number; photos: number } | null = null;
  for (const [id, v] of votes) if (!best || v.weight > best.weight) best = { id, ...v };
  return best ? { id: best.id, photos: best.photos } : null;
}

/** The angle a lens sees across the picture's longer side when the phone did not say: the iPhone's main and ultra-wide cameras. */
function lensAngle(lens: string | null): number {
  return lens && /ultra/i.test(lens) ? 104 : 69;
}

const round = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits;

/**
 * Whether an eye sees any of a wall of an outline: some place along it the
 * way to which crosses no other wall. A house with a court has walls on
 * its far side that face a camera as squarely as the near ones, behind
 * them.
 */
function inSight(outline: readonly Point[], wall: number, eye: readonly [number, number]): boolean {
  const p = outline[wall]!, q = outline[(wall + 1) % outline.length]!;
  // A place every few metres, the ends a little in from the corners, which the next wall would hide.
  const places = Math.max(3, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / 3));
  for (let k = 0; k <= places; k++) {
    const t = 0.03 + (0.94 * k) / places;
    const rx = p.x + (q.x - p.x) * t - eye[0], ry = p.y + (q.y - p.y) * t - eye[1];
    let clear = true;
    for (let j = 0; j < outline.length && clear; j++) {
      if (j === wall) continue;
      const a = outline[j]!, b = outline[(j + 1) % outline.length]!;
      const sx = b.x - a.x, sy = b.y - a.y, den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-12) continue;
      const wx = a.x - eye[0], wy = a.y - eye[1];
      const along = (wx * sy - wy * sx) / den, across = (wx * ry - wy * rx) / den;
      if (along > 1e-6 && along < 1 - 1e-6 && across >= 0 && across <= 1) clear = false;
    }
    if (clear) return true;
  }
  return false;
}

/**
 * The walls of an outline (counter-clockwise) a camera shows, the one it
 * faces most first: those it stands on the outer side of, looks towards
 * and has in sight, no other wall of the building before all of them.
 */
export function wallsShown(outline: readonly Point[], eye: readonly [number, number], forward: readonly [number, number]): number[] {
  const flat = Math.hypot(forward[0], forward[1]) || 1;
  const seen: { facing: number; index: number }[] = [];
  outline.forEach((p, i) => {
    const q = outline[(i + 1) % outline.length]!;
    const n = outward(p, q);
    const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    const facing = -(n.x * forward[0] + n.y * forward[1]) / flat;
    if (n.x * (eye[0] - mid.x) + n.y * (eye[1] - mid.y) > 0 && facing > 0.25 && inSight(outline, i, eye)) seen.push({ facing, index: i });
  });
  return seen.sort((a, b) => b.facing - a.facing).map((s) => s.index);
}

/**
 * Why the side a photo is said to show is not sure, or undefined when it is: the phone placed it
 * inside the building, or the side changes when its place is a few metres off or its compass some
 * degrees. The place is tried `reach` metres off every way, one and a half times what the phone said
 * and 6 m at least, 12 m when it said nothing (an imported photo), and the compass `compass` degrees
 * either way: 20, or 5 for one the photo's lines set right.
 */
export function sideDoubt(outline: readonly Point[], eye: readonly [number, number], forward: readonly [number, number], accuracy: number | null, inside: boolean, compass = compassOff): string | undefined {
  if (inside) return "the phone placed it inside the building";
  const walls = wallsShown(outline, eye, forward);
  if (walls.length === 0) return undefined;
  const reach = accuracy === null ? 12 : Math.max(6, accuracy * 1.5);
  const other = (tried: number[]) => tried.length === 0 || !walls.includes(tried[0]!) || !tried.includes(walls[0]!);
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    if (other(wallsShown(outline, [eye[0] + Math.cos(a) * reach, eye[1] + Math.sin(a) * reach], forward))) return `its place may be ${Math.round(reach)} m off, which changes the side`;
  }
  for (const turn of [-compass, compass]) {
    const t = (turn * Math.PI) / 180;
    if (other(wallsShown(outline, eye, [forward[0] * Math.cos(t) - forward[1] * Math.sin(t), forward[0] * Math.sin(t) + forward[1] * Math.cos(t)]))) return `its compass may be ${compass} degrees off, which changes the side`;
  }
  return undefined;
}

/** Each photo's camera about a landmark's building: its place in the building's metres, where it looked, its angle, and the walls it shows. */
export function buildingPhotos(source: LandmarkSource, poses: readonly Pose[]): BuildingPhoto[] {
  const building = source.buildings.find((b) => !b.part) ?? source.buildings[0];
  const ring = building ? source.ring(building.osm) : undefined;
  if (!ring) return [];
  return photosAbout(ring, source.centre, poses);
}

/**
 * Each photo's camera about a building's outline, `ring` in metres east and north of `centre` (longitude, latitude):
 * `buildingPhotos` for a building that has no landmark yet (a reference task's, `tools/ReferenceFrames.ts`).
 */
export function photosAbout(ring: readonly Point[], centre: readonly [number, number], poses: readonly Pose[]): BuildingPhoto[] {
  const outline = ccw(ring);
  const walls = ring.map((p) => [p.x, p.y] as const);
  const [lon0, lat0] = centre;
  // The landmark's own metres, as `LandmarkSource` lays its outlines out.
  const k = Math.cos((lat0 * Math.PI) / 180) * 111_320;
  return poses.map((pose) => {
    const [w, x, y, z] = pose.attitude;
    // The phone's z axis (out of its screen) and how upright its x and y stand, in the frame of north, west, up.
    const zNorth = 2 * (x * z + y * w), zWest = 2 * (y * z - x * w), zUp = 1 - 2 * (x * x + y * y);
    const xUp = 2 * (x * z - y * w), yUp = 2 * (y * z + x * w);
    // The back camera looks against that axis. East is against west.
    let forward: [number, number, number] = [zWest, -zNorth, -zUp];
    const length = Math.hypot(...forward);
    if (!(length > 0.5) || !forward.every(Number.isFinite)) {
      // No attitude worth the name: the compass alone, level.
      const b = (pose.heading * Math.PI) / 180;
      forward = [Math.sin(b), Math.cos(b), 0];
    } else {
      forward = [forward[0] / length, forward[1] / length, forward[2] / length];
    }
    // The compass set right by the photo's own lines: the look turned about the upright, clockwise.
    const set = typeof pose.turn === "number" && Number.isFinite(pose.turn) ? pose.turn : undefined;
    if (set !== undefined) {
      const t = (set * Math.PI) / 180;
      forward = [forward[0] * Math.cos(t) + forward[1] * Math.sin(t), forward[1] * Math.cos(t) - forward[0] * Math.sin(t), forward[2]];
    }
    // The picture's up as the phone was held, turned with the look.
    const held = pictureAxes(pose.attitude)?.up;
    const t = ((set ?? 0) * Math.PI) / 180;
    const up = held ? [held[0]! * Math.cos(t) + held[1]! * Math.sin(t), held[1]! * Math.cos(t) - held[0]! * Math.sin(t), held[2]!] : undefined;
    const long = Math.max(pose.width ?? 4, pose.height ?? 3), short = Math.min(pose.width ?? 4, pose.height ?? 3);
    const high = typeof pose.up === "number" ? pose.up : null;
    const across = pose.fov && (pose.fov > 10 || high !== null) && pose.fov < 170 ? pose.fov : lensAngle(pose.lens);
    const focal = 0.5 / Math.tan((across * Math.PI) / 360);
    // Held upright, the picture's width is its shorter side.
    const portrait = Math.abs(yUp) >= Math.abs(xUp);
    const fov = portrait ? (2 * Math.atan(short / long / 2 / focal) * 180) / Math.PI : across;
    // A phone placed just inside the building stood before its wall in truth (`movedOut`).
    const placed: [number, number] = [(pose.lon - lon0) * k, (pose.lat - lat0) * 110_574];
    const out = high === null ? movedOut(placed, walls) : null;
    const stood = out ?? placed;
    const eye: [number, number, number] = [round(stood[0], 1), round(stood[1], 1), high === null ? 1.5 : round(high, 1)];
    // From the air a few degrees of the lens hold the building, and its pose is not in doubt; from straight above no wall is shown.
    const digits = high === null ? 3 : 6;
    const doubt = high !== null ? undefined : sideDoubt(outline, [eye[0], eye[1]], [forward[0], forward[1]], pose.accuracy, out !== null, set === undefined ? compassOff : compassSetRight);
    return { id: pose.id, walls: forward[2] < -0.9 ? [] : wallsShown(outline, [eye[0], eye[1]], [forward[0], forward[1]]), eye, forward: [round(forward[0], digits), round(forward[1], digits), round(forward[2], digits)], fov: round(fov, high === null ? 1 : 3),
      aspect: round(portrait ? short / long : long / short, 3), lens: high !== null ? "aerial" : across > 90 ? "ultra wide" : "wide", ...(doubt ? { doubt } : {}), ...(up ? { up: [round(up[0]!, 3), round(up[1]!, 3), round(up[2]!, 3)] as [number, number, number] } : {}), ...(set !== undefined ? { turn: set } : {}) };
  });
}
