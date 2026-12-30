import { readdir } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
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

type Options = ReadonlyMap<string, string>;
export async function startRoad(work: string, options: Options, args: Args) {
  const name = named(options.get("road")).trim();
  const input = options.get("at")?.split(",");
  if (input?.length !== 2) throw new Error("Locate the requested road and give --at latitude,longitude.");
  const at = position(input[0], input[1]);
  if (options.has("described")) throw new Error("Describe an imagined object with --object. Roads replace real map cells.");
  const given = args["model"] !== undefined ? parseModel(args["model"]) : null;
  const explicit = options.has("size") || options.has("cells") || !!given;
  if (options.has("cells") && (options.has("size") || options.has("bearing")))
    throw new Error("Give a rectangle of cells or the dimensions of the road.");
  const cells = options.has("cells")
    ? (options.get("cells")!.split(",").map(Number) as unknown as Rectangle)
    : (!options.has("size") && given && modelCells(given)) || boxAround(at, options.get("size"), options.get("bearing"));
  checkCells(cells, at);
  const id = roadId(at),
    files = new DiskFiles(join(work, id));
  let job: Job = { id, name, at, cells };
  if (await files.read(jobFile)) {
    const prior = await loadJob(files);
    job = prior.job;
    if (given && !isDeepStrictEqual(given, prior.model))
      throw new Error("A model exists here. Review it before replacing it with import_roads --file model=FILE.");
    if (explicit && String(cells) !== String(job.cells))
      console.log("Keeping existing extent " + job.cells.join(", ") + ". Review it before resizing with set_extent.");
  } else {
    if (await files.read(shapeFile))
      throw new Error("A model already exists without its project metadata. Save it before restarting.");
    const model = given ?? emptyDocument(job);
    await saveModel(files, model);
    await projectFiles(files, job, model);
  }
  console.log(`"${job.name}" in ${files.root}.\nRun immersive get_task --road ${job.id}. See immersive road_help and docs/road-workflow.md.`);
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
