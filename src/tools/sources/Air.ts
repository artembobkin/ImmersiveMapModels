// Photos of the building from the air, where the site has some: from its four
// sides and from above, placed to the metre. The site says which photo holds
// the building whole and where in it, and the part it is in is read here
// (`imaging/Cog.ts`). The cut is a photo of its own, whose camera stood where
// the plane was and looked at the middle of the building.

import { cogPart, openCog, UnreadableTiff } from "../../imaging/Cog.ts";
import type { Imaging } from "../../imaging/Images.ts";
import { askPhotos } from "../../photos/SitePhotos.ts";
import { searchWords, type Subject } from "../../photos/Subject.ts";
import { side, type StreetScene } from "../street/StreetScene.ts";
import { letters, type Found } from "./Found.ts";

/** A cut's camera. */
export interface AerialPose {
  lat: number;
  lon: number;
  /** Metres above the building's ground. */
  up: number;
  /** Degrees clockwise from north, and up from level. */
  heading: number;
  pitch: number;
  /** Degrees across the cut's longer side. */
  fov: number;
  /** Unix seconds. */
  taken: number;
}

/** A photo of the building found: where it is cut, and its camera. */
export interface Aerial {
  id: string;
  url: string;
  direction: Direction;
  box: { x: number; y: number; w: number; h: number };
  pose: AerialPose;
  author: string;
  license: string;
  link: string;
}

export type Direction = "north" | "east" | "south" | "west" | "above";

/** The cut's longer side at most, in pixels. */
const cutMost = 2048;

const readable = (url: string): Promise<boolean> => openCog(url).then(() => true, (e: unknown) => {
  if (e instanceof UnreadableTiff) return false;
  throw e;
});

/** The building's photos from the air, one of each direction; none where the site has none. */
export async function searchAir(scene: StreetScene, subject: Subject): Promise<Aerial[]> {
  const { photos } = await askPhotos<{ photos: Aerial[] }>("air", searchWords(subject, scene));
  const out: Aerial[] = [];
  // Of a direction the site gives several where some may not be readable, the best first.
  for (const p of photos) if (!out.some((o) => o.direction === p.direction) && (p.direction !== "above" || (await readable(p.url)))) out.push(p);
  return out;
}

/** A photo's cut, a JPEG. */
export async function aerialPicture(imaging: Imaging, a: Aerial): Promise<Uint8Array> {
  return imaging.encode(await cogPart(imaging, await openCog(a.url), a.box, cutMost), "image/jpeg", 0.9);
}

/** The photos as the agent's search lists them. */
export function aerialsFound(imaging: Imaging, aerials: readonly Aerial[]): Found[] {
  return aerials.map((a, i): Found => {
    let picture: Promise<Uint8Array> | null = null;
    return {
      key: `${letters.air}${i + 1}`, source: "air", id: a.id, view: null, aerial: a,
      picture: () => (picture ??= aerialPicture(imaging, a).catch((e: unknown) => {
        picture = null;
        throw e;
      })),
      line: `${a.direction === "above" ? "from straight above: its roof and plan" : `from the air, its ${a.direction} side and its roof (looking ${side(a.pose.heading)}, ${Math.round(-a.pose.pitch)}° down)`}, ${new Date(a.pose.taken * 1000).toISOString().slice(0, 10)}, ${a.author}, ${a.license}; its pose is surveyed`,
      link: a.link,
    };
  });
}
