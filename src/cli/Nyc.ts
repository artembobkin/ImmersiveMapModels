// Street studies, independent of the roads and landmarks begun here.
import { readFile } from "node:fs/promises";
import { nycZooms, type NycZoom } from "../architecture/Compiler.ts";
import { exportStreet } from "../architecture/Export.ts";
import { loadArchiveWasm } from "../archive/ArchiveWasm.ts";
import { projectHouses, validName, type Project, type Site } from "../architecture/Project.ts";
import { readStreet } from "../architecture/Recipe.ts";
import { masonryMaps, pixels, textureNames } from "../architecture/Materials.ts";
import { Forms } from "../architecture/Mesh.ts";
import { buildingTiles, firstHouseZoom, placed, viewerData } from "../architecture/Tiles.ts";
import { preview } from "../architecture/Preview.ts";
import { lamps } from "../render/WindowLights.ts";
import type { Imaging } from "../imaging/Images.ts";
import { readJSON, readText } from "../project/Files.ts";
import type { DiskFiles } from "./Disk.ts";

async function png(imaging: Imaging, data: Uint8Array, w: number, h: number) {
  const canvas = imaging.surface(w, h);
  canvas.context.drawPicture(await imaging.fromPixels(data, w, h), 0, 0, w, h);
  return imaging.encode(canvas, "image/png");
}

/** Where each surveyed house stands and what of the map it stands for. */
function placements({ name, at, bearing }: Project, models: ReturnType<typeof projectHouses>) {
  return models.map((h) => {
    const place = placed(h, name, at, bearing);
    const { id, osm, latitude, longitude } = place;
    return { id, osm: osm!, latitude, longitude, bearing: h.site!.bearing, width: h.width, depth: h.depth,
      height: h.height, firstZoom: firstHouseZoom(place) };
  });
}

export async function nyc(files: DiskFiles, args: Record<string, unknown>, imaging: Imaging, sites?: Record<string, Site>) {
  const { name = "street", recipe, viewer, at, bearing = 0, darkness = 0, check = false, zoom = 17, yaw = -29, pitch = 24, size = 1200 } = args;
  const { focus, mapDetail = false, from } = args;
  for (const k of Object.keys(args)) if (!["name", "recipe", "viewer", "at", "bearing", "darkness", "check", "zoom", "yaw", "pitch", "size", "focus", "mapDetail", "from"].includes(k))
    throw new Error(`Unknown NYC argument ${k}. See immersive nyc_help.`);
  if (!validName(name))
    throw new Error("NYC name: 1-48 letters a-z, digits, - or _, starting with a letter. Avoid reserved file names.");
  if (typeof check !== "boolean" || !nycZooms.includes(zoom as NycZoom) ||
      typeof yaw !== "number" || !(Math.abs(yaw) <= 360) || typeof pitch !== "number" || !(pitch >= 0 && pitch <= 90) ||
      typeof size !== "number" || !Number.isInteger(size) || size < 320 || size > 2048)
    throw new Error("NYC: check is boolean, zoom 12-17, yaw -360 to 360, pitch 0 to 90 degrees, size 320 to 2048 pixels.");
  if (viewer !== undefined && viewer !== "en" && viewer !== "ru") throw new Error('NYC viewer language: "en" or "ru".');
  if (at !== undefined && (!Array.isArray(at) || at.length !== 2 || !at.every(Number.isFinite) || Math.abs(at[0]) > 85 || Math.abs(at[1]) > 179.9))
    throw new Error("NYC at: [latitude, longitude] of the street frontage centre within the Mercator map.");
  if (typeof bearing !== "number" || !Number.isFinite(bearing) || (args.bearing !== undefined && !at))
    throw new Error("NYC bearing: degrees clockwise from east, with at.");
  if (typeof darkness !== "number" || !(darkness >= 0 && darkness <= 1))
    throw new Error("NYC darkness: 0 for day through 1 for late night.");
  const path = name + ".nyc";
  const text = recipe === undefined ? await readText(files, path) : recipe;
  if (typeof text !== "string") throw new Error("Give a NYC recipe with --file recipe=examples/orchard.nyc or the name of one built here.");
  const saved = await readJSON<Project>(files, name + ".project.json");
  if (saved?.sites && !sites) {
    if (at && (String(saved.at) !== String(at) || (args.bearing !== undefined && bearing !== saved.bearing)))
      throw new Error("A surveyed block is bound to its OSM footprints. Use nyc_block to survey another area.");
    sites = saved.sites;
  }
  const project: Project = { name, recipe: text, version: 1, at: (at as [number, number] | undefined) ?? saved?.at ?? [0, 0],
    bearing: args.bearing === undefined && (!at || (saved?.sites && sites === saved.sites)) ? saved?.bearing ?? 0 : bearing, sites };
  if (from !== undefined) {
    // Keep a separate, reviewed subset of a survey. The other houses are
    // still neighbours, even if their facades are not in this recipe.
    if (!validName(from) || !args.name || from === name || at || sites || saved || recipe === undefined || await files.read(path))
      throw new Error("Use from with a surveyed block, a new name and a recipe containing the reviewed boxes. Omit at and bearing.");
    const source = await readJSON<Project>(files, from + ".project.json");
    if (!source?.sites || source.name !== from || await readText(files, from + ".nyc") !== source.recipe)
      throw new Error("Build the source block with nyc first. Its project and recipe must match.");
    const lots = new Map(projectHouses(source).map((h) => [h.id, h]));
    sites = {};
    for (const box of readStreet(text, true)) {
      const original = lots.get(box.id);
      if (!original || original.width !== box.width || original.depth !== box.depth)
        throw new Error("Keep the surveyed id, width and depth of " + box.id + ".");
      sites[box.id] = source.sites[box.id]!;
    }
    Object.assign(project, { at: source.at, bearing: source.bearing, sites });
  }
  const houses = projectHouses(project);
  const forms = new Forms();
  if (typeof mapDetail !== "boolean" || (mapDetail && zoom === 12))
    throw new Error("NYC mapDetail is a boolean for zooms 13 through 17.");
  if (focus !== undefined || mapDetail) {
    // Inspection must not replace the block, its viewer or its exported meshes.
    if (viewer || check || at) throw new Error("Use focus or mapDetail for a PNG only, without viewer, check or at.");
    const ids = focus === undefined ? [] : Array.isArray(focus) ? focus : [focus];
    if ((focus !== undefined && !ids.length) || new Set(ids).size !== ids.length ||
        ids.some((id) => !houses.some((h) => h.id === id)) || ids.join("-").length > 128)
      throw new Error("NYC focus needs one box id or a list of distinct ids from this recipe, up to 128 characters together.");
    const first = houses.find((h) => h.id === ids[0]);
    const oriented = first?.site ? projectHouses({ ...project, bearing: first.site.bearing }) : houses;
    const row = ids.length ? oriented.filter((h) => ids.includes(h.id)) : oriented;
    const stream = exportStreet(row, zoom as NycZoom, forms, mapDetail);
    const render = preview(stream.glb, masonryMaps(), darkness);
    const height = Math.round(size * (row.length > 1 ? 0.76 : 1));
    const file = name + (mapDetail ? ".map" : "") + (ids.length ? ".focus." + ids.join(".") : "") +
      `.z${zoom}.${yaw}.${pitch}${darkness ? ".dark-" + darkness : ""}.png`;
    if (file.length > 255) throw new Error("Shorten the focus list or round the view angles for a portable filename.");
    await files.write(file, await png(imaging, await render(size, height, yaw, pitch), size, height));
    console.log("PICTURE " + files.at(file));
    return;
  }
  const levels = nycZooms.map((z) => ({ z, ...exportStreet(houses, z, forms) }));
  for (const [i, h] of houses.entries()) {
    console.log(`${h.id} (${h.recipe}): ${h.width} x ${h.depth} m, ${h.floors} floors, ${h.bays} street bays. Triangles: ${levels.map((l) => "z" + l.z + " " + l.counts[i]).join(", ")}.`);
  }
  if (check) {
    console.log("Checked all levels. No files written.");
    return;
  }
  const located = !!at || !!sites || (recipe === undefined && !!saved);
  if (located) await loadArchiveWasm();
  const tiles = located ? buildingTiles(name, houses, project.at, project.bearing) : [];
  const maps = masonryMaps(), selected = levels.find((l) => l.z === zoom)!;
  const render = preview(selected.glb, maps, darkness);
  const height = Math.round(size * (houses.length > 1 ? 0.68 : 1));
  const picture = await png(imaging, await render(size, height, yaw, pitch), size, height);
  const images: string[] = [];
  for (const [i, data] of [maps.albedo, maps.normal].entries()) {
    const bytes = await png(imaging, data, pixels, pixels), file = textureNames[i]!;
    if (viewer) images.push(Buffer.from(bytes).toString("base64"));
    if (!Buffer.from(bytes).equals(await files.read(file) ?? new Uint8Array())) await files.write(file, bytes);
  }
  for (const l of levels) await files.write(`${name}.z${l.z}.glb`, l.glb);
  await files.write(path, text);
  if (tiles.length) {
    const root = name + ".tiles/", list = root + "manifest.json";
    const previous = await files.read(list);
    const paths = new Set(tiles.map((t) => t.path));
    for (const { path, data } of tiles) await files.write(root + path, data);
    if (previous) {
      const old = JSON.parse(new TextDecoder().decode(previous));
      if (old.generator === "nyc" && Array.isArray(old.tiles)) for (const { path } of old.tiles) {
        if (typeof path === "string" && /^buildings\/2\/1[2-7]\/\d+\/\d+\.mvt$/.test(path) && !paths.has(path)) await files.remove(root + path);
      }
    }
    const manifest = { generator: "nyc", at: project.at, bearing: project.bearing,
      survey: sites ? { name, houses: placements(project, houses) } : undefined, template: "buildings/2/{z}/{x}/{y}.mvt",
      tiles: tiles.map(({ path, houses, forms, count, shadows, vertices, data }) => ({ path, houses, forms, instances: count, shadowInstances: shadows, vertices, bytes: data.length })) };
    await files.write(list, JSON.stringify(manifest, null, 2) + "\n");
    await files.write(name + ".project.json", JSON.stringify(project, null, 2) + "\n");
    console.log("Local building tiles: " + files.at(list));
  } else if (saved) {
    await files.remove(name + ".project.json");
    await files.remove(name + ".tiles/manifest.json");
  }
  for (const { z, models } of levels) {
    const parts = models.flatMap((m) => m.parts);
    const unique = new Set(parts.map((p) => p.form));
    console.log(`z${z}: ${parts.length} instances, ${unique.size} forms, ${Array.from(unique).reduce((n, f) => n + f.indices.length / 3, 0)} stored triangles.`);
  }
  const view = `${name}.z${zoom}.${yaw}.${pitch}${darkness ? ".dark-" + darkness : ""}.png`;
  await files.write(view, picture);
  console.log(`Saved: ${files.at(path)} and ${name}.z12.glb through ${name}.z17.glb. Keep ${textureNames.join(" and ")} beside the GLBs.`);
  if (viewer) {
    const url = new URL(import.meta.url.endsWith(".ts") ? "../architecture/view.html" : "./nyc-view.html", import.meta.url);
    const html = await readFile(url, "utf8");
    // A portable inspection copy. Only the validated name and base64
    // data enter the template: comments may contain arbitrary markup.
    const data = JSON.stringify({ name, language: viewer, houses: houses.length, images, recipe: Buffer.from(text).toString("base64"),
      zoom, darkness, lamps, ...viewerData(houses, levels) });
    await files.write(name + ".html", html.replace("__NYC_ASSETS__", data));
    console.log("3D " + files.at(name + ".html"));
  }
  console.log("PICTURE " + files.at(view));
}
