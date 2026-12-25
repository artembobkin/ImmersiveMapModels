// What the reference search shows the agent of every source alike: a photo found, named by its
// source's letter and its number ("p3", "c12"), its look at the building when its pose is known, and
// its pictures; the pictures fetched with why they did not come; the photos with a pose judged by the
// building's geometry (`street/`), a pass a line.

import type { Imaging, Picture } from "../../imaging/Images.ts";
import { contactSheet, framedOne, type Cell } from "../street/ContactSheet.ts";
import type { StreetPhoto } from "../street/StreetPhoto.ts";
import type { Facade, StreetScene } from "../street/StreetScene.ts";
import type { Aerial } from "./Air.ts";
import { enough, streetView, viewLine, type StreetView } from "../street/StreetView.ts";

/** Where a photo comes from: the site's own archive, the street photos and the photos people shared that it finds, those from the air, and the web as the agent searched it itself. */
export type SourceName = "archive" | "street" | "files" | "air" | "web";

/** Each source's letter before its photos' numbers. */
export const letters: Record<SourceName, string> = { archive: "a", street: "s", files: "f", air: "o", web: "w" };

/** Each source's name to people. */
export const sourceTitle: Record<SourceName, string> = { archive: "the site's archive", street: "a street photo", files: "a shared photo", air: "from the air", web: "found on the web" };

/** A photo found: where it comes from, what it shows by its pose (null when its pose is unknown), its pictures and what is said of it. */
export interface Found {
  /** Its name in the search: the source's letter and its number ("p3"). */
  key: string;
  source: SourceName;
  /** Its id at its source. */
  id: string;
  view: StreetView | null;
  /** Its heading was not the source's but guessed: toward the building. */
  guessedHeading?: boolean;
  /** A small picture for the sheet, and a large one. */
  small?: string;
  large?: string;
  /** Its picture made here, in place of an address: a cut out of a photo from the air, and that photo. */
  picture?: () => Promise<Uint8Array>;
  aerial?: Aerial;
  /** From straight above, cut round the building: it shows the roof, no facade. */
  above?: boolean;
  /** Its title at its source, when it has one. */
  title?: string;
  /** Its line in the search, after its title. */
  line: string;
  /** The end of its line, what is said of it beside its look. */
  after?: string;
  /** Where it is seen at its source. */
  link: string;
}

/** A photo's pictures read, each failure's reason kept to tell the agent. */
export class Pictures {
  readonly failures = new Set<string>();

  constructor(readonly imaging: Imaging) {}

  async get(url: string | undefined): Promise<Picture | null> {
    if (!url) {
      this.failures.add("a picture: its source gave no address of it");
      return null;
    }
    let r: Response;
    try {
      r = await fetch(url);
    } catch (e) {
      this.failures.add(`a picture at ${new URL(url).host}: the browser could not fetch it (${e instanceof Error ? e.message : String(e)})`);
      return null;
    }
    if (!r.ok) {
      this.failures.add(`a picture at ${new URL(url).host}: it answered ${r.status}`);
      return null;
    }
    const bytes = new Uint8Array(await r.arrayBuffer());
    const picture = await this.imaging.decode(bytes).catch(() => null);
    if (!picture) this.failures.add(`a picture at ${new URL(url).host}: ${bytes.length} bytes that could not be decoded`);
    return picture;
  }

  /** The first of a photo's pictures that comes: a service's store has lost some of its large ones, some of its small. */
  private async either(a: string | undefined, b: string | undefined): Promise<Picture | null> {
    const picture = await this.get(a ?? b);
    return picture || !a || !b || a === b ? picture : this.get(b);
  }

  private async of(f: Found, a: string | undefined, b: string | undefined): Promise<Picture | null> {
    if (!f.picture) return this.either(a, b);
    try {
      return await this.imaging.decode(await f.picture());
    } catch (e) {
      this.failures.add(`the picture of ${f.key}: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }

  why(): string {
    return this.failures.size ? ` Why: ${[...this.failures].join("; ")}.` : "";
  }

  /** The sheet of a page of photos, each with its name, the building framed in red where its pose puts it. */
  async sheet(page: readonly Found[], label: (f: Found) => string): Promise<Uint8Array | null> {
    const pictures = await Promise.all(page.map((f) => this.of(f, f.small, f.large)));
    const cells: Cell[] = page.map((f, k) => ({ picture: pictures[k] ?? null, box: f.view?.box ?? null, cut: f.view?.photo.pano ?? false, label: label(f) }));
    return contactSheet(this.imaging, cells);
  }

  /** One photo large, framed where its pose puts the building. */
  async look(f: Found): Promise<Uint8Array | null> {
    const picture = await this.of(f, f.large, f.small);
    return picture ? framedOne(this.imaging, { picture, box: f.view?.box ?? null, cut: f.view?.photo.pano ?? false, label: "" }, 1280) : null;
  }
}

/** A photo with a pose judged against the building: its look, or null when it shows none of the facade asked for (or of any). */
export function judged(photo: StreetPhoto, scene: StreetScene, facade: number | null): StreetView | null {
  const view = streetView(photo, scene);
  if (!view) return null;
  return (facade !== null ? view.seen[facade]! : Math.max(...view.seen)) >= enough ? view : null;
}

/** How good a look is at the facade asked for, or at its best. */
export function scoreOf(view: StreetView, facade: number | null): number {
  const f = facade ?? view.best;
  return view.looks[f]! * view.seen[f]!;
}

/** Of each pass (a sequence of one camera, or one photo) its best look, the newest pass first or the best look; for the whole building, the facades in turn (`spread`). */
export function bestPasses<T extends { view: StreetView }>(looks: readonly T[], facade: number | null, newest: boolean): T[] {
  const best = new Map<string, T>();
  for (const l of looks) {
    const kept = best.get(l.view.photo.sequence);
    if (!kept || scoreOf(l.view, facade) > scoreOf(kept.view, facade)) best.set(l.view.photo.sequence, l);
  }
  const sorted = [...best.values()].sort((a, b) => {
    const ta = a.view.photo.captured, tb = b.view.photo.captured;
    if (newest && ta !== null && tb !== null && ta !== tb) return tb - ta;
    return scoreOf(b.view, facade) - scoreOf(a.view, facade) || (a.view.photo.id < b.view.photo.id ? -1 : 1);
  });
  return facade === null ? spread(sorted) : sorted;
}

/**
 * Passes taken in turn by the facade each shows best, each facade's in their order: a page shows every
 * side there is.
 */
export function spread<T extends { view: StreetView }>(passes: readonly T[]): T[] {
  const by = new Map<number, T[]>();
  for (const p of passes) (by.get(p.view.best) ?? by.set(p.view.best, []).get(p.view.best)!).push(p);
  const queues = [...by.values()], out: T[] = [];
  for (let k = 0; out.length < passes.length; k++) for (const q of queues) if (q[k]) out.push(q[k]!);
  return out;
}

/** A found photo's line: its look when its pose is known. */
export function lineOf(view: StreetView | null, scene: StreetScene, unknown: string): string {
  return view ? viewLine(view, scene) : unknown;
}

/**
 * Where a camera that shows `facade` stood, for a photo whose source does not say: before its middle, as far
 * out as it is long (20 m at least), looking square at it. The pose given with its import.
 */
export function poseFacing(scene: StreetScene, facade: Facade): { lat: number; lon: number; heading: number } {
  const mid = { x: (facade.a.x + facade.b.x) / 2, y: (facade.a.y + facade.b.y) / 2 };
  const d = Math.max(20, Math.min(80, facade.length));
  const at = { x: mid.x + facade.normal.x * d, y: mid.y + facade.normal.y * d };
  const [lon, lat] = scene.lonLat(at);
  const heading = ((((Math.atan2(-facade.normal.x, -facade.normal.y) * 180) / Math.PI) % 360) + 360) % 360;
  return { lat, lon, heading };
}
