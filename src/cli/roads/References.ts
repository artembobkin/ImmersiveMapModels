import { readFile } from "node:fs/promises";
import type { Imaging } from "../../imaging/Images.ts";
import type { XY } from "../../roads/Curves.ts";
import { Plane } from "../../roads/Plane.ts";
import { paintTile } from "../../roads/Paint.ts";
import { readJSON, writeJSON } from "../../project/Files.ts";
import type { Environment } from "../../tools/Environment.ts";
import { importedIds, referencePath, type ReferenceTask, uncheckedOf } from "../../tools/References.ts";
import { buildingsNear } from "../Find.ts";
import type { DiskFiles } from "../Disk.ts";
import { checked, edit, named } from "./Author.ts";
import { coord, digest, extent, photoTarget, position, type Args, type Document, type Job, type Rectangle } from "./Job.ts";
import { compile } from "./Review.ts";
import { guideFile, surveyOf } from "./Survey.ts";

interface Ortho {
  name: string;
  sha256: string;
  bounds: Rectangle;
}

export async function focus(files: DiskFiles, job: Job, model: Document, args: Args) {
  const at = coord(args["focus"]),
    frame = extent(job, model);
  if (at.some((v, i) => v < frame[0]![i]! || v > frame[2]![i]!)) throw new Error("Choose a reference point inside the work area.");
  const plane = new Plane(...model.origin);
  const target = photoTarget(
    job,
    plane.place(...at),
    checked(args["span"] ?? 16, 3, 250, "span"),
    checked(args["height"] ?? 5, 1, 500, "height"),
  );
  const path = referencePath(job.id),
    task = await readJSON<ReferenceTask>(files, path);
  if (!task) throw new Error("No search here. Call start again.");
  if (JSON.stringify(target.outline) === JSON.stringify(task.outline) && task.top === target.top) return;
  if (args["source"] !== "archive") throw new Error("At a new point on the road start with source archive.");
  // The general photo tools keep the most recent search in this project.
  // Preserve imported frames, discard only results for the previous point.
  for (const part of ["shown/" + job.id, "lists/street", "lists/files"]) await files.remove("references/" + part + ".json");
  await writeJSON(files, path, {
    ...task,
    ...target,
    asked: new Date().toISOString(),
    archive: false,
    done: false,
    searched: [],
    shows: {},
  });
}

// The archive is indexed by buildings. Fetch candidates near this focus,
// then let the normal photo tools rank them against *the road*. Store the
// same candidate set for subsequent import, even if the OSM data changes.
export async function roadPhotos(env: Environment, job: Job) {
  const path = referencePath(job.id),
    task = await readJSON<ReferenceTask>(env.files, path);
  if (!task?.object) throw new Error("Missing the road photo target.");
  if (task.object.streetBuildings) return;
  const { lat, lon } = task.object;
  const around = await buildingsNear((tile) => env.tileCut(tile), lat, lon, 110);
  task.object.streetBuildings = around.slice(0, 6).map((b) => b.osm);
  await writeJSON(env.files, path, task);
}

export async function usePhotos(env: Environment, job: Job, model: Document, args: Args) {
  const path = referencePath(job.id),
    task = await readJSON<ReferenceTask>(env.files, path);
  if (!task) throw new Error("No references task here. Run start again.");
  const unseen = uncheckedOf(task);
  if (unseen.length) throw new Error(`Look at the photo frames with review_reference_frames. Outstanding: ${unseen.join(", ")}.`);
  const kept = await env.photos.all(),
    ids = importedIds(task);
  for (const { id } of ids) {
    const p = kept.find((photo) => photo.pose.id === id);
    if (!p) throw new Error(`Photo ${id} is missing. Check the imported photos.`);
    edit(model, {
      section: "observations",
      value: {
        id: `photo-${id}`,
        source: `${p.source}:${p.sourceId}`,
        credit: [p.author, p.license].filter(Boolean).join(", "),
        note: args["note"] ?? task.note,
      },
    });
  }
  await writeJSON(env.files, path, { ...task, done: true, note: args["note"] ?? task.note });
  return `${ids.length} imported photos ready. Cite them in by as photo-1, photo-2, etc. Check coverage from above with view_survey. No photographs are sent to the map.`;
}

export async function addOrtho(files: DiskFiles, imaging: Imaging, model: Document, args: Args) {
  const name = named(args["id"]),
    source = named(args["source"]),
    bounds = args["bounds"] as Rectangle;
  if (
    !Array.isArray(bounds) ||
    bounds.length !== 4 ||
    !bounds.every(Number.isFinite) ||
    !(bounds[0] < bounds[2] && bounds[1] < bounds[3])
  )
    throw new Error("Give the outer image bounds [west,south,east,north] in degrees.");
  position(bounds[1], bounds[0]);
  position(bounds[3], bounds[2]);
  const data = await readFile(named(args["file"])),
    sha256 = digest(data);
  if (!(await imaging.decode(data))) throw new Error("Use a north-up PNG, JPEG or WebP.");
  const existing = (await readJSON<Ortho[]>(files, "imagery.json")) ?? [];
  await files.write(`sources/${sha256}.image`, data);
  await writeJSON(files, "imagery.json", [...existing.filter((x) => x.name !== name), { name, sha256, bounds }]);
  edit(model, { section: "observations", value: { id: name, source, sha256, date: args["date"], credit: args["credit"], bounds } });
  return `Added ${name}. Check the registration in view_survey before tracing.`;
}

// Draw the survey, reference image and the decoded IMRD paint in one plane.
// Ground marks under a bridge can be compared separately with level=0.
export async function plan(files: DiskFiles, imaging: Imaging, job: Job, model: Document, args: Args) {
  const w = 1360,
    h = 980,
    s = imaging.surface(w, h),
    c = s.context;
  const bounds = extent(job, model),
    [l, b] = bounds[0]!,
    [r, t] = bounds[2]!,
    plane = new Plane(...model.origin);
  const [cx, cy] = args["center"] ? coord(args["center"]) : [(l + r) / 2, (b + t) / 2];
  const field = checked(args["field"] ?? 1.14 * Math.max(t - b, ((r - l) * h) / w), 1, 100000, "vertical field");
  const scale = h / field,
    screen = ([x, y]: XY): [number, number] => [w / 2 + (x - cx) * scale, h / 2 - (y - cy) * scale];
  const draw = (line: XY[], color: string, width = 1, fill = false) => {
    if (!line.length) return;
    c.beginPath();
    c.moveTo(...screen(line[0]!));
    for (let i = 1; i < line.length; i++) c.lineTo(...screen(line[i]!));
    if (fill) {
      c.fillStyle = color;
      c.fill();
    } else {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.stroke();
    }
  };
  c.fillStyle = "#f2f4f1";
  c.fillRect(0, 0, w, h);
  const images = (await readJSON<Ortho[]>(files, "imagery.json")) ?? [];
  for (const image of images) {
    if (args["image"] === false || (args["image"] && args["image"] !== image.name)) continue;
    const bytes = await files.read(`sources/${image.sha256}.image`);
    if (!bytes || digest(bytes) !== image.sha256)
      throw new Error(`Missing or changed source ${image.name}. Register the image again.`);
    const photo = await imaging.decode(bytes);
    if (!photo) throw new Error("Unreadable image.");
    const [a, b, d, e] = image.bounds,
      [x, y] = screen(plane.at(a, e)),
      [u, v] = screen(plane.at(d, b));
    c.drawPicture(photo, x, y, u - x, v - y);
  }
  if (args["guides"] !== false && (await files.read(guideFile))) {
    const guides = await surveyOf(files, job, model);
    c.font = "13px sans-serif";
    for (const g of guides.guides) {
      if (g.role === "tunnel") continue;
      const color = { ground: "#286792", path: "#13856f", deck: "#c04a23", crossing: "#7955bf" }[g.role];
      draw(g.area ? [...g.points, g.points[0]!] : g.points, color, g.role === "deck" ? 3 : 1.8);
      for (const hole of g.holes ?? []) draw([...hole, hole[0]!], color);
      if (args["names"] === true) {
        const [x, y] = screen(g.points[Math.floor(g.points.length / 2)]!);
        c.fillStyle = "#ffffffdf";
        c.fillRect(x, y - 13, g.id.length * 8 + 8, 18);
        c.fillStyle = color;
        c.fillText(g.id, x + 2, y + 1);
      }
    }
  }
  if (args["model"] !== false && (model.roads.length || model.areas?.length)) {
    const run = compile(job, model);
    const point = (p: number[], i: number): XY => [p[i * 3]!, p[i * 3 + 1]!];
    for (const data of run.back)
      if (data.tile.zoom === 16)
        for (const deck of paintTile(data).decks) {
          if (args["level"] !== undefined && args["level"] !== deck.level) continue;
          for (let i = 0; i < deck.triangles.length; i += 3)
            draw(
              deck.triangles.slice(i, i + 3).map((j) => point(deck.positions, j)),
              "#172c4a55",
              0,
              true,
            );
          for (const face of deck.faces)
            draw(
              Array.from({ length: face.points.length / 3 }, (_, i) => point(face.points, i)),
              face.colour === "yellow" ? "#ffe100" : "#00f6ff",
              0,
              true,
            );
        }
  }
  draw([...bounds, bounds[0]!], "#b85537", 2);
  const tick = 10 ** Math.floor(Math.log10(field / 5));
  const step = field / tick > 27 ? tick * 5 : field / tick > 13 ? tick * 2 : tick;
  c.font = "14px sans-serif";
  for (let i = 0; i < 2; i++) {
    const center = i ? cy : cx,
      span = (i ? h : w) / scale / 2;
    for (let k = Math.ceil((center - span) / step); k <= (center + span) / step; k++) {
      const m = k * step,
        [a, b] = screen([m, m]),
        x = i ? 5 : a,
        y = i ? b : 5;
      c.fillStyle = "#15324b2a";
      c.fillRect(i ? 0 : a, i ? b : 0, i ? w : 1, i ? 1 : h);
      c.fillStyle = "#ffffffdc";
      c.fillRect(x, y, 62, 20);
      c.fillStyle = "#234965";
      c.fillText(`${+m.toFixed(3)} m`, x + 2, y + 15);
    }
  }
  const path = "shown/survey-" + digest(JSON.stringify(args)).slice(0, 10) + ".png";
  await files.write(path, await imaging.encode(s, "image/png"));
  return `East and north, metres. Orange frame, blue axes, red decks, green paths, violet crossings. Cyan and yellow are the decoded markings.\nPICTURE, open it and look: ${files.at(path)}`;
}
