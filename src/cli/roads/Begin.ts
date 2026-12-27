import { readdir } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import type { SiteAccess } from "../Host.ts";
import { DiskFiles } from "../Disk.ts";
import { named } from "./Author.ts";
import {
  boxAround,
  checkCells,
  emptyDocument,
  jobFile,
  loadJob,
  modelCells,
  parseModel,
  position,
  projectFiles,
  roadFolder,
  roadId,
  saveModel,
  shapeFile,
  type Args,
  type Job,
  type Rectangle,
} from "./Job.ts";
import { discard } from "./Review.ts";
import { published } from "./Publish.ts";

type Options = ReadonlyMap<string, string>;
export async function startRoad(work: string, options: Options, args: Args, access: SiteAccess) {
  const name = named(options.get("road")).trim();
  const input = options.get("at")?.split(",");
  if (input?.length !== 2) throw new Error("Locate the requested road and give --at latitude,longitude.");
  const at = position(input[0], input[1]),
    local = options.has("local");
  if (options.has("described")) throw new Error("Describe an imagined object with --object. Roads replace real map cells.");
  const given = args["model"] !== undefined ? parseModel(args["model"]) : null;
  const explicit = options.has("size") || options.has("cells") || !!given;
  if (options.has("cells") && (options.has("size") || options.has("bearing")))
    throw new Error("Give a rectangle of cells or the dimensions of the road.");
  const cells = options.has("cells")
    ? (options.get("cells")!.split(",").map(Number) as unknown as Rectangle)
    : (!options.has("size") && given && modelCells(given)) || boxAround(at, options.get("size"), options.get("bearing"));
  checkCells(cells, at);
  const found = local ? null : await published(at, cells);
  const remote = found?.job;
  if (remote && (!roadFolder.test(remote.id) || remote.id !== roadId(remote.at) || !remote.version))
    throw new Error("Wrong project from the map.");
  const id = remote?.id ?? roadId(at);
  const files = new DiskFiles(join(work, id)),
    site = local ? null : access.site;
  let job: Job = remote ? { ...remote, site } : { id, name, at, cells, version: null, site };
  if (await files.read(jobFile)) {
    const prior = await loadJob(files);
    if (prior.job.site !== site) {
      if (!site || prior.job.site || remote || !given || !isDeepStrictEqual(given, prior.model))
        throw new Error(
          "A separate project already exists here. To connect a local draft repeat start with the same point and --file model=" +
            files.at(shapeFile) +
            ". For another site use a separate folder.",
        );
      job = { ...prior.job, site };
      await discard(files);
      await projectFiles(files, job, prior.model);
    } else {
      job = prior.job;
      if (given && !isDeepStrictEqual(given, prior.model))
        throw new Error("A local model exists. Review it before replacing it with import_roads --file model=FILE.");
      if (remote && remote.version !== job.version)
        console.log(
          "A different revision is on the map. Use pull_roads to save local edits and retrieve it before merging. After an interrupted upload first retry upload.",
        );
      if (explicit && String(cells) !== String(job.cells))
        console.log("Keeping existing extent " + job.cells.join(", ") + ". Review it before resizing with set_extent.");
    }
  } else {
    if (await files.read(shapeFile))
      throw new Error("A model already exists without its project metadata. Save it before restarting.");
    if (remote && given)
      throw new Error("An editable project already exists on the map. Resume it without --file, then merge the changes.");
    const model = given ?? (remote ? parseModel(found!.model) : emptyDocument(job));
    checkCells(job.cells, at);
    await saveModel(files, model);
    await projectFiles(files, job, model);
  }
  console.log(
    `"${job.name}" in ${files.root} (${job.site ?? "local only"}). ${remote ? "Your map project. " : ""}\nRun immersive get_task --road ${job.id}. See immersive road_help and docs/road-workflow.md.`,
  );
}

export async function roadProject(work: string, options: Options, buildingFolder: RegExp) {
  if (options.has("building") || options.has("object")) return null;
  const selector = options.get("road");
  if (selector !== undefined) {
    if (!roadFolder.test(selector)) throw new Error("After start, use the project id printed by start: --road road-X-Y.");
    return join(work, selector);
  }
  const entries = (await readdir(work, { withFileTypes: true }).catch(() => [])).filter(
    (e) => e.isDirectory() && (buildingFolder.test(e.name) || roadFolder.test(e.name)),
  );
  if (!entries.some((e) => roadFolder.test(e.name))) return null;
  if (entries.length !== 1)
    throw new Error(
      "Name the intended project. " + entries.map((e) => (roadFolder.test(e.name) ? "--road " : "--building ") + e.name).join(" or "),
    );
  return join(work, entries[0]!.name);
}
