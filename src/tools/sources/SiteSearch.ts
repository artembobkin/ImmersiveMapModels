// The site's photos judged against the building: the street photos round it,
// and the photos of it that people shared. Each by its pose against the
// building's facades, a pass's frames a track that bears a pose out or not, a
// pass a line.

import type { Listed, SitePhoto } from "../../photos/SitePhotos.ts";
import { askPhotos, photosInFull } from "../../photos/SitePhotos.ts";
import { searchWords, type Subject } from "../../photos/Subject.ts";
import { readJSON, writeJSON, type Files } from "../../project/Files.ts";
import type { StreetPhoto } from "../street/StreetPhoto.ts";
import { bearing, len, mul, type StreetScene } from "../street/StreetScene.ts";
import { StreetTrack, type Frame } from "../street/StreetTrack.ts";
import { enough, streetView, type StreetView } from "../street/StreetView.ts";
import { bestPasses, judged, letters, lineOf, type Found } from "./Found.ts";

/** What a search asks for: a facade (its index) or the whole building, how far round it, the order, and the earliest shot in milliseconds. */
export interface Asked {
  facade: number | null;
  radius: number;
  newest: boolean;
  since: number | null;
}

export type SiteSource = "street" | "files";

/** The metres beyond the radius a pass is read for, so that a photo at its edge has its neighbours. */
const margin = 150;
/** How long a list some service is missing from is kept, in milliseconds: it is asked for again after. */
const partKept = 10 * 60_000;

interface Kept extends Listed {
  radius: number;
  at: number;
}

/** A source's photos round the building, read of the site once and kept in the building's folder: every facade's search is made of them. */
export async function photosRound(files: Files, source: SiteSource, scene: StreetScene, subject: Subject, radius: number, fresh: boolean): Promise<Listed> {
  const path = `references/lists/${source}.json`, kept = fresh ? null : await readJSON<Kept>(files, path);
  if (kept && kept.radius >= radius && (kept.notes.length === 0 || Date.now() - kept.at < partKept)) return kept;
  const listed = await askPhotos<Listed>(source, { ...searchWords(subject, scene), radius: source === "street" ? radius + margin : radius });
  await writeJSON(files, path, { radius, at: Date.now(), ...listed } satisfies Kept);
  return listed;
}

const known = (p: SitePhoto): p is SitePhoto & { lon: number; lat: number } => p.lon !== null && p.lat !== null;

/** A photo with a place as the geometry needs it; one whose heading is unknown looks toward the building. */
function streetPhoto(p: SitePhoto & { lon: number; lat: number }, scene: StreetScene, guess: boolean): StreetPhoto {
  const at = scene.metres(p.lon, p.lat), guessed = guess && p.compass === null && !p.pano;
  return {
    id: p.id, at, compass: guessed ? bearing(mul(at, -1)) : p.compass, confirmedBy: 0, pano: p.pano, camera: p.camera, focal: p.fov !== null ? 0.5 / Math.tan((p.fov * Math.PI) / 360) : 0.7,
    width: p.width ?? 4000, height: p.height ?? 3000, captured: p.captured, author: p.author ?? "unknown", sequence: p.sequence, poseDoubt: p.poseDoubt, quality: p.quality, fromDevice: p.fromDevice,
    hour: p.captured !== null ? Math.floor((((p.captured / 3_600_000 + Math.round(scene.lon / 15)) % 24) + 24) % 24) : null, pitch: p.pitch,
    ...(guessed ? { headingNote: "its camera's place alone is known: looking toward the building" } : {}),
  };
}

const picturesOf = (p: SitePhoto): Pick<Found, "small" | "large"> => ({ ...(p.small ? { small: p.small } : {}), ...(p.large ? { large: p.large } : {}) });

/** The photos that look at `facade` or at the building, a pass a line, the newest first or the best look, those with a heading to trust first, those said to be of it next; then, for the whole building, those with no place. */
export function siteFound(source: SiteSource, photos: readonly SitePhoto[], scene: StreetScene, o: Asked): { total: number; found: Found[] } {
  const placed = photos.filter(known).map((item) => ({ item, photo: streetPhoto(item, scene, source === "files") }));
  const frames = new Map<string, Frame[]>();
  for (const { photo: p } of placed) {
    const of = frames.get(p.sequence) ?? [];
    if (of.length === 0) frames.set(p.sequence, of);
    of.push({ id: p.id, at: p.at, compass: p.compass, time: p.captured ?? 0, pano: p.pano });
  }
  const tracks = new Map([...frames].filter(([, f]) => f.length >= 3).map(([k, f]) => [k, new StreetTrack(f)]));
  const near = placed.filter(({ photo }) => len(photo.at) <= o.radius);
  const looks: { view: StreetView; item: SitePhoto; doubt: string | null }[] = [];
  for (const { item, photo } of near) {
    if (o.since !== null && photo.captured !== null && photo.captured < o.since) continue;
    const track = tracks.get(photo.sequence), i = track?.index.get(photo.id);
    // Where the compass is missing or strays, the way its pass went.
    if (item.rough && !photo.pano && track && i !== undefined) photo.compass = track.heading(i, photo.compass).heading ?? photo.compass;
    if (photo.compass === null && !photo.pano) continue;
    const view = streetView(photo, scene, item.rough === true);
    if (!view || (o.facade !== null ? view.seen[o.facade]! : Math.max(...view.seen)) < enough) continue;
    const borne = track?.confirm(photo, scene);
    if (borne?.photo && !item.weak) view.photo.confirmedBy = borne.photo.confirmedBy;
    looks.push({ view, item, doubt: borne && !borne.photo ? `its track does not bear its pose out (${borne.why})` : null });
  }
  // A heading to trust first, then a photo said to be of the building, then one only taken near it.
  const rankOf = ({ view, item }: { view: StreetView; item: SitePhoto }) => (!item.weak && !view.photo.headingNote ? 0 : item.note ? 1 : 2);
  const passes = bestPasses(looks, o.facade, o.newest), found: Found[] = [0, 1, 2].flatMap((rank) => passes.filter((p) => rankOf(p) === rank)).map(({ view, item, doubt }) => {
    const after = [doubt, item.weak, item.note].filter(Boolean).map((w) => `; ${w}`).join("");
    return { key: "", source, id: item.id, view, ...(view.photo.headingNote ? { guessedHeading: true } : {}), ...(item.title ? { title: item.title } : {}), ...picturesOf(item), line: lineOf(view, scene, "") + after, after, link: item.link };
  });
  if (o.facade === null) {
    const of = photos.filter((p) => !known(p) && p.note).sort((a, b) => Number(b.outside === true) - Number(a.outside === true));
    found.push(...of.map((p): Found => ({ key: "", source, id: p.id, view: null, ...(p.title ? { title: p.title } : {}), ...picturesOf(p), line: `where its camera stood is unknown, ${p.note}`, link: p.link })));
  }
  found.forEach((f, i) => (f.key = `${letters[source]}${i + 1}`));
  return { total: near.length + (o.facade === null ? photos.filter((p) => !known(p)).length : 0), found };
}

/** A page of photos described in full where their list did not: their pictures, and their looks again by their whole pose, with what stands in the way. */
export async function describe(page: readonly Found[], scene: StreetScene): Promise<void> {
  const asked = page.filter((f) => (f.source === "street" || f.source === "files") && !f.large && !f.small);
  if (asked.length === 0) return;
  const full = await photosInFull(asked.map((f) => f.id));
  for (const f of asked) {
    const p = full.get(f.id);
    if (!p) continue;
    Object.assign(f, picturesOf(p));
    if (f.view && known(p)) {
      const old = f.view.photo, photo = { ...streetPhoto({ ...p, sequence: old.sequence }, scene, f.source === "files"), confirmedBy: old.confirmedBy };
      const again = photo.compass === null && !photo.pano ? null : judged(photo, scene, null);
      if (again) f.view = again;
      f.line = lineOf(f.view, scene, "") + (f.after ?? "") + (again ? "" : "; by its whole pose another building may stand in the way") + (p.poseDoubt ? "; its worked out pose and its device's disagree" : "");
    } else f.line += `, ${p.captured !== null ? new Date(p.captured).toISOString().slice(0, 7) : "?"}, by ${p.author ?? "unknown"}`;
    if (f.source === "files") f.line += `, ${p.width ?? "?"}×${p.height ?? "?"}, ${p.license ?? "its licence unknown"}`;
  }
}
