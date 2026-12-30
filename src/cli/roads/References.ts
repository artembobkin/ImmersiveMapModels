import { readFile } from "node:fs/promises";
import type { Imaging } from "../../imaging/Images.ts";
import type { XY } from "../../roads/Curves.ts";
import { Plane } from "../../roads/Plane.ts";
import { paintTile } from "../../roads/Paint.ts";
import { readJSON, writeJSON } from "../../project/Files.ts";
import type { Environment } from "../../tools/Environment.ts";
import type { DiskFiles } from "../Disk.ts";
import { checked, edit, named } from "./Author.ts";
import { coord, digest, extent, position, type Args, type Document, type Job, type Rectangle } from "./Job.ts";
import { compile } from "./Review.ts";
import { guideFile, surveyOf } from "./Survey.ts";

interface Ortho {
  name: string;
  sha256: string;
  bounds: Rectangle;
}

/** Photos of the road kept with the project as observations, "photo-1" and on, to be cited in `by`. */
export async function importPhotos(env: Environment, job: Job, model: Document, args: Args) {
  const given = args["photos"];
  if (!Array.isArray(given) || !given.length) throw new Error('Give photos, each with its file: {"photos":[{"file":"north.jpg","at":[lat,lon],"heading":20}]}.');
  const done: string[] = [];
  for (const p of given as Args[]) {
    const file = named(p["file"]),
      [lon, lat] = p["at"] === undefined ? job.at : position(...((Array.isArray(p["at"]) ? p["at"] : []) as [unknown, unknown])),
      said = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
    const heading = checked(p["heading"] ?? 0, -360, 360, "heading"),
      page = said(p["page"]),
      author = said(p["author"]),
      license = said(p["license"]);
    const { pose } = await env.photos.add({ bytes: await env.open(file), pose: { lat, lon, heading }, page, author, license });
    const value = { id: `photo-${pose.id}`, source: page ?? "A photo given as a file", credit: [author, license].filter(Boolean).join(", "), note: said(p["note"]) ?? undefined };
    edit(model, { section: "observations", value });
    done.push(`photo-${pose.id} (${file})`);
  }
  return `Imported ${done.join(", ")}. Look at each with view_photo and cite it in by. Take a wrong one out with set_part: section observations, its id and remove:true.`;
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
