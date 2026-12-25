// A photo's compass set right by the lines of the facade it shows. A phone's compass is some ten
// degrees off, its gravity a fraction of a degree: with the tilt taken as true, every level line of a
// wall (a row of windows, a cornice, a plinth) says which way that wall runs as the phone has it, and
// OSM says which way it runs in truth. The turn between the two is the compass's error.
//
// Tried on eleven photos of one house (2026-12-06): six gave a clear
// answer, two to ten degrees, within what the phone said of its compass,
// the others (the house far off or behind trees) none, and said so. It
// gives the compass alone, not the place.

import { lineSegments } from "../imaging/Segments.ts";
import type { Imaging, Picture } from "../imaging/Images.ts";
import type { Pose } from "./Photos.ts";

/** A wall's run, degrees clockwise from north, and its length in metres. */
export interface WallRun {
  bearing: number;
  length: number;
}

/** The turn found: degrees to add to the compass, clockwise, and whether the lines said it clearly. */
export interface CompassTurn {
  turn: number;
  /** How much the best turn's lines outweigh those of the next best, a few degrees off: 1 is no better. */
  clear: number;
  sure: boolean;
}

/** How far a compass is taken to be off at most, in degrees, and how far apart two turns are two answers. */
const reach = 30, apart = 3;
/** The least the best turn outweighs the next for the answer to be taken, and the nearest to the search's end a taken answer lies. */
const clearEnough = 2, margin = 4;
/** A wall longer than this weighs no more: a long wall has no more level lines in view than a middling one. */
const longWall = 30;
/** The longer side of the picture the lines are read from, in pixels. */
export const readSide = 1512;

const rad = Math.PI / 180;

/**
 * The picture's right, up and line of sight in east, north, up, from the
 * phone's attitude (CoreMotion's frame of true north: X north, Y west, Z
 * up). The picture is upright: its up is whichever of the phone's sides
 * stood highest, as the photo was turned when it was kept.
 */
export function pictureAxes(attitude: readonly number[]): { right: number[]; up: number[]; forward: number[]; sideways: boolean } | null {
  const [w, x, y, z] = attitude as [number, number, number, number];
  if (![w, x, y, z].every(Number.isFinite) || Math.abs(Math.hypot(w, x, y, z) - 1) > 0.05) return null;
  // The phone's own x (its screen's right), y (its top) and z (out of its screen), each as east, north, up.
  const enu = (north: number, west: number, up: number) => [-west, north, up];
  const px = enu(1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w));
  const py = enu(2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w));
  const pz = enu(2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y));
  const neg = (v: number[]) => v.map((c) => -c);
  const upright = Math.abs(py[2]!) >= Math.abs(px[2]!);
  const up = upright ? (py[2]! >= 0 ? py : neg(py)) : px[2]! >= 0 ? px : neg(px);
  const right = upright ? (py[2]! >= 0 ? px : neg(px)) : px[2]! >= 0 ? neg(py) : py;
  return { right, up, forward: neg(pz), sideways: !upright };
}

/**
 * The compass's error read off a picture's segments (`lineSegments`, of a
 * picture `width` by `height`, upright): the turn that lays the most level
 * lines along the walls' runs. Null when the phone gave no attitude or no
 * lens, or the picture has no lines to read.
 */
export function compassTurn(pose: Pick<Pose, "attitude" | "fov">, segments: Float32Array, width: number, height: number, walls: readonly WallRun[]): CompassTurn | null {
  const axes = pictureAxes(pose.attitude);
  if (!axes || !pose.fov || !(pose.fov > 10 && pose.fov < 170) || walls.length === 0) return null;
  const { right, up, forward } = axes;
  const focal = Math.max(width, height) / 2 / Math.tan((pose.fov * rad) / 2);
  const ray = (px: number, py: number): [number, number, number] => {
    const a = (px - width / 2) / focal, b = -(py - height / 2) / focal;
    return [right[0]! * a + up[0]! * b + forward[0]!, right[1]! * a + up[1]! * b + forward[1]!, right[2]! * a + up[2]! * b + forward[2]!];
  };
  // Every line that is not upright votes for the run it would have were it level, by its length: a fifth of a degree a bin.
  const bins = 900, votes = new Float64Array(bins);
  let read = 0;
  for (let i = 0; i + 3 < segments.length; i += 4) {
    const a = ray(segments[i]!, segments[i + 1]!), b = ray(segments[i + 2]!, segments[i + 3]!);
    // The plane through the eye and the line.
    let nx = a[1] * b[2] - a[2] * b[1], ny = a[2] * b[0] - a[0] * b[2], nz = a[0] * b[1] - a[1] * b[0];
    const l = Math.hypot(nx, ny, nz);
    if (l === 0) continue;
    nx /= l; ny /= l; nz /= l;
    // An upright line (a corner, a window's side, a pipe) says nothing of the compass.
    if (Math.abs(nz) < Math.sin(1.5 * rad)) continue;
    // The level direction in that plane, and how surely it is told: a line along the horizon tells none.
    const hx = -ny, hy = nx, flat = Math.hypot(hx, hy);
    if (flat < 0.2) continue;
    const bearing = ((Math.atan2(hx, hy) / rad) % 180 + 180) % 180;
    votes[Math.floor((bearing / 180) * bins) % bins]! += Math.hypot(segments[i + 2]! - segments[i]!, segments[i + 3]! - segments[i + 1]!) * flat;
    read++;
  }
  if (read < 20) return null;
  // Smoothed over half a degree, round the half turn.
  const kernel: number[] = [];
  for (let k = -10; k <= 10; k++) kernel.push(Math.exp(-0.5 * (k / 2.5) ** 2));
  const total = kernel.reduce((s, v) => s + v, 0);
  const smooth = new Float64Array(bins);
  for (let i = 0; i < bins; i++) {
    let s = 0;
    for (let k = -10; k <= 10; k++) s += votes[(i + k + bins) % bins]! * kernel[k + 10]!;
    smooth[i] = s / total;
  }
  const tried: { turn: number; weight: number }[] = [];
  for (let step = -reach * 10; step <= reach * 10; step++) {
    const turn = step / 10;
    let weight = 0;
    for (const wall of walls) {
      const seen = (((wall.bearing - turn) % 180) + 180) % 180;
      weight += smooth[Math.floor((seen / 180) * bins) % bins]! * Math.min(wall.length, longWall);
    }
    tried.push({ turn, weight });
  }
  tried.sort((a, b) => b.weight - a.weight);
  const best = tried[0]!, next = tried.find((t) => Math.abs(t.turn - best.turn) > apart);
  if (!(best.weight > 0)) return null;
  const clear = next && next.weight > 0 ? best.weight / next.weight : Infinity;
  return { turn: best.turn, clear: Math.round(Math.min(clear, 99) * 100) / 100, sure: clear >= clearEnough && Math.abs(best.turn) <= reach - margin };
}

/** The runs of an outline's walls. */
export function wallRuns(outline: readonly { x: number; y: number }[]): WallRun[] {
  return outline.map((p, i) => {
    const q = outline[(i + 1) % outline.length]!;
    return { bearing: ((Math.atan2(q.x - p.x, q.y - p.y) / rad) % 180 + 180) % 180, length: Math.hypot(q.x - p.x, q.y - p.y) };
  }).filter((w) => w.length > 0.5);
}

/** A picture as grey values, its longer side `readSide` at most: what `lineSegments` reads. */
export function greyOf(imaging: Imaging, picture: Picture): { grey: Float32Array; width: number; height: number } {
  const k = Math.min(1, readSide / Math.max(picture.width, picture.height));
  const width = Math.max(1, Math.round(picture.width * k)), height = Math.max(1, Math.round(picture.height * k));
  const surface = imaging.surface(width, height);
  surface.context.drawPicture(picture, 0, 0, width, height);
  const rgba = surface.context.pixels(0, 0, width, height);
  const grey = new Float32Array(width * height);
  for (let i = 0, o = 0; o < grey.length; i += 4, o++) grey[o] = 0.299 * rgba[i]! + 0.587 * rgba[i + 1]! + 0.114 * rgba[i + 2]!;
  return { grey, width, height };
}

/**
 * A photo's compass error read off the photo itself: null when it cannot
 * be read (no attitude, no lens, a picture that does not decode, or one
 * turned otherwise than the phone's attitude has it).
 */
export async function readCompass(imaging: Imaging, bytes: Uint8Array, pose: Pick<Pose, "attitude" | "fov">, walls: readonly WallRun[]): Promise<CompassTurn | null> {
  const picture = await imaging.decode(bytes).catch(() => null);
  const axes = pictureAxes(pose.attitude);
  if (!picture || !axes) return null;
  // The phone held upright gives a picture taller than wide, and on its side one wider than tall: another is not the picture this attitude took.
  if (picture.width !== picture.height && picture.width > picture.height !== axes.sideways) return null;
  const { grey, width, height } = greyOf(imaging, picture);
  return compassTurn(pose, lineSegments(grey, width, height), width, height, walls);
}
