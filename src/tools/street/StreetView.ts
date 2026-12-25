// What a photo shows of the building, facade by facade, and how good a look
// it is: from where the camera stands, which way it looks and how wide,
// which facades are in the frame, how much of each, how square on, whether
// another building stands in the way, and where in the picture the building
// is (its frame, drawn in red for the agent). A port of the editor's
// `StreetView`, with its constants and its order.

import { photoDate, type StreetPhoto } from "./StreetPhoto.ts";
import { bearing, dot, len, mul, add, side, sub, wrap, type StreetScene } from "./StreetScene.ts";

/** A frame as fractions of the picture's width and height, from the top left. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StreetView {
  photo: StreetPhoto;
  /** Metres to the nearest point of a facade it sees. */
  distance: number;
  /** The side of the centre the camera stands on (a compass bearing). */
  from: number;
  /** Degrees between where the camera looks and the centre (0 for a panorama). */
  off: number;
  /** Of each facade, the part in the frame (0 to 1), and which of its samples. */
  seen: number[];
  seenSamples: boolean[][];
  /** Of each facade, how good a look (0 to 1). */
  looks: number[];
  /** The facade it shows best. */
  best: number;
  /** The part of the whole perimeter in the frame. */
  coverage: number;
  /** Where the building is in the picture; in a panorama the cut taken round it. */
  box: Box;
  share: number;
  hidden: number;
  score: number;
}

/** A look at a facade counts from this much of it in the frame. */
export const enough = 0.2;
/** Degrees a compass may be off: a candidate keeps the building inside the frame by this much. */
const edgeMargin = 12;

/**
 * The look a photo gives of the scene's building, null when it shows no facade (behind the camera, out of the
 * frame, hidden). A `quick` look leaves out what hides it, for sorting thousands. A `central` look has the
 * building well inside the frame (`edgeMargin`): a candidate's, not a neighbouring frame's.
 */
export function streetView(photo: StreetPhoto, scene: StreetScene, quick = false, central = true): StreetView | null {
  if (scene.facades.length === 0 || scene.inside(photo.at)) return null;
  const toCentre = bearing(mul(photo.at, -1));
  const from = (toCentre + 180) % 360;
  // The view's direction: the compass. A panorama looks everywhere, so it is never off, but its picture is still laid out from its compass.
  const look = photo.compass ?? toCentre;
  const off = photo.pano ? 0 : Math.abs(wrap(look - toCentre));
  const w = photo.width, h = photo.height, l = Math.max(w, h);
  const kind = photo.pano ? "spherical" : photo.camera;
  const half = kind === "spherical" || kind === "equirectangular" ? 180
    : kind === "fisheye" ? Math.min(90, ((0.5 / photo.focal) * 180) / Math.PI)
    : (Math.atan((0.5 * w) / l / photo.focal) * 180) / Math.PI;
  // The photo's own worth, the same for every facade.
  const years = photo.captured !== null ? (Date.now() - photo.captured) / 31_557_600_000 : 8;
  const fresh = Math.max(0.6, 1 - years * 0.05);
  const sure = photo.poseDoubt ? 0.7 : 1;
  const good = photo.quality !== null ? 0.5 + 0.5 * photo.quality : 0.9;
  const day = photo.hour !== null ? (photo.hour >= 7 && photo.hour <= 19 ? 1 : 0.4) : 1;
  const worth = fresh * sure * good * day * (photo.pano ? 0.9 : 1) * (photo.fromDevice ? 0.8 : 1);
  // Each facade's samples: facing the camera, not glancing, in the frame, not hidden by another building.
  const seen: number[] = [], looks: number[] = [], seenSamples: boolean[][] = [];
  let lo = Infinity, hi = -Infinity, nearest = Infinity, rays = 0, blocked = 0, perimeter = 0, inFrame = 0;
  const others = quick ? [] : scene.othersFrom(photo.at);
  for (const f of scene.facades) {
    perimeter += f.length;
    let count = 0, incidence = 0, near = Infinity, blockedHere = 0;
    const rels: number[] = [];
    const flags = f.samples.map(() => false);
    f.samples.forEach(({ p: s, n: normal }, i) => {
      const d = sub(s, photo.at), dist = len(d);
      if (dist <= 2 || dist > 300) return;
      const sine = dot(normal, mul(d, -1)) / dist;
      if (sine < 0.12) return; // behind the wall's plane, or along it
      const rel = wrap(bearing(d) - look);
      if (!photo.pano && Math.abs(rel) > half) return;
      if (!quick) {
        rays += 1;
        const p0 = add(photo.at, mul(d, 3 / Math.max(dist, 3))), p1 = add(photo.at, mul(d, 1 - 1.5 / Math.max(dist, 1.5)));
        if (scene.hidden(p0, p1, others)) {
          blocked += 1;
          blockedHere += 1;
          return;
        }
      }
      count += 1;
      flags[i] = true;
      rels.push(rel);
      incidence += sine;
      near = Math.min(near, dist);
    });
    const part = count / f.samples.length;
    seen.push(part);
    seenSamples.push(flags);
    if (count === 0) {
      looks.push(0);
      continue;
    }
    inFrame += part * f.length;
    nearest = Math.min(nearest, near);
    const rlo = Math.min(...rels), rhi = Math.max(...rels);
    lo = Math.min(lo, rlo);
    hi = Math.max(hi, rhi);
    // Square on from 45°, half as good at 20°; large from 20° of the frame; too near to see it whole (within a fifth of its length), or too far to see its detail.
    const square = Math.min(1, incidence / count / 0.7);
    const step = f.length / f.samples.length;
    const width = rhi - rlo + (Math.atan2(step, near) * 180) / Math.PI;
    const large = Math.min(1, width / 20);
    const close = near < Math.max(8, f.length / 5) ? 0.5 : near > 180 ? 0.5 : 1;
    const clear = count + blockedHere > 0 ? count / (count + blockedHere) : 1;
    looks.push(part * square * large * close * clear * worth);
  }
  let best = -1;
  looks.forEach((v, i) => { if (best < 0 || v > looks[best]!) best = i; });
  if (best < 0 || looks[best]! <= 0 || seen[best]! < enough) return null;
  const distance = nearest;
  if (distance <= 5) return null;
  const coverage = perimeter > 0 ? inFrame / perimeter : 0;
  const hidden = quick ? 0 : rays === 0 ? 1 : blocked / rays;
  if (hidden >= 0.7) return null;
  // The frame: the seen part's bearings across, the top and the foot at the nearest point down, up and down by the camera's tilt.
  const top = (Math.atan2(scene.top - 2, Math.max(distance, 1)) * 180) / Math.PI, bottom = (Math.atan2(-2, Math.max(distance, 1)) * 180) / Math.PI;
  const tilt = photo.pano ? 0 : photo.pitch ?? 0;
  const up = top - tilt, down = bottom - tilt;
  const rad = (a: number) => (a * Math.PI) / 180;
  let x0: number, x1: number, y0: number, y1: number;
  if (kind === "spherical" || kind === "equirectangular") {
    // Wide margins: a panorama's compass is often some degrees off.
    x0 = 0.5 + (lo - 20) / 360;
    x1 = 0.5 + (hi + 20) / 360;
    y0 = 0.5 - Math.min(top + 10, 80) / 180;
    y1 = 0.5 - Math.max(bottom - 12, -60) / 180;
  } else if (kind === "fisheye") {
    const x = (a: number) => 0.5 + ((photo.focal * l) / w) * rad(a);
    x0 = x(lo - 2);
    x1 = x(hi + 2);
    y0 = 0.5 - ((photo.focal * l) / h) * rad(up);
    y1 = 0.5 - ((photo.focal * l) / h) * rad(down);
  } else {
    const clampA = (a: number) => Math.max(-80, Math.min(80, a));
    const x = (a: number) => 0.5 + ((photo.focal * l) / w) * Math.tan(rad(clampA(a)));
    x0 = x(lo - 2);
    x1 = x(hi + 2);
    y0 = 0.5 - ((photo.focal * l) / h) * Math.tan(rad(clampA(up)));
    y1 = 0.5 - ((photo.focal * l) / h) * Math.tan(rad(clampA(down)));
  }
  const c01 = (v: number) => Math.max(0, Math.min(1, v));
  const box = { x: c01(x0), y: c01(y0), w: Math.max(0, c01(x1) - c01(x0)), h: Math.max(0, c01(y1) - c01(y0)) };
  const share = photo.pano ? Math.min(1, (hi - lo) / 90) : box.w;
  if (share <= 0.06) return null;
  // Well inside the frame: with its compass a little off either way, a quarter of the frame's width still holds the building, and by its tilt a quarter of its height.
  if (central && !photo.pano) {
    const margin = Math.min(edgeMargin, half * 0.35);
    const inner = Math.max(0, Math.min(hi, half - margin) - Math.max(lo, -half + margin));
    if (inner < 0.25 * 2 * half) return null;
    if (photo.pitch !== null) {
      const vhalf = photo.camera === "fisheye" ? ((0.5 * h) / l / photo.focal) * 180 / Math.PI : (Math.atan((0.5 * h) / l / photo.focal) * 180) / Math.PI;
      const held = Math.max(0, Math.min(up, vhalf) - Math.max(down, -vhalf));
      if (held < 0.25 * 2 * vhalf) return null;
    }
  }
  const mean = perimeter > 0 ? looks.reduce((s, v, i) => s + v * scene.facades[i]!.length, 0) / perimeter : 0;
  return { photo, distance, from, off, seen, seenSamples, looks, best, coverage, box, share, hidden, score: 0.6 * looks[best]! + 0.4 * mean };
}

/** The facades it shows, best first: "the north facade whole, a third of the east facade". */
export function shows(view: StreetView, scene: StreetScene): string {
  return view.looks.map((_, i) => i).filter((i) => view.seen[i]! >= enough && view.looks[i]! > 0)
    .sort((a, b) => view.looks[b]! - view.looks[a]!)
    .map((i) => `${scene.facades[i]!.name} ${scene.part(i, view.seenSamples[i]!)}`).join(", ");
}

export function viewLine(view: StreetView, scene: StreetScene): string {
  const p = view.photo;
  const how = p.pano ? "a panorama, cut to it" : `${Math.round(view.share * 100)}% of the frame, ${Math.round(view.off)}° off`;
  const doubts = [p.confirmedBy > 0 ? `borne out by ${p.confirmedBy} neighbouring frames of its track` : null,
    p.headingNote ?? null, p.fromDevice ? "its pose is the device's alone" : null,
    (p.hour ?? 12) < 7 || (p.hour ?? 12) > 19 ? "at night" : null].filter(Boolean);
  return `${Math.round(view.distance)} m, from the ${side(view.from)}, shows ${shows(view, scene)}, ${how}, ${photoDate(p)}, by ${p.author}`
    + (doubts.length ? ` (${doubts.join(", ")})` : "");
}
