// The agent chooses the tools. The person can use the same words for a
// street as for a building.
import { coverage, evidence } from "./Coverage.ts";
import type { Environment } from "../../tools/Environment.ts";
import type { ToolResult } from "../../tools/Content.ts";
import { readRoads } from "../../roads/Description.ts";
import { Plane } from "../../roads/Plane.ts";
import { DiskFiles } from "../Disk.ts";
import { axes, crossing, edit, groups, lay, section } from "./Author.ts";
import { suspend } from "./Suspension.ts";
import { paintGround } from "./GroundPaint.ts";
import { across, traceCrossings } from "./Crossings.ts";
import {
  checkCells,
  clean,
  coord,
  extent,
  loadJob,
  parseModel,
  projectFiles,
  saveModel,
  shapeFile,
  type Args,
  type Rectangle,
} from "./Job.ts";
import { compile, discard, render } from "./Review.ts";
import { finish, nextStep, steps } from "./Finish.ts";
import { addOrtho, importPhotos, plan } from "./References.ts";
import { fromGuide, guideFile, summary, survey, surveyOf, trace } from "./Survey.ts";

export async function roadCommand(
  folder: string,
  env: Environment,
  command: string,
  args: Args,
  template: URL,
  show: (result: ToolResult, folder: string) => Promise<void>,
) {
  const files = new DiskFiles(folder);
  let { job, model } = await loadJob(files);
  const plane = new Plane(...model.origin);
  const save = async (message: unknown) => {
    parseModel(model);
    await discard(files);
    await saveModel(files, model);
    console.log(typeof message === "string" ? message : JSON.stringify(message));
    return true;
  };
  if (command === "get_task") {
    const guides = (await files.read(guideFile)) ? await surveyOf(files, job, model) : null;
    const counts = groups.map((section) => `${section} ${model[section]?.length ?? 0}`);
    console.log(
      [
        `${job.name}. Use --road ${job.id} on each command.`,
        `Source: ${files.at(shapeFile)}. Previous edits in history/. Ground at 0 m. Origin [lon,lat] ${JSON.stringify(model.origin)}.`,
        `Selected point ${JSON.stringify(clean(plane.at(...job.at)))}. z16 ${job.cells.join(",")}, corners [east,north] ${JSON.stringify(extent(job, model).map(clean))}.`,
        counts.join(", ") +
          ". " +
          (model.whole?.length ? "Check the declared extent." : "Survey every visible street in the cells before set_coverage."),
        model.coverageReview?.note ?? "Record the evidence for the complete area in set_coverage.",
        guides
          ? `${summary(guides.guides)}. Guide ids and coordinates in ${files.at(guideFile)}.`
          : "Call survey or use the observations of the existing model.",
        "Inspect the photos, view_survey, ground streets, decks, supports and paint. Avoid tunnels. See immersive road_help.",
        await nextStep(files, job, model),
      ].join("\n"),
    );
    return true;
  }
  if (command === "set_extent") {
    const cells = args["cells"] as Rectangle;
    if (!Array.isArray(cells)) throw new Error("Give cells [west,north,east,south] at z16.");
    checkCells(cells, job.at);
    job = { ...job, cells };
    model.whole = [];
    delete model.coverageReview;
    await projectFiles(files, job, model);
    await files.remove(guideFile);
    return save("Extent changed. Survey the new area and check the roads on both sides of its boundary.");
  }
  if (command === "coordinates") {
    const data = args["lonlat"] ?? args["points"];
    if (!Array.isArray(data)) throw new Error("Give lonlat or points, each a list of coordinate pairs.");
    console.log(JSON.stringify(data.map((p) => (args["lonlat"] ? clean(plane.at(...coord(p))) : plane.place(...coord(p))))));
    return true;
  }
  if (command === "survey") return save(await survey(files, job, model, args));
  if (command === "add_ortho") return save(await addOrtho(files, env.imaging, model, args));
  if (command === "view_survey") {
    console.log(await plan(files, env.imaging, job, model, args));
    return true;
  }
  if (command === "import_photos") return save(await importPhotos(env, job, model, args));
  if (command === "view_photo") {
    const n = Number(args["photo"]);
    if (!Number.isInteger(n) || n < 1) throw new Error("Give photo number.");
    const data = await files.read(`photos/${n}.view`);
    if (!data) throw new Error("No such imported photo.");
    await show(
      { content: [{ type: "image", data: Buffer.from(data).toString("base64"), mimeType: "image/jpeg" }], isError: false },
      folder,
    );
    return true;
  }
  if (command === "trace_ground") {
    const data = await surveyOf(files, job, model);
    const result = trace(job, model, data, args);
    const crossings = args["crossings"] ? traceCrossings(model, data) : undefined;
    const paint = args["lanes"] ? paintGround(model, data, args) : undefined;
    return save(crossings || paint ? { result, crossings, paint } : result);
  }
  if (command === "paint_ground") return save(paintGround(model, await surveyOf(files, job, model), args));
  if (command === "suspend_bridge") return save(suspend(model, args));
  if (command === "lay_road") {
    if (args["guide"]) {
      const guide = (await surveyOf(files, job, model)).guides.find((g) => g.id === args["guide"]);
      if (!guide) throw new Error("No such guide in survey.json.");
      args = fromGuide(guide, args);
    }
    return save(lay(model, args));
  }
  if (command === "crossing")
    return save(args["across"] ? `${across(model, args, extent(job, model))} crossing row(s) between kerbs.` : crossing(model, args));
  if (command === "set_part") {
    edit(model, args);
    return save("Saved. Check the result with render_view or view_survey.");
  }
  if (command === "section") {
    const doc = readRoads(model).road;
    const road = doc.roads.find((r) => r.id === args["id"]);
    const area = doc.areas?.find((r) => r.id === args["id"]);
    if (road) console.log(JSON.stringify(section(road, args["v"])));
    else if (area && args["point"]) console.log(JSON.stringify(axes(area).uv(coord(args["point"]))));
    else throw new Error("Give an axial road id and optional v. For an area give id and point to obtain its paint coordinates.");
    return true;
  }
  if (command === "import_roads") {
    model = parseModel(args["model"]);
    await projectFiles(files, job, model);
    await files.remove(guideFile);
    return save("Imported. Review the declared coverage, geometry and markings.");
  }
  if (command === "set_coverage") {
    if (model.open?.length) throw new Error("Resolve the open sections first.");
    if (!model.roads.length && !model.areas?.length) throw new Error("No streets have been modelled yet.");
    const review = evidence(args);
    if (await files.read(guideFile)) {
      const data = await surveyOf(files, job, model);
      review.survey = data.source.sha256;
      const guides = new Set(data.guides.map((g) => g.id));
      for (const e of review.exceptions ?? []) if (!guides.has(e.guide)) throw new Error("Unknown survey guide " + e.guide);
      const result = await coverage(
        files,
        job,
        model,
        compile(job, model).back.map((t) => t.tile),
        review,
      );
      console.log(result.text);
      if (result.missing)
        throw new Error("Model the missing streets. For a verified survey error give its guide and reason in exceptions.");
    } else if (review.exceptions?.length) throw new Error("Survey corrections need a local survey.");
    model.coverageReview = review;
    model.whole = [extent(job, model)];
    return save("Recorded the survey of the complete extent. Use check to inspect all the tiles.");
  }
  if (["view_above", "view_zoom", "render_view"].includes(command)) {
    console.log(await render(files, env.imaging, job, model, args));
    return true;
  }
  const step = steps.find((s) => s === command);
  if (step) return finish(files, env.imaging, job, model, template, step);
  throw new Error("No such road command. See immersive road_help.");
}
