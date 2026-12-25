// The frames of a building's reference photos, looked over and set right by the agent that found them.
// A photo's frame is where the building stands in it: the modelling agent is given the photo with the
// rest blacked out (`modelling/Views.ts`, `maskedPhoto`), so a frame on another building, or on half
// of this one, spoils the photo. It is worked out from the photo's pose (`photoOutline`), and a
// source's pose is often some metres and degrees off.
//
// Here: the frame worked out for a reference task's building, which has no
// landmark yet, by the same geometry (`buildingInPhoto`); the frame the
// agent gives, read (a ring of points, a box, none, or the one worked out
// again); and the pictures it judges by, the frame in red with the rest
// dimmed, not blacked out, so what is round it is seen, alone with a grid
// of the photo's fractions to name points by, or several on a sheet.

import type { Imaging, Picture } from "../imaging/Images.ts";
import { photosAbout, type Pose } from "../modelling/Photos.ts";
import { buildingInPhoto, isFrame, type PhotoFrame } from "../modelling/Views.ts";

export type Ring = [number, number][];

/**
 * Where a building stands in each photo by its pose, as the modelling works it out: `outline` its ring ([longitude,
 * latitude] each), `top` its height in metres. Null for a photo that does not show it so: it goes whole.
 */
export function workedFrames(outline: readonly (readonly [number, number])[], top: number, poses: readonly Pose[]): Map<number, Ring | null> {
  const lons = outline.map((p) => p[0]), lats = outline.map((p) => p[1]);
  const centre: [number, number] = [(Math.min(...lons) + Math.max(...lons)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2];
  // The landmarks' own metres (`LandmarkSource`), so the frame is the one the modelling gives.
  const k = Math.cos((centre[1] * Math.PI) / 180) * 111_320;
  const ring = outline.map(([lon, lat]) => ({ x: (lon - centre[0]) * k, y: (lat - centre[1]) * 110_574 }));
  const first = ring[0], last = ring[ring.length - 1];
  if (first && last && ring.length > 3 && first.x === last.x && first.y === last.y) ring.pop();
  const out = new Map<number, Ring | null>();
  // A few metres over its top, for what stands on the roof (`photoOutline`).
  for (const p of photosAbout(ring, centre, poses)) out.set(p.id, buildingInPhoto(p, ring, top + 3));
  return out;
}

const round3 = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;

/**
 * The frame the agent gives: "auto" for the one worked out, "none" for the photo whole, a box [left, top, right,
 * bottom], or a ring of three points or more ([x, y] each), all in fractions of the photo. Throws with what to give.
 */
export function frameGiven(given: unknown): PhotoFrame | "auto" {
  const how = "frame is \"auto\" (the one worked out from the pose), \"none\" (the photo whole), a box [left, top, right, bottom], or a ring of points [[x, y], ...] round the building, in fractions of the photo (0 to 1 across from the left, 0 to 1 down from the top)";
  if (given === "auto" || given === "none") return given;
  if (!Array.isArray(given)) throw new Error(how);
  const number = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= -0.05 && v <= 1.05;
  let ring: Ring;
  if (given.length === 4 && given.every(number)) {
    const [x0, y0, x1, y1] = given as number[];
    ring = [[x0!, y0!], [x1!, y0!], [x1!, y1!], [x0!, y1!]];
  } else if (given.length >= 3 && given.every((p) => Array.isArray(p) && p.length === 2 && p.every(number))) {
    ring = (given as number[][]).map(([x, y]) => [x!, y!]);
  } else throw new Error(how);
  ring = ring.map(([x, y]) => [round3(x), round3(y)]);
  let area = 0;
  ring.forEach(([x, y], i) => {
    const [nx, ny] = ring[(i + 1) % ring.length]!;
    area += x * ny - nx * y;
  });
  if (Math.abs(area) / 2 < 0.004) throw new Error(`That frame holds next to nothing of the photo. ${how}`);
  if (!isFrame(ring)) throw new Error(how);
  return ring;
}

/** A frame in a few words, for the agent. */
export function frameWords(own: PhotoFrame | undefined, worked: Ring | null | undefined): string {
  if (own === "none") return "no frame, set: it goes whole";
  if (Array.isArray(own)) return "frame set by hand or by you";
  if (worked === undefined) return "its pose could not be read: it goes whole";
  return worked ? "frame worked out from its pose" : "the building is not found in it by its pose: it goes whole";
}

/** The frame a photo goes to the modelling with: its own, else the one worked out; null for the photo whole. */
export function frameOf(own: PhotoFrame | undefined, worked: Ring | null | undefined): Ring | null {
  return own === "none" ? null : Array.isArray(own) ? own : worked ?? null;
}

/** A picture in `at` of a surface, dimmed outside `frame` with the frame in red; with a grid of its fractions when asked. */
function drawFramed(s: ReturnType<Imaging["surface"]>, picture: Picture, frame: Ring | null, at: { x: number; y: number; w: number; h: number }, grid: boolean): void {
  const g = s.context;
  const k = Math.min(at.w / picture.width, at.h / picture.height), w = picture.width * k, h = picture.height * k;
  const x = at.x + (at.w - w) / 2, y = at.y + (at.h - h) / 2;
  g.drawPicture(picture, x, y, w, h);
  const line = Math.max(2, Math.round(Math.max(w, h) / 320));
  if (frame) {
    const path = () => {
      frame.forEach(([fx, fy], i) => (i === 0 ? g.moveTo(x + fx * w, y + fy * h) : g.lineTo(x + fx * w, y + fy * h)));
      g.closePath();
    };
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.beginPath();
    g.rect(x, y, w, h);
    path();
    g.fillStyle = "rgba(0, 0, 0, 0.6)";
    g.fill("evenodd");
    g.beginPath();
    path();
    g.strokeStyle = "rgba(255, 26, 26, 0.95)";
    g.lineWidth = line;
    g.stroke();
    g.restore();
  }
  if (!grid) return;
  g.font = `bold ${Math.max(11, Math.round(Math.max(w, h) / 80))}px sans-serif`;
  g.textBaseline = "top";
  for (let i = 1; i < 10; i++) {
    const f = i / 10, gx = Math.round(x + f * w), gy = Math.round(y + f * h);
    g.fillStyle = i === 5 ? "rgba(255, 255, 255, 0.55)" : "rgba(255, 255, 255, 0.3)";
    g.fillRect(gx, y, 1, h);
    g.fillRect(x, gy, w, 1);
    const label = f.toFixed(1);
    for (const [tx, ty] of [[gx + 3, y + 3], [x + 3, gy + 3]] as const) {
      g.fillStyle = "rgba(0, 0, 0, 0.7)";
      g.fillRect(tx - 2, ty - 1, label.length * 8 + 4, 15);
      g.fillStyle = "#ffffff";
      g.fillText(label, tx, ty);
    }
  }
}

/** One photo large, its frame in red and the rest dimmed, under a grid of its fractions (a line each tenth, named along the top and the left). */
export async function framedLarge(imaging: Imaging, picture: Picture, frame: Ring | null, maxSide = 1280): Promise<Uint8Array> {
  const k = Math.min(1, maxSide / Math.max(picture.width, picture.height));
  const w = Math.round(picture.width * k), h = Math.round(picture.height * k);
  const s = imaging.surface(w, h);
  drawFramed(s, picture, frame, { x: 0, y: 0, w, h }, true);
  return imaging.encode(s, "image/jpeg", 0.85);
}

export interface FrameCell {
  picture: Picture | null;
  frame: Ring | null;
  label: string;
}

/** The photos shown on a sheet of frames: large enough each to see whose building the frame is on. */
export const framesAtOnce = 6;

/** A sheet of photos, each with its frame in red and its name over it. */
export async function framesSheet(imaging: Imaging, cells: readonly FrameCell[]): Promise<Uint8Array | null> {
  if (cells.every((c) => !c.picture)) return null;
  const columns = cells.length <= 1 ? 1 : cells.length <= 4 ? 2 : 3, rows = Math.ceil(cells.length / columns);
  const cw = 480, ch = 400, pad = 6, labelH = 22;
  const s = imaging.surface(columns * cw, rows * ch);
  const g = s.context;
  g.fillStyle = "#1f1f1f";
  g.fillRect(0, 0, s.width, s.height);
  cells.forEach((cell, i) => {
    const x = (i % columns) * cw, y = Math.floor(i / columns) * ch;
    if (cell.picture) drawFramed(s, cell.picture, cell.frame, { x: x + pad, y: y + pad + labelH, w: cw - 2 * pad, h: ch - 2 * pad - labelH }, false);
    g.fillStyle = "#ffffff";
    g.font = "bold 15px sans-serif";
    g.textBaseline = "top";
    g.fillText(cell.label, x + pad, y + pad + 2);
  });
  return imaging.encode(s, "image/jpeg", 0.85);
}
