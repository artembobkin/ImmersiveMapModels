// What is asked of a road project at its end: the check, the review, and the
// sending of the reviewed revision to the map, which is read back from it.
import type { Imaging } from "../../imaging/Images.ts";
import { readArchive } from "../../roads/Archive.ts";
import { readJSON, writeJSON } from "../../project/Files.ts";
import type { XY } from "../../roads/Curves.ts";
import type { DiskFiles } from "../Disk.ts";
import { generatorApi, type SiteAccess } from "../Host.ts";
import { digest, jobFile, loadJob, type Document, type Job, type Rectangle } from "./Job.ts";
import { archiveFile, marksFile, review } from "./Review.ts";

export const roadsApi = generatorApi + "roads";
async function answer<T>(r: Response): Promise<T> {
  const value = (await r.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!r.ok || !value)
    throw new Error(value?.error || `Road publication service answered ${r.status}. Check the site address and generator version.`);
  return value;
}

interface Remote {
  job: Omit<Job, "site"> | null;
  model?: Document;
}
export async function published(at: XY, cells?: Rectangle) {
  const query = new URLSearchParams({ at: [at[1], at[0]].join(",") });
  if (cells) query.set("cells", cells.join(","));
  return answer<Remote>(await fetch(roadsApi + "?" + query));
}

/** The published project at the point is taken off the map, for its author or an administrator. */
export async function unpublish(at: XY) {
  const query = new URLSearchParams({ at: [at[1], at[0]].join(",") });
  return answer<{ removed: string; name: string }>(await fetch(roadsApi + "?" + query, { method: "DELETE" }));
}

// Check that what the site will serve is still the revision we saw.
// No browser cookie is needed, including for a gated preview site.
async function verify(at: XY, version: string, archive: Uint8Array, marks: Uint8Array) {
  const query = new URLSearchParams({ at: [at[1], at[0]].join(","), verify: version });
  const result = await answer<{ version: string; archive: string; bytes: number; tiles: number; marks: unknown }>(
    await fetch(roadsApi + "?" + query),
  );
  if (
    result.version !== version ||
    result.archive !== digest(archive) ||
    result.bytes !== archive.length ||
    result.tiles !== readArchive(archive).size ||
    digest(JSON.stringify(result.marks)) !== digest(marks)
  )
    throw new Error("The map revision does not match the reviewed project. Check the publication with upload.");
  console.log("Verified on the site: " + result.tiles + " road tiles, " + result.bytes + " bytes.");
}

interface Review {
  source: string;
  archive: string;
  marks: string;
  accepted: boolean;
  map?: string;
}

/** Which tiles a project is sent with: 2 since it has its part of every tile of zooms 15 and 14 its cells are in.
 * A review of another set is no review of this one, so `finish` builds an unchanged project anew and `publish` sends it again. */
const tileSet = 2;
const stamp = (job: Job, model: Document) => digest(JSON.stringify([tileSet, job, model]));
async function filesOf(files: DiskFiles) {
  const archive = await files.read(archiveFile),
    marks = await files.read(marksFile);
  return archive && marks ? { archive, marks } : null;
}

async function currentReview(files: DiskFiles, source: string) {
  const last = await readJSON<Review>(files, "review.json");
  if (!last || last.source !== source) return null;
  const pair = await filesOf(files);
  if (!pair || last.archive !== digest(pair.archive) || last.marks !== digest(pair.marks)) return null;
  return { last, pair };
}

// An agent resuming the task may not have seen the previous exchange. Show
// exactly what the next finish would do, without accepting or transmitting.
export async function nextStep(files: DiskFiles, job: Job, model: Document) {
  const reviewed = await currentReview(files, stamp(job, model));
  if (!reviewed)
    return job.version
      ? "On the map, and not reviewed as it is now. finish builds it with every zoom of its cells. publish then puts that on the map."
      : "Use check or render_view for a preview. The next finish will prepare a review. Show the result in chat.";
  const { last } = reviewed;
  if (!job.site)
    return last.accepted ? "Accepted locally. Nothing was sent." : "Ready for local review. A second finish accepts locally.";
  if (last.map && job.version) return "Last verified map link: " + last.map + ". Use finish to check that revision again.";
  if (last.accepted) return "Publication is unconfirmed. Use upload to retry the requested publication after checking the response.";
  return "Reviewed and unchanged. finish sends nothing. Only when the person asks to publish, call publish to put this revision on the map.";
}

/** What is asked of a project: `check` builds and measures, `finish` prepares the review, `publish` alone
 * sends the reviewed revision to the map, and `upload` sends it again when the answer was lost. */
export const steps = ["check", "finish", "publish", "upload"] as const;
export type Step = (typeof steps)[number];

export async function finish(
  files: DiskFiles,
  imaging: Imaging,
  job: Job,
  model: Document,
  template: URL,
  access: SiteAccess,
  step: Step = "finish",
) {
  const source = stamp(job, model),
    check = step === "check";
  const reviewed = check ? null : await currentReview(files, source);
  if (!reviewed) {
    if (step === "upload") throw new Error("No unchanged accepted road model. Call finish to check the current work.");
    if (step === "publish")
      throw new Error("No unchanged review to publish. Call finish, look at the result, and publish when the person asks.");
    const result = await review(files, imaging, job, model, template);
    console.log(result.text);
    if (!result.accepted) return false;
    if (check) return true;
    const built = (await filesOf(files))!;
    const now = await loadJob(files);
    if (stamp(now.job, now.model) !== source) throw new Error("The source changed during review. Run finish again.");
    await writeJSON(files, "review.json", {
      source,
      archive: digest(built.archive),
      marks: digest(built.marks),
      accepted: false,
    } satisfies Review);
    console.log(
      "Review the pictures and the paint. Correct anything wrong. " +
        (job.site
          ? `finish sends nothing. Only when the person asks to publish, call publish to put this exact revision on ${job.site}.`
          : "This is a local project. A second finish accepts it here without publishing."),
    );
    return true;
  }
  const { last, pair } = reviewed;
  if (step === "upload" && !last.accepted)
    throw new Error(
      "Nothing is accepted yet. " +
        (job.site ? "Call publish when the person asks for publication." : "A second finish accepts a local project."),
    );
  if (last.map && job.version) {
    await verify(job.at, job.version, pair.archive, pair.marks);
    console.log("On the public map: " + last.map);
    return true;
  }
  if (!job.site) {
    if (step !== "finish")
      throw new Error("Local projects are not published. Start a connected project with the reviewed model and the map key.");
    last.accepted = true;
    await writeJSON(files, "review.json", last);
    console.log(`Accepted locally: ${files.at(archiveFile)}. Nothing was sent.`);
    return true;
  }
  if (step === "finish") {
    console.log(
      `Reviewed and unchanged. Nothing was sent. Only when the person asks to publish, call publish to put this revision on ${job.site}.`,
    );
    return true;
  }
  if (!access.key || job.site !== access.site)
    throw new Error("The key belongs to a different site. Use start with a key of this project's site.");
  last.accepted = true;
  await writeJSON(files, "review.json", last);
  const form = new FormData();
  form.set("id", job.id);
  form.set("name", job.name);
  form.set("at", [job.at[1], job.at[0]].join(","));
  form.set("cells", job.cells.join(","));
  form.set("base", job.version ?? "");
  form.set("model.road.json", new Blob([JSON.stringify(model)], { type: "application/json" }), "model.road.json");
  form.set("roads.pmtiles", new Blob([new Uint8Array(pair.archive)], { type: "application/octet-stream" }), "roads.pmtiles");
  form.set("marks.json", new Blob([new Uint8Array(pair.marks)], { type: "application/json" }), "marks.json");
  const out = await answer<{ version: string; map: string }>(await fetch(roadsApi, { method: "POST", body: form }));
  if (!/^[a-f0-9]{64}$/.test(out.version) || new URL(out.map).origin !== job.site)
    throw new Error("Unexpected publication receipt. Use upload to verify it.");
  await verify(job.at, out.version, pair.archive, pair.marks);
  const current = await loadJob(files);
  if (current.job.version === job.version) {
    current.job.version = out.version;
    await writeJSON(files, jobFile, current.job);
    if (stamp(job, current.model) === source)
      await writeJSON(files, "review.json", { ...last, source: stamp(current.job, model), map: out.map });
  }
  console.log("On the public map: " + out.map);
  return true;
}
