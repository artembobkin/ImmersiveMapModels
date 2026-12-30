// A building's reference photos, and what is said of them, kept in the
// building's folder under references/. Whoever models finds the photos and
// gives them as files, each with the facade it shows.
//
// The building is known here by geometry: its facades from its outline, and
// each photo's camera against them. A photo seldom says where it was taken:
// the facade it shows makes its pose, unless a better one is given.
//
// The photos imported are then looked over as the modelling will get them: each
// with the frame its pose gives, which the agent sets right where it is on
// another building or on a part of this one (`ReferenceFrames.ts`). The photos
// are not ready until every one's frame was looked at.

import { outward } from "../generator/Plan.ts";
import type { P2 } from "../generator/Vec.ts";
import type { FacadeEvidence } from "../modelling/FacadeReview.ts";
import type { BuildingPhoto, PhotoFrame } from "../modelling/Views.ts";
import type { PoseHint } from "../photos/Pose.ts";
import { readJSON, writeJSON } from "../project/Files.ts";
import { base64, text, type Content, type ToolDefinition } from "./Content.ts";
import type { Environment } from "./Environment.ts";
import { frameGiven, frameOf, framedLarge, framesAtOnce, framesSheet, frameWords, workedFrames, type Ring } from "./ReferenceFrames.ts";
import { bearing, poseFacing, StreetScene } from "./StreetScene.ts";

/** The photos of a building: what they are of, and which were imported. */
export interface ReferenceTask {
  /** Its OSM id, or an object's "object/X-Y-slug". */
  building: string;
  /** An object, which the map's data does not have: its name and place, `outline` the plot it stands on. */
  object?: { name: string; lat: number; lon: number };
  name: string;
  /** The building's outline, [longitude, latitude] each. */
  outline: [number, number][];
  asked: string;
  /** All that is one building with it: its parts, and the buildings that stand in it. */
  members?: string[];
  /** Each photo imported, by its source and its name there ("file:1f0c"), and its number here. */
  imported?: Record<string, number>;
  /** The facades each imported photo shows (their keys, "north-facade"), by its name in `imported`. */
  shows?: Record<string, string[]>;
  /** The building's height in metres as the modelling takes it (`photoOutline`), for the frames worked out here. */
  top?: number;
  /** The frames set for imported photos, by their numbers. One not here has the frame worked out. */
  frames?: Record<string, PhotoFrame>;
  /** The imported photos whose frames the agent has looked at. */
  checked?: number[];
  done?: boolean;
  note?: string;
}

export const referencesFolder = "references/";
/** A building's task's name: its OSM id made a file's ("way/123" is "way-123"). */
export const referenceKey = (building: string) => building.replace(/[^A-Za-z0-9_-]+/g, "-");
export const referencePath = (key: string) => `${referencesFolder}${key}.json`;

/** The numbers of a task's imported photos. */
export const importedIds = (task: ReferenceTask): number[] => Object.values(task.imported ?? {}).sort((a, b) => a - b);

/** The imported photos whose frames the agent has not looked at. */
export function uncheckedOf(task: ReferenceTask): number[] {
  const checked = new Set(task.checked ?? []);
  return importedIds(task).filter((id) => !checked.has(id));
}

export const referenceTools: ToolDefinition[] = [
  { name: "import_photos", description: "Take photos of the building into its folder here, to model it from. Find them yourself (the person's own, or the web by the building's name, street and side), save each to a file and look at it first: it must show this very building as it stands today. "
    + "Each of `photos`: `file` its path on this computer, `facades` the sides it shows, the one it faces most first (called without `photos` this names the building's sides). "
    + "Its camera is placed before the first of them. When you know better, `at` [latitude, longitude] is where it stood, `heading` the compass bearing it looked along (toward the building when left out), `pitch` its degrees up from level, `fov` the degrees across its longer side. "
    + "`page` the address it was found at, `author` and `license` as its page says them (leave out what it does not say). The photos stay on this computer: only those three are written into the model's credits. The same file given again changes its sides and its camera.",
    inputSchema: { type: "object", properties: { photos: { type: "array", items: { type: "object", properties: { file: { type: "string" }, facades: { type: "array", items: { type: "string" }, minItems: 1 }, at: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 }, heading: { type: "number" }, pitch: { type: "number" }, fov: { type: "number" }, page: { type: "string" }, author: { type: "string" }, license: { type: "string" } }, required: ["file", "facades"] } } } } },
  { name: "remove_photos", description: "Take imported photos out (another building, blurred, the inside), by their numbers on the sheets of review_reference_frames. Then finish_references and use_photos again.",
    inputSchema: { type: "object", properties: { photos: { type: "array", items: { type: "integer" } } }, required: ["photos"] } },
  { name: "review_reference_frames", description: "The imported photos as the modelling will get them: each with its frame in red, the rest dimmed (the modelling blacks it out, so a frame must hold the whole building and little else). "
    + "A sheet of six at once (`page` for the next). `photo` (its number on the sheet, #123) shows that one large under a grid of the photo's fractions, a line each tenth, to read points off for set_reference_frame.",
    inputSchema: { type: "object", properties: { page: { type: "integer" }, photo: { type: "string" } } } },
  { name: "set_reference_frame", description: "Set an imported photo's frame, when the one worked out from its pose is on another building, on a part of this one, or far too wide. `photo` its number (#123). "
    + "`frame`: a ring of points round the building [[x, y], ...] or a box [left, top, right, bottom], in fractions of the photo (0 to 1 across from the left, 0 to 1 down from the top; read them off the grid of review_reference_frames(photo)); "
    + "\"none\" when the building fills the photo or no frame serves (the photo goes whole); \"auto\" for the one worked out again. Draw it a little wide rather than tight: what is outside is blacked out. Answers with the photo under its new frame: look that it is right.",
    inputSchema: { type: "object", properties: { photo: { type: "string" }, frame: {} }, required: ["photo", "frame"] } },
  { name: "finish_references", description: "Say the photos are ready, with a short note (which sides no photo shows, and where you looked for them). Refused while an imported photo's frame has not been looked at (review_reference_frames).",
    inputSchema: { type: "object", properties: { note: { type: "string" } } } },
];

export const referenceToolNames = new Set(referenceTools.map((t) => t.name));

const jpeg = (bytes: Uint8Array): Content => ({ type: "image", data: base64(bytes), mimeType: "image/jpeg" });

export class ReferenceTools {
  constructor(private readonly env: Environment) {}

  /** The one building's photos, begun when the work on it began. */
  private async task(): Promise<{ key: string; task: ReferenceTask }> {
    const files = await this.env.files.list(referencesFolder);
    const path = files.map((f) => f.path).find((p) => /^[^/]+\.json$/.test(p.slice(referencesFolder.length)));
    const task = path ? await readJSON<ReferenceTask>(this.env.files, path) : null;
    if (!path || !task) throw new Error("No building is begun here: run start first.");
    return { key: path.slice(referencesFolder.length, -5), task };
  }

  private scene(task: ReferenceTask): StreetScene {
    if (task.outline.length < 3) throw new Error(`"${task.name}" has no outline: start it again.`);
    return new StreetScene([task.outline], task.top ?? null);
  }

  /** Connect the photos to the modelling task. Another may have been imported
   * since they were set about the building, and place_photo can correct an
   * imported camera. Only current views count. */
  async evidence(osm: string, centre: readonly [number, number], ring: readonly P2[], photos: readonly BuildingPhoto[]): Promise<FacadeEvidence> {
    const key = referenceKey(osm), task = await readJSON<ReferenceTask>(this.env.files, referencePath(key));
    const k = Math.cos(centre[1] * Math.PI / 180) * 111_320;
    const outline = ring.map((p): [number, number] => [centre[0] + p.x / k, centre[1] + p.y / 110_574]);
    const scene = task ? this.scene(task) : new StreetScene([outline], null);
    const sides = scene.facades.map((f) => ({ name: StreetScene.key(f), walls: [] as number[], photos: [] as number[] }));
    // Match a numbered wall to the closest hull run facing the same way.
    // A notch in the outline is not a separate facade.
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
      if (!task.done || unseen.length) pending.push(`finish_references() then use_photos and get_task`);
      const here = new Set(photos.map((p) => p.id));
      // A task takes at most 60. Recommend relevant imports on missing
      // sides, without demanding every old photo.
      const absent = [...names].filter(([id, name]) => !here.has(id) && task.shows?.[name]?.some((f) => !covered.has(f)));
      if (absent.length) hints.push(`Call use_photos for imported photos of missing sides: ${absent.map(([id]) => id).join(", ")}.`);
    } else if (covered.size < sides.length) {
      pending.push(`start again: its photos were not begun`);
    }
    return { sides, pending, hints };
  }

  async call(name: string, args: Record<string, unknown>): Promise<Content[]> {
    const { key, task } = await this.task();
    switch (name) {
      case "import_photos":
        return this.import(key, task, args);
      case "remove_photos":
        return this.remove(key, task, args);
      case "review_reference_frames":
        return this.review(key, task, args);
      case "set_reference_frame":
        return this.setFrame(key, task, args);
      case "finish_references": {
        const count = importedIds(task).length, unseen = uncheckedOf(task);
        if (!count) throw new Error("Not done: no photo is imported. Find some and import_photos them, or stop and say that none was found.");
        if (unseen.length) {
          throw new Error(`Not done: the frames of ${unseen.length} imported photo${unseen.length === 1 ? "" : "s"} were not looked at (${unseen.slice(0, 12).map((id) => `#${id}`).join(", ")}${unseen.length > 12 ? ", …" : ""}). `
            + "review_reference_frames first, page after page, and set_reference_frame each frame that is not on the building; then finish.");
        }
        task.done = true;
        if (typeof args["note"] === "string") task.note = args["note"];
        await writeJSON(this.env.files, referencePath(key), task);
        return [text(`Done: ${count} photos of "${task.name}". ${this.coverage(task)} Now call use_photos, then get_task.`)];
      }
      default:
        throw new Error(`no tool ${name}`);
    }
  }

  /** The facade asked for, by its name or its key. */
  private facadeOf(scene: StreetScene, given: unknown): number {
    const asked = typeof given === "string" ? given.trim().toLowerCase() : "";
    const i = scene.facades.findIndex((f) => f.name.toLowerCase() === asked || StreetScene.key(f) === asked || StreetScene.key(f) === asked.replace(/\s+/g, "-"));
    if (i < 0) throw new Error(`No facade ${asked || "is named"}: the building's are ${scene.facades.map(StreetScene.key).join(", ")}.`);
    return i;
  }

  private async import(key: string, task: ReferenceTask, args: Record<string, unknown>): Promise<Content[]> {
    const given = (Array.isArray(args["photos"]) ? args["photos"] : []) as Record<string, unknown>[], scene = this.scene(task);
    const sides = `"${task.name}" has ${scene.facades.length} sides, ${Math.round(scene.top)} m tall: ${scene.facades.map((f) => `${StreetScene.key(f)} (${Math.round(f.length)} m)`).join(", ")}.`;
    if (given.length === 0) return [text(`${sides} ${this.coverage(task)} Give \`photos\`, each its file and the facades it shows.`)];
    const said = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 500) : null);
    const number = (p: Record<string, unknown>, name: string, least: number, most: number) => {
      const v = p[name];
      if (v === undefined) return undefined;
      if (typeof v !== "number" || !(v >= least && v <= most)) throw new Error(`\`${name}\` is a number, ${least} to ${most} degrees`);
      return v;
    };
    const done: string[] = [], failed: string[] = [];
    for (const p of given) {
      const file = said(p?.["file"]);
      try {
        if (!file) throw new Error("give its `file`");
        const shown = (Array.isArray(p["facades"]) ? p["facades"] : []).map((f) => scene.facades[this.facadeOf(scene, f)]!);
        if (!shown[0]) throw new Error("give the `facades` it shows");
        let pose: PoseHint = poseFacing(scene, shown[0]);
        const at = p["at"];
        if (at !== undefined) {
          const [lat, lon] = Array.isArray(at) ? (at as unknown[]) : [];
          if (typeof lat !== "number" || typeof lon !== "number" || !(Math.abs(lat) <= 85 && Math.abs(lon) <= 180)) throw new Error("`at` is [latitude, longitude]");
          const eye = scene.metres(lon, lat);
          if (Math.hypot(eye.x, eye.y) > 3000) throw new Error("`at` is over 3 km from the building: its latitude comes first");
          pose = { lat, lon, heading: bearing({ x: -eye.x, y: -eye.y }) };
        }
        const heading = number(p, "heading", -360, 360), pitch = number(p, "pitch", -60, 60), fov = number(p, "fov", 11, 169);
        pose = { ...pose, ...(heading === undefined ? {} : { heading }), ...(pitch === undefined ? {} : { pitch }), ...(fov === undefined ? {} : { fov }) };
        const kept = await this.env.photos.add({ bytes: await this.env.open(file), pose, page: said(p["page"]), author: said(p["author"]), license: said(p["license"]) });
        const name = `${kept.source}:${kept.sourceId}`, id = kept.pose.id;
        task.done = false;
        (task.imported ??= {})[name] = id;
        (task.shows ??= {})[name] = shown.map(StreetScene.key);
        // Its camera may be another now, and the frame with it.
        task.checked = (task.checked ?? []).filter((n) => n !== id);
        done.push(`#${id} ${file}`);
      } catch (e) {
        failed.push(`${file ?? "one with no file"} (${e instanceof Error ? e.message : String(e)})`);
      }
    }
    await writeJSON(this.env.files, referencePath(key), task);
    if (!done.length) throw new Error(`Not imported: ${failed.join(", ")}. ${sides}`);
    return [text(`${done.length} imported (${done.join(", ")}).${failed.length ? ` Not imported: ${failed.join(", ")}.` : ""} ${sides} ${this.coverage(task)} Look at their frames with review_reference_frames.`)];
  }

  private async remove(key: string, task: ReferenceTask, args: Record<string, unknown>): Promise<Content[]> {
    const given = Array.isArray(args["photos"]) ? args["photos"] : [];
    if (given.length === 0) throw new Error("remove_photos: give `photos`, their numbers.");
    const ids = given.map((g) => this.importedPhoto(task, g));
    for (const [name, id] of Object.entries(task.imported ?? {})) {
      if (!ids.includes(id)) continue;
      delete task.imported![name];
      delete task.shows?.[name];
      delete task.frames?.[String(id)];
    }
    task.checked = (task.checked ?? []).filter((n) => !ids.includes(n));
    task.done = false;
    await writeJSON(this.env.files, referencePath(key), task);
    return [text(`Taken out: ${ids.map((id) => `#${id}`).join(", ")}. finish_references and use_photos again. ${this.coverage(task)}`)];
  }

  /** The imported photos' frames as worked out from their poses now. */
  private async worked(task: ReferenceTask, ids: readonly number[]): Promise<Map<number, Ring | null>> {
    return workedFrames(task.outline, this.scene(task).top, await this.env.photos.poses(ids));
  }

  private async picture(id: number): Promise<Awaited<ReturnType<Environment["imaging"]["decode"]>>> {
    const bytes = await this.env.photos.picture(id, "view");
    return bytes ? this.env.imaging.decode(bytes).catch(() => null) : null;
  }

  /** The imported photo the agent names, by its number. */
  private importedPhoto(task: ReferenceTask, given: unknown): number {
    const id = Number(String(given ?? "").trim().replace(/^#/, ""));
    if (!Number.isInteger(id) || !importedIds(task).includes(id)) {
      throw new Error(`No imported photo ${JSON.stringify(given)} here: name it by its number on the sheets of review_reference_frames (#123).`);
    }
    return id;
  }

  private async review(key: string, task: ReferenceTask, args: Record<string, unknown>): Promise<Content[]> {
    const all = importedIds(task);
    if (all.length === 0) return [text(`Nothing is imported for "${task.name}" yet: import_photos first.`)];
    const how = "Right: the frame is on this building, holds all of it that the photo shows, and little else. Wrong: it is on another building or on nothing, cuts a part of the building off, or takes in far more than the building. "
      + "Set a wrong one right with set_reference_frame (review_reference_frames(photo) shows one large under a grid to read points off).";
    if (args["photo"] !== undefined && args["photo"] !== null && args["photo"] !== "") {
      const id = this.importedPhoto(task, args["photo"]);
      const worked = await this.worked(task, [id]);
      const own = task.frames?.[String(id)];
      const picture = await this.picture(id);
      if (!picture) return [text(`#${id}: its picture could not be read.`)];
      await this.check(key, task, [id]);
      return [text(`#${id}: ${frameWords(own, worked.get(id))}. The grid's lines are tenths of the photo, named along the top (x) and the left (y). ${how}`),
        jpeg(await framedLarge(this.env.imaging, picture, frameOf(own, worked.get(id))))];
    }
    const pages = Math.ceil(all.length / framesAtOnce);
    const page = Number.isInteger(args["page"]) && (args["page"] as number) > 0 ? (args["page"] as number) : 1;
    const shown = all.slice((page - 1) * framesAtOnce, page * framesAtOnce);
    if (shown.length === 0) return [text(`There is no page ${page}: ${all.length} photos are imported, ${pages} page${pages === 1 ? "" : "s"}.`)];
    const worked = await this.worked(task, shown);
    const pictures = await Promise.all(shown.map((id) => this.picture(id)));
    const cells = shown.map((id, i) => ({ picture: pictures[i] ?? null, frame: frameOf(task.frames?.[String(id)], worked.get(id)), label: `#${id}` }));
    const sheet = await framesSheet(this.env.imaging, cells);
    if (!sheet) return [text("The photos' pictures could not be read: try again in a moment.")];
    await this.check(key, task, shown.filter((_, i) => pictures[i]));
    const lines = shown.map((id, i) => `#${id}: ${pictures[i] ? frameWords(task.frames?.[String(id)], worked.get(id)) : "its picture could not be read"}`);
    const left = uncheckedOf(task).length;
    return [text(`The imported photos of "${task.name}" as the modelling gets them, page ${page} of ${pages}: the frame in red, what is dimmed here is blacked out there. `
      + "Check each against the building's address and its silhouette: even a photo said to be of it can show a neighbour. "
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
    const worked = await this.worked(task, [id]);
    const own = frame === "auto" ? undefined : frame;
    const picture = await this.picture(id);
    const words = `#${id}: ${frame === "auto" ? `the frame worked out again (${frameWords(undefined, worked.get(id))})` : frame === "none" ? "no frame, it goes whole" : "its frame set"}.`;
    if (!picture) return [text(`${words} Its picture could not be read to show it.`)];
    return [text(`${words} Below, as the modelling gets it: look that the frame holds the building and little else, and set it again if not. If use_photos was called before, call it again.`), jpeg(await framedLarge(this.env.imaging, picture, frameOf(own, worked.get(id))))];
  }

  /** Which of the building's sides the imported photos show, and which none yet. */
  private coverage(task: ReferenceTask): string {
    const count = new Map<string, number>();
    for (const keys of Object.values(task.shows ?? {})) for (const k of keys) count.set(k, (count.get(k) ?? 0) + 1);
    const all = this.scene(task).facades.map(StreetScene.key), shown = all.filter((k) => count.get(k)), none = all.filter((k) => !count.get(k));
    return `Imported photos show: ${shown.length ? shown.map((k) => `${k} (${count.get(k)})`).join(", ") : "no side yet"}.`
      + (none.length ? ` No photo yet of: ${none.join(", ")}: look for each of them, and say so when there is none.` : " Every side has a photo.");
  }
}
