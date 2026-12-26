// The search of the site's own archive of street photos: the site answers with the photos chosen for
// the building beforehand, and each is judged here by its pose as the
// other sources' are. It holds some cities so far.

import { archiveAddress, type Subject } from "../../photos/Subject.ts";
import type { StreetPhoto } from "../street/StreetPhoto.ts";
import type { StreetScene } from "../street/StreetScene.ts";
import { judged, letters, lineOf, type Found } from "./Found.ts";

/** A photo of the archive as the site gives it. */
export interface ArchivePhoto {
  id: string;
  lat: number;
  lon: number;
  heading: number;
  fov: number | null;
  width: number | null;
  height: number | null;
  /** Unix seconds. */
  taken: number;
  light: string;
  author: string | null;
  license: string | null;
  link: string;
  /** Metres over the ground of one from straight above (`light` "above"). */
  up?: number | null;
  /** How one from above was taken. */
  how?: string;
}

/** A photo of the archive as the geometry needs it. */
export function archivePhoto(p: ArchivePhoto, scene: StreetScene): StreetPhoto {
  const width = p.width ?? 2048, height = p.height ?? 1536;
  const captured = p.taken * 1000;
  return {
    id: p.id, at: scene.metres(p.lon, p.lat), compass: p.heading, confirmedBy: 0, pano: false, camera: "perspective",
    focal: p.fov !== null && p.fov > 10 && p.fov < 170 ? (0.5 * (width / Math.max(width, height))) / Math.tan((p.fov * Math.PI) / 360) : 0.7,
    width, height, captured, author: p.author ?? "unknown", sequence: p.id, poseDoubt: false, quality: null, fromDevice: false,
    hour: Math.floor((((p.taken / 3600 + Math.round(scene.lon / 15)) % 24) + 24) % 24), pitch: null,
  };
}

/**
 * The archive's photos that look at `facade` (its index) or at the building: in the order the site gives them, the best of
 * each side first (it knows how exact each pose is, and what agents rejected), or the newest first. One from straight
 * above shows no facade: it is among the whole building's, before them.
 */
export function archiveFound(photos: readonly ArchivePhoto[], scene: StreetScene, o: { facade: number | null; newest: boolean; since: number | null }): Found[] {
  const above = o.facade !== null ? [] : photos.filter((p) => p.light === "above" && p.taken * 1000 >= (o.since ?? 0));
  const looks = photos.flatMap((p) => {
    if (p.light === "above") return [];
    const photo = archivePhoto(p, scene);
    const view = p.taken * 1000 < (o.since ?? 0) ? null : judged(photo, scene, o.facade);
    return view ? [{ p, view }] : [];
  });
  if (o.newest) looks.sort((a, b) => b.p.taken - a.p.taken);
  const pictureOf = (p: ArchivePhoto) => `${globalThis.location?.origin ?? ""}/api/internal/streets/photo/${p.id}`;
  const roofs = above.map((p, i): Found => ({
    key: `${letters.archive}${i + 1}`, source: "archive", id: p.id, view: null, above: true, small: pictureOf(p), large: pictureOf(p),
    line: `from above${p.how ? `, ${p.how}` : ""}: its roof and plan, north ${p.heading > 10 && p.heading < 350 ? `turned ${Math.round(p.heading)}° from up` : "up"}, ${new Date(p.taken * 1000).toISOString().slice(0, 10)}, ${p.author ?? "unknown"}, ${p.license ?? ""}; what was built or pulled down since is not as it is now, so check that it is this building`, link: p.link,
  }));
  return [...roofs, ...looks.map(({ p, view }, i): Found => {
    const picture = pictureOf(p);
    return {
      key: `${letters.archive}${roofs.length + i + 1}`, source: "archive", id: p.id, view, small: picture, large: picture,
      line: lineOf(view, scene, "") + (p.light === "day" ? "" : `; ${p.light}`), link: p.link,
    };
  })];
}

export async function searchArchive(scene: StreetScene, subject: Subject, o: { facade: number | null; newest: boolean; since: number | null }): Promise<{ total: number; found: Found[] }> {
  const r = await fetch(archiveAddress(subject), { credentials: "same-origin" }).catch(() => null);
  if (!r?.ok) throw new Error(`The archive did not answer${r ? ` (${r.status})` : ""}: search the other sources, or try again later.`);
  const { photos } = (await r.json()) as { photos: ArchivePhoto[] };
  return { total: photos.length, found: archiveFound(photos, scene, o) };
}
