// The building from straight above: a north-up picture the agent gave
// (`add_ortho`), cut round the building, and the same with the building's
// outline and its walls' numbers over it, as the photos' plan has them
// (`PhotoPlan.ts`). With no picture given it is the plan alone, among the
// houses and the streets the map's data has round it.

import type { Imaging, Picture } from "../imaging/Images.ts";
import { readJSON, writeJSON, type Files } from "../project/Files.ts";
import type { Surroundings } from "./PhotoPlan.ts";

interface Point {
  x: number;
  y: number;
}

/** A north-up picture from above: its outer edges in degrees, west, south, east and north, and whom it is owed to. */
export interface Ortho {
  bounds: [number, number, number, number];
  credit: string;
}

/** The metres shown round the building's farthest corner, the least and the most shown across, and the picture's side. */
const room = 12, leastAcross = 60, mostAcross = 600, side = 1024;

const orthoFile = "above.json", pictureFile = "above.image";
/** Metres a degree north, and one east at a latitude: the landmarks' own (`LandmarkSource`). */
const north = 110_574, east = (lat: number) => Math.cos((lat * Math.PI) / 180) * 111_320;

/** The picture kept for the building in `folder`. Throws with what is wrong with it. */
export async function keepOrtho(files: Files, folder: string, imaging: Imaging, bytes: Uint8Array, given: { bounds: unknown; credit: unknown }, centre: readonly [number, number]): Promise<void> {
  const b = given.bounds;
  if (!Array.isArray(b) || b.length !== 4 || !b.every((v) => typeof v === "number" && Number.isFinite(v)) || !(b[0] < b[2] && b[1] < b[3])) throw new Error("`bounds` are the picture's outer edges in degrees, [west, south, east, north].");
  if (!(b[0] <= centre[0] && centre[0] <= b[2] && b[1] <= centre[1] && centre[1] <= b[3])) throw new Error(`The picture does not hold the building, whose middle is at longitude ${centre[0]}, latitude ${centre[1]}: check \`bounds\`, [west, south, east, north].`);
  if (!(await imaging.decode(bytes))) throw new Error("It is no picture that can be read: give a north-up JPEG, PNG or WebP.");
  await files.write(folder + pictureFile, bytes);
  await writeJSON(files, folder + orthoFile, { bounds: b as Ortho["bounds"], credit: typeof given.credit === "string" ? given.credit.trim().slice(0, 200) : "" } satisfies Ortho);
}

/** The picture kept, null when none was given. */
export async function keptOrtho(files: Files, folder: string, imaging: Imaging): Promise<(Ortho & { picture: Picture }) | null> {
  const ortho = await readJSON<Ortho>(files, folder + orthoFile), bytes = ortho && (await files.read(folder + pictureFile));
  const picture = bytes ? await imaging.decode(bytes) : null;
  return ortho && picture ? { ...ortho, picture } : null;
}

export interface Above {
  /** The picture alone, null when none was given, and the plan with the building's outline and its walls' numbers, over it. */
  plain: Uint8Array | null;
  marked: Uint8Array;
  /** Metres from edge to edge, and what a pixel of the picture given is on the ground. */
  across: number;
  metresPerPixel: number | null;
}

/**
 * The view: `centre` the building's longitude and latitude, `outline` its
 * ring in metres east and north of it, counter-clockwise as its walls are
 * numbered. `across` metres are shown, by default the building with some room.
 */
export async function viewFromAbove(imaging: Imaging, ortho: (Ortho & { picture: Picture }) | null, round: Surroundings, centre: readonly [number, number], outline: readonly Point[], across?: number): Promise<Above> {
  const reach = Math.max(...outline.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))), 1);
  const shown = Math.min(Math.max(mostAcross, across === undefined ? (reach + room) * 2 : 0), Math.max(across ?? (reach + room) * 2, across === undefined ? leastAcross : 20));
  const s = imaging.surface(side, side), c = s.context;
  const scale = side / shown, X = (x: number) => side / 2 + x * scale, Y = (y: number) => side / 2 - y * scale;
  const path = (line: readonly Point[], closed: boolean) => {
    c.beginPath();
    line.forEach((q, i) => (i === 0 ? c.moveTo(X(q.x), Y(q.y)) : c.lineTo(X(q.x), Y(q.y))));
    if (closed) c.closePath();
  };
  const label = (text: string, x: number, y: number) => {
    c.fillStyle = "rgb(0, 0, 0)";
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) c.fillText(text, x + dx, y + dy);
    c.fillStyle = "rgb(255, 255, 255)";
    c.fillText(text, x, y);
  };
  let plain: Uint8Array | null = null, metresPerPixel: number | null = null;
  c.fillStyle = ortho ? "rgb(40, 40, 40)" : "rgb(150, 150, 145)";
  c.fillRect(0, 0, side, side);
  if (ortho) {
    const [w, south, e, n] = ortho.bounds, k = east(centre[1]);
    const left = X((w - centre[0]) * k), right = X((e - centre[0]) * k), top = Y((n - centre[1]) * north), bottom = Y((south - centre[1]) * north);
    c.drawPicture(ortho.picture, left, top, right - left, bottom - top);
    metresPerPixel = ((e - w) * k) / ortho.picture.width;
  } else {
    c.strokeStyle = "rgb(190, 190, 185)";
    c.lineWidth = Math.max(4, 7 * scale);
    for (const street of round.streets) {
      path(street.line, false);
      c.stroke();
    }
    c.fillStyle = "rgb(120, 118, 112)";
    for (const ring of round.buildings) {
      path(ring, true);
      c.fill();
    }
  }
  c.textBaseline = "middle";
  c.font = "bold 15px sans-serif";
  label("N ↑", 10, 16);
  c.font = "13px sans-serif";
  label(`${Math.round(shown)} m across`, 10, 36);
  if (ortho?.credit) label(`Imagery: ${ortho.credit}`, 10, side - 12);
  if (ortho) plain = await imaging.encode(s, "image/jpeg", 0.9);
  // The outline and the walls' numbers, on their outer side.
  c.strokeStyle = "rgb(255, 40, 40)";
  c.lineWidth = 2;
  path(outline, true);
  c.stroke();
  c.font = "bold 15px sans-serif";
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    // A wall too short to read a number by has none.
    if (l * scale >= 18) label(String(i), X((a.x + b.x) / 2 + ((b.y - a.y) / l) * (12 / scale)) - 4, Y((a.y + b.y) / 2 - ((b.x - a.x) / l) * (12 / scale)));
  });
  return { plain, marked: await imaging.encode(s, "image/jpeg", 0.9), across: shown, metresPerPixel };
}
