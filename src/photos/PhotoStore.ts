// The photos a building is modelled from, kept in its folder on this machine:
// each with its picture as it was given, one to look at, where its camera
// stood and looked, and whom its use owes.

import { createHash } from "node:crypto";
import { fitted, type Imaging } from "../imaging/Images.ts";
import type { Pose } from "../modelling/Photos.ts";
import { readJSON, writeJSON, type Files } from "../project/Files.ts";
import { headingPose, type PoseHint } from "./Pose.ts";

/** A photo to keep: its bytes, its camera, and what is known of whom it is by. */
export interface GivenPhoto {
  bytes: Uint8Array;
  pose: PoseHint;
  /** The page it was found on. */
  page: string | null;
  author: string | null;
  license: string | null;
}

/** A photo kept: its pose, where it comes from, and whom its use owes. */
export interface KeptPhoto {
  pose: Pose;
  /** "file", or the service a project of before took it from. */
  source: string;
  sourceId: string;
  taken: number;
  author: string | null;
  license: string | null;
  link: string;
}

const folder = "photos/";
const list = `${folder}photos.json`;
/** The longer side of the picture shown, in pixels; the whole one is kept as it came. */
const viewSide = 1920;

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

  /** A photo kept under a number of its own. The same picture given again keeps its number and takes the new camera. */
  async add(photo: GivenPhoto): Promise<KeptPhoto> {
    const picture = await this.imaging.decode(photo.bytes);
    if (!picture) throw new Error("it is no picture that can be read: give a JPEG, PNG or WebP");
    const { width, height } = picture, { lat, lon, heading, pitch = 0, fov = null } = photo.pose;
    const pose = headingPose(lat, lon, heading, pitch, fov, width, height);
    if ("error" in pose) throw new Error(pose.error);
    const kept = await this.all(), sourceId = createHash("sha256").update(photo.bytes).digest("hex").slice(0, 16);
    const id = kept.find((p) => p.source === "file" && p.sourceId === sourceId)?.pose.id ?? 1 + Math.max(0, ...kept.map((p) => p.pose.id));
    await this.files.write(`${folder}${id}.full`, photo.bytes);
    await this.files.write(`${folder}${id}.view`, await fitted(this.imaging, picture, viewSide, "image/jpeg", 0.88));
    const made: KeptPhoto = {
      pose: { id, accuracy: null, headingAccuracy: null, lens: null, width, height, ...pose },
      source: "file", sourceId, taken: 0, author: photo.author, license: photo.license, link: photo.page ?? "",
    };
    await writeJSON(this.files, list, { photos: [...kept.filter((p) => p.pose.id !== id), made] });
    return made;
  }
}
