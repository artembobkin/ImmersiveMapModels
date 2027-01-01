// The agent's tools for modelling one building from its own photos: the brief, the photos whole and
// enlarged, a wall laid flat out of one (`Flat.ts`), the building from above (`FromAbove.ts`), the
// parts given one by one, each shown from close by beside its photo, and `finish`. A comparison with
// an individual photo from each documented side is required after the last change. A survey of the
// four corners and zooms comes last.
//
// The work is kept under the building's folder (work.json, the parts' code), so a new session goes on
// where the last stopped. The model as it grows is the draft (draft/model.glb). The landmark's model
// (model.glb, zoom 16's, with the other zooms' in levels/) is written by `finish` alone.

import type { Font } from "opentype.js";
import type { ManifoldToplevel } from "manifold-3d";
import type { LandmarkSource } from "../generator/LandmarkSource.ts";
import { loadFont } from "../generator/Letters.ts";
import { loadManifold } from "../generator/model/Union.ts";
import { medianColour, nearest, ownColour, ownMost, sameWithin } from "../palette/OwnColours.ts";
import type { Palette } from "../palette/Palette.ts";
import { readJSON, writeJSON, type Files } from "../project/Files.ts";
import { storeysOf } from "../render/DrawnWalls.ts";
import { windowProfileOf, type WindowProfile } from "../render/WindowProfile.ts";
import { bakePieces, pieceId, pieceInputs, storePieces } from "../archive/Pieces.ts";
import { measuredStoreys } from "../archive/LandmarkModels.ts";
import { modelFile, modelZooms, type ModelZoom } from "../archive/ModelZooms.ts";
import { fitted, type Imaging, type Picture } from "../imaging/Images.ts";
import type { ModelRenderer } from "../render/Renderer.ts";
import { meshFromGlb } from "../render/ModelMesh.ts";
import { assemble, PartError, type Built } from "./Assemble.ts";
import { brief, type Detail } from "./Brief.ts";
import { buildingSize, type WallInfo } from "./Kit.ts";
import { beside, bestPhoto, closeUp, cut, frameIn, fromPhoto, maskedPhoto, overview, placeBefore, type BuildingPhoto, type Drawing } from "./Views.ts";
import { facedWall, flatCamera, flatWall, gridStep, type Flat } from "./Flat.ts";
import { photoPlan, type Surroundings } from "./PhotoPlan.ts";
import { keepOrtho, keptOrtho, viewFromAbove } from "./FromAbove.ts";
import { ccw } from "../generator/Plan.ts";
import { base64, text, type Content, type ToolDefinition, type ToolResult } from "../tools/Content.ts";
import { farBands, noBareWalls } from "../tools/Briefs.ts";
import { bareWalls, missingGlazing } from "./FacadeGeometry.ts";
import { facadeReview, recordLook, type FacadeEvidence } from "./FacadeReview.ts";
import type { Toolset } from "../toolsets/Toolset.ts";
import { toolsetList, toolsetOf, toolsets } from "../toolsets/Toolsets.ts";
import { budgetOf, overweight, partFits } from "./Budget.ts";
import { newWork, partCodes, readPlan, remaining, status, tick, type Work } from "./Work.ts";

/** What the tools work with, handed in by the command (or by a test). */
export interface ModellingEnvironment {
  files: Files;
  /** The building's folder in the project's files, ending in "/". */
  folder: string;
  source: LandmarkSource;
  palette: Palette;
  photos: readonly BuildingPhoto[];
  evidence(osm: string, ring: readonly { x: number; y: number }[], photos: readonly BuildingPhoto[]): Promise<FacadeEvidence>;
  /** A photo's bytes: at the size to show, or whole. */
  photo(id: number, size: "view" | "full"): Promise<Uint8Array | null>;
  /** What stands round the building, for the plan a photo is shown with (`photoPlan`); none when not given. */
  surroundings?(reach?: number): Promise<Surroundings>;
  imaging: Imaging;
  /** A file the agent names, anywhere on this computer. */
  open(path: string): Promise<Uint8Array>;
  /** What the model is drawn by. */
  renderer(): Promise<ModelRenderer>;
  detail: Detail;
}

type Args = Record<string, unknown>;

const jpeg = (bytes: Uint8Array): Content => ({ type: "image", data: base64(bytes), mimeType: "image/jpeg" });

/** The tallest an object may be, in metres. */
const tallestObject = 1000;

/** A part's name as a file's. */
const fileName = (name: string) => name.replace(/[^\p{L}\p{N}_-]+/gu, "_");

/** The zooms with a model of their own beside the closest, 16, the nearest first. */
const farther = [15, 14, 13] as const;
/** What a part's `zoom` is, as the tools say it. */
const partZoom = "the first zoom of the map this part is in: 13 the body with its windows, large volumes and roof, 14 secondary volumes, 15 entrances and relief, 16 only seen from close by";

/** The toolset the work is built with, as the build and the brief take it. */
function toolsetFor(work: Work): { toolset?: Toolset } {
  const toolset = toolsetOf(work.toolset);
  if (work.toolset && !toolset) throw new Error(`There is no toolset "${work.toolset}" here. use_toolset names those there are.`);
  return toolset ? { toolset } : {};
}

export const definitions: ToolDefinition[] = [
  { name: "get_task", description: "After use_toolset. The brief of the toolset chosen: its words, the facade checklist, photos, palette, four zooms and outstanding comparisons.", inputSchema: { type: "object", properties: {} } },
  { name: "view_photo", description: "One photo of the building, by its id, and a plan of where it is said to have been taken: the building from above with its walls numbered, the houses and streets round it, the camera and what its lens saw.", inputSchema: { type: "object", properties: { photo: { type: "integer" } }, required: ["photo"] } },
  { name: "zoom_photo", description: "A part of a photo enlarged, from the full-size original: `box` is [left, top, right, bottom] as fractions of the photo (0 to 1). To count panes, see a sign's colour or what stands by a door.",
    inputSchema: { type: "object", properties: { photo: { type: "integer" }, box: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4 } }, required: ["photo", "box"] } },
  { name: "photo_colour", description: "Measure a material's colour in a photo: the middle colour of `box` ([left, top, right, bottom], fractions of the photo), and the palette's nearest to it. Take a small box of the one material, in daylight, with no sky mirrored in it, no deep shade and no sunset, and measure it in two or three photos. Set glass to true for a glass wall.",
    inputSchema: { type: "object", properties: { photo: { type: "integer" }, box: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4 }, glass: { type: "boolean" } }, required: ["photo", "box"] } },
  { name: "add_colour", description: "Make a colour of this building's own, when a photo plainly shows one the palette has none near to. Measure it with photo_colour first. `name` is a short word (copper_panel), `colour` #RRGGBB, `photo` the photo that shows it, `glass` true for a glass wall. It answers the name to use in the parts, lm_own_<name> or lm_glass_own_<name>. The same name given again changes the colour. At most " + ownMost + ".",
    inputSchema: { type: "object", properties: { name: { type: "string" }, colour: { type: "string" }, photo: { type: "integer" }, glass: { type: "boolean" } }, required: ["name", "colour"] } },
  { name: "flat_photo", description: "A wall laid flat out of a photo that looks at it from the side: the wall as seen from straight before it, its windows square, on a grid of the wall's own metres (s along it from its left end, z up from the ground). To read off where the windows and doors stand and how large they are. `wall`: the wall, when it is not the one the photo faces most.",
    inputSchema: { type: "object", properties: { photo: { type: "integer" }, wall: { type: "integer" } }, required: ["photo"] } },
  { name: "place_photo", description: "Say which side a photo really shows, when what you see in it (the houses and the street round the building, the same windows, door or sign as in another photo) does not fit the side it is said to show: `walls` is the wall it faces, or two walls that meet at the corner it looks at, the one faced most first. The photo is given whole from then on.",
    inputSchema: { type: "object", properties: { photo: { type: "integer" }, walls: { type: "array", items: { type: "integer" }, minItems: 1, maxItems: 2 } }, required: ["photo", "walls"] } },
  { name: "add_ortho", description: "Give a picture of the building from straight above, for view_above: north up, saved to a file (from the city's or the country's open orthophotos, for one). `file` its path on this computer, `bounds` its outer edges in degrees, [west, south, east, north], `credit` whom it is owed to. The last one given counts.",
    inputSchema: { type: "object", properties: { file: { type: "string" }, bounds: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4 }, credit: { type: "string" } }, required: ["file", "bounds"] } },
  { name: "view_above", description: "Call this before modelling each building. The building from straight above, north up: with a picture given by add_ortho its roof, what stands on it, the plan's real shape, courtyards and what lies round it, alone and with the building's outline in red and its walls numbered. With none, the numbered outline among the houses and streets of the map's data. `across`: the metres shown from edge to edge, to look closer at a part of the roof or wider at the surroundings (the building with some room unless given).",
    inputSchema: { type: "object", properties: { across: { type: "number" } } } },
  { name: "plan", description: "Optional: the parts the model will be made of (the whole list each time), each with its name, what it is, its zoom, the wall it is on and its stretch of that wall, and the photos that show it. A part can be given without a plan.",
    inputSchema: { type: "object", properties: { parts: { type: "array", items: { type: "object", properties: {
      name: { type: "string" }, what: { type: "string" }, zoom: { type: "integer", enum: [13, 14, 15, 16], description: partZoom },
      wall: { type: "integer" }, from_s: { type: "number" }, to_s: { type: "number" }, photos: { type: "array", items: { type: "integer" } } }, required: ["name", "what"] } } }, required: ["parts"] } },
  { name: "set_part", description: "Give (or replace) one part's JavaScript, which uses `b` (see get_task). The model is rebuilt from all the parts; the answer shows this part from close by, beside its place in a photo. `zoom` is " + partZoom + " (the default). The part \"shared\" holds what the others share, in b.shared.",
    inputSchema: { type: "object", properties: { name: { type: "string" }, code: { type: "string" }, zoom: { type: "integer", enum: [13, 14, 15, 16] } }, required: ["name", "code"] } },
  { name: "start_over", description: "Begin the model again from nothing: every part and the plan of the work so far are let go. Only when the person asks for the building to be modelled anew. "
    + "The finished model of before stays until finish accepts the new one.", inputSchema: { type: "object", properties: {} } },
  { name: "remove_part", description: "Take a part out of the model (and out of the plan).", inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } },
  { name: "known_building", description: "Say that this is a widely known building, which people are sure to look at closely: its zoom 16 model may then have " + budgetOf(16, true) + " triangles instead of " + budgetOf(16) + " and its zoom 13 model " + budgetOf(13, true) + " instead of " + budgetOf(13) + ", zooms 14 and 15 as every building. Only when the person says it is one. `known`: false takes it back.",
    inputSchema: { type: "object", properties: { known: { type: "boolean" } } } },
  { name: "use_toolset", description: "FIRST OF ALL, before the photos and any modelling: choose what the building is modelled with. No other modelling command works before it. A toolset is all the words `b` has and its own way to build. Choose by what is to be modelled, do not ask the person. `toolset`:\n" + toolsetList,
    inputSchema: { type: "object", properties: { toolset: { type: "string", enum: toolsets.map((t) => t.name) } }, required: ["toolset"] } },
  ...toolsets.flatMap((t) => t.commands.map((c) => c.definition)),
  { name: "inspect", description: "A part (`part`: its name) or any place (`wall`, `s`, and `z`, `width`, `height` in metres) of the model from close by, beside the same place in a photo. `rooms`: true shows what you said is behind the glass instead: each room in a colour of its own, glass you said nothing of white. `closer`: 2 looks twice as close. `photos`: the photos to take the place's picture from, if you know which show it.",
    inputSchema: { type: "object", properties: { part: { type: "string" }, wall: { type: "integer" }, s: { type: "number" }, z: { type: "number" }, width: { type: "number" }, height: { type: "number" }, closer: { type: "number" }, rooms: { type: "boolean" }, photos: { type: "array", items: { type: "integer" } } } } },
  { name: "render_view", description: "After view_photo, compare the current model beside the photo from its camera. Required for each documented facade after the last edit. If the model is out of frame, correct the camera with place_photo or use a different view.", inputSchema: { type: "object", properties: { photo: { type: "integer" } }, required: ["photo"] } },
  { name: "view_zoom", description: "Compare zoom 13, 14 or 15 with 16 from two sides and check its triangle count. Set night to true to check the windows, illuminated trim and uplighting with the building's lighting profile.",
    inputSchema: { type: "object", properties: { zoom: { type: "integer", enum: [13, 14, 15] }, night: { type: "boolean" } }, required: ["zoom"] } },
  { name: "finish", description: "Check the facade sources, render_view comparisons, window relief and glazing at all zooms. The first call after a change shows the whole model from its four corners to look over. Share the preview in chat. When it is right, call finish again with nothing changed: this accepts all four zooms and writes the finished model. Otherwise it says what is left.", inputSchema: { type: "object", properties: {} } },
];

export class ModellingTools {
  private work: Work | null = null;
  private wasm: ManifoldToplevel | null = null;
  private font: Font | null = null;
  /** The finest model as last built, to draw without building again. */
  private built: Built | null = null;
  private readonly decoded = new Map<string, Picture>();

  constructor(private readonly env: ModellingEnvironment) {}

  get definitions(): ToolDefinition[] {
    return definitions;
  }

  /** A call answered, never thrown: a failure is an error result with its message. */
  async call(name: string, args: Args): Promise<ToolResult> {
    try {
      return { content: await this.answer(name, args ?? {}), isError: false };
    } catch (e) {
      return { content: [text(e instanceof Error ? e.message : String(e))], isError: true };
    }
  }

  /** Local project materials and the building's own colours. */
  private get palette(): Palette {
    return this.env.palette.with(this.work?.colours ?? []);
  }

  private get ids(): number[] {
    return this.env.photos.map((p) => p.id);
  }

  private async state(): Promise<Work> {
    if (this.work) return this.work;
    const f = this.env.folder;
    this.work = { ...newWork(), ...await readJSON<Partial<Work>>(this.env.files, `${f}work.json`) };
    return this.work;
  }

  private async save(): Promise<void> {
    if (this.work) await writeJSON(this.env.files, `${this.env.folder}work.json`, this.work);
  }

  /** A photo's part by its `box`, from the full-size original. */
  private async partOf(args: Args): Promise<{ p: BuildingPhoto; box: number[]; part: Picture }> {
    const p = this.photoOf(args["photo"]), box = args["box"];
    if (!Array.isArray(box) || box.length !== 4 || box.some((v) => typeof v !== "number")) throw new Error("`box` is [left, top, right, bottom], fractions of the photo from 0 to 1.");
    const whole = await this.picture(p.id, "full");
    if (!whole) throw new Error(`Photo ${p.id} could not be read.`);
    return { p, box: box as number[], part: await cut(this.env.imaging, whole, box as number[]) };
  }

  private left(work: Work): string {
    return status(work);
  }

  private async build(work: Work, zoom: ModelZoom, trial?: { name: string; code: string }): Promise<Built> {
    this.wasm ??= await loadManifold();
    this.font ??= await loadFont();
    return assemble({ wasm: this.wasm, font: this.font, source: this.env.source, palette: this.palette, around: await this.surroundings(), ...toolsetFor(work) },
      partCodes(work, trial), zoom);
  }

  /** The finest model as it stands, built from the kept parts when this session has not built it yet. */
  private async current(work: Work): Promise<Built | null> {
    if (!this.built && Object.keys(work.parts).length) this.built = await this.build(work, 16).catch(() => null);
    return this.built && this.built.triangles > 0 ? this.built : null;
  }

  private async lighting(): Promise<WindowProfile> {
    return windowProfileOf(this.env.source.name, this.env.source.buildings);
  }

  private async drawing(built: Built, rooms = false, storeys = measuredStoreys(storeysOf(this.env.source.buildings), built.glb), night?: WindowProfile): Promise<Drawing> {
    const renderer = await this.env.renderer();
    const id = night === undefined ? undefined : pieceId(this.env.folder);
    return { imaging: this.env.imaging, renderer, mesh: meshFromGlb(built.glb, this.palette, id, rooms, storeys), night };
  }

  /** A wall laid flat with its grid drawn: a line every few metres along the wall and up it, each with its metres. */
  private async gridded(flat: Flat): Promise<Uint8Array> {
    const s = this.env.imaging.surface(flat.width, flat.height);
    const c = s.context;
    c.drawPicture(await this.env.imaging.fromPixels(flat.pixels, flat.width, flat.height), 0, 0, flat.width, flat.height);
    const k = flat.width / (flat.right - flat.left);
    const step = gridStep(Math.max(flat.right - flat.left, flat.top - flat.bottom));
    c.font = "bold 18px sans-serif";
    c.textBaseline = "middle";
    const line = (x0: number, y0: number, x1: number, y1: number, label: string, lx: number, ly: number) => {
      for (const [colour, width] of [["rgba(0, 0, 0, 0.55)", 3], ["rgba(255, 255, 255, 0.9)", 1]] as const) {
        c.strokeStyle = colour;
        c.lineWidth = width;
        c.beginPath();
        c.moveTo(x0, y0);
        c.lineTo(x1, y1);
        c.stroke();
      }
      c.fillStyle = "rgb(0, 0, 0)";
      c.fillRect(lx - 3, ly - 12, label.length * 11 + 8, 24);
      c.fillStyle = "rgb(255, 255, 255)";
      c.fillText(label, lx + 1, ly);
    };
    for (let m = Math.ceil(flat.left / step) * step; m <= flat.right; m += step) {
      const x = (m - flat.left) * k;
      line(x, 0, x, flat.height, `s ${m}`, Math.min(flat.width - 70, x + 4), flat.height - 16);
    }
    for (let m = Math.ceil(flat.bottom / step) * step; m <= flat.top; m += step) {
      const y = (flat.top - m) * k;
      line(0, y, flat.width, y, `z ${m}`, 4, Math.max(14, y - 14));
    }
    return this.env.imaging.encode(s, "image/jpeg", 0.88);
  }

  private async picture(id: number, size: "view" | "full"): Promise<Picture | null> {
    const key = `${id}/${size}`;
    const have = this.decoded.get(key);
    if (have) return have;
    const bytes = await this.env.photo(id, size);
    const decoded = bytes ? await this.env.imaging.decode(bytes) : null;
    // What the agent is shown of a photo is the building alone, the rest blacked out (`maskedPhoto`).
    const outline = decoded ? this.outlineIn(id) : null;
    const made = decoded && outline ? await maskedPhoto(this.env.imaging, decoded, outline) : decoded;
    if (made) {
      // A few whole photos are kept decoded, not all eighteen megapixels of each.
      if (this.decoded.size > 6) this.decoded.delete(this.decoded.keys().next().value!);
      this.decoded.set(key, made);
    }
    return made;
  }

  /** Where the building is framed in a photo (`frameIn`): drawn by hand, or as its phone has it; null when the photo goes whole. */
  private outlineIn(id: number): [number, number][] | null {
    const p = this.env.photos.find((q) => q.id === id);
    return p ? frameIn(this.env.source, p) : null;
  }

  /** The task's photos set anew, the pictures made with the old ones dropped. */
  setPhotos(photos: readonly BuildingPhoto[]): void {
    this.env.photos = photos;
    this.decoded.clear();
  }

  /** The building's outline as its walls are numbered: counter-clockwise. */
  private outline(): { x: number; y: number }[] {
    const building = this.env.source.buildings.find((b) => !b.part) ?? this.env.source.buildings[0];
    const ring = building ? this.env.source.ring(building.osm) : undefined;
    if (!ring) throw new Error("The building has no outline.");
    return ccw(ring);
  }

  private photoOf(given: unknown): BuildingPhoto {
    const p = this.env.photos.find((q) => q.id === Number(given));
    if (!p) throw new Error(`No photo ${JSON.stringify(given)}. The photos: ${this.ids.join(", ")}`);
    return p;
  }

  /** The model as it grows, the draft. */
  private async writeDraft(built: Built): Promise<void> {
    await this.env.files.write(`${this.env.folder}draft/model.glb`, built.glb, "model/gltf-binary");
  }

  /**
   * The accepted model written as the landmark's: zoom 16's its model, the
   * other zooms' in a folder of their own.
   */
  private async writeModel(models: ReadonlyMap<ModelZoom, Built>, work: Work): Promise<void> {
    const f = this.env.folder;
    const meshes = new Map<ModelZoom, Uint8Array>();
    for (const [zoom, built] of models) meshes.set(zoom, built.glb);
    const inputs = await pieceInputs(this.env.files, f, meshes);
    const pieces = await bakePieces(inputs, this.palette);
    for (const zoom of farther) {
      await this.env.files.write(`${f}${modelFile(zoom)}`, meshes.get(zoom)!, "model/gltf-binary");
    }
    // Its pieces, what a new map is built from.
    await storePieces(this.env.files, f, pieces);
    // What its toolset makes beside them, and nothing of another it was built with before.
    const toolset = toolsetOf(work.toolset);
    for (const other of toolsets) if (other !== toolset) for (const file of other.files) await this.env.files.remove(`${f}${file}`);
    if (!this.env.source.object) await toolset?.finished?.({ files: this.env.files, folder: f, palette: this.palette, models: meshes, settings: work.settings ?? {},
      centre: this.env.source.centre, outline: this.outline(), block: this.env.source.buildings[0]?.tags["block"] !== undefined, around: async (reach) => (await this.env.surroundings?.(reach)) ?? { buildings: [], streets: [] } });
    // The model last: it is what says the landmark has one, whole.
    await this.env.files.write(`${f}model.glb`, meshes.get(16)!, "model/gltf-binary");
  }

  /** The wall a place stands before: the planned one, or the one whose outward side the place is on, nearest. */
  private wallBefore(built: Built, lo: readonly number[], hi: readonly number[], planned: number | null | undefined): WallInfo {
    const named = planned === null || planned === undefined ? undefined : built.walls[planned];
    if (named) return named;
    const c = [(lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2];
    let best = built.walls[0]!, score = -Infinity;
    for (const w of built.walls) {
      const n = [Math.sin((w.bearing * Math.PI) / 180), Math.cos((w.bearing * Math.PI) / 180)];
      const s = c[0]! * n[0]! + c[1]! * n[1]!;
      if (s > score) {
        score = s;
        best = w;
      }
    }
    return best;
  }

  /** A place of the model from close by, beside the same place cut out of the photo that shows it best. */
  private async shown(built: Built, bounds: { lo: [number, number, number]; hi: [number, number, number] }, wall: WallInfo, preferred: readonly number[], closer = 1, rooms = false): Promise<{ words: string; image?: Content }> {
    const d = await this.drawing(built, rooms);
    const model = await closeUp(d, bounds, wall, closer);
    const found = bestPhoto(this.env.photos, bounds, wall, preferred);
    const photo = found ? await this.picture(found.photo.id, "full") : null;
    if (!found || !photo) {
      // The photos the agent placed before this wall have no place to cut by: they are named, to be looked at whole.
      const placed = this.env.photos.filter((p) => p.placed && p.walls.includes(wall.index)).map((p) => p.id);
      const where = placed.length > 0 ? `photo ${placed.join(", ")}, which you placed on this side, shows it: compare with view_photo and zoom_photo` : "no photo shows it well: use view_photo and zoom_photo to compare";
      return { words: `Below: the place from close by (${where}).`, image: jpeg(await beside(this.env.imaging, [model])) };
    }
    const part = await cut(this.env.imaging, photo, found.box, 900);
    return { words: `Below: the same place cut out of photo ${found.photo.id} (left) and the model from close by (right). The cut is wide, since the phone's place is a few metres off: find the place in it.`,
      image: jpeg(await beside(this.env.imaging, [part, model])) };
  }

  /** What of an object stands too far from its place, or too high; null for a building. */
  private tooFar(built: Built): string | null {
    const { object } = this.env.source;
    if (!object) return null;
    let far = 0, top = 0;
    for (const corners of built.tris.values()) for (const { x, y, z } of corners) {
      far = Math.max(far, Math.abs(x), Math.abs(y));
      top = Math.max(top, z);
    }
    // A little within it: the map's metres are not quite these.
    if (far > object.reach * 0.99) return `it reaches ${Math.ceil(far)} m from its place, and an object may ${object.reach}`;
    return top > tallestObject ? `it is ${Math.ceil(top)} m tall, and an object may be ${tallestObject}` : null;
  }

  private round: Surroundings | undefined;

  private async surroundings(): Promise<Surroundings> {
    return (this.round ??= await this.env.surroundings?.()) ?? { buildings: [], streets: [] };
  }

  private async facadeChecks(work: Work) {
    const { source, photos } = this.env;
    const building = source.buildings.find((b) => !b.part) ?? source.buildings[0]!;
    if (source.object?.described) {
      const pending = work.above ? [] : ["call view_above to see the place it is to stand in"];
      return { pending, report: pending.length ? `\nBefore acceptance:\n- ${pending.join("\n- ")}` : "", missing: [] };
    }
    if (source.isMonument && !source.object) return { pending: [], report: "", missing: [] };
    // An ordinary building of its place may be built from the map alone.
    if (toolsetOf(work.toolset)?.typical) return { pending: [], report: "", missing: [] };
    return facadeReview(work, photos, await this.env.evidence(building.osm, this.outline(), photos));
  }

  private async answer(name: string, args: Args): Promise<Content[]> {
    const work = await this.state();
    if (name !== "use_toolset" && !toolsetOf(work.toolset)) throw new Error(`Choose what it is modelled with first: use_toolset. Then go on with ${name}.\n${toolsetList}`);
    switch (name) {
      case "get_task": {
        const built = await this.build({ ...newWork() }, 13);
        const going = Object.keys(work.parts).length ? `\n\nWORK ALREADY DONE in an earlier session: ${Object.keys(work.parts).length} parts built (${Object.keys(work.parts).join(", ")}). Go on from there, unless the person asked for the building to be modelled anew: then start_over.`
          + (partCodes(work).some((p) => p.name !== "shared" && p.zoom === 13) ? "" : " No part of it begins at zoom 13, which finish needs: give the body, the large volumes and the roof `zoom` 13.") : "";
        const building = this.env.source.buildings.find((b) => !b.part) ?? this.env.source.buildings[0]!;
        const windows = await this.lighting();
        const glazing = { ...storeysOf(this.env.source.buildings), windows };
        return [text(brief({ glazing, toolset: toolsetOf(work.toolset)!, name: this.env.source.name, osm: building.osm, tags: building.tags, height: built.height, walls: built.walls, photos: this.env.photos, palette: this.palette, detail: this.env.detail, size: buildingSize(this.env.source), known: work.known === true, ...(this.env.source.object ? { object: this.env.source.object } : {}) })
          + `\nMap origin [longitude, latitude]: [${this.env.source.centre}].` + going + (await this.facadeChecks(work)).report + this.left(work))];
      }
      case "view_photo": {
        const p = this.photoOf(args["photo"]);
        const whole = await this.picture(p.id, "view");
        if (!whole) throw new Error(`Photo ${p.id} could not be read.`);
        const walls = (await this.build({ ...newWork() }, 13)).walls;
        const framed = this.outlineIn(p.id) !== null;
        const sides = p.walls.map((i) => `wall ${i}, the ${walls[i]?.side ?? "?"} side`).join(" and ") || "the surroundings";
        const sure = p.placed ? " You placed it there (place_photo): its place on the plan is a likely one, not the phone's."
          : p.doubt ? ` THE SIDE IS NOT SURE: ${p.doubt}. Check it against the plan and the other photos before you model from it.` : "";
        const plan = await photoPlan(this.env.imaging, p, this.outline(), await this.surroundings());
        const shown = jpeg(await fitted(this.env.imaging, whole, 1280));
        recordLook(work, p);
        await this.save();
        return [text(`Photo ${p.id}: ${sides}, from x ${p.eye[0]}, y ${p.eye[1]}.${sure}`
          + (framed ? " Everything but the building is blacked out, and the red line is where it stands as the phone's place and compass have it, a few metres and degrees off."
            : p.placed || p.frame === "none" ? " It is given whole, nothing blacked out: find the building in it yourself."
            : " The phone's place and compass do not put the building in this photo, so nothing is blacked out: find it yourself.")
          + " The second picture is the plan, north up: the building in orange with its walls numbered, the camera in red with what its lens saw. If what the photo shows round the building does not fit the plan, the side is wrong: say which it is with place_photo."),
          shown, jpeg(plan)];
      }
      case "view_above": {
        const across = typeof args["across"] === "number" && Number.isFinite(args["across"]) ? args["across"] : undefined;
        const { files, folder, imaging, source } = this.env, ortho = await keptOrtho(files, folder, imaging);
        const above = await viewFromAbove(imaging, ortho, await this.surroundings(), source.centre, this.outline(), across);
        if (above.plain || !work.above) work.above = above.plain ? "seen" : "unavailable";
        await this.save();
        if (!above.plain) {
          return [text(`No picture from above was given: this is the plan alone, north up, ${Math.round(above.across)} m across, the outline in red with its walls numbered as everywhere here. `
            + "If you can find an orthophoto of the place, save it and add_ortho it, then look again: it shows the roof, courtyards and setbacks. Otherwise model the roof from the photos and say what remains uncertain."), jpeg(above.marked)];
        }
        return [text(`The building from straight above, north up, ${Math.round(above.across)} m across, a pixel of the picture ${Math.round(above.metresPerPixel! * 100) / 100} m on the ground. `
          + "The second picture has the building's outline from the map in red, its walls numbered as everywhere here. If the outline lies on another building, `bounds` were wrong: add_ortho it again. "
          + "It is not the photos' day: trust the photos where the two differ (a new storey, a sign, another colour). "
          + "Such a picture seldom looks quite straight down: a tall building leans in it, its roof drawn some metres off its foot, so the outline lies on the walls' feet and the roof may lie beside it. "
          + "Take from it what no street photo shows: the roof's form and colour, what stands on it, courtyards and setbacks, where the volumes begin and end."), jpeg(above.plain), jpeg(above.marked)];
      }
      case "add_ortho": {
        if (typeof args["file"] !== "string" || !args["file"].trim()) throw new Error("add_ortho: give `file`, the picture's path, and its `bounds`.");
        const { files, folder, imaging, source } = this.env;
        await keepOrtho(files, folder, imaging, await this.env.open(args["file"]), { bounds: args["bounds"], credit: args["credit"] }, source.centre);
        delete work.above;
        await this.save();
        return [text(`The picture from above is kept. Look at it with view_above.${this.left(work)}`)];
      }
      case "flat_photo": {
        const p = this.photoOf(args["photo"]);
        const outline = this.outline();
        const index = args["wall"] === undefined || args["wall"] === null ? facedWall(outline, p.eye, p.forward) ?? p.walls[0] : Number(args["wall"]);
        if (index === undefined) throw new Error(`Photo ${p.id} faces no wall of the building as it is placed: name the wall with \`wall\`.`);
        if (!Number.isInteger(index) || index < 0 || index >= outline.length) throw new Error(`\`wall\` is a wall's number, 0 to ${outline.length - 1}.`);
        const bytes = await this.env.photo(p.id, "view");
        const picture = bytes ? await this.env.imaging.decode(bytes) : null;
        if (!picture) throw new Error(`Photo ${p.id} could not be read.`);
        const taken = this.env.imaging.surface(picture.width, picture.height);
        taken.context.drawPicture(picture, 0, 0, picture.width, picture.height);
        const flat = flatWall(taken.context.pixels(0, 0, picture.width, picture.height), flatCamera(p, picture.width, picture.height), outline[index]!, outline[(index + 1) % outline.length]!);
        if (!flat) throw new Error(`Photo ${p.id} does not show wall ${index} as it is placed: the camera stands behind the wall's plane or looks away from it. Try another wall, or view_photo.`);
        const wall = (await this.build({ ...newWork() }, 13)).walls[index];
        const compass = p.placed ? "You placed this photo, so its camera is a likely one, not the phone's: the wall may come out sheared, its level lines sloping. Trust the photo itself over this picture then."
          : p.turn !== undefined ? "Its compass was set right by the photo's own lines, so the wall's level lines are level and its proportions true."
          : "Its compass is the phone's, some degrees off: when the wall's level lines come out sloping, the picture is sheared by that much, and the photo itself is to be trusted over it.";
        return [text(`Photo ${p.id} laid flat on wall ${index}${wall ? `, the ${wall.side} side, ${wall.length} m long` : ""}. ${compass} `
          + `The grid is the wall's metres as the phone's place has them, the camera ${Math.round(flat.distance * 10) / 10} m before the wall. The place is a few metres off, which moves the picture along the wall and makes all of it larger or smaller than the grid says`
          + (flat.distance < 15 ? ": from this near, by as much as half or double. THE GRID'S SCALE IS A GUESS HERE. " : ". ")
          + "Set the scale by what you know (the wall's length when both its ends show, a storey's height, a door's) before you measure, then read the windows' places and sizes off it. "
          + "Only the wall's own plane is true: what stands before or behind it (bays, balconies, trees, the next wall round a corner) is out of place and drawn out."),
          jpeg(await this.gridded(flat))];
      }
      case "place_photo": {
        const p = this.photoOf(args["photo"]);
        const outline = this.outline();
        const given = Array.isArray(args["walls"]) ? args["walls"] : [];
        const named = [...new Set(given)].filter((w): w is number => Number.isInteger(w) && w >= 0 && w < outline.length);
        if (named.length === 0 || named.length > 2 || named.length !== given.length) throw new Error(`\`walls\` is one wall or two that meet at a corner, by their numbers, 0 to ${outline.length - 1}.`);
        const placed = placeBefore(p, outline, named);
        // Kept with the task's photos, the file's other photos and its detail as they are.
        const path = `${this.env.folder}photos.json`;
        const file = await readJSON<{ photos: BuildingPhoto[] }>(this.env.files, path);
        if (file && Array.isArray(file.photos)) await writeJSON(this.env.files, path, { ...file, photos: file.photos.map((q) => (q.id === p.id ? placed : q)) });
        this.setPhotos(this.env.photos.map((q) => (q.id === p.id ? placed : q)));
        const walls = (await this.build({ ...newWork() }, 13)).walls;
        return [text(`Photo ${p.id} now shows ${named.map((i) => `wall ${i}, the ${walls[i]?.side ?? "?"} side`).join(" and ")}. It is given whole from now on, and render_view draws the model from a likely place before that side, not an exact one.`)];
      }
      case "zoom_photo": {
        const { p, box, part } = await this.partOf(args);
        return [text(`Photo ${p.id}, the part from ${box.slice(0, 2).join(", ")} to ${box.slice(2).join(", ")} (fractions of the whole photo).`), jpeg(await beside(this.env.imaging, [part], Math.min(1100, part.height)))];
      }
      case "photo_colour": {
        const { p, part } = await this.partOf(args), glass = args["glass"] === true;
        const surface = this.env.imaging.surface(part.width, part.height);
        surface.context.drawPicture(part, 0, 0, part.width, part.height);
        const hex = medianColour(surface.context.pixels(0, 0, part.width, part.height)), near = nearest(this.palette, hex, glass).slice(0, 3);
        const said = near[0]!.far < sameWithin ? `${near[0]!.name} is that colour: use it.`
          : near[0]!.far < 2 * sameWithin ? `${near[0]!.name} is close. Use it, unless the difference is what the building is known by: then add_colour.`
            : "The palette has none near. If the other photos show it too, in plain daylight, make it with add_colour: do not settle for another colour.";
        return [text(`Photo ${p.id} there is ${hex}, as the light of that day had it. The palette's nearest ${glass ? "glass" : "colours"}: ${near.map((c) => `${c.name} ${c.hex} (${c.far.toFixed(0)} away)`).join(", ")}. ${said}`),
          jpeg(await beside(this.env.imaging, [part], Math.min(500, Math.max(120, part.height))))];
      }
      case "add_colour": {
        // A thing made up has no photo: its colours are the person's words'.
        const p = this.env.source.object?.described ? null : this.photoOf(args["photo"]), own = work.colours ?? [];
        const made = ownColour(this.env.palette, own, { name: args["name"], colour: args["colour"], glass: args["glass"] === true });
        const before = own.find((c) => c[0] === made[0]);
        work.colours = [...own.filter((c) => c !== before), made];
        // Parts painted in it look otherwise now: they are compared again.
        if (before && before[1] !== made[1]) {
          tick(work);
          this.built = null;
        }
        await this.save();
        const asked = String(args["colour"]).toUpperCase();
        return [text(`${made[0]} ${made[1]} is ${before ? "changed" : "made"}${p ? `, from photo ${p.id}` : ""}${asked === made[1] ? "" : ` (${asked} softened to stand with the map's other colours)`}. Use it by that name in any part${p ? ", then compare it with the photo in render_view" : ""}.${this.left(work)}`)];
      }
      case "plan": {
        work.plan = readPlan(args["parts"]);
        tick(work);
        this.built = null;
        await this.save();
        return [text(`The plan: ${work.plan.length} parts.${this.left(work)}`)];
      }
      case "set_part": {
        const part = typeof args["name"] === "string" ? args["name"].trim() : "";
        const code = typeof args["code"] === "string" ? args["code"] : "";
        if (!part) throw new Error("set_part: give the part's `name` and its `code`.");
        const planned = work.plan.find((p) => p.name === part);
        // The zoom given with the part, kept for a part no plan names.
        const asked = modelZooms.find((z) => z === args["zoom"]), before = work.parts[part];
        const given = asked ? { zoom: asked } : before?.zoom ? { zoom: before.zoom } : {};
        let built: Built;
        try {
          built = await this.build(work, 16, { name: part, code });
        } catch (e) {
          const other = e instanceof PartError && e.part !== part ? ` (the part "${part}" itself may be fine: "${e.part}" runs with it; correct that one)` : "";
          return [text(`Not taken: ${e instanceof Error ? e.message : String(e)}${other}\nThe model stays as it was.${this.left(work)}`)];
        }
        const over = overweight(built.triangles, 16, work.known);
        const was = over && before ? await this.build(work, 16).catch(() => null) : null;
        if (!partFits(built.triangles, was?.triangles ?? 0, work.known)) {
          return [text(`Not taken: with this part the model has ${over}. Fewer, larger solids; a surface's pattern is left out, never made of solids; fewer, larger windows.${this.left(work)}`)];
        }
        if (asked && planned) planned.zoom = asked;
        const bounds = built.bounds[part];
        const wall = bounds ? this.wallBefore(built, bounds.lo, bounds.hi, planned?.wall) : undefined;
        work.parts[part] = { code, changed: tick(work), ...given, ...(bounds ? { bounds } : {}), ...(wall ? { wall: wall.index } : {}) };
        this.built = built;
        await this.env.files.write(`${this.env.folder}parts/${fileName(part)}.js`, code, "text/javascript");
        if (built.triangles > 0) await this.writeDraft(built);
        await this.save();
        const panes = built.raisedPanes.length ? " Raised glass boxes on walls " + built.raisedPanes.join(", ") + ". Windows are openings cut into a wall or panels lying in it." : "";
        const out = this.tooFar(built);
        const heavy = (out ? ` ${out}.` : "") + (over ? ` STILL TOO HEAVY, though lighter than before: ${over}. finish accepts it only within them.` : "");
        const head = `Part "${part}" taken. The model: ${built.summary}.${heavy}${panes}` + (built.printed.length ? `\nPrinted:\n${built.printed.join("\n").slice(-1200)}` : "");
        if (!bounds || !wall) return [text(head + (part === "shared" ? "\n(the shared part makes no solids: nothing to show)" : "\nThis part made no solids at zoom 16.") + this.left(work))];
        const shown = await this.shown(built, bounds, wall, planned?.photos ?? []);
        return [text(`${head}\n${shown.words}${this.left(work)}`), ...(shown.image ? [shown.image] : [])];
      }
      case "start_over": {
        // The person's to ask for, never the tools' to decide: the work let go, the finished model left
        // as it is until finish replaces it.
        const was = Object.keys(work.parts).length;
        for (const name of Object.keys(work.parts)) await this.env.files.remove(`${this.env.folder}parts/${fileName(name)}.js`);
        this.work = { ...newWork(), ...(work.known ? { known: true } : {}), ...(work.toolset ? { toolset: work.toolset, settings: work.settings ?? {} } : {}), above: work.above, views: Object.fromEntries(Object.entries(work.views ?? {}).map(([id, v]) => [id, { frame: v.frame }])) };
        this.built = null;
        await this.save();
        return [text(`Begun again from nothing: ${was} part${was === 1 ? "" : "s"} let go. The finished model of before stays until finish accepts the new one.${this.left(this.work)}`)];
      }
      case "remove_part": {
        const part = String(args["name"] ?? "");
        if (!work.parts[part] && !work.plan.some((p) => p.name === part)) return [text(`No part "${part}".${this.left(work)}`)];
        delete work.parts[part];
        work.plan = work.plan.filter((p) => p.name !== part);
        tick(work);
        this.built = await this.build(work, 16).catch(() => null);
        if (this.built && this.built.triangles > 0) await this.writeDraft(this.built);
        await this.env.files.remove(`${this.env.folder}parts/${fileName(part)}.js`);
        await this.save();
        return [text(`Part "${part}" removed.${this.left(work)}`)];
      }
      case "known_building": {
        // The person's to say, as everything of what to model is. It changes no solid, so nothing looked at has to be looked at again.
        if (this.env.source.object) return [text(`An object that is no building has the triangles every building has, however well it is known.${this.left(work)}`)];
        if (args["known"] === false) delete work.known;
        else work.known = true;
        await this.save();
        return [text(`${work.known ? "A widely known building" : "A building as every other"}: its zoom 16 model may have ${budgetOf(16, work.known)} triangles and its zoom 13 model ${budgetOf(13, work.known)}.${this.left(work)}`)];
      }
      case "use_toolset": {
        const toolset = toolsetOf(args["toolset"]), isObject = !!this.env.source.object;
        if (!toolset) throw new Error(`use_toolset: \`toolset\` is one of these.\n${toolsetList}`);
        if (toolset.models === (isObject ? "buildings" : "objects")) throw new Error(`The toolset "${toolset.name}" is for ${toolset.models}, and this is ${isObject ? "an object" : "a building"}. Choose another.\n${toolsetList}`);
        if (toolset.name === work.toolset) return [text(`It is modelled with the toolset "${toolset.name}" already.`)];
        // The triangles of a widely known building that the toolset before brought go with it.
        if (toolsetOf(work.toolset)?.known) delete work.known;
        work.toolset = toolset.name;
        if (toolset.known && !isObject) work.known = true;
        delete work.settings;
        // The parts there are may use words that are gone now, and are to be looked at again.
        tick(work);
        this.built = null;
        await this.save();
        const broken = Object.keys(work.parts).length ? await this.build(work, 16).then(() => "", (e: unknown) => ` The parts there are do not build with it: ${e instanceof Error ? e.message : String(e)}.`) : "";
        return [text(`It is modelled with the toolset "${toolset.name}".${broken} ${this.env.photos.length || toolset.typical || this.env.source.object?.described ? "Now get_task: its brief is the toolset's." : "Now its photos, then get_task."}`)];
      }
      case "inspect": {
        const built = await this.current(work);
        if (!built) return [text(`Nothing built yet: set_part first.${this.left(work)}`)];
        const closer = typeof args["closer"] === "number" && args["closer"] > 1 ? args["closer"] : 1;
        const asked = Array.isArray(args["photos"]) ? args["photos"].filter((x): x is number => typeof x === "number") : null;
        if (typeof args["part"] === "string") {
          const p = work.parts[args["part"]];
          const bounds = built.bounds[args["part"]] ?? p?.bounds;
          if (!p || !bounds) return [text(`No built part "${args["part"]}". The parts: ${Object.keys(work.parts).join(", ")}${this.left(work)}`)];
          const planned = work.plan.find((q) => q.name === args["part"]);
          const shown = await this.shown(built, bounds, this.wallBefore(built, bounds.lo, bounds.hi, p.wall ?? planned?.wall), asked ?? planned?.photos ?? [], closer, args["rooms"] === true);
          return [text(shown.words + this.left(work)), ...(shown.image ? [shown.image] : [])];
        }
        const wall = typeof args["wall"] === "number" ? built.walls[args["wall"]] : undefined;
        if (!wall || typeof args["s"] !== "number") throw new Error("inspect: give `part` (a part's name), or a place: `wall`, `s`, and optionally `z`, `width`, `height` in metres.");
        const w = typeof args["width"] === "number" ? args["width"] : 6, h = typeof args["height"] === "number" ? args["height"] : 5, z = typeof args["z"] === "number" ? args["z"] : 0;
        // The place before the wall: the wall's line is not in the walls' list, so it is taken from the built part nearest, the body's.
        const along = [Math.cos((wall.bearing * Math.PI) / 180), -Math.sin((wall.bearing * Math.PI) / 180)];
        const corner = this.cornerOf(built, wall);
        const a = [corner[0] + along[0]! * (args["s"] - w / 2), corner[1] + along[1]! * (args["s"] - w / 2)], c = [corner[0] + along[0]! * (args["s"] + w / 2), corner[1] + along[1]! * (args["s"] + w / 2)];
        const bounds = { lo: [Math.min(a[0]!, c[0]!), Math.min(a[1]!, c[1]!), z] as [number, number, number], hi: [Math.max(a[0]!, c[0]!), Math.max(a[1]!, c[1]!), z + h] as [number, number, number] };
        const shown = await this.shown(built, bounds, wall, asked ?? [], closer, args["rooms"] === true);
        return [text(shown.words + this.left(work)), ...(shown.image ? [shown.image] : [])];
      }
      case "render_view": {
        const p = this.photoOf(args["photo"]);
        const built = await this.current(work);
        if (!built) return [text(`Nothing built yet: set_part first.${this.left(work)}`)];
        const d = await this.drawing(built);
        const photo = await this.picture(p.id, "view");
        if (!photo) throw new Error(`Photo ${p.id} could not be read.`);
        const view = await fromPhoto(d, p);
        if (!view) {
          return [text(`Comparison not counted. The model is out of frame or too small in photo ${p.id}'s camera. Check the plan in view_photo, correct the camera with place_photo using the actual walls, then repeat view_photo and render_view. Or use another photo of this side.`)];
        }
        const both = await beside(this.env.imaging, [photo, view], 760);
        const seen = work.views?.[p.id]?.frame === JSON.stringify(p);
        if (seen) {
          recordLook(work, p, true);
          await this.save();
        }
        return [text(`Photo ${p.id} (left) and the model (right). ${p.placed ? "The viewpoint is approximate, using the walls you chose." : "The reported position and heading can be off."} Compare the features of the wall allowing for a shift in framing. Check the entrance axes, grouped windows, roofline, corner profiles and the details unique to this side.${seen ? "" : " Study view_photo first, then repeat render_view for this side."}${this.left(work)}`), jpeg(both)];
      }
      case "view_zoom": {
        const zoom = farther.find((z) => z === Number(args["zoom"]));
        if (!zoom) return [text(`view_zoom: \`zoom\` is 13, 14 or 15.${this.left(work)}`)];
        let built: Built;
        try {
          built = await this.build(work, zoom);
        } catch (e) {
          return [text(`Zoom ${zoom} does not build: ${e instanceof Error ? e.message : String(e)}. A part that runs at this zoom uses something only made at a closer one.${this.left(work)}`)];
        }
        if (!built.triangles) return [text(`Zoom ${zoom} is empty: no part of it makes a solid there.${this.left(work)}`)];
        const over = overweight(built.triangles, zoom, work.known);
        const bare = zoom >= 14 && !this.env.source.isMonument ? bareWalls(built, (zoom === 14 && await this.current(work)) || undefined) : [];
        const words = (zoom === 13 && this.env.source.object ? "THIS ONE IS SHOWN NOWHERE: it casts the object's shadow. Only its outline and height matter. " : "") + `Zoom ${zoom}: ${built.summary}. It may have ${budgetOf(zoom, work.known)} triangles at most, and fewer is as good${over ? ": OVER IT, leave more out" : ""}. Does it read as the same building, with nothing floating where its support was left out? Are its colours those of zoom 16?`
          + (zoom <= 14 && !this.env.source.object ? " " + farBands : "")
          + (bare.length ? ` BARE WALLS: ${bare.slice(0, 8).join("; ")}. ${noBareWalls}` : "");
        const night = args["night"] === true ? await this.lighting() : undefined;
        const finest = await this.current(work);
        const pictures = [];
        for (const turn of [25, 205]) {
          const picture = await this.zoomsBeside([finest, built], turn, night);
          pictures.push(jpeg(picture));
        }
        const lighting = night === undefined ? "" : ` Night preview with "${night}" lighting.`;
        return [text(`${words}${lighting} Each picture: zoom 16 on the left, zoom ${zoom} on the right, from one side of the building and then from the other.${this.left(work)}`), ...pictures];
      }
      case "finish": {
        const left = remaining(work);
        if (left.length) return [text(`Not done yet.\nSTILL TO DO:\n- ${left.join("\n- ")}`)];
        const checks = await this.facadeChecks(work);
        if (checks.pending.length) return [text("Not accepted: check the building against its sources first." + checks.report)];
        // A model for each zoom, built now from the parts as they stand, and written as the landmark's. One
        // that does not build, is empty or is over its triangles is not accepted: the far ones are what a
        // whole city's tiles are made of.
        const models = new Map<ModelZoom, Built>(), wrong: string[] = [];
        for (const zoom of [16, ...farther] as const) {
          try {
            const built = await this.build(work, zoom);
            models.set(zoom, built);
            if (built.triangles === 0) wrong.push(zoom === 16 ? "the model has no solids" : `zoom ${zoom} is empty: no part begins at it or farther`);
            else if (overweight(built.triangles, zoom, work.known)) wrong.push(`it has ${overweight(built.triangles, zoom, work.known)}`);
            const out = this.tooFar(built);
            if (out) wrong.push(`zoom ${zoom}: ${out}`);
          } catch (e) {
            wrong.push(`zoom ${zoom} does not build: ${e instanceof Error ? e.message : String(e)}${zoom === 16 ? "" : ". A part that runs at this zoom uses something only made at a closer one"}`);
          }
        }
        if (wrong.length) {
          return [text(`Not accepted: the map shows each zoom its own model, and every one is needed.\n- ${wrong.join("\n- ")}\n`
            + "Where one is empty, give the body, the large volumes and the roof `zoom` 13 (set_part with `zoom`, or the plan). Where one is too heavy, leave more out of it: a part's `zoom`, "
            + "b.from(16, ...) around what is only seen from close by, a glass solid's `frame` (heavy on a round one), fewer sides to round solids. view_zoom shows one and counts it. Then call finish again.")];
        }
        const finest = models.get(16)!;
        if (!this.env.source.isMonument && !toolsetOf(work.toolset)?.typical) {
          const issues = missingGlazing(models);
          if (finest.raisedPanes.length) issues.push(`repeated protruding glass plates on walls ${finest.raisedPanes.join(", ")}. Windows are openings cut into a wall or panels lying in it. For actual glazed balconies, group the panes with b.room({light:"balcony"}, ...).`);
          for (const zoom of [16, 15, 14] as const) {
            const bare = bareWalls(models.get(zoom)!, zoom === 14 ? finest : undefined);
            if (bare.length) issues.push(`zoom ${zoom} has bare walls: ${bare.slice(0, 8).join("; ")}${bare.length > 8 ? `; and ${bare.length - 8} more` : ""}. ${noBareWalls}`);
          }
          if (issues.length) return [text("Not accepted: check the facades.\n- " + issues.join("\n- "))];
        }
        // The whole model seen from every side before it is accepted: the first finish after a change shows
        // it, the next accepts it.
        if (work.reviewed !== work.clock) {
          const review = await this.review(finest);
          const beside = await this.zoomsBeside([16, 15, 14, 13].map((z) => models.get(z as ModelZoom)!), 45);
          review.push(beside);
          work.reviewed = work.clock;
          await this.save();
          return [text("Not accepted yet: look at the whole model from its four corners first, every side, the ones no photo shows too. "
            + (this.env.source.object ? "" : "Is any wall missing or open, the floor or the far side seen through it? ")
            + "Does anything float or end in the air? "
            + `Does each side read as ${this.env.source.object?.described ? "the person described it" : "the photos show it"}? Fix what is wrong with set_part. Show the preview in chat. `
            + "When all of it is right, call finish again with nothing changed since this look.\n"
            + "The last picture is the four zooms' models beside each other, 16, 15, 14, 13: the map changes one for another as the person comes nearer. "
            + "Are their colours the same, the building only gaining detail? If one is another colour, correct what that zoom leaves out or fills with one colour. "
            + (this.env.source.object ? "The coarsest, 13, is shown nowhere: it casts the object's shadow, so only its outline and height matter, not its colours." : farBands)), ...review.map(jpeg)];
        }
        this.built = finest;
        await this.writeModel(models, work);
        work.levels = Object.fromEntries([...models].map(([zoom, built]) => [String(zoom), built.triangles]));
        work.accepted = true;
        await this.save();
        return [text(`Accepted: ${Object.keys(work.parts).length} parts, ${finest.triangles} triangles, a model for each zoom (${modelZooms.map((z) => `${z}: ${models.get(z)!.triangles}`).join(", ")}).${checks.missing.length ? ` Report sides without a verified photo: ${checks.missing.join(", ")}.` : ""}`)];
      }
      default: {
        const owner = toolsets.find((t) => t.commands.some((c) => c.definition.name === name));
        if (!owner) throw new Error(`no tool ${name}`);
        if (owner.name !== work.toolset) throw new Error(`${name} is of the toolset "${owner.name}", and this building is not built with it. use_toolset takes it: ${owner.use}.`);
        if (this.env.source.object) throw new Error(`${name} is for buildings of the map, and this is an object.`);
        const words = owner.commands.find((c) => c.definition.name === name)!.run(args, work.settings ??= {});
        work.accepted = false;
        await this.save();
        return [text(words + this.left(work))];
      }
    }
  }

  /** The zooms' models given, the closest first, from one place beside each other, those that are empty left out. */
  private async zoomsBeside(models: readonly (Built | null)[], turn: number, night?: WindowProfile): Promise<Uint8Array> {
    const there = models.filter((b): b is Built => b !== null && b.triangles > 0);
    const storeys = measuredStoreys(storeysOf(this.env.source.buildings), there[0]?.glb);
    if (!there[0]) throw new Error("No zoom of the model has a solid to show.");
    const first = await this.drawing(there[0], false, storeys, night);
    const bearing = there[0].walls.reduce((a, w) => (w.length > a.length ? w : a)).bearing + turn;
    // The finest one's box for all, so they are of one size. The mesh is in the view's axes (east, up, south): back to east, north, up.
    const [lo, hi] = [first.mesh.lo, first.mesh.hi];
    const l = [lo[0], -hi[2], lo[1]], h = [hi[0], -lo[2], hi[1]];
    const views = [await overview(first, l, h, bearing)];
    for (const built of there.slice(1)) {
      const d = await this.drawing(built, false, storeys, night);
      views.push(await overview(d, l, h, bearing));
    }
    return await beside(this.env.imaging, views, 560);
  }

  /** The finest model from its four corners, two pictures of two views each. */
  private async review(built: Built): Promise<Uint8Array[]> {
    const d = await this.drawing(built);
    const longest = built.walls.reduce((a, w) => (w.length > a.length ? w : a));
    const [lo, hi] = [d.mesh.lo, d.mesh.hi];
    const east = (v: readonly number[]) => [v[0]!, -v[2]!, v[1]!];
    const l = east([lo[0], lo[1], hi[2]]), h = east([hi[0], hi[1], lo[2]]);
    const views = await Promise.all([45, 135, 225, 315].map((turn) => overview(d, l, h, longest.bearing + turn)));
    return [await beside(this.env.imaging, views.slice(0, 2), 560), await beside(this.env.imaging, views.slice(2), 560)];
  }

  /** A wall's left end as one faces it, in the world: found from the building's outline through the kit's own walls. */
  private cornerOf(built: Built, wall: WallInfo): [number, number] {
    const building = this.env.source.buildings.find((b) => !b.part) ?? this.env.source.buildings[0]!;
    const ring = this.env.source.ring(building.osm)!;
    // The kit's walls follow the outline counter-clockwise. An outline given clockwise is walked from its other end.
    const area = ring.reduce((s, p, i) => s + p.x * ring[(i + 1) % ring.length]!.y - ring[(i + 1) % ring.length]!.x * p.y, 0);
    const order = area >= 0 ? ring : [...ring].reverse();
    const p = order[wall.index % order.length]!;
    void built;
    return [p.x, p.y];
  }
}
