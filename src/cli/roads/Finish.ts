// What is asked of a road project at its end: the check, the review of its
// pictures, and the acceptance of the revision that was reviewed.
import type { Imaging } from "../../imaging/Images.ts";
import { readJSON, writeJSON } from "../../project/Files.ts";
import type { DiskFiles } from "../Disk.ts";
import { digest, loadJob, type Document, type Job } from "./Job.ts";
import { archiveFile, marksFile, review } from "./Review.ts";

interface Review {
  source: string;
  archive: string;
  marks: string;
  accepted: boolean;
}

const stamp = (job: Job, model: Document) => digest(JSON.stringify([job, model]));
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
// exactly what the next finish would do, without accepting.
export async function nextStep(files: DiskFiles, job: Job, model: Document) {
  const reviewed = await currentReview(files, stamp(job, model));
  if (!reviewed) return "Use check or render_view for a preview. The next finish will prepare a review. Show the result in chat.";
  return reviewed.last.accepted ? `Accepted: ${files.at(archiveFile)}.` : "Reviewed and unchanged. A second finish accepts it.";
}

/** What is asked of a project: `check` builds and measures, `finish` prepares the review and, called again
 * with nothing changed, accepts it. */
export const steps = ["check", "finish"] as const;
export type Step = (typeof steps)[number];

export async function finish(files: DiskFiles, imaging: Imaging, job: Job, model: Document, template: URL, step: Step = "finish") {
  const source = stamp(job, model),
    check = step === "check";
  const reviewed = check ? null : await currentReview(files, source);
  if (reviewed) {
    await writeJSON(files, "review.json", { ...reviewed.last, accepted: true } satisfies Review);
    console.log(`Accepted: ${files.at(archiveFile)}, with the buildings its bridges stand for in ${files.at(marksFile)}.`);
    return true;
  }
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
  console.log("Review the pictures and the paint. Correct anything wrong. A second finish accepts this exact revision.");
  return true;
}
