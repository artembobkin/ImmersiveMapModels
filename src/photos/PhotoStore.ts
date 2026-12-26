// The photos taken for a building, kept in its folder on this machine: each
// with its picture as its source gave it, one to look at, where its camera
// stood and looked, and whom its use owes. Nothing of them is sent anywhere
// but their credits, which go with the finished model.

import { archiveAddress, type Subject } from "./Subject.ts";
import { fitted, type Imaging } from "../imaging/Images.ts";
import type { Pose } from "../modelling/Photos.ts";
import { readJSON, writeJSON, type Files } from "../project/Files.ts";
import type { Aerial } from "../tools/sources/Air.ts";
import type { SourceName } from "../tools/sources/Found.ts";
import { attitudeOf } from "./Attitude.ts";
import { abovePose, headingPose, type PoseHint, type SourcePose } from "./Pose.ts";
import { photosInFull, whyNot } from "./SitePhotos.ts";

export type { PoseHint };

/** The sources a photo is taken from. */
export type PhotoSource = SourceName;

/** A photo at its source, ready to be imported. */
interface SourcePhoto {
  /** The address of its picture; null where it is here already (a cut from the air). */
  picture: string | null;
  /** Another one, for when that one does not come. */
  spare?: string;
  /** Unix seconds of the shot. */
  taken: number;
  /** Its pose for the picture's size as it stands upright. */
  pose(width: number, height: number): SourcePose;
  author: string | null;
  license: string | null;
  link: string;
}

/** The most photos one import takes. */
export const importAtOnce = 6;

/** One photo's import: its number here, or why it was not imported. */
export type Imported = { source: string; id: number } | { source: string; error: string };

/** A photo kept: its pose, where it comes from, and whom its use owes. */
export interface KeptPhoto {
  pose: Pose;
  source: PhotoSource;
  sourceId: string;
  taken: number;
  author: string | null;
  license: string | null;
  link: string;
}

/** What is given with an import: poses for photos whose source has none, cameras and pictures of the cuts from the air. */
export interface ImportGiven {
  poses?: Record<string, PoseHint>;
  aerial?: Record<string, Aerial>;
  ready?: Record<string, () => Promise<Uint8Array>>;
  /** The photos the agent found on the web itself, by the ids given them. */
  own?: Record<string, OwnPhoto>;
}

/** A photo the agent found itself: its picture's address (null for one it saved in the folder), the page it is on, and whom that page says it is by. */
export interface OwnPhoto {
  picture: string | null;
  page: string;
  author: string | null;
  license: string | null;
}

const folder = "photos/";
const list = `${folder}photos.json`;
/** The longer side of the picture shown, in pixels; the whole one is kept as it came. */
const viewSide = 1920;

const words = (e: unknown): string => (e instanceof Error ? e.message || e.name : String(e)).replace(/\s+/g, " ").trim().slice(0, 300) || "no reason given";

interface ArchiveEntry {
  id: string;
  lat: number;
  lon: number;
  heading: number;
  fov: number | null;
  taken: number;
  author: string | null;
  license: string | null;
  link: string;
  up: number | null;
}

export class PhotoStore {
  constructor(private readonly files: Files, private readonly imaging: Imaging) {}

  async all(): Promise<KeptPhoto[]> {
    return (await readJSON<{ photos: KeptPhoto[] }>(this.files, list))?.photos ?? [];
  }

  async poses(ids: readonly number[]): Promise<Pose[]> {
    const wanted = new Set(ids);
    return (await this.all()).map((p) => p.pose).filter((p) => wanted.has(p.id));
  }

  picture(id: number, size: "view" | "full"): Promise<Uint8Array | null> {
    return this.files.read(`${folder}${id}.${size}`);
  }

  /** Photos of a source taken for `subject`, each answered in its place. */
  async import(source: PhotoSource, ids: readonly string[], subject: Subject, given: ImportGiven = {}): Promise<Imported[]> {
    const got = await Promise.all(ids.map(async (id) => {
      try {
        const photo = await this.entry(source, id, subject, given);
        if ("error" in photo) return photo;
        return { photo, bytes: given.ready?.[id] ? await given.ready[id]() : await this.fetched(photo) };
      } catch (e) {
        return { error: words(e) };
      }
    }));
    const kept = await this.all(), out: Imported[] = [];
    for (const [i, id] of ids.entries()) {
      const one = got[i]!;
      const before = kept.find((p) => p.source === source && p.sourceId === id);
      if (before) out.push({ source: id, id: before.pose.id });
      else if ("error" in one) out.push({ source: id, error: one.error });
      else {
        const number = 1 + Math.max(0, ...kept.map((p) => p.pose.id));
        const made = await this.keep(number, source, id, one.photo, one.bytes);
        if ("error" in made) out.push({ source: id, error: made.error });
        else {
          kept.push(made);
          out.push({ source: id, id: number });
        }
      }
    }
    await writeJSON(this.files, list, { photos: kept });
    return out;
  }

  private async keep(id: number, source: PhotoSource, sourceId: string, photo: SourcePhoto, bytes: Uint8Array): Promise<KeptPhoto | { error: string }> {
    const picture = await this.imaging.decode(bytes);
    if (!picture) return { error: "its picture does not read" };
    const { width, height } = picture;
    const pose = photo.pose(width, height);
    if ("error" in pose) return pose;
    await this.files.write(`${folder}${id}.full`, bytes);
    await this.files.write(`${folder}${id}.view`, await fitted(this.imaging, picture, viewSide, "image/jpeg", 0.88));
    return {
      pose: { id, accuracy: null, headingAccuracy: null, lens: null, width, height, ...pose },
      source, sourceId, taken: photo.taken, author: photo.author, license: photo.license, link: photo.link,
    };
  }

  private async fetched(photo: SourcePhoto): Promise<Uint8Array> {
    const tried: string[] = [];
    for (const url of [photo.picture, photo.spare]) {
      if (!url) continue;
      const r = await fetch(url).catch((e: unknown) => words(e));
      if (typeof r !== "string" && r.ok) return new Uint8Array(await r.arrayBuffer());
      tried.push(typeof r === "string" ? r : `its server answered ${r.status}${restOf(r)}`);
    }
    throw new Error(`its picture did not come: ${tried.join("; then ") || "its source gives none"}`);
  }

  private async entry(source: PhotoSource, id: string, subject: Subject, given: ImportGiven): Promise<SourcePhoto | { error: string }> {
    if (source === "air") return aerialPhoto(given.aerial?.[id]);
    if (source === "web") {
      const own = given.own?.[id], at = given.poses?.[id];
      if (!own || !at) return { error: "say its page and the facade it shows" };
      return { picture: own.picture, taken: 0, author: own.author, license: own.license, link: own.page, pose: (w, h) => headingPose(at.lat, at.lon, at.heading, 0, null, w, h) };
    }
    if (source === "archive") return this.archived(id, subject);
    const p = (await photosInFull([id], true)).get(id), hint = given.poses?.[id];
    if (!p) return { error: "not there any more" };
    if (p.refused) return { error: p.refused };
    if (p.pano) return { error: "a panorama, not a photo" };
    if (!p.picture) return { error: "its service gives no picture of it" };
    const lat = p.lat ?? hint?.lat, lon = p.lon ?? hint?.lon, heading = p.compass ?? hint?.heading;
    if (lat === undefined || lon === undefined || heading === undefined) return { error: "where its camera stood and looked is unknown: give the facade it shows" };
    return {
      picture: p.picture, ...(p.spare ? { spare: p.spare } : {}), taken: Math.round((p.captured ?? 0) / 1000), author: p.author, license: p.license, link: p.link,
      pose: (w, h) => headingPose(lat, lon, heading, p.pitch ?? 0, p.fov, w, h),
    };
  }

  private async archived(id: string, subject: Subject): Promise<SourcePhoto | { error: string }> {
    const r = await fetch(archiveAddress(subject));
    if (!r.ok) return { error: await whyNot(r) };
    const p = ((await r.json()) as { photos: ArchiveEntry[] }).photos.find((x) => x.id === id);
    if (!p) return { error: "not in the archive" };
    return {
      picture: `/api/internal/streets/photo/${p.id}`, taken: p.taken, author: p.author, license: p.license, link: p.link,
      pose: (w, h) => (p.up !== null ? abovePose(p.lat, p.lon, p.heading, p.up, p.fov ?? 4, w, h) : headingPose(p.lat, p.lon, p.heading, 0, p.fov, w, h)),
    };
  }
}

/** How long a server that has had too many requests asks to be left alone. */
function restOf(r: Response): string {
  const seconds = Number(r.headers.get("Retry-After"));
  return r.status === 429 && seconds > 0 ? `, too many requests: import it again in ${Math.ceil(seconds / 60)} min and not before, and go on with the rest` : "";
}

/** A cut from the air as a photo to import. */
function aerialPhoto(a: Aerial | undefined): SourcePhoto | { error: string } {
  if (!a) return { error: "its camera is not given" };
  const { lat, lon, up, heading, fov, taken } = a.pose, b = (heading * Math.PI) / 180, p = (Math.max(-87, a.pose.pitch) * Math.PI) / 180;
  return {
    picture: null, taken, author: a.author, license: a.license, link: a.link,
    pose: (w, h) => ({ lat, lon, heading: Math.round(heading * 10) / 10, attitude: attitudeOf([Math.sin(b) * Math.cos(p), Math.cos(b) * Math.cos(p), Math.sin(p)], h > w), fov, up }),
  };
}
