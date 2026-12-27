// The agent's search for a building's reference photos, and what it says of
// them, kept in the building's folder under references/.
//
// The sources, in the order they are searched: the site's own archive, the
// photos from the air, the street photos and the photos people shared that the
// site finds round the building, and, for the sides none of them shows, the
// web, which the agent searches itself. Each photo found is named by its
// source's letter and its number in the search ("a1", "s3", "f12").
//
// The search knows the building by geometry: its facades from OSM, each photo's
// pose against them and the buildings in between, the building framed in red
// on every picture (`street/`). A shared photo seldom has a pose: the agent
// says which facade it shows, and that makes its pose.
//
// The photos imported are then looked over as the modelling will get them: each
// with the frame its pose gives, which the agent sets right where it is on
// another building or on a part of this one (`ReferenceFrames.ts`). The search
// is not done until every imported photo's frame was looked at.
//
// What the agent decides of a photo (looked at, imported, rejected) is kept and
// said beside it in every later search (`FoundStore.ts`).

import { type OwnPhoto, importAtOnce, type PhotoSource } from "../photos/PhotoStore.ts";
import type { PoseHint } from "../photos/Pose.ts";
import type { Pose } from "../modelling/Photos.ts";
import type { FacadeEvidence } from "../modelling/FacadeReview.ts";
import { outward } from "../generator/Plan.ts";
import type { P2 } from "../generator/Vec.ts";
import type { BuildingPhoto, PhotoFrame } from "../modelling/Views.ts";
import { frameGiven, frameOf, framedLarge, framesAtOnce, framesSheet, frameWords, workedFrames, type Ring } from "./ReferenceFrames.ts";
import { readJSON, writeJSON } from "../project/Files.ts";
import { keepReferences } from "./Briefs.ts";
import { base64, text, type Content, type ToolDefinition } from "./Content.ts";
import type { Environment } from "./Environment.ts";
import { decided, markOf, savedKey, type FoundSave, type SavedFound } from "./FoundStore.ts";
import { aerialsFound, searchAir } from "./sources/Air.ts";
import { searchArchive } from "./sources/ArchiveSearch.ts";
import { Pictures, poseFacing, sourceTitle, type Found } from "./sources/Found.ts";
import { describe, photosRound, siteFound, type Asked } from "./sources/SiteSearch.ts";
import type { ObjectSubject, Subject } from "../photos/Subject.ts";
import { objectScene, reachOf, sceneOf, searchRadius } from "./street/SceneOf.ts";
import { photoDate } from "./street/StreetPhoto.ts";
import { StreetScene } from "./street/StreetScene.ts";
import { enough } from "./street/StreetView.ts";

/** The search of a building's photos: what is searched for, and what was imported. */
export interface ReferenceTask {
  /** Its OSM id, or an object's "object/X-Y-slug". */
  building: string;
  /** An object, which the map's data does not have: its name and place, `outline` the plot it stands on. */
  object?: Pick<ObjectSubject, "name" | "lat" | "lon" | "streetBuildings">;
  name: string;
  /** The building's outline, [longitude, latitude] each. */
  outline: [number, number][];
  asked: string;
  /** All that is one building with it: its parts, and the buildings that stand in it. */
  members?: string[];
  /** Each photo imported, by its source and its name there ("street:m:123"), and its number here. */
  imported?: Record<string, number>;
  /** The facades each imported photo shows (their keys, "north-facade"), by its name in `imported`. */
  shows?: Record<string, string[]>;
  /** The building's height in metres as the modelling takes it (`photoOutline`), for the frames worked out here; the scene's when the page did not say. */
  top?: number;
  /** The frames set for imported photos, by their ids on the site: the agent's, or the person's before a task has them. One not here has the frame worked out. */
  frames?: Record<string, PhotoFrame>;
  /** The imported photos (their ids on the site) whose frames the agent has looked at. */
  checked?: number[];
  /** The archive was asked: it comes before every other source. */
  archive?: boolean;
  /** Successful, facade-specific searches kept even if history was offline. */
  searched?: string[];
  done?: boolean;
  note?: string;
}

/** What the sources are asked for. */
const subjectOf = (task: ReferenceTask): Subject => (task.object ? { ...task.object, outline: task.outline, tall: task.top ?? 15 } : task.building);

export const referencesFolder = "references/";
/** A building's task's name: its OSM id made a file's ("way/123" is "way-123"). */
export const referenceKey = (building: string) => building.replace(/[^A-Za-z0-9_-]+/g, "-");
export const referencePath = (key: string) => `${referencesFolder}${key}.json`;

const sourceNames: PhotoSource[] = ["archive", "air", "street", "files", "web"];
type Searched = Exclude<PhotoSource, "web">;
/** The ones the site searches; the web the agent searches itself, the last. */
const searched = sourceNames.filter((s): s is Searched => s !== "web");
/** The sources searched facade by facade: the few photos from the air are all their building's, and the archive holds only some cities. */
const facadeSources = ["street", "files"] as const;
/** A photo's name in a task's imported list. */
export const importedName = (source: PhotoSource, id: string) => `${source}:${id}`;
const sourceOf = (name: string): PhotoSource => sourceNames.find((s) => name.startsWith(`${s}:`)) ?? "web";

/** StreetScene already joins the short edges of a corner. Keep the ends of long houses too. */
function mainFacades(scene: StreetScene): string[] {
  return scene.facades.map(StreetScene.key);
}

/** The facades a photo shows by its pose (a part of each in its frame), or the one said for a photo without a pose. */
function showsOf(f: Found, scene: StreetScene, said: number | null): string[] {
  if (said !== null) return [StreetScene.key(scene.facades[said]!)];
  if (!f.view) return [];
  return scene.facades.filter((_, i) => f.view!.seen[i]! >= enough).map(StreetScene.key);
}

/** The most poses the site gives at once. */
const posesAtOnce = 60;

/** A task's imported photos, by their ids on the site with their sources: the shared ones first, which say best what the building looks like. */
export function importedIds(task: ReferenceTask): { id: number; source: PhotoSource }[] {
  const all = Object.entries(task.imported ?? {}).map(([name, id]) => ({ id, source: sourceOf(name) }));
  return [...all.filter((p) => p.source === "files"), ...all.filter((p) => p.source !== "files")];
}

/** The imported photos whose frames the agent has not looked at. */
export function uncheckedOf(task: ReferenceTask): number[] {
  const checked = new Set(task.checked ?? []);
  return importedIds(task).map((p) => p.id).filter((id) => !checked.has(id));
}

/** The photos shown on a page of a search. */
const perPage = 9;

export const referenceTools: ToolDefinition[] = [
  { name: "search_references", description: "Photos of one source that look at the building (or at one of its facades). `source`: \"archive\" (the site's own archive of street photos, the best of each side of a building first, and for some a cut from straight above, its roof and plan: always search it first, wherever the building is), \"air\" (the building from the air, its four sides and from above, where the site has some: it answers at once), "
    + "\"street\" (every street photo the site finds round it, a car's or a walker's), \"files\" (photos people shared, placed near it or said to be of it). "
    + "A photo with a pose is judged by it against the building's outline from OSM and the buildings in between: a pass (a car's or a walker's track) a line, its frame with the best look; each its name (its source's letter and number: s3, f12), how far, from which side, which facades it shows and how much, when, by whom. "
    + "A shared photo without a pose is listed after them (when no facade is asked for): judge it by eye. With a sheet of their pictures, the building framed in red where each photo's pose puts it. "
    + "`facade` one of the building's facades (the answer names them), `radius` metres from its centre (its farthest wall and 80 m beyond by default, 400 at most), `order` \"newest\" (default, but for the archive) or \"best\", `since` a date (2023, 2023-06) for the newest photos alone, `page` the next ones. "
    + "What you decided of a photo is said beside it ([looked at before], [rejected before: why], [imported]). `fresh: true` asks the source anew.",
    inputSchema: { type: "object", properties: { source: { type: "string", enum: searched }, facade: { type: "string" }, radius: { type: "number" }, order: { type: "string", enum: ["newest", "best"] }, since: { type: "string" }, page: { type: "integer" }, fresh: { type: "boolean" } }, required: ["source"] } },
  { name: "view_reference", description: "Preview a search result by name (a1, s3, f12), framed in red where its pose puts the building. Use import_references to save useful photos.",
    inputSchema: { type: "object", properties: { photo: { type: "string" } }, required: ["photo"] } },
  { name: "import_references", description: "Import the photos given (their names from the searches: a1, s3, f12) into the building's folder here, to model it from. "
    + "Each search numbers a source's photos anew: name them as the last search of that source did, and check the titles in the answer. "
    + "A photo without a pose (a shared photo whose camera's place is unknown) needs the facade it shows in `facades` (its name to a facade: {\"f12\": \"south-facade\"}), which places its camera before that facade. A photo imported before is not imported again, but its sides are counted (give its facade too when it has no pose).",
    inputSchema: { type: "object", properties: { photos: { type: "array", items: { type: "string" } }, facades: { type: "object", additionalProperties: { type: "string" } } }, required: ["photos"] } },
  { name: "import_own_photos", description: "The last way, for the sides no source has a photo of: photos you found on the web yourself. Refused while such a side has not been searched in every source. "
    + "Each of `photos`: `page` the https address of the page it is on, `picture` the https address of the picture itself, or `file` its path in the building's folder when you saved it there, `facade` the side it shows, `author` and `license` as its page says them (leave out what it does not say). "
    + "They are looked at to model from and stay on this machine: only their page, author and licence go with the model. Look at each one first: it must show this very building as it stands today.",
    inputSchema: { type: "object", properties: { photos: { type: "array", maxItems: importAtOnce, items: { type: "object", properties: { page: { type: "string" }, picture: { type: "string" }, file: { type: "string" }, facade: { type: "string" }, author: { type: "string" }, license: { type: "string" } }, required: ["page", "facade"] } } }, required: ["photos"] } },
  { name: "reject_references", description: "Say the photos given (their names from the searches: a1, s3, f12) will not do, with why in a few words (another building, blurred, the inside, a wrong pose): a later search lists them as rejected and they need not be judged again. "
    + "One imported by mistake is taken out so, by its number on the sheets of review_reference_frames (#3): then finish_references and use_photos again.",
    inputSchema: { type: "object", properties: { photos: { type: "array", items: { type: "string" } }, why: { type: "string" } }, required: ["photos", "why"] } },
  { name: "review_reference_frames", description: "The imported photos as the modelling will get them: each with its frame in red, the rest dimmed (the modelling blacks it out, so a frame must hold the whole building and little else). "
    + "A sheet of six at once (`page` for the next), the shared ones first: they say best what it looks like. `photo` (its number on the sheet, #123) shows that one large under a grid of the photo's fractions, a line each tenth, to read points off for set_reference_frame.",
    inputSchema: { type: "object", properties: { page: { type: "integer" }, photo: { type: "string" } } } },
  { name: "set_reference_frame", description: "Set an imported photo's frame, when the one worked out from its pose is on another building, on a part of this one, or far too wide. `photo` its number (#123). "
    + "`frame`: a ring of points round the building [[x, y], ...] or a box [left, top, right, bottom], in fractions of the photo (0 to 1 across from the left, 0 to 1 down from the top; read them off the grid of review_reference_frames(photo)); "
    + "\"none\" when the building fills the photo or no frame serves (the photo goes whole); \"auto\" for the one worked out again. Draw it a little wide rather than tight: what is outside is blacked out. Answers with the photo under its new frame: look that it is right.",
    inputSchema: { type: "object", properties: { photo: { type: "string" }, frame: {} }, required: ["photo", "frame"] } },
  { name: "finish_references", description: "Say the search is done, with a short note (what was found where, which facades have no good photo). Refused while the photos from the air were not searched and imported, while a side without a photo has not been searched by its facade in every source, or an imported photo's frame has not been looked at (review_reference_frames).",
    inputSchema: { type: "object", properties: { note: { type: "string" } } } },
];

export const referenceToolNames = new Set(referenceTools.map((t) => t.name));

export const referenceInstructions = ` ${keepReferences} `
  + "Call use_photos after finish_references, and again after any later import, then check the photos in get_task. "
  + "Find good photos of the building, from every side of it, not one: search_references the site's archive first, then those from the air (import every one: they give the roof and the proportions), then the street photos and the shared ones, "
  + "then facade by facade for each side no imported photo shows yet (the answers say which), "
  + "check that the red frame is on the building in each picture (a frame on another building or on nothing is a wrong pose), view_reference the likely ones, "
  + "reject_references the ones looked at that will not do, saying why (what you decided before is said beside each photo), "
  + "import_references the ones that show it well (sharp, the building large and whole or a clear part of it, every facade if there are, recent exterior views, skip duplicates with the same framing and lighting), "
  + "saying the facade of each photo without a pose. Then review_reference_frames: every imported photo goes to the modelling with all but its frame blacked out, and a street photo's pose is often off, so its frame is askew. "
  + "Check the address and silhouette first. Even a photo said to be of it can show a neighbour. Then look at each photo's frame: on the building, the whole of it that the photo shows, and little else, is right. "
  + "Set right each one that is not with set_reference_frame (a ring or a box read off the grid of review_reference_frames(photo), or \"none\"), and look at the answer. Last, finish_references naming the facades no photo shows.";

const jpeg = (bytes: Uint8Array): Content => ({ type: "image", data: base64(bytes), mimeType: "image/jpeg" });

/** The time `since` asks for, in milliseconds. */
function sinceTime(given: unknown): number | null {
  if (typeof given !== "string" || given.trim() === "") return null;
  const parts = given.trim().split("-").map(Number);
  if (parts.length > 3 || parts.some((n) => !Number.isInteger(n)) || parts[0]! <= 2000) throw new Error("since is a date: 2023, 2023-06 or 2023-06-15");
  return Date.UTC(parts[0]!, (parts[1] ?? 1) - 1, parts[2] ?? 1);
}

interface Search {
  asked: string;
  found: Found[];
  words: string;
}

/** What the searches of a building showed, kept between the commands. */
interface Memory {
  found: Found[];
  searches: Record<string, Search>;
  aerials: number | null;
}

const memoryPath = (key: string) => `${referencesFolder}shown/${key}.json`;

export class ReferenceTools {
  private readonly recalled = new Set<string>();
  /** The photos shown of each task, by their names. */
  private readonly found = new Map<string, Map<string, Found>>();
  private readonly scenes = new Map<string, Promise<StreetScene>>();
  /** Each task's last whole search of a source, by its arguments: its pages are slices of it. */
  private readonly searches = new Map<string, Search>();

  /** What was decided of the photos, read once and kept as it is saved (`FoundStore.ts`). */
  private saved: Promise<Map<string, SavedFound>> | null = null;

  /** How many photos from the air there are of each task's building, once searched. */
  private readonly aerials = new Map<string, number>();

  constructor(private readonly env: Environment) {}

  /** The one building's search, written when the work on it began. */
  private async task(): Promise<{ key: string; task: ReferenceTask }> {
    const files = await this.env.files.list(referencesFolder);
    const path = files.map((f) => f.path).find((p) => /^[^/]+\.json$/.test(p.slice(referencesFolder.length)));
    const task = path ? await readJSON<ReferenceTask>(this.env.files, path) : null;
    if (!path || !task) throw new Error("No building is begun here: run start first.");
    return { key: path.slice(referencesFolder.length, -5), task };
  }

  /** The building's scene: its facades and the buildings round it, from the OSM of its tiles. */
  private scene(key: string, task: ReferenceTask): Promise<StreetScene> {
    let s = this.scenes.get(key);
    if (!s) {
      if (task.outline.length < 3) throw new Error(`The task "${task.name}" has no outline: start it again.`);
      s = task.object ? objectScene(task.outline, task.top ?? null, (tile) => this.env.tileCut(tile))
        : sceneOf(task.building, task.members ?? [], task.outline, (tile) => this.env.tileCut(tile));
      this.scenes.set(key, s);
      s.catch(() => this.scenes.delete(key));
    }
    return s;
  }

  /** Connect the search to the modelling task. A search may have finished
   * before another import, the person may have taken their own photos and
   * place_photo can correct an imported camera. Only current views count. */
  async evidence(osm: string, centre: readonly [number, number], ring: readonly P2[], photos: readonly BuildingPhoto[]): Promise<FacadeEvidence> {
    const key = referenceKey(osm), task = await readJSON<ReferenceTask>(this.env.files, referencePath(key));
    const k = Math.cos(centre[1] * Math.PI / 180) * 111_320;
    const outline = ring.map((p): [number, number] => [centre[0] + p.x / k, centre[1] + p.y / 110_574]);
    const scene = task ? await this.scene(key, task) : new StreetScene([outline], [], null);
    const sides = scene.facades.map((f) => ({ name: StreetScene.key(f), walls: [] as number[], photos: [] as number[] }));
    // Match a numbered wall to the closest hull run facing the same way.
    // A notch in the outline is not a separate facade to search for.
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length]!, normal = outward(p, q);
      const mid = scene.metres(centre[0] + (p.x + q.x) / (2 * k), centre[1] + (p.y + q.y) / (2 * 110_574));
      let best = -1, nearest = Infinity;
      scene.facades.forEach((f, j) => {
        if (f.normal.x * normal.x + f.normal.y * normal.y < 0.7) return;
        for (const s of f.samples) {
          const distance = Math.hypot(mid.x - s.p.x, mid.y - s.p.y);
          if (distance < nearest) { nearest = distance; best = j; }
        }
      });
      sides[best]?.walls.push(i);
    });
    const names = new Map(Object.entries(task?.imported ?? {}).map(([name, id]) => [id, name]));
    for (const photo of photos) {
      if (photo.lens === "aerial") continue;
      const name = names.get(photo.id);
      const shown = name && !photo.placed ? task?.shows?.[name] : undefined;
      for (const side of sides) {
        if (shown?.length ? shown.includes(side.name) : photo.walls.some((i) => side.walls.includes(i))) side.photos.push(photo.id);
      }
    }
    const pending: string[] = [], hints: string[] = [];
    const covered = new Set(sides.filter((s) => s.photos.length).map((s) => s.name));
    if (task) {
      const unseen = uncheckedOf(task);
      if (unseen.length) pending.push(`review_reference_frames() for ${unseen.length} unchecked photos`);
      const missing = this.unsearched(task, scene, covered);
      for (const side of sides) {
        const sources = missing.filter(([, f]) => f === side.name).map(([source]) => source);
        if (sources.length) pending.push(`search_references(facade: "${side.name}") in ${sources.join(", ")}`);
      }
      if (!task.done || unseen.length || missing.length) pending.push(`finish_references() then use_photos and get_task`);
      const here = new Set(photos.map((p) => p.id));
      // A person can exclude a photo, and a task takes at most 60. Recommend
      // relevant imports on missing sides, without demanding every old photo.
      const absent = [...names].filter(([id, name]) => !here.has(id) && task.shows?.[name]?.some((f) => !covered.has(f)));
      if (absent.length) hints.push(`Call use_photos for imported photos of missing sides: ${absent.map(([id]) => id).join(", ")}.`);
    } else if (covered.size < sides.length) {
      pending.push(`start again: the search of its photos was not begun`);
    }
    const origins = photos.flatMap(({ id }) => {
      const source = names.get(id);
      if (!source) return [];
      return [`${id} (${source})`];
    });
    if (origins.length) hints.push("Imported sources: " + origins.join(", "));
    return { sides, pending, hints };
  }

  async call(name: string, args: Record<string, unknown>): Promise<Content[]> {
    const { key, task } = await this.task();
    await this.recall(key);
    try {
      return await this.answer(name, key, task, args);
    } finally {
      await this.memorise(key);
    }
  }

  /** The photos the searches showed, as the command before left them: each command is a run of its own, and names a photo another one listed. */
  private async recall(key: string): Promise<void> {
    if (this.recalled.has(key)) return;
    this.recalled.add(key);
    const kept = await readJSON<Memory>(this.env.files, memoryPath(key));
    if (!kept) return;
    this.found.set(key, new Map(kept.found.map((f) => [f.key, this.whole(f)])));
    for (const [source, search] of Object.entries(kept.searches)) this.searches.set(`${key}/${source}`, { ...search, found: search.found.map((f) => this.whole(f)) });
    if (kept.aerials !== null) this.aerials.set(key, kept.aerials);
  }

  /** A photo read back whole: a cut from the air is made of its photo again. */
  private whole(f: Found): Found {
    const cut = f.aerial ? aerialsFound(this.env.imaging, [f.aerial])[0]!.picture : undefined;
    return cut ? { ...f, picture: cut } : f;
  }

  private async memorise(key: string): Promise<void> {
    const prefix = `${key}/`;
    const memory: Memory = {
      found: [...(this.found.get(key)?.values() ?? [])],
      searches: Object.fromEntries([...this.searches].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(prefix.length), v])),
      aerials: this.aerials.get(key) ?? null,
    };
    await writeJSON(this.env.files, memoryPath(key), memory);
  }

  private async answer(name: string, key: string, task: ReferenceTask, args: Record<string, unknown>): Promise<Content[]> {
    switch (name) {
      case "search_references":
        return this.search(key, task, args);
      case "view_reference": {
        const f = this.shown(key, args["photo"]);
        await describe([f], await this.scene(key, task));
        await this.keep([{ source: f.source, id: f.id, verdict: "seen" }]);
        const save = task.imported?.[importedName(f.source, f.id)] ? "Already imported for this building."
          : `If useful, save it now with import_references(photos: ["${f.key}"]), even during modelling.`;
        const words = `${f.key} (${sourceTitle[f.source]})${f.title ? ` "${f.title}"` : ""}: ${f.line}. ${f.link}`;
        const pictures = new Pictures(this.env.imaging);
        const picture = await pictures.look(f);
        const framed = f.above ? "From above, cut round the building, whose foot is in its middle. It shows the roof, no facade: import it without one." : f.aerial ? "From the air, cut round the building. What is pixelated was masked at its source, in every year." : f.view ? "The building framed in red where its pose puts it." : "Its pose is unknown: no frame. Say which facade it shows when importing it.";
        return picture ? [text(`${words}\n${framed} ${save}`), jpeg(picture)] : [text(`${words}\nIts picture could not be read.${pictures.why()} Say this reason as it is.`)];
      }
      case "import_references":
        return this.import(key, task, args);
      case "import_own_photos":
        return this.importOwn(key, task, args);
      case "reject_references":
        return this.reject(key, task, args);
      case "review_reference_frames":
        return this.review(key, task, args);
      case "set_reference_frame":
        return this.setFrame(key, task, args);
      case "finish_references": {
        const scene = await this.scene(key, task);
        const owed = this.aerialsOwed(key, task);
        if (owed) throw new Error(owed);
        const missing = this.unsearched(task, scene);
        if (missing.length) {
          throw new Error(`Not done: references must show the building from every side. ${this.coverage(task, scene)} `
            + `Search each side without a photo in every source first: ${missing.map(([source, facade]) => `search_references(source: "${source}", facade: "${facade}")`).join(", ")}. `
            + "Import what shows it; then finish, the note naming the sides no source has a photo of.");
        }
        const unseen = uncheckedOf(task);
        if (unseen.length) {
          throw new Error(`Not done: the frames of ${unseen.length} imported photo${unseen.length === 1 ? "" : "s"} were not looked at (${unseen.slice(0, 12).map((id) => `#${id}`).join(", ")}${unseen.length > 12 ? ", …" : ""}). `
            + "review_reference_frames first, page after page, and set_reference_frame each frame that is not on the building; then finish.");
        }
        task.done = true;
        if (typeof args["note"] === "string") task.note = args["note"];
        await writeJSON(this.env.files, referencePath(key), task);
        return [text(`Done: ${Object.keys(task.imported ?? {}).length} photos of "${task.name}" imported. ${this.coverage(task, scene)} Now call use_photos, then get_task.`)];
      }
      default:
        throw new Error(`no tool ${name}`);
    }
  }

  /** The facade asked for, by its name or its key; null for the whole building. */
  private facadeOf(scene: StreetScene, given: unknown): number | null {
    const asked = typeof given === "string" ? given.trim().toLowerCase() : "";
    if (!asked) return null;
    const i = scene.facades.findIndex((f) => f.name.toLowerCase() === asked || StreetScene.key(f) === asked || StreetScene.key(f) === asked.replace(/\s+/g, "-"));
    if (i < 0) throw new Error(`No facade ${asked}: the building's are ${scene.facades.map(StreetScene.key).join(", ")}.`);
    return i;
  }

  private remember(key: string, shown: readonly Found[]): void {
    const all = this.found.get(key) ?? new Map<string, Found>();
    for (const f of shown) all.set(f.key, f);
    this.found.set(key, all);
  }

  private store(): Promise<Map<string, SavedFound>> {
    return (this.saved ??= this.env.foundReferences.load().then((all) => new Map(all.map((r) => [savedKey(r.source, r.id), r]))));
  }

  /** What the agent decided of photos, kept (`FoundStore.ts`). */
  private async keep(saves: readonly FoundSave[]): Promise<void> {
    if (saves.length === 0) return;
    const kept = await this.store();
    for (const s of saves) kept.set(savedKey(s.source, s.id), decided(kept.get(savedKey(s.source, s.id)), s));
    await this.env.foundReferences.save(saves);
  }

  private async search(key: string, task: ReferenceTask, args: Record<string, unknown>): Promise<Content[]> {
    const source = args["source"] as Searched;
    if (!searched.includes(source)) throw new Error(`search_references: give source, one of ${searched.join(", ")}.`);
    if (source !== "archive" && !task.archive) throw new Error("The site's own archive comes first: search_references(source: \"archive\"), then the others for the sides it lacks.");
    const scene = await this.scene(key, task);
    if (scene.facades.length === 0) throw new Error(`"${task.name}" has no outline to search round.`);
    const facade = this.facadeOf(scene, args["facade"]);
    if (source === "archive" && !task.archive) {
      // Asked, whatever it answers: one that does not answer holds nobody up.
      task.archive = true;
      await writeJSON(this.env.files, referencePath(key), task);
    }
    const radius = typeof args["radius"] === "number" ? Math.round(Math.max(30, Math.min(400, args["radius"]))) : searchRadius(scene);
    const page = Number.isInteger(args["page"]) && (args["page"] as number) > 0 ? (args["page"] as number) : 1;
    const newest = source === "archive" ? args["order"] === "newest" : args["order"] !== "best", asked: Asked = { facade, radius, newest, since: sinceTime(args["since"]) };
    const facades = `"${task.name}" has ${scene.facades.length} facade${scene.facades.length === 1 ? "" : "s"} (${task.object ? "of the size given" : "from OSM"}, ${Math.round(scene.top)} m tall): `
      + scene.facades.map((f) => `${StreetScene.key(f)} (${Math.round(f.length)} m)`).join(", ") + ".\n" + this.coverage(task, scene) + "\n";
    // The whole search once for its arguments, its pages slices of it.
    const all = JSON.stringify([source, asked]);
    let whole = this.searches.get(`${key}/${source}`);
    if (!whole || whole.asked !== all || args["fresh"] === true) {
      whole = { asked: all, ...await this.whatIsThere(key, task, scene, source, asked, args["fresh"] === true) };
      this.searches.set(`${key}/${source}`, whole);
    }
    if (facade !== null) {
      const made = `${source}/${StreetScene.key(scene.facades[facade]!)}`;
      if (!task.searched?.includes(made)) {
        task.searched = [...(task.searched ?? []), made];
        await writeJSON(this.env.files, referencePath(key), task);
      }
    }
    const first = (page - 1) * perPage, shown = whole.found.slice(first, first + perPage);
    const pages = Math.max(1, Math.ceil(whole.found.length / perPage));
    if (shown.length === 0) return [text(facades + whole.words + (whole.found.length ? ` There is no page ${page}.` : " A larger radius, an earlier since, another facade, or another source."))];
    // Without their details they are still worth listing.
    const undescribed = await describe(shown, scene).then(() => "", (e: unknown) => ` Their pictures and details did not come (${e instanceof Error ? e.message : String(e)}): ask for this page again in a minute.`);
    this.remember(key, shown);
    const kept = await this.store();
    const lines = shown.map((f) => `${f.key}${f.title ? ` "${f.title}"` : ""} ${f.line}` + markOf(kept.get(savedKey(f.source, f.id)), !!task.imported?.[importedName(f.source, f.id)]));
    const pictures = new Pictures(this.env.imaging);
    const sheet = await pictures.sheet(shown, (f) => `${f.key}  ${f.view ? `${photoDate(f.view.photo)}  ${Math.round(f.view.distance)} m` : f.aerial ? `from the air, ${f.aerial.direction}` : f.above ? "from above" : "no pose"}`);
    const words = `${whole.words}${undescribed}\n${shown[0]!.key} to ${shown.at(-1)!.key} below (page ${page} of ${pages}), the building framed in red where each one's pose puts it (a frame on another building, or on nothing, is a wrong pose: leave that photo; no frame: no pose).\n`
      + lines.join("\n") + (sheet ? "\nBelow: their pictures, named." : `\n(Their pictures could not be read.${pictures.why()})`);
    return [text(`${facades}${words}\nview_reference(photo) to see one large, reject_references(photos, why) for unsuitable photos, import_references(photos) for useful ones. `
      + "When every source misses a side, and only then, search the web yourself by building name, street and facade, and import_own_photos what shows it."), ...(sheet ? [jpeg(sheet)] : [])];
  }

  /** All a source has for what is asked, with a word on it. */
  private async whatIsThere(key: string, task: ReferenceTask, scene: StreetScene, source: Searched, o: Asked, fresh: boolean): Promise<Omit<Search, "asked">> {
    const what = (o.facade !== null ? scene.facades[o.facade]!.name : "the building") + (o.since !== null ? " (taken since then)" : "");
    if (source === "archive") {
      const { total, found } = await searchArchive(scene, subjectOf(task), o);
      return { found, words: total ? `${found.length} of the archive's ${total} photos of the building look at ${what}, ${o.newest ? "the newest" : "the best of each side"} first.` : "The archive has no photo of this building: search the other sources." };
    }
    if (source === "air") {
      const aerials = await searchAir(scene, subjectOf(task)).catch((e: unknown) => {
        // Not to be had now: the search of this building goes on without them.
        this.aerials.set(key, 0);
        throw new Error(`${e instanceof Error ? e.message : String(e)}. Go on without photos from the air.`);
      });
      this.aerials.set(key, aerials.length);
      return { found: aerialsFound(this.env.imaging, aerials), words: aerials.length ? `${aerials.length} photos show the building from the air. Import them all: they give the roof and the proportions, the street photos the detail of the facades.` : "There are no photos of this building from the air." };
    }
    const { photos, notes } = await photosRound(this.env.files, source, scene, subjectOf(task), source === "files" ? Math.max(o.radius, Math.ceil(reachOf(scene))) : o.radius, fresh);
    const { total, found } = siteFound(source, photos, scene, o), posed = found.filter((f) => f.view).length;
    return { found, words: `${posed} of ${total} ${source === "street" ? "street photos" : "shared photos"} within ${o.radius} m look at ${what}, a pass a line, ${o.newest ? "the newest" : "the best look"} first${found.length > posed ? `; ${found.length - posed} more said to be of it have no pose, after them: judge them by eye` : ""}.`
      + (notes.length ? ` ${notes.join(" ")}` : "") };
  }

  private shown(key: string, given: unknown): Found {
    const name = String(given ?? "").trim().replace(/^#/, "").toLowerCase();
    const s = this.found.get(key)?.get(name);
    if (!s) throw new Error(`No photo ${JSON.stringify(given)} in the searches: search_references first, then name a photo as it named it (a1, s3, f12).`);
    return s;
  }

  private async import(key: string, task: ReferenceTask, args: Record<string, unknown>): Promise<Content[]> {
    const given = Array.isArray(args["photos"]) ? args["photos"] : [];
    if (given.length === 0) throw new Error("import_references: give `photos`, their names from the searches (a1, s3, f12).");
    const facadesGiven = (args["facades"] && typeof args["facades"] === "object" ? args["facades"] : {}) as Record<string, unknown>;
    const scene = await this.scene(key, task);
    // Each source's photos, a pose given for those whose source has none.
    const bySource = new Map<PhotoSource, { ids: string[]; poses: Record<string, PoseHint> }>();
    const shows = new Map<string, string[]>();
    const refused: string[] = [];
    const saves: FoundSave[] = [];
    let before = 0;
    for (const g of given) {
      const f = this.shown(key, g);
      const said = facadesGiven[f.key] ?? facadesGiven[String(g)];
      const saidFacade = typeof said === "string" && said.trim() ? this.facadeOf(scene, said) : null;
      const had = (task.imported ?? {})[importedName(f.source, f.id)];
      if (had) {
        // Imported before the sides were kept: its sides now.
        const sides = showsOf(f, scene, saidFacade);
        if (sides.length) (task.shows ??= {})[importedName(f.source, f.id)] = sides;
        saves.push({ source: f.source, id: f.id, verdict: "imported", photo: had });
        before += 1;
        continue;
      }
      const batch = bySource.get(f.source) ?? bySource.set(f.source, { ids: [], poses: {} }).get(f.source)!;
      if (batch.ids.includes(f.id)) continue;
      shows.set(importedName(f.source, f.id), showsOf(f, scene, saidFacade));
      if (f.source === "files" && (!f.view || f.guessedHeading)) {
        if (saidFacade !== null) {
          batch.poses[f.id] = poseFacing(scene, scene.facades[saidFacade]!);
        } else if (f.view) {
          // Its camera's place is known, its heading the one guessed toward the building.
          const [lon, lat] = scene.lonLat(f.view.photo.at);
          batch.poses[f.id] = { lat, lon, heading: f.view.photo.compass ?? 0 };
        } else {
          refused.push(`${f.key} (its pose is unknown: say the facade it shows in facades, {"${f.key}": "${StreetScene.key(scene.facades[0]!)}"})`);
          continue;
        }
      }
      batch.ids.push(f.id);
    }
    if (before) {
      await writeJSON(this.env.files, referencePath(key), task);
    }
    const done: string[] = [], failed: string[] = [...refused];
    const nameOf = (source: PhotoSource, id: string) => {
      const f = [...(this.found.get(key)?.values() ?? [])].find((f) => f.source === source && f.id === id);
      return f ? `${f.key}${f.title ? ` "${f.title}"` : ""}` : id;
    };
    for (const [source, batch] of bySource) {
      for (let i = 0; i < batch.ids.length; i += importAtOnce) {
        const ids = batch.ids.slice(i, i + importAtOnce);
        const poses = Object.fromEntries(ids.filter((id) => batch.poses[id]).map((id) => [id, batch.poses[id]!]));
        const cuts = [...(this.found.get(key)?.values() ?? [])].filter((f) => f.source === source && ids.includes(f.id) && f.aerial && f.picture);
        const given = { poses, aerial: Object.fromEntries(cuts.map((f) => [f.id, f.aerial!])), ready: Object.fromEntries(cuts.map((f) => [f.id, f.picture!])) };
        for (const r of await this.env.photos.import(source, ids, subjectOf(task), given)) {
          if ("id" in r) {
            const name = importedName(source, r.source);
            task.done = false;
            (task.imported ??= {})[name] = r.id;
            (task.shows ??= {})[name] = shows.get(name) ?? [];
            saves.push({ source, id: r.source, verdict: "imported", photo: r.id });
            done.push(nameOf(source, r.source));
          } else failed.push(`${nameOf(source, r.source)} (${r.error})`);
        }
        await writeJSON(this.env.files, referencePath(key), task);
      }
    }
    await this.keep(saves);
    return [text(`${done.length} imported${done.length ? ` (${done.join(", ")})` : ""}${before ? `, ${before} were already (their sides counted)` : ""}.`
      + (failed.length ? ` Not imported: ${failed.join(", ")}.` : "") + ` ${Object.keys(task.imported ?? {}).length} in all for "${task.name}". ${this.coverage(task, scene)}`
      + (uncheckedOf(task).length ? ` Their frames are yet to be looked at: review_reference_frames, once the sides are found.` : ""))];
  }

  /** Photos the agent found itself, once the sources were searched for the sides no photo shows. */
  private async importOwn(key: string, task: ReferenceTask, args: Record<string, unknown>): Promise<Content[]> {
    const given = (Array.isArray(args["photos"]) ? args["photos"] : []) as Record<string, unknown>[];
    if (given.length === 0 || given.length > importAtOnce) throw new Error(`import_own_photos: give \`photos\`, up to ${importAtOnce} at once.`);
    const scene = await this.scene(key, task), left = task.archive ? this.unsearched(task, scene) : [["archive", ""] as [string, string]];
    if (left.length) throw new Error(`The site's sources come first. Search: ${left.map(([source, facade]) => `search_references(source: "${source}"${facade ? `, facade: "${facade}"` : ""})`).join(", ")}.`);
    const said = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 300) : null);
    const https = (v: unknown) => (typeof v === "string" && v.length <= 500 && URL.canParse(v) && new URL(v).protocol === "https:" ? v : null);
    const own: Record<string, OwnPhoto> = {}, poses: Record<string, PoseHint> = {}, ready: Record<string, () => Promise<Uint8Array>> = {}, shows = new Map<string, string>();
    for (const p of given) {
      const page = https(p["page"]), picture = https(p["picture"]), file = said(p["file"]), facade = this.facadeOf(scene, p["facade"]);
      if (!page || (!picture && !file) || facade === null) throw new Error("Each photo needs its page (https), its picture (https) or file, and the facade it shows.");
      const id = `${page} ${picture ?? file}`;
      own[id] = { page, picture, author: said(p["author"]), license: said(p["license"]) };
      poses[id] = poseFacing(scene, scene.facades[facade]!);
      shows.set(id, StreetScene.key(scene.facades[facade]!));
      if (file) ready[id] = async () => (await this.env.files.read(file)) ?? Promise.reject(new Error(`the building's folder has no ${file}`));
    }
    const done: string[] = [], failed: string[] = [];
    for (const r of await this.env.photos.import("web", Object.keys(own), subjectOf(task), { own, poses, ready })) {
      if (!("id" in r)) {
        failed.push(`${r.source} (${r.error})`);
        continue;
      }
      const name = importedName("web", r.source);
      task.done = false;
      (task.imported ??= {})[name] = r.id;
      (task.shows ??= {})[name] = [shows.get(r.source)!];
      done.push(`#${r.id}`);
    }
    await writeJSON(this.env.files, referencePath(key), task);
    return [text(`${done.length} imported${done.length ? ` (${done.join(", ")})` : ""}.${failed.length ? ` Not imported: ${failed.join(", ")}.` : ""} ${this.coverage(task, scene)} Look at their frames with review_reference_frames.`)];
  }

  /** Photos found that will not do, saved so: a later search, in any session, lists them as rejected, with why. */
  private async reject(key: string, task: ReferenceTask, args: Record<string, unknown>): Promise<Content[]> {
    const given = Array.isArray(args["photos"]) ? args["photos"] : [];
    if (given.length === 0) throw new Error("reject_references: give `photos`, their names from the searches (a1, s3, f12), and `why`.");
    const why = typeof args["why"] === "string" ? args["why"].trim().slice(0, 300) : "";
    const saves: FoundSave[] = [], named: string[] = [];
    let out = 0;
    for (const g of given) {
      // An imported one by its number, any other by its name in the searches.
      const number = String(g ?? "").trim().startsWith("#") ? this.importedPhoto(task, g) : null;
      const f = number === null ? this.shown(key, g) : null;
      const name = f ? importedName(f.source, f.id) : Object.entries(task.imported ?? {}).find(([, id]) => id === number)![0];
      const id = task.imported?.[name];
      if (id !== undefined) {
        delete task.imported![name];
        delete task.shows?.[name];
        delete task.frames?.[String(id)];
        task.checked = (task.checked ?? []).filter((n) => n !== id);
        task.done = false;
        out += 1;
      }
      const source = f?.source ?? sourceOf(name);
      if (source !== "web") saves.push({ source, id: f?.id ?? name.slice(source.length + 1), verdict: "rejected", ...(why ? { why } : {}) });
      named.push(f?.key ?? `#${id}`);
    }
    if (out) await writeJSON(this.env.files, referencePath(key), task);
    await this.keep(saves);
    return [text(`Rejected: ${named.join(", ")}${why ? ` (${why})` : ""}. A later search of "${task.name}" lists them so.`
      + (out ? ` ${out} of them ${out === 1 ? "was" : "were"} imported and ${out === 1 ? "is" : "are"} taken out: finish_references and use_photos again. ${this.coverage(task, await this.scene(key, task))}` : ""))];
  }

  /** The imported photos' frames as worked out from their poses now, by their ids on the site; a photo whose pose the site does not give is left out. */
  private async worked(key: string, task: ReferenceTask, ids: readonly number[]): Promise<Map<number, Ring | null>> {
    const top = task.top ?? (await this.scene(key, task)).top;
    const poses: Pose[] = [];
    for (let i = 0; i < ids.length; i += posesAtOnce) poses.push(...(await this.env.photos.poses(ids.slice(i, i + posesAtOnce))));
    return workedFrames(task.outline, top, poses);
  }

  private async picture(id: number): Promise<Awaited<ReturnType<Environment["imaging"]["decode"]>>> {
    const bytes = await this.env.photos.picture(id, "view");
    return bytes ? this.env.imaging.decode(bytes).catch(() => null) : null;
  }

  /** The imported photo the agent names, by its number on the site. */
  private importedPhoto(task: ReferenceTask, given: unknown): number {
    const id = Number(String(given ?? "").trim().replace(/^#/, ""));
    if (!Number.isInteger(id) || !importedIds(task).some((p) => p.id === id)) {
      throw new Error(`No imported photo ${JSON.stringify(given)} in this task: name it by its number on the sheets of review_reference_frames (#123).`);
    }
    return id;
  }

  private async review(key: string, task: ReferenceTask, args: Record<string, unknown>): Promise<Content[]> {
    const all = importedIds(task);
    if (all.length === 0) return [text(`Nothing is imported for "${task.name}" yet: search_references and import_references first.`)];
    const how = "Right: the frame is on this building, holds all of it that the photo shows, and little else. Wrong: it is on another building or on nothing, cuts a part of the building off, or takes in far more than the building. "
      + "Set a wrong one right with set_reference_frame (review_reference_frames(photo) shows one large under a grid to read points off).";
    if (args["photo"] !== undefined && args["photo"] !== null && args["photo"] !== "") {
      const id = this.importedPhoto(task, args["photo"]);
      const worked = await this.worked(key, task, [id]);
      const own = task.frames?.[String(id)];
      const picture = await this.picture(id);
      if (!picture) return [text(`#${id}: its picture could not be read.`)];
      await this.check(key, task, [id]);
      return [text(`#${id} (${sourceTitle[all.find((p) => p.id === id)!.source]}): ${frameWords(own, worked.get(id))}. The grid's lines are tenths of the photo, named along the top (x) and the left (y). ${how}`),
        jpeg(await framedLarge(this.env.imaging, picture, frameOf(own, worked.get(id))))];
    }
    const pages = Math.ceil(all.length / framesAtOnce);
    const page = Number.isInteger(args["page"]) && (args["page"] as number) > 0 ? (args["page"] as number) : 1;
    const shown = all.slice((page - 1) * framesAtOnce, page * framesAtOnce);
    if (shown.length === 0) return [text(`There is no page ${page}: ${all.length} photos are imported, ${pages} page${pages === 1 ? "" : "s"}.`)];
    const worked = await this.worked(key, task, shown.map((p) => p.id));
    const pictures = await Promise.all(shown.map((p) => this.picture(p.id)));
    const cells = shown.map((p, i) => ({ picture: pictures[i] ?? null, frame: frameOf(task.frames?.[String(p.id)], worked.get(p.id)), label: `#${p.id}  ${sourceTitle[p.source]}` }));
    const sheet = await framesSheet(this.env.imaging, cells);
    if (!sheet) return [text("The photos' pictures could not be read: try again in a moment.")];
    await this.check(key, task, shown.filter((_, i) => pictures[i]).map((p) => p.id));
    const lines = shown.map((p, i) => `#${p.id} (${sourceTitle[p.source]}): ${pictures[i] ? frameWords(task.frames?.[String(p.id)], worked.get(p.id)) : "its picture could not be read"}`);
    const shared = all.some((p) => p.source === "files");
    const left = uncheckedOf(task).length;
    return [text(`The imported photos of "${task.name}" as the modelling gets them, page ${page} of ${pages}: the frame in red, what is dimmed here is blacked out there. `
      + (shared ? "Check even the photos said to be of it against the plan and other views: neighbours are among them. " : "No shared photo is imported: know the building by the photos that show it best. ")
      + `${how}\n${lines.join("\n")}\n${left ? `${left} more to look at${page < pages ? `: page ${page + 1}` : ""}.` : "Every imported photo's frame was looked at."}`), jpeg(sheet)];
  }

  /** The photos whose frames the agent has now seen, kept with the task. */
  private async check(key: string, task: ReferenceTask, ids: readonly number[]): Promise<void> {
    const checked = new Set(task.checked ?? []);
    const before = checked.size;
    for (const id of ids) checked.add(id);
    if (checked.size === before) return;
    task.checked = [...checked];
    await writeJSON(this.env.files, referencePath(key), task);
  }

  private async setFrame(key: string, task: ReferenceTask, args: Record<string, unknown>): Promise<Content[]> {
    const id = this.importedPhoto(task, args["photo"]);
    const frame = frameGiven(args["frame"]);
    const frames = { ...(task.frames ?? {}) };
    if (frame === "auto") delete frames[String(id)];
    else frames[String(id)] = frame;
    task.frames = frames;
    task.checked = [...new Set([...(task.checked ?? []), id])];
    await writeJSON(this.env.files, referencePath(key), task);
    const worked = await this.worked(key, task, [id]);
    const own = frame === "auto" ? undefined : frame;
    const picture = await this.picture(id);
    const words = `#${id}: ${frame === "auto" ? `the frame worked out again (${frameWords(undefined, worked.get(id))})` : frame === "none" ? "no frame, it goes whole" : "its frame set"}.`;
    if (!picture) return [text(`${words} Its picture could not be read to show it.`)];
    return [text(`${words} Below, as the modelling gets it: look that the frame holds the building and little else, and set it again if not. If use_photos was called before, call it again.`), jpeg(await framedLarge(this.env.imaging, picture, frameOf(own, worked.get(id))))];
  }

  /** Which of the building's sides the imported photos show, and which none yet. */
  private coverage(task: ReferenceTask, scene: StreetScene): string {
    const count = new Map<string, number>();
    for (const keys of Object.values(task.shows ?? {})) for (const k of keys) count.set(k, (count.get(k) ?? 0) + 1);
    const main = mainFacades(scene);
    const shown = main.filter((k) => count.get(k)), none = main.filter((k) => !count.get(k));
    return `Imported photos show: ${shown.length ? shown.map((k) => `${k} (${count.get(k)})`).join(", ") : "no side yet"}.`
      + (none.length ? ` No photo yet of: ${none.join(", ")}: search each of them by facade, in every source.` : " Every side has a photo.");
  }

  /** What is still owed of the photos from the air; null when nothing is. */
  private aerialsOwed(key: string, task: ReferenceTask): string | null {
    if (Object.keys(task.imported ?? {}).some((name) => name.startsWith("air:"))) return null;
    const found = this.aerials.get(key);
    if (found === 0) return null;
    return found === undefined ? 'Not done: search_references(source: "air") too, and import what it finds: the roof and the proportions are from there.'
      : `Not done: ${found} photos show the building from the air and none is imported. import_references them all.`;
  }

  /** The searches still owed of the sides no photo shows. Only one that was answered counts, an empty answer too. */
  private unsearched(task: ReferenceTask, scene: StreetScene, shown = new Set(Object.values(task.shows ?? {}).flat())): [string, string][] {
    const done = new Set(task.searched ?? []);
    return mainFacades(scene).filter((f) => !shown.has(f)).flatMap((f) => facadeSources.filter((s) => !done.has(`${s}/${f}`)).map((s): [string, string] => [s, f]));
  }
}
