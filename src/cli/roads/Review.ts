import { readFile } from "node:fs/promises";
import { v3 } from "../../generator/Vec.ts";
// A project built as it would be sent, read back from its tiles, measured and
// shown. Nothing here leaves the machine.
import type { Imaging } from "../../imaging/Images.ts";
import { writeJSON } from "../../project/Files.ts";
import { readArchive, tileNumber } from "../../roads/Archive.ts";
import { buildRoads, bridgeZoom, roadZooms } from "../../roads/Build.ts";
import { readRoads } from "../../roads/Description.ts";
import { buildingMarks, opened, packRoads, replacesOf } from "../../roads/Pack.ts";
import { reviewPaint } from "../../roads/PaintReview.ts";
import { view, type View } from "../../roads/Preview.ts";
import { decodeRoadTile } from "../../roads/RoadTile.ts";
import type { DiskFiles } from "../Disk.ts";
import { claimProblems } from "./Claims.ts";
import { coverage } from "./Coverage.ts";
import { roomFor } from "./Piers.ts";
import { checked } from "./Author.ts";
import { type Args, type Document, type Job, coord, digest, extent, made, sends } from "./Job.ts";
import { axialReview, walkReview } from "./Walks.ts";

export function compile(job: Job, model: Document) {
  const read = readRoads(model),
    built = buildRoads(read, true, job.cells);
  const selected = built.tiles.filter((t) => sends(job.cells, t.zoom, t.x, t.y));
  // Keep neighbours for the author's continuous curves, but never ship
  // one extra tile. At zooms 15 and 14 the builder makes the project's
  // part of every tile its cells are in, cut at the cells' outer edge, so
  // nothing of someone else's cells is in it. A tile of zoom 13 has
  // bridges alone and hides no street, so it is shipped for every square
  // of that zoom the cells are in.
  const pilot = { ...built, tiles: selected };
  if (!selected.some((t) => t.zoom === 16 && t.objects.some((o) => o.kind === "deck")))
    throw new Error("No above-ground roads in the work area. Check the origin, levels and coordinates.");
  const packed = packRoads(pilot, read.road, true),
    bytes = readArchive(packed.archive!);
  const back = selected.map((t) => {
    const tile = decodeRoadTile(bytes.get(tileNumber(t.zoom, t.x, t.y))!);
    if (tile.zoom !== t.zoom || tile.x !== t.x || tile.y !== t.y) throw new Error("The tile's address changed on packing.");
    return opened(built.plane, tile);
  });
  return { doc: read.road, built: pilot, back, packed, neighbours: built.tiles };
}
type Run = ReturnType<typeof compile>;

function target(job: Job, run: Run) {
  let l = Infinity,
    b = Infinity,
    r = -Infinity,
    t = -Infinity,
    h = 0;
  for (const piece of run.back)
    if (piece.tile.zoom === 16)
      for (const o of piece.tile.objects)
        for (let i = 0; i < o.positions.length; i += 3) {
          const x = o.positions[i]!,
            y = o.positions[i + 1]!;
          l = Math.min(l, x);
          b = Math.min(b, y);
          r = Math.max(r, x);
          t = Math.max(t, y);
          h = Math.max(h, o.positions[i + 2]!);
        }
  const center = run.built.plane.at(...job.at);
  return { x: (l + r) / 2, y: (b + t) / 2, h, span: 1.13 * Math.max(15, (r - l) * 0.67, t - b, h * 1.6), center };
}

function camera(job: Job, run: Run, args: Args): View {
  const { x, y, h, span } = target(job, run);
  const [u, v] = args["center"] ? coord(args["center"]) : [x, y];
  const point = (p: unknown) => {
    if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite))
      throw new Error("Give eye and look as three coordinates in metres.");
    return v3(p[0], p[1], p[2]);
  };
  const eye = args["eye"] ? point(args["eye"]) : v3(u, v, h + 200);
  const look = args["look"] ? point(args["look"]) : v3(u, v, 0);
  const flat = args["flat"] === true || !args["eye"];
  if (Math.hypot(eye.x - look.x, eye.y - look.y, eye.z - look.z) < 0.1) throw new Error("Move the eye away from its target.");
  return {
    eye,
    look,
    flat,
    field: checked(args["field"] ?? (flat ? span : 44), 0.5, flat ? 100000 : 135, "vertical field"),
    edges: args["edges"] === true,
    tiles: args["tiles"] === true,
  };
}

export async function picture(job: Job, run: Run, imaging: Imaging, args: Args, large = true) {
  const w = large ? 1320 : 990,
    h = (w * 2) / 3,
    at = camera(job, run, args);
  const styles = Object.assign({}, ...run.back.map((t) => t.styles)),
    hatchStyles = Object.assign({}, ...run.back.map((t) => t.hatchStyles));
  const zoom = args["zoom"] ?? 16;
  if (typeof zoom !== "number" || !roadZooms.some((z) => z === zoom)) throw new Error("Choose zoom 13, 14, 15 or 16.");
  let tiles = run.back.map((r) => r.tile).filter((t) => t.zoom === zoom);
  if (args["level"] !== undefined || args["id"] !== undefined) {
    tiles = tiles.map((t) => ({
      ...t,
      objects: t.objects.filter(
        (o) => (args["level"] === undefined || args["level"] === o.level) && (args["id"] === undefined || args["id"] === o.road),
      ),
    }));
    if (!tiles.some((t) => t.objects.length)) throw new Error("No such part on this level.");
  }
  const s = imaging.surface(w, h);
  const pixels = view(tiles, { styles, hatchStyles }, { ...at, daylight: true }, w, h);
  s.context.drawPicture(await imaging.fromPixels(pixels, w, h), 0, 0, w, h);
  return imaging.encode(s, "image/png");
}

export async function render(files: DiskFiles, imaging: Imaging, job: Job, model: Document, args: Args) {
  const run = compile(job, model),
    path = "shown/road-" + digest(JSON.stringify(args)).slice(0, 12) + ".png";
  await files.write(path, await picture(job, run, imaging, args));
  return `PICTURE, open it and look: ${files.at(path)}`;
}

// Only the source, the derived PMTiles and the suppression list ever
// leave the project. Review pictures and the survey stay on the machine.
export const archiveFile = "build/roads.pmtiles",
  marksFile = "build/marks.json";
export async function discard(files: DiskFiles) {
  for (const path of ["review.json", archiveFile, marksFile, "build/replaces.json"]) await files.remove(path);
}
const forScript = (value: unknown) =>
  JSON.stringify(value, (_, v) => (typeof v === "number" ? +v.toFixed(5) : v)).replaceAll("<", "\\u003c");

export async function review(files: DiskFiles, imaging: Imaging, job: Job, model: Document, template: URL) {
  await discard(files);
  const run = compile(job, model),
    { built, doc, back, packed } = run;
  const [w, n, e, s] = job.cells;
  const issues = [...built.report.problems];
  const surveyed = await coverage(
    files,
    job,
    model,
    back.map((t) => t.tile),
  );
  if (surveyed.missing) issues.push("Streets are missing from the reviewed extent. Check build/coverage.json and set_coverage.");
  const piers = (doc.structures ?? []).filter((p) => made(p).generated === "lay");
  if (piers.length) {
    const clash = roomFor(doc, run.neighbours);
    for (const pier of piers) {
      const road = clash(pier);
      if (road) issues.push(`${pier.id} conflicts with ${road}. Shift this pier or re-lay the deck with its supports.`);
    }
  }
  issues.push(...claimProblems(doc, built.tiles));
  if (doc.ground.z !== 0) issues.push("Ground on this map is z=0. Measure every rise from it.");
  if (!doc.whole?.length || doc.open?.length)
    issues.push("Resolve every open section and use set_coverage after checking all the streets.");
  if (job.site && model.training) issues.push("Practice models are for local use only.");
  if (job.site && !model.observations?.some((o) => typeof o.source === "string" && o.source.trim()))
    issues.push("Record a survey or a reference with a source before publication.");
  for (let i = w; i <= e; i++)
    for (let j = n; j <= s; j++) {
      if (!built.tiles.some((t) => t.zoom === 16 && t.x === i && t.y === j && t.objects.some((o) => o.kind === "deck")))
        issues.push(`16/${i}/${j} has no surface. Check the extent and the roads in it.`);
    }
  const counts = roadZooms.flatMap((zoom) => {
    const tiles = built.report.tiles.filter((t) => t.zoom === zoom && sends(job.cells, zoom, t.x, t.y));
    if (!tiles.length) return [];
    for (const t of tiles) if (t.missing) issues.push(`${zoom}/${t.x}/${t.y}: ${t.missing}`);
    // Each against its own limit: a part of a tile may have its share of the tile's.
    const peak = (count: (t: (typeof tiles)[number]) => number, most: (t: (typeof tiles)[number]) => number) => {
      const t = tiles.reduce((a, b) => (count(b) / most(b) > count(a) / most(a) ? b : a));
      return `${count(t)}/${most(t)}`;
    };
    const shadow = peak(
      (t) => t.shadowTriangles,
      (t) => t.shadowMost,
    );
    if (zoom === bridgeZoom)
      return [
        `z${zoom}: ${tiles.length} tiles of bridges alone, peak ${peak(
          (t) => t.triangles + t.bridgeTriangles,
          (t) => t.most,
        )} triangles in all, shadow ${shadow}`,
      ];
    const parts = tiles.filter((t) => t.share < 1).length;
    return [
      `z${zoom}: ${tiles.length} tiles${parts ? `, ${parts} of them the project's part of a tile with a limit by its share` : ""}, peak ${peak(
        (t) => t.triangles,
        (t) => t.most,
      )} triangles, bridge ${peak(
        (t) => t.bridgeTriangles,
        (t) => t.bridgeMost,
      )}, shadow ${shadow}`,
    ];
  });
  const { report, sheets } = reviewPaint(doc, back);
  const walks = walkReview(
    doc,
    sheets.flatMap((t) => t.decks),
    extent(job, model),
  );
  const axial = axialReview(doc, back);
  const paint = { ...report, issues: [...report.issues, ...walks.report.issues, ...axial.issues] };
  for (const item of paint.issues)
    issues.push(`${item.kind} on ${item.road} at [${item.at.map((n) => n.toFixed(2))}]: ${item.lines.join(", ")}`);
  const summary = `${report.joins.length} paint joins, ${walks.report.rows + axial.rows} crossing rows, ${walks.report.bars + axial.bars} bars, ${walks.report.stops + axial.stops} stop lines, ${paint.issues.length} paint issues.`;
  const bytes = new Map(packed.tiles.map((t) => [tileNumber(t.zoom, t.x, t.y), t.bytes.length]));
  await writeJSON(files, "build/report.json", {
    ...built.report,
    issues,
    tiles: built.report.tiles
      .filter((t) => sends(job.cells, t.zoom, t.x, t.y))
      .map((t) => ({ ...t, bytes: bytes.get(tileNumber(t.zoom, t.x, t.y)) })),
    cells: job.cells,
    walks: walks.report,
    axial,
  });
  await writeJSON(files, "build/paint-report.json", paint);
  const { x, y, h, span, center } = target(job, run);
  const proof = (await readFile(template, "utf8"))
    .replace("/*PROOF*/null", () => forScript({ report: paint, sheets }))
    .replace("/*KERBS*/null", () => forScript(walks.measurements.length ? walks.measurements : null))
    .replace("/*BOOKMARKS*/[]", () => forScript([["site", "Центр задания", ...center, 70, 0]]));
  await files.write("build/paint.html", proof);
  const imagePaths: string[] = [];
  const draw = async (name: string, args: Args) => {
    const file = `build/${name}.png`;
    await files.write(file, await picture(job, run, imaging, args, false));
    imagePaths.push("PICTURE, open it and look: " + files.at(file));
  };
  await draw("above", {});
  const field = Math.min(70, span);
  await draw("detail", { center, field });
  for (const side of [-1, 1])
    await draw(side === 1 ? "south-east" : "north-west", {
      eye: [x + side * span * 0.8, y - side * span, span * 0.78 + h * 0.5],
      look: [x, y, h * 0.32],
      field: 46,
    });
  for (const zoom of [15, 14, 13]) if (back.some((r) => r.tile.zoom === zoom)) await draw("above-" + zoom, { zoom });
  const marks = buildingMarks(built, doc);
  const release = issues.length ? null : packRoads(built, doc).archive;
  if (release) {
    if (digest(release) !== digest(packed.archive!)) throw new Error("The released archive differs from the reviewed tiles.");
    await files.write(archiveFile, release);
    await files.write(marksFile, JSON.stringify(marks));
    await writeJSON(files, "build/replaces.json", replacesOf(built, doc));
  }
  const status = release
    ? `${release.length} bytes, ${marks.reduce((n, m) => n + m[2].length, 0)} bridge building replacements.${marks.length ? " Check build/replaces.json." : ""}`
    : `Fix ${issues.length} issue(s) before publishing. No archive was accepted.\n${issues.slice(0, 10).join("\n")}`;
  return {
    accepted: !!release,
    text: [
      ...counts,
      summary,
      surveyed.text,
      status,
      ...imagePaths,
      `Review the paint in ${files.at("build/paint.html")} and measurements in ${files.at("build/report.json")}.`,
    ].join("\n"),
  };
}
