// A local tool, independent of the active road, landmark and access file.
import { readFile } from "node:fs/promises";
import { nycZooms, type NycZoom } from "../architecture/Compiler.ts";
import { exportStreet } from "../architecture/Export.ts";
import { planStreet } from "../architecture/Layout.ts";
import { masonryMaps, pixels, textureNames } from "../architecture/Materials.ts";
import { preview } from "../architecture/Preview.ts";
import { readStreet } from "../architecture/Recipe.ts";
import type { Imaging } from "../imaging/Images.ts";
import { readText } from "../project/Files.ts";
import type { DiskFiles } from "./Disk.ts";

async function png(imaging: Imaging, data: Uint8Array, w: number, h: number) {
  const canvas = imaging.surface(w, h);
  canvas.context.drawPicture(await imaging.fromPixels(data, w, h), 0, 0, w, h);
  return imaging.encode(canvas, "image/png");
}

export async function nyc(files: DiskFiles, args: Record<string, unknown>, imaging: Imaging) {
  const { name = "street", recipe, viewer, check = false, zoom = 16, yaw = -29, pitch = 24, size = 1200 } = args;
  for (const k of Object.keys(args)) if (!["name", "recipe", "viewer", "check", "zoom", "yaw", "pitch", "size"].includes(k))
    throw new Error(`Unknown NYC argument ${k}. See immersive nyc_help.`);
  if (typeof name !== "string" || !/^[a-z][a-z0-9_-]{0,47}$/.test(name) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(name))
    throw new Error("NYC name: 1-48 letters a-z, digits, - or _, starting with a letter. Avoid reserved file names.");
  if (typeof check !== "boolean" || !nycZooms.includes(zoom as NycZoom) ||
      typeof yaw !== "number" || !(Math.abs(yaw) <= 360) || typeof pitch !== "number" || !(pitch >= 0 && pitch <= 90) ||
      typeof size !== "number" || !Number.isInteger(size) || size < 320 || size > 2048)
    throw new Error("NYC: check is boolean, zoom 12-16, yaw -360 to 360, pitch 0 to 90 degrees, size 320 to 2048 pixels.");
  if (viewer !== undefined && viewer !== "en" && viewer !== "ru") throw new Error('NYC viewer language: "en" or "ru".');
  const path = name + ".nyc";
  const text = recipe === undefined ? await readText(files, path) : recipe;
  if (typeof text !== "string") throw new Error("Give a NYC recipe with --file recipe=examples/orchard.nyc or the name of one built here.");
  const houses = planStreet(readStreet(text));
  const levels = nycZooms.map((z) => ({ z, ...exportStreet(houses, z) }));
  for (const [i, h] of houses.entries()) {
    console.log(`${h.id} (${h.recipe}): ${h.width} x ${h.depth} m, ${h.floors} floors, ${h.bays} street bays. Triangles: ${levels.map((l) => "z" + l.z + " " + l.counts[i]).join(", ")}.`);
  }
  if (check) {
    console.log("Checked all levels. No files written.");
    return;
  }
  const maps = masonryMaps(), selected = levels.find((l) => l.z === zoom)!;
  const render = preview(selected.glb, maps);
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
  const view = `${name}.z${zoom}.${yaw}.${pitch}.png`;
  await files.write(view, picture);
  console.log(`Local only: ${files.at(path)} and ${name}.z12.glb through ${name}.z16.glb. Keep ${textureNames.join(" and ")} beside the GLBs.`);
  if (viewer) {
    const url = new URL(import.meta.url.endsWith(".ts") ? "../architecture/view.html" : "./nyc-view.html", import.meta.url);
    const html = await readFile(url, "utf8");
    // A portable inspection copy. Only the validated name and base64
    // data enter the template: comments may contain arbitrary markup.
    const [overview, ...meshes] = levels.map((l) => Buffer.from(l.glb).toString("base64"));
    const data = JSON.stringify({ name, language: viewer, houses: houses.length, images, recipe: Buffer.from(text).toString("base64"),
      zoom, overview, levels: meshes });
    await files.write(name + ".html", html.replace("__NYC_ASSETS__", data));
    console.log("3D " + files.at(name + ".html"));
  }
  console.log("PICTURE " + files.at(view));
}
