// A track of street photos (a sequence: one car's or walker's pass) its frames in the order taken: what tells a photo's pose
// from a mistake. A photo's place must run smoothly with its neighbours',
// its track must keep to the street (not cross a building), a dashcam's look
// follows the way it goes (a missing or stray compass is replaced by it),
// and the facade the photo shows must be seen from its neighbouring frames
// too: one frame alone that sees it is a mistake of its pose more often than
// not. A port of the editor's `StreetTrack`, with its constants.

import { poseAt, type StreetPhoto } from "./StreetPhoto.ts";
import { add, bearing, len, mul, sub, wrap, type P2, type StreetScene } from "./StreetScene.ts";
import { enough, streetView } from "./StreetView.ts";

export interface Frame {
  id: string;
  at: P2;
  compass: number | null;
  time: number;
  pano: boolean;
}

/** Which way it went at a frame, from the frame before to the frame after; null standing still (under 3 m). */
export function course(f: readonly Frame[], i: number): number | null {
  const d = sub(f[Math.min(f.length - 1, i + 1)]!.at, f[Math.max(0, i - 1)]!.at);
  return len(d) >= 3 ? bearing(d) : null;
}

export class StreetTrack {
  readonly frames: Frame[];
  readonly index = new Map<string, number>();
  /** Its camera looks the way it goes (a dashcam's): of its frames with a way and a compass, three in four have the compass within 30° of it. */
  readonly forward: boolean;
  /** It has no compass: every angle missing or 0. */
  readonly compassless: boolean;

  constructor(frames: readonly Frame[]) {
    // A photo by a tile's edge comes in both tiles: once.
    const ids = new Set<string>();
    this.frames = frames.filter((f) => !ids.has(f.id) && ids.add(f.id)).sort((a, b) => a.time - b.time);
    this.frames.forEach((f, i) => { if (!this.index.has(f.id)) this.index.set(f.id, i); });
    this.compassless = this.frames.every((f) => (f.compass ?? 0) === 0);
    let agree = 0, total = 0;
    this.frames.forEach((f, i) => {
      const c = course(this.frames, i);
      if (c === null || !f.compass) return;
      total += 1;
      if (Math.abs(wrap(f.compass - c)) < 30) agree += 1;
    });
    this.forward = total >= 3 && agree >= 0.75 * total;
  }

  /** The heading to judge a frame by: its compass; the way it went when it has none (0 is none); the way a dashcam went when its compass strays from it by more than 30°. */
  heading(i: number, compass: number | null): { heading: number | null; note?: string } {
    const way = course(this.frames, i);
    if (!compass || this.compassless) {
      return way === null ? { heading: null, note: "no compass, standing still" } : { heading: way, note: "no compass: looking the way it went" };
    }
    if (this.forward && way !== null && Math.abs(wrap(compass - way)) > 30) {
      return { heading: way, note: "its compass strays from the way its dashcam went: looking the way it went" };
    }
    return { heading: compass };
  }

  /** Whether a photo of the track is borne out by it: the photo to judge by (heading corrected, the neighbours counted), or why not. */
  confirm(photo: StreetPhoto, scene: StreetScene): { photo: StreetPhoto | null; why: string } {
    const i = this.index.get(photo.id);
    const f = this.frames;
    if (i === undefined) return { photo: null, why: "not in its track" };
    if (i === 0 || i === f.length - 1) return { photo: null, why: f.length < 3 ? "its track is too short to bear it out" : "at its track's end, nothing to bear it out on one side" };
    // Its place on the line between the frames before and after it, at the time it was taken.
    const before = f[i - 1]!, after = f[i + 1]!;
    const span = after.time - before.time;
    const t = span > 0 ? Math.max(0, Math.min(1, (f[i]!.time - before.time) / span)) : 0.5;
    const expected = add(before.at, mul(sub(after.at, before.at), t));
    const off = len(sub(photo.at, expected)), allowed = 6 + 0.3 * len(sub(after.at, before.at));
    if (off > allowed) return { photo: null, why: `its place jumps ${Math.round(off)} m off its track` };
    // The street: the path through it and two frames each side.
    const start = Math.max(0, i - 2);
    const path = f.slice(start, Math.min(f.length, i + 3)).map((fr) => fr.at);
    path[i - start] = photo.at;
    if (scene.throughBuilding(path)) return { photo: null, why: "its track runs through a building: its GPS strayed" };
    const judged: StreetPhoto = { ...photo };
    if (!photo.pano) {
      const { heading, note } = this.heading(i, photo.compass);
      if (heading === null) return { photo: null, why: note ?? "no heading" };
      judged.compass = heading;
      judged.headingNote = note;
    } else if (!photo.compass) {
      return { photo: null, why: "a panorama without a compass: where it is cut is unknown" };
    }
    const view = streetView(judged, scene, true);
    if (!view) return { photo: null, why: "no facade in the frame by its corrected heading" };
    // Its neighbours, each by its own place and heading, must see the same facade.
    let seen = 0;
    for (let j = start; j <= Math.min(f.length - 1, i + 2); j++) {
      if (j === i) continue;
      const n = f[j]!;
      const h = n.pano ? n.compass ?? 0 : this.heading(j, n.compass).heading;
      if (h === null) continue;
      const v = streetView(poseAt(n.id, n.at, h, photo.focal, photo.width, photo.height, n.pano), scene, true, false);
      if (v && v.seen[view.best]! >= enough) seen += 1;
    }
    if (seen < 2) return { photo: null, why: `${seen === 0 ? "none" : "only one"} of its neighbouring frames sees ${scene.facades[view.best]!.name}: one frame alone is a mistake of its pose` };
    judged.confirmedBy = seen;
    return { photo: judged, why: "" };
  }
}
