// The base map hides all its roads in each published square. Check the
// packed tiles for omitted streets, including a viaduct above another road.
// These probes are a second opinion. The agent still checks the full survey.
import { constrainedDelaunay } from "../../generator/geometry/Triangulate.ts";
import type { Tile } from "../../roads/Build.ts";
import type { XY } from "../../roads/Curves.ts";
import { writeJSON } from "../../project/Files.ts";
import type { DiskFiles } from "../Disk.ts";
import { Grid, inTriangle } from "./Grid.ts";
import { clean, extent, type Args, type CoverageReview, type Document, type Job } from "./Job.ts";
import { guideFile, outlineOf, surveyOf, trim, type Guide, type Survey } from "./Survey.ts";

type Face = { deck: boolean; points: XY[] };
type Gap = { guide: string; name?: string; role: string; missed: number; total: number; at: XY; reason?: string };

function surfaceAt(tiles: Tile[]) {
  const grid = new Grid<Face>();
  for (const t of tiles)
    if (t.zoom === 16)
      for (const o of t.objects)
        if (o.kind === "deck") {
          const a = o.positions;
          for (let j = 0; j < o.triangles.length; j += 3) {
            const ids = o.triangles.slice(j, j + 3);
            const points = ids.map((k): XY => [a[3 * k]!, a[3 * k + 1]!]);
            const [p, q, r] = points as [XY, XY, XY];
            if (Math.abs((p[0] - q[0]) * (r[1] - q[1]) - (p[1] - q[1]) * (r[0] - q[0])) < 1e-8) continue;
            grid.add({ points, deck: o.level > 0 || ids.every((i) => a[i * 3 + 2]! > 0.5) });
          }
        }
  return (p: XY, deck: boolean) => {
    for (const face of grid.near(p, 0.06)) if (face.deck === deck && inTriangle(p, face.points, 0.06)) return true;
    return false;
  };
}

function* samples(g: Guide, frame: XY[]): Generator<XY> {
  if (g.area) {
    // The guide was clipped to this frame at import. Do not sample in holes.
    const p = outlineOf(g.points, g.holes);
    for (const [a, b, c] of constrainedDelaunay(p.outer, p.holes)) yield [(a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3];
  } else
    for (const part of trim(g.points, frame[0]!, frame[2]!)) {
      for (let i = 1; i < part.length; i++) {
        const [x, y] = part[i - 1]!,
          dx = part[i]![0] - x,
          dy = part[i]![1] - y;
        const n = Math.ceil(Math.hypot(dx, dy) / 3);
        for (let j = 0; j < n; j++) yield [x + dx * ((j + 0.5) / n), y + dy * ((j + 0.5) / n)];
      }
    }
}

export function omissions(data: Survey, frame: XY[], tiles: Tile[], review?: CoverageReview) {
  const has = surfaceAt(tiles),
    gaps: Gap[] = [];
  const reasons = new Map(review?.survey === data.source.sha256 ? review?.exceptions?.map((e) => [e.guide, e.reason]) : []);
  let checked = 0,
    probes = 0;
  for (const guide of data.guides) {
    if (guide.role !== "ground" && guide.role !== "deck") continue;
    let missed = 0,
      total = 0,
      at: XY | undefined;
    for (const p of samples(guide, frame)) {
      total++;
      if (!has(p, guide.role === "deck")) {
        missed++;
        at ??= p;
      }
    }
    if (total) checked++;
    probes += total;
    if (at)
      gaps.push({ guide: guide.id, name: guide.name, role: guide.role, missed, total, at: clean(at), reason: reasons.get(guide.id) });
  }
  return { checked, probes, gaps, missing: gaps.filter((g) => !g.reason?.trim()).length };
}

const report = "build/coverage.json";
export async function coverage(files: DiskFiles, job: Job, model: Document, tiles: Tile[], review = model.coverageReview) {
  if (!(await files.read(guideFile))) {
    await files.remove(report);
    return { text: "No local survey to compare. Review the source observations.", missing: 0 };
  }
  const data = await surveyOf(files, job, model);
  const stats = omissions(data, extent(job, model), tiles, review);
  await writeJSON(files, report, stats);
  const first = stats.gaps
    .filter((g) => !g.reason)
    .slice(0, 6)
    .map((g) => g.guide + " [" + g.at.join(",") + "]");
  return {
    text: `Checked ${stats.checked} ground and elevated guides at ${stats.probes} points. ${stats.missing} still need attention. Review ${files.at(report)}. ${first.join(", ")}`.trim(),
    missing: stats.missing,
    sha256: data.source.sha256,
  };
}

export function evidence(args: Args): CoverageReview {
  const note = (s: unknown) => {
    if (typeof s !== "string" || !s.trim() || s.length > 1500)
      throw new Error("Describe the coverage check or the reason for this survey correction.");
    return s.trim();
  };
  const result: CoverageReview = { note: note(args["note"]) };
  const exceptions = args["exceptions"];
  if (exceptions !== undefined) {
    if (!Array.isArray(exceptions)) throw new Error("Give an array of survey corrections with guide and reason.");
    result.exceptions = exceptions.map((e) => ({ guide: note(e?.guide), reason: note(e?.reason) }));
  }
  return result;
}
