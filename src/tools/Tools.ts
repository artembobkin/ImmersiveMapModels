// The tools of one building's work: the search for its photos
// (`References.ts`), and its modelling from them (`modelling/Tools.ts`). A
// call's answer is words and pictures. A refusal is a result with `isError`,
// which the agent reads.

import { keptPalette } from "../palette/SitePalette.ts";
import { LandmarkSource } from "../generator/LandmarkSource.ts";
import type { LandmarkEntry } from "../landmarks/LandmarkFolders.ts";
import type { Detail } from "../modelling/Brief.ts";
import { definitions as modellingTools, ModellingTools } from "../modelling/Tools.ts";
import type { BuildingPhoto } from "../modelling/Views.ts";
import { fetchTile } from "../modelling/FromAbove.ts";
import { surroundingsOf } from "../modelling/PhotoPlan.ts";
import { readJSON } from "../project/Files.ts";
import { errorText, text, type ToolDefinition, type ToolResult } from "./Content.ts";
import type { Environment } from "./Environment.ts";
import { referenceToolNames, referenceTools, ReferenceTools } from "./References.ts";

/** A building's photos as its model is made from them (`photos.json`). */
export interface PhotosFile {
  photos: BuildingPhoto[];
  detail?: Detail;
}

export const definitions: readonly ToolDefinition[] = [...referenceTools, ...modellingTools];

const modelling = new Set(modellingTools.map((t) => t.name));

/** Whether a call's answer is that the model is finished. */
export const accepted = (result: ToolResult): boolean => !result.isError && result.content.some((c) => c.type === "text" && c.text.startsWith("Accepted"));

export class AgentTools {
  private readonly references: ReferenceTools;

  constructor(private readonly env: Environment, private readonly entry: LandmarkEntry) {
    this.references = new ReferenceTools(env);
  }

  async call(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    try {
      if (modelling.has(name)) return await (await this.session()).call(name, args);
      if (referenceToolNames.has(name)) return { content: await this.references.call(name, args), isError: false };
      throw new Error(`no command ${name}`);
    } catch (e) {
      return { content: [text(errorText(e))], isError: true };
    }
  }

  private async session(): Promise<ModellingTools> {
    const { env, entry } = this, { files, imaging } = env;
    const source = new LandmarkSource(await readJSON<unknown>(files, `${entry.folder}landmark.json`));
    const kept = await readJSON<PhotosFile>(files, `${entry.folder}photos.json`);
    if (!kept?.photos.length && !source.object?.described) throw new Error("The building has no photos to model it from yet: search_references, import_references the good ones, review_reference_frames, finish_references, then use_photos.");
    return new ModellingTools({
      files, folder: entry.folder, source, palette: await keptPalette(files, env.paletteAt, source.centre[1], source.centre[0]), imaging,
      photos: kept?.photos ?? [], photo: (id, size) => env.photos.picture(id, size), renderer: () => env.renderer(),
      evidence: (osm, ring, photos) => this.references.evidence(osm, source.centre, ring, photos),
      aboveTile: fetchTile, detail: kept?.detail ?? "close", changed: () => {},
      surroundings: () => env.tileCut(entry.tile).then((cut) => surroundingsOf(cut, source.centre, source.buildings.map((b) => b.osm))),
    });
  }
}
