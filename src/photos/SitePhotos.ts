// The photos the site finds, whatever service has them: the site asks them all
// and gives every photo in one shape.

/** A photo as the site gives it. */
export interface SitePhoto {
  /** The site's name of it, given back as it is. */
  id: string;
  /** Where its camera stood, null when that is unknown. */
  lon: number | null;
  lat: number | null;
  /** Degrees clockwise from north it looks, null when unknown. */
  compass: number | null;
  /** Degrees it is tilted up. */
  pitch: number | null;
  pano: boolean;
  /** "perspective", "fisheye" or "spherical". */
  camera: string;
  /** Degrees across its longer side. */
  fov: number | null;
  width: number | null;
  height: number | null;
  /** Milliseconds. */
  captured: number | null;
  /** The pass it is of: a car's or a walker's. */
  sequence: string;
  quality: number | null;
  /** Its place is the device's alone, worked out from no other photo. */
  fromDevice: boolean;
  poseDoubt: boolean;
  /** Listed by little more than its place: its pose is judged again by its details. */
  rough?: true;
  /** Why its heading is not to be trusted. */
  weak?: string;
  title?: string;
  /** What is known of one with no place, and whether it is said to show an outside. */
  note?: string;
  outside?: boolean;
  author: string | null;
  license: string | null;
  link: string;
  /** Its picture to list, to look at, and to take, and another to take when that one is lost. */
  small?: string;
  large?: string;
  picture?: string;
  spare?: string;
  /** Why it cannot be taken. */
  refused?: string;
}

export interface Listed {
  photos: SitePhoto[];
  /** What to know of a service that did not answer or gave a part. */
  notes: string[];
}

const prefix = "/api/generator/photos/";
/** The site asks many services for one answer. */
const longest = 120_000;

/** Why the site gave nothing, in its words. */
export async function whyNot(r: Response | null): Promise<string> {
  if (!r) return "the site did not answer";
  if (r.status === 401) return "the key is wrong or past its week: ask the person for a new prompt";
  const said = ((await r.json().catch(() => null)) as { error?: unknown } | null)?.error;
  return typeof said === "string" ? said : `the site answered ${r.status}`;
}

/** What the site answers a search; throws in its words. */
export async function askPhotos<T>(what: string, asked: Record<string, string | number> = {}): Promise<T> {
  const query = new URLSearchParams(Object.entries(asked).map(([k, v]) => [k, String(v)]));
  const r = await fetch(`${prefix}${what}?${query}`, { signal: AbortSignal.timeout(longest) }).catch(() => null);
  if (!r?.ok) throw new Error(await whyNot(r));
  return (await r.json()) as T;
}

/** Photos in full, by their names: to look at, or with `take` to keep. One not given is not there. */
export async function photosInFull(ids: readonly string[], take = false): Promise<Map<string, SitePhoto>> {
  if (ids.length === 0) return new Map();
  const { photos } = await askPhotos<Listed>("details", { ids: ids.join(","), ...(take ? { take: 1 } : {}) });
  return new Map(photos.map((p) => [p.id, p]));
}
