// What the agent is shown of its model: the whole model from two sides, the model from a photo's own
// place beside that photo, and a part from close by beside the same place cut out of the photo that
// shows it best. Drawn by the page's renderer, composed with the page's imaging.

import type { Imaging, Picture } from "../imaging/Images.ts";
import type { ModelRenderer } from "../render/GpuRenderer.ts";
import type { Mesh } from "../render/ModelMesh.ts";
import type { WindowProfile } from "../render/WindowProfile.ts";
import { renderLook } from "../render/Renders.ts";
import { signAddress } from "../render/Rooms.ts";
import type { Bounds } from "./Assemble.ts";
import type { WallInfo } from "./Kit.ts";
import { convexHull } from "../generator/geometry/Hull.ts";
import type { LandmarkSource } from "../generator/LandmarkSource.ts";

/** A photo of the building with the camera it was taken by, as far as the phone knew it. */
export interface BuildingPhoto {
  id: number;
  /** The walls it looks at, the one it faces most first. */
  walls: number[];
  /** Metres east, north and up of the building's centre. */
  eye: [number, number, number];
  /** Where the camera looked, a unit vector east, north, up. */
  forward: [number, number, number];
  /** Degrees across the picture's width, and its width over its height. */
  fov: number;
  aspect: number;
  lens: string;
  /** Why the side it is said to show is not sure (`sideDoubt`); unset when it is. */
  doubt?: string;
  /** The picture's up, a unit vector east, north, up, as the phone was held: unset in a photo kept before it was, taken as level. */
  up?: [number, number, number];
  /** The compass's error its own lines told, already in `forward` (`Compass.ts`), in degrees clockwise: unset when they told none. */
  turn?: number;
  /** Set when the agent said which side it shows (`placeBefore`): its walls are the agent's, its place a likely one before them. */
  placed?: true;
  /** How the building is framed for the agent, as the person chose: none, the photo given whole, or a ring they drew; unset, worked out from where the phone stood (`photoOutline`). */
  frame?: PhotoFrame;
}

/** A photo's frame chosen by hand: "none" for the photo whole, else a ring of fractions of the photo (0 to 1 across, 0 to 1 down). */
export type PhotoFrame = "none" | [number, number][];

/** Whether a value read from a file is a frame. */
export function isFrame(v: unknown): v is PhotoFrame {
  return v === "none" || (Array.isArray(v) && v.length >= 3 && v.every((p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number" && n >= 0 && n <= 1)));
}

export interface Drawing {
  imaging: Imaging;
  renderer: ModelRenderer;
  mesh: Mesh;
  night?: WindowProfile;
}

const deg = 180 / Math.PI;

const bearingOf = (x: number, y: number) => (Math.atan2(x, y) * deg + 360) % 360;

async function drawn(d: Drawing, eye: [number, number, number], heading: number, pitch: number, hfov: number, width: number, height: number): Promise<Picture> {
  const r = await renderLook(d.renderer, d.mesh, eye, heading, pitch, hfov, width, height, { night: d.night });
  return d.imaging.fromPixels(r.pixels, r.width, r.height);
}

/** Pictures side by side at one height, a line of white between them. */
export async function beside(imaging: Imaging, pictures: readonly Picture[], height = 680): Promise<Uint8Array> {
  const widths = pictures.map((p) => Math.max(1, Math.round((p.width * height) / p.height)));
  const gap = 8;
  const s = imaging.surface(widths.reduce((a, w) => a + w, 0) + gap * (pictures.length - 1), height);
  s.context.fillStyle = "rgb(255, 255, 255)";
  s.context.fillRect(0, 0, s.width, s.height);
  let x = 0;
  pictures.forEach((p, i) => {
    s.context.drawPicture(p, x, 0, widths[i]!, height);
    x += widths[i]! + gap;
  });
  return imaging.encode(s, "image/jpeg", 0.85);
}

/** The whole model seen from above and to one side: `from` is the bearing the viewer stands at. */
export async function overview(d: Drawing, lo: readonly number[], hi: readonly number[], from: number): Promise<Picture> {
  const centre = [(lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2, (lo[2]! + hi[2]!) / 2];
  const plan = Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!), rise = hi[2]! - lo[2]!;
  const r = Math.hypot(plan, rise);
  const b = from / deg;
  const eye: [number, number, number] = [centre[0]! + Math.sin(b) * r * 1.05, centre[1]! + Math.cos(b) * r * 1.05, centre[2]! + r * 0.45];
  // Fit the same box at every zoom. A fixed horizontal field of view on
  // a landscape image used to cut both the podium and the mast off towers.
  const pitch = Math.atan2(0.45, 1.05), distance = r * Math.hypot(1.05, 0.45);
  const width = rise > 2 * plan ? 400 : 900, height = 640;
  let half = 0;
  for (const x of [lo[0]!, hi[0]!]) for (const y of [lo[1]!, hi[1]!]) for (const z of [lo[2]!, hi[2]!]) {
    const dx = x - centre[0]!, dy = y - centre[1]!, dz = z - centre[2]!;
    const along = dx * Math.sin(b) + dy * Math.cos(b), across = dx * Math.cos(b) - dy * Math.sin(b);
    const depth = distance - along * Math.cos(pitch) - dz * Math.sin(pitch);
    const up = dz * Math.cos(pitch) - along * Math.sin(pitch);
    half = Math.max(half, Math.abs(across) / depth, Math.abs(up) * width / (height * depth));
  }
  return drawn(d, eye, (from + 180) % 360, -pitch * deg, 2 * Math.atan(half * 1.08) * deg, width, height);
}

/** A pose can point completely past the building. Test the rendered
 * silhouette, not the bounding box or a particular colour of the sky.
 * Restore opaque alpha before the picture is drawn beside the photo. */
export async function fromPhoto(d: Drawing, p: BuildingPhoto, height = 760): Promise<Picture | null> {
  const flat = Math.hypot(p.forward[0], p.forward[1]);
  const width = Math.round(height * p.aspect);
  const { pixels } = await renderLook(d.renderer, d.mesh, p.eye, bearingOf(p.forward[0], p.forward[1]),
    Math.atan2(p.forward[2], flat) * deg, p.fov, width, height, { modelAlpha: true });
  let coverage = 0;
  for (let i = 3; i < pixels.length; i += 4) {
    coverage += pixels[i]!;
    pixels[i] = 255;
  }
  // Even a distant whole building needs more than a sliver at the edge.
  return coverage < 0.001 * 255 * width * height ? null : d.imaging.fromPixels(pixels, width, height);
}

/** Where a place of the building falls in a photo, as fractions of its width and height, or null when it is behind the camera or outside the frame. */
function inPhoto(p: BuildingPhoto, point: readonly number[]): [number, number] | null {
  const f = p.forward;
  const rl = Math.hypot(f[1], f[0]) || 1;
  const right = [f[1] / rl, -f[0] / rl, 0];
  const up = [right[1]! * f[2] - right[2]! * f[1], right[2]! * f[0] - right[0]! * f[2], right[0]! * f[1] - right[1]! * f[0]];
  const rel = [point[0]! - p.eye[0], point[1]! - p.eye[1], point[2]! - p.eye[2]];
  const depth = rel[0]! * f[0] + rel[1]! * f[1] + rel[2]! * f[2];
  if (depth < 1) return null;
  const focal = 0.5 / Math.tan(p.fov / 2 / deg);
  return [0.5 + (focal * (rel[0]! * right[0]! + rel[1]! * right[1]!)) / depth, 0.5 - (focal * (rel[0]! * up[0]! + rel[1]! * up[1]! + rel[2]! * up[2]!) * p.aspect) / depth];
}

/** The photo that shows a place best, with the part of it the place falls in (fractions), or null when none shows it. */
export function bestPhoto(photos: readonly BuildingPhoto[], bounds: Bounds, wall: WallInfo, preferred: readonly number[] = []): { photo: BuildingPhoto; box: [number, number, number, number] } | null {
  const { lo, hi } = bounds;
  const centre = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const normal = [Math.sin(wall.bearing / deg), Math.cos(wall.bearing / deg)];
  let best: { score: number; photo: BuildingPhoto; box: [number, number, number, number] } | null = null;
  for (const p of photos) {
    // A photo the agent placed has no place of its own to cut by.
    if (p.placed) continue;
    if (!p.walls.includes(wall.index) && !preferred.includes(p.id)) continue;
    const mid = inPhoto(p, centre);
    if (!mid || mid[0] < 0.02 || mid[0] > 0.98 || mid[1] < 0.02 || mid[1] > 0.98) continue;
    const corners: [number, number][] = [];
    for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) {
      const at = inPhoto(p, [x, y, z]);
      if (at) corners.push(at);
    }
    if (corners.length < 8) continue;
    // The photo that looks at the place squarely and from near, the place well inside its frame. One the plan names goes first.
    const flat = Math.hypot(p.forward[0], p.forward[1]) || 1;
    const facing = Math.max(0.05, -(normal[0]! * p.forward[0] + normal[1]! * p.forward[1]) / flat);
    const off = Math.max(Math.abs(mid[0] - 0.5), Math.abs(mid[1] - 0.5)) * 2;
    const distance = Math.hypot(centre[0]! - p.eye[0], centre[1]! - p.eye[1], centre[2]! - p.eye[2]);
    const score = (distance / facing ** 2) * (1 + 2 * off ** 2) * (preferred.includes(p.id) ? 0.25 : 1);
    if (best && best.score <= score) continue;
    const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1]);
    // The phone's place is a few metres off: the cut is generous, so the place is inside it all the same.
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const half = Math.max(Math.max(...xs) - Math.min(...xs), (Math.max(...ys) - Math.min(...ys)) / p.aspect, 0.08) * 0.5 * 1.9 + 0.04;
    best = { score, photo: p, box: [Math.max(0, cx - half), Math.max(0, cy - half * p.aspect), Math.min(1, cx + half), Math.min(1, cy + half * p.aspect)] };
  }
  return best ? { photo: best.photo, box: best.box } : null;
}

/** A part of a picture, by fractions of its width and height, as a picture of its own, enlarged to `side` at most. */
export async function cut(imaging: Imaging, p: Picture, box: readonly number[], side = 1100): Promise<Picture> {
  const x0 = Math.max(0, Math.min(box[0]!, box[2]!)), x1 = Math.min(1, Math.max(box[0]!, box[2]!));
  const y0 = Math.max(0, Math.min(box[1]!, box[3]!)), y1 = Math.min(1, Math.max(box[1]!, box[3]!));
  const sw = Math.max(8, Math.round((x1 - x0) * p.width)), sh = Math.max(8, Math.round((y1 - y0) * p.height));
  const k = Math.min(3, side / Math.max(sw, sh));
  const s = imaging.surface(Math.max(1, Math.round(sw * k)), Math.max(1, Math.round(sh * k)));
  s.context.drawPicture(p, 0, 0, s.width, s.height, { x: Math.round(x0 * p.width), y: Math.round(y0 * p.height), w: sw, h: sh });
  return imaging.decode(await imaging.encode(s, "image/jpeg", 0.9)).then((made) => made!);
}

/** A place of the model from close by: from before its wall, a little to one side and above, so depth shows. */
export async function closeUp(d: Drawing, bounds: Bounds, wall: WallInfo, closer = 1): Promise<Picture> {
  const { lo, hi } = bounds;
  const centre = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const size = Math.max(Math.hypot(hi[0] - lo[0], hi[1] - lo[1]), hi[2] - lo[2], 2) / Math.max(1, closer);
  const distance = Math.min(Math.max(size * 1.15 + 3, 6), 90);
  const n = [Math.sin(wall.bearing / deg), Math.cos(wall.bearing / deg)];
  const eye: [number, number, number] = [centre[0]! + n[0]! * distance - n[1]! * distance * 0.22, centre[1]! + n[1]! * distance + n[0]! * distance * 0.22, Math.max(1.6, centre[2]! + distance * 0.12)];
  const to = [centre[0]! - eye[0], centre[1]! - eye[1], centre[2]! - eye[2]];
  const hfov = 2 * Math.atan((size * 0.62) / distance) * deg + 8;
  return drawn(d, eye, bearingOf(to[0]!, to[1]!), Math.atan2(to[2]!, Math.hypot(to[0]!, to[1]!)) * deg, hfov, 860, 680);
}

/** A sign's picture as the views draw it: its board's face, and the picture's pixels, a few to a board. */
export interface DrawnSign {
  centre: readonly number[];
  /** The board's own right, level, as one faces it. */
  along: readonly number[];
  width: number;
  height: number;
  /** RGBA, row by row from the top, `columns` by `rows`. */
  pixels: Uint8ClampedArray;
  columns: number;
  rows: number;
}

/** How many pixels across a sign is drawn with in the views: enough to see it is there and what it looks like. */
export const signColumns = 128;

/**
 * The mesh with the signs' pictures on their boards: each a grid of small
 * coloured squares just before the board, since the renderer draws
 * colours a corner, not textures. For the agent's views and the task's
 * own view: the model's file carries the picture as a texture on a quad
 * before the board (`writeModelGlb`), which the map draws as it is.
 */
export function withSigns(mesh: Mesh, signs: readonly DrawnSign[]): Mesh {
  const cells = signs.reduce((n, s) => n + s.columns * s.rows, 0);
  if (cells === 0) return mesh;
  const from = mesh.positions.length;
  const positions = new Float32Array(from + cells * 18), normals = new Float32Array(from + cells * 18), colours = new Float32Array(from + cells * 18);
  positions.set(mesh.positions);
  normals.set(mesh.normals);
  colours.set(mesh.colours);
  let o = from;
  for (const s of signs) {
    const [ax, ay] = [s.along[0]!, s.along[1]!];
    // Out of the wall: the board's right turned a quarter towards the viewer. In the view's axes (east, up, south).
    const normal = [ay, 0, ax];
    const at = (u: number, v: number): [number, number, number] => {
      const along = (u / s.columns - 0.5) * s.width, up = (0.5 - v / s.rows) * s.height;
      return [s.centre[0]! + ax * along, s.centre[2]! + up, -(s.centre[1]! + ay * along)];
    };
    for (let v = 0; v < s.rows; v++) {
      for (let u = 0; u < s.columns; u++) {
        const i = (v * s.columns + u) * 4;
        const colour = [s.pixels[i]! / 255, s.pixels[i + 1]! / 255, s.pixels[i + 2]! / 255];
        const p00 = at(u, v + 1), p10 = at(u + 1, v + 1), p11 = at(u + 1, v), p01 = at(u, v);
        for (const q of [p00, p10, p11, p00, p11, p01]) {
          positions.set(q, o);
          normals.set(normal, o);
          colours.set(colour, o);
          o += 3;
        }
      }
    }
  }
  const result: Mesh = { positions, normals, colours, lo: mesh.lo, hi: mesh.hi };
  if (mesh.windows) {
    result.windows = new Uint32Array(positions.length / 3);
    result.windows.set(mesh.windows);
  }
  if (mesh.lights) {
    result.lights = new Float32Array(positions.length);
    result.lights.set(mesh.lights);
    // All cells of a sign light together in the colours of its picture.
    for (let i = from + 2; i < positions.length; i += 3) result.lights[i] = signAddress;
  }
  return result;
}

/**
 * Where the building stands in a photo, as the phone's place and attitude
 * have it: the outline round its walls, from the ground to its top, as
 * fractions of the photo's width and height, widened by `margin` (a share
 * of the photo's longer side) since the phone is a few metres and degrees
 * off. Null when no part of the building is ahead of the camera. The walls
 * are walked in steps of a few metres, so a wall that reaches behind the
 * camera still gives the part of it ahead.
 */
export function buildingInPhoto(p: BuildingPhoto, ring: readonly { x: number; y: number }[], height: number, margin = 0.07): [number, number][] | null {
  const points: { x: number; y: number }[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4));
    for (let k = 0; k < steps; k++) {
      const x = a.x + ((b.x - a.x) * k) / steps, y = a.y + ((b.y - a.y) * k) / steps;
      for (const z of [0, height]) {
        const at = inPhoto(p, [x, y, z]);
        // In fractions of the width both ways, so the hull's widening is the same each way.
        if (at) points.push({ x: at[0], y: at[1] / p.aspect });
      }
    }
  }
  if (points.length < 3) return null;
  const hull = convexHull(points);
  if (hull.length < 3) return null;
  // Nothing of it in the frame, or more round it than in it: the photo does not show it as the phone has it.
  const lo = { x: Math.min(...hull.map((q) => q.x)), y: Math.min(...hull.map((q) => q.y)) }, hi = { x: Math.max(...hull.map((q) => q.x)), y: Math.max(...hull.map((q) => q.y)) };
  if (hi.x < 0 || lo.x > 1 || hi.y < 0 || lo.y > 1 / p.aspect) return null;
  const c = { x: hull.reduce((s, q) => s + q.x, 0) / hull.length, y: hull.reduce((s, q) => s + q.y, 0) / hull.length };
  const grow = margin * Math.max(1, 1 / p.aspect);
  return hull.map((q) => {
    const d = Math.hypot(q.x - c.x, q.y - c.y) || 1;
    return [q.x + ((q.x - c.x) / d) * grow, (q.y + ((q.y - c.y) / d) * grow) * p.aspect];
  });
}

/**
 * Where a landmark's building stands in a photo, as its phone has it: its
 * main building's outline from the ground to its top and a few metres over
 * it (for what stands on the roof), framed (`buildingInPhoto`). Null when
 * the photo does not show it so. What the agent is shown of a photo, and
 * what the page shows as the agent's view, both come from here.
 */
export function photoOutline(source: LandmarkSource, p: BuildingPhoto): [number, number][] | null {
  const building = source.buildings.find((b) => !b.part) ?? source.buildings[0];
  const ring = building ? source.ring(building.osm) : undefined;
  if (!building || !ring) return null;
  const levels = Number(building.tags["building:levels"]);
  const height = (building.height ?? (Number.isFinite(levels) && levels > 0 ? levels * 3 : 20)) + 3;
  return buildingInPhoto(p, ring, height);
}

/**
 * Where the building is framed in a photo for the agent: the frame drawn by hand, none when the person
 * chose the photo whole, else the one worked out from where the phone stood. Null: the photo goes
 * whole.
 */
export function frameIn(source: LandmarkSource, p: BuildingPhoto): [number, number][] | null {
  if (p.frame === "none") return null;
  if (Array.isArray(p.frame)) return p.frame;
  return photoOutline(source, p);
}

/**
 * A photo with everything but the building blacked out and the building framed in red. `outline` is
 * `buildingInPhoto`'s, fractions of the photo.
 */
export async function maskedPhoto(imaging: Imaging, picture: Picture, outline: readonly [number, number][]): Promise<Picture> {
  const s = imaging.surface(picture.width, picture.height);
  const ctx = s.context;
  ctx.drawPicture(picture, 0, 0, picture.width, picture.height);
  const path = () => {
    outline.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x * picture.width, y * picture.height) : ctx.lineTo(x * picture.width, y * picture.height)));
    ctx.closePath();
  };
  ctx.beginPath();
  ctx.rect(0, 0, picture.width, picture.height);
  path();
  ctx.fillStyle = "rgb(0, 0, 0)";
  ctx.fill("evenodd");
  ctx.beginPath();
  path();
  ctx.strokeStyle = "rgb(230, 30, 30)";
  ctx.lineWidth = Math.max(3, Math.round(Math.max(picture.width, picture.height) / 350));
  ctx.stroke();
  return (await imaging.decode(await imaging.encode(s, "image/jpeg", 0.9)))!;
}

/**
 * A photo as the agent placed it: its walls the ones named, the one faced most first, and its camera a
 * likely one before them, as far from the building as the phone had it (10 to 60 m), looking at the
 * first wall's middle, or at the corner two walls that meet share, tilted as the phone was. It is
 * given whole from then on, its own place gone, unless the person framed it by hand. `outline` is the
 * building's, counter-clockwise, as the walls are numbered.
 */
export function placeBefore(p: BuildingPhoto, outline: readonly { x: number; y: number }[], walls: readonly number[]): BuildingPhoto {
  const n = outline.length;
  const wall = (i: number) => {
    const a = outline[i]!, b = outline[(i + 1) % n]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { a, b, out: { x: (b.y - a.y) / l, y: -(b.x - a.x) / l } };
  };
  const first = wall(walls[0]!);
  let at = { x: (first.a.x + first.b.x) / 2, y: (first.a.y + first.b.y) / 2 }, out = first.out;
  const second = walls[1];
  if (second !== undefined && ((second + 1) % n === walls[0] || (walls[0]! + 1) % n === second)) {
    const other = wall(second);
    at = (walls[0]! + 1) % n === second ? first.b : first.a;
    const l = Math.hypot(first.out.x + other.out.x, first.out.y + other.out.y) || 1;
    out = { x: (first.out.x + other.out.x) / l, y: (first.out.y + other.out.y) / l };
  }
  let far = Infinity;
  for (let i = 0; i < n; i++) {
    const { a, b } = wall(i);
    const sx = b.x - a.x, sy = b.y - a.y, l2 = sx * sx + sy * sy || 1;
    const t = Math.min(1, Math.max(0, ((p.eye[0] - a.x) * sx + (p.eye[1] - a.y) * sy) / l2));
    far = Math.min(far, Math.hypot(a.x + sx * t - p.eye[0], a.y + sy * t - p.eye[1]));
  }
  const d = Math.min(60, Math.max(10, far));
  const level = Math.hypot(p.forward[0], p.forward[1]) || 1;
  const r = (v: number, k: number) => Math.round(v * k) / k;
  // Its lean was the phone's about its old look: a likely camera is held level.
  const { doubt: _, up: __, ...rest } = p;
  return { ...rest, walls: [...walls], eye: [r(at.x + out.x * d, 10), r(at.y + out.y * d, 10), p.eye[2]], forward: [r(-out.x * level, 1000), r(-out.y * level, 1000), p.forward[2]],
    placed: true, frame: Array.isArray(p.frame) ? p.frame : "none" };
}
