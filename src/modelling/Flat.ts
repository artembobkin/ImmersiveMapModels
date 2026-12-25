// A wall laid flat out of a photo that looks at it from the side: the wall's plane is known, its run
// by OSM and the upright by the phone's gravity, so every place of the plane is looked up in the
// photo, and the wall comes out as seen from straight before it, its windows square, on a grid of the
// wall's own metres (s along it from its left end, z up from the ground).
//
// What makes it true is the camera's rotation alone: the tilt, which the
// phone knows to a fraction of a degree, and the compass, set right by the
// photo's own lines (`Compass.ts`). The camera's place only says how large
// the wall is and where along it the picture lies, and the place is the
// phone's, metres off: the proportions are true, the metres about right.
// Tried on a photo looking 15 degrees along a wall (2026-12-06): windows,
// sills, a downpipe and the plinth came out square and level.

import type { BuildingPhoto } from "./Views.ts";

interface P2 {
  x: number;
  y: number;
}

type V3 = readonly [number, number, number];

/** A camera for the flattening: where it stood, the picture's right, up and line of sight (east, north, up), and its focal length in the picture's pixels. */
export interface FlatCamera {
  eye: V3;
  right: V3;
  up: V3;
  forward: V3;
  focal: number;
  width: number;
  height: number;
}

/** A wall laid flat: RGBA pixels, row 0 on top, and the wall's metres its edges are at. */
export interface Flat {
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
  /** Metres along the wall from its left end at the picture's left and right edges, and above the ground at its bottom and top. */
  left: number;
  right: number;
  bottom: number;
  top: number;
  /** How far before the wall's plane the camera stood, as its place has it. */
  distance: number;
}

const cross = (a: V3, b: V3): [number, number, number] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): [number, number, number] => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/**
 * A photo's camera for a picture of it `width` by `height`: its look as
 * kept, its up the phone's own when the photo has it (a photo kept before
 * it was, or one the agent placed, is taken to have been held level).
 */
export function flatCamera(photo: BuildingPhoto, width: number, height: number): FlatCamera {
  const forward = unit(photo.forward);
  // The picture's up, square to the look: the phone's, or straight up.
  const lean = photo.up ?? [0, 0, 1];
  const right = unit(cross(forward, lean));
  const up = cross(right, forward);
  return { eye: photo.eye, right, up, forward, focal: width / 2 / Math.tan((photo.fov * Math.PI) / 360), width, height };
}

/** The most the flat picture reaches past what the camera's distance would show squarely: a wall seen along itself runs to the horizon. */
const reach = 6, high = 8;

/**
 * The wall from `a` to `b` (its left and right ends as one faces it from
 * outside, metres east and north) laid flat out of a picture (`rgba`, of
 * the camera's size), `side` pixels on its longer side at most. Null when
 * the camera stands behind the wall's plane or on it, or sees none of it.
 */
export function flatWall(rgba: Uint8ClampedArray, camera: FlatCamera, a: P2, b: P2, side = 1400): Flat | null {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length < 0.5) return null;
  const along: V3 = [(b.x - a.x) / length, (b.y - a.y) / length, 0];
  // The wall's outer side is to the right of its run, the outline being counter-clockwise.
  const out: V3 = [along[1], -along[0], 0];
  const from: V3 = [camera.eye[0] - a.x, camera.eye[1] - a.y, camera.eye[2]];
  const distance = dot(from, out);
  if (distance < 0.5) return null;
  const { width, height, focal } = camera;
  // Where the picture falls on the plane: a grid of its pixels, each sent out to the wall.
  const ss: number[] = [], zs: number[] = [];
  for (let j = 0; j <= 30; j++) {
    for (let i = 0; i <= 30; i++) {
      const u = ((i / 30) * (width - 1) - width / 2) / focal, v = -((j / 30) * (height - 1) - height / 2) / focal;
      const ray: V3 = [camera.right[0] * u + camera.up[0] * v + camera.forward[0], camera.right[1] * u + camera.up[1] * v + camera.forward[1], camera.right[2] * u + camera.up[2] * v + camera.forward[2]];
      const towards = -dot(ray, out);
      // A ray that only grazes the plane meets it too far off to be worth a pixel.
      if (towards < 0.02 * Math.hypot(ray[0], ray[1], ray[2])) continue;
      const t = distance / towards;
      ss.push(from[0] * along[0] + from[1] * along[1] + t * dot(ray, along));
      zs.push(from[2] + t * ray[2]);
    }
  }
  if (ss.length < 20) return null;
  ss.sort((p, q) => p - q);
  zs.sort((p, q) => p - q);
  const foot = from[0] * along[0] + from[1] * along[1];
  const part = (v: number[], share: number) => v[Math.min(v.length - 1, Math.max(0, Math.round(share * (v.length - 1))))]!;
  const left = Math.max(part(ss, 0.02), foot - reach * distance, -0.25 * length - 3), right = Math.min(part(ss, 0.98), foot + reach * distance, 1.25 * length + 3);
  const bottom = Math.max(part(zs, 0.02), -1), top = Math.min(part(zs, 0.98), camera.eye[2] + high * distance);
  if (!(right - left > 0.5) || !(top - bottom > 0.5)) return null;
  const k = side / Math.max(right - left, top - bottom);
  const w = Math.max(1, Math.round((right - left) * k)), h = Math.max(1, Math.round((top - bottom) * k));
  const pixels = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const z = top - (y + 0.5) / k - camera.eye[2];
    for (let x = 0; x < w; x++) {
      const s = left + (x + 0.5) / k - foot;
      // The place on the wall as the camera sees it: s along the wall, the wall's distance into it, z up.
      const p: V3 = [along[0] * s - out[0] * distance, along[1] * s - out[1] * distance, z];
      const depth = dot(p, camera.forward);
      const o = (y * w + x) * 4;
      pixels[o + 3] = 255;
      if (depth <= 0.05) continue;
      const px = width / 2 + (focal * dot(p, camera.right)) / depth - 0.5, py = height / 2 - (focal * dot(p, camera.up)) / depth - 0.5;
      const x0 = Math.floor(px), y0 = Math.floor(py);
      if (x0 < 0 || y0 < 0 || x0 >= width - 1 || y0 >= height - 1) continue;
      const fx = px - x0, fy = py - y0, i = (y0 * width + x0) * 4;
      for (let c = 0; c < 3; c++) {
        const upper = rgba[i + c]! * (1 - fx) + rgba[i + 4 + c]! * fx, lower = rgba[i + width * 4 + c]! * (1 - fx) + rgba[i + width * 4 + 4 + c]! * fx;
        pixels[o + c] = upper * (1 - fy) + lower * fy;
      }
    }
  }
  return { pixels, width: w, height: h, left, right, bottom, top, distance };
}

/**
 * The wall a camera looks at: the one most of its look's rays meet first,
 * a fan of them twenty degrees either way, the middle ones weighing more.
 * A wall behind another is not it, however squarely it faces the camera
 * (an outline with a court has walls on its far side that face every
 * photo of its near one). Undefined when the look meets none.
 */
export function facedWall(outline: readonly P2[], eye: readonly number[], forward: readonly number[]): number | undefined {
  const bearing = Math.atan2(forward[0]!, forward[1]!);
  const votes = new Map<number, number>();
  for (let step = -4; step <= 4; step++) {
    const b = bearing + (step * 5 * Math.PI) / 180, dx = Math.sin(b), dy = Math.cos(b);
    let first: { t: number; wall: number } | null = null;
    for (let i = 0; i < outline.length; i++) {
      const p = outline[i]!, q = outline[(i + 1) % outline.length]!;
      const sx = q.x - p.x, sy = q.y - p.y, den = dx * sy - dy * sx;
      if (Math.abs(den) < 1e-9) continue;
      const wx = p.x - eye[0]!, wy = p.y - eye[1]!;
      const t = (wx * sy - wy * sx) / den, u = (wx * dy - wy * dx) / den;
      if (t > 0 && u >= 0 && u <= 1 && (!first || t < first.t)) first = { t, wall: i };
    }
    if (first) votes.set(first.wall, (votes.get(first.wall) ?? 0) + 5 - Math.abs(step));
  }
  let best: number | undefined, most = 0;
  for (const [wall, weight] of votes) if (weight > most) [best, most] = [wall, weight];
  return best;
}

/** The step between a grid's lines for a span of metres: 1, 2, 5, 10 and so on, a dozen lines at most. */
export function gridStep(span: number): number {
  for (const step of [1, 2, 5, 10, 20, 50]) if (span / step <= 12) return step;
  return 100;
}
