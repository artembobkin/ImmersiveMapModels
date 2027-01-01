// The tools of one building's work: its photos (`References.ts`) and its modelling from them (`modelling/Tools.ts`). A
// call's answer is words and pictures. A refusal is a result with `isError`,
// which the agent reads.

import { projectPalette } from "../palette/ProjectPalette.ts";
import { LandmarkSource } from "../generator/LandmarkSource.ts";
import type { LandmarkEntry } from "../landmarks/LandmarkFolders.ts";
import type { Detail } from "../modelling/Brief.ts";
import { definitions as modellingTools, ModellingTools } from "../modelling/Tools.ts";
import type { BuildingPhoto } from "../modelling/Views.ts";
import { surroundingsOf } from "../modelling/PhotoPlan.ts";
import { readJSON } from "../project/Files.ts";
import { toolsetOf } from "../toolsets/Toolsets.ts";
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

export class AgentTools {
  private readonly references: ReferenceTools;

  constructor(private readonly env: Environment, private readonly entry: LandmarkEntry) {
    this.references = new ReferenceTools(env);
  }

  async call(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    try {
      if (modelling.has(name)) return await (await this.session(name)).call(name, args);
      if (referenceToolNames.has(name)) return { content: await this.references.call(name, args), isError: false };
      throw new Error(`no command ${name}`);
    } catch (e) {
      return { content: [text(errorText(e))], isError: true };
    }
  }

  private async session(name: string): Promise<ModellingTools> {
    const { env, entry } = this, { files, imaging } = env;
    const source = new LandmarkSource(await readJSON<unknown>(files, `${entry.folder}landmark.json`));
    const kept = await readJSON<PhotosFile>(files, `${entry.folder}photos.json`);
    // What it is modelled with is chosen first, before there is a photo.
    const typical = toolsetOf((await readJSON<{ toolset?: string }>(files, `${entry.folder}work.json`))?.toolset)?.typical;
    if (name !== "use_toolset" && !typical && !kept?.photos.length && !source.object?.described) throw new Error("The building has no photos to model it from yet: find some and import_photos them, review_reference_frames, finish_references, then use_photos.");
    return new ModellingTools({
      files, folder: entry.folder, source, palette: await projectPalette(files), imaging,
      photos: kept?.photos ?? [], photo: (id, size) => env.photos.picture(id, size), renderer: () => env.renderer(),
      evidence: (osm, ring, photos) => this.references.evidence(osm, source.centre, ring, photos),
      open: (path) => env.open(path), detail: kept?.detail ?? "close",
      surroundings: (reach) => env.map().then((map) => surroundingsOf(map, source.centre, source.buildings.map((b) => b.osm), reach)),
    });
  }
}
