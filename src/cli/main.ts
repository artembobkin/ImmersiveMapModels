// The command an agent models with, one call a run:
//
//   immersive find '{"at": [lat, lon], "name": "..."}' --file osm=map.json
//   immersive start --building way/123 --at lat,lon --file osm=map.json
//   immersive start --object "Name" --at lat,lon --size 12x12x20 [--bearing 40] [--described "a thing made up"]
//   immersive <command> ['{"json": "arguments"}'] [--args arguments.json] [--file code=part.js]
//
// The words of an answer are printed, its pictures written to files whose
// paths are printed. Everything of a building is in its folder under `work/`,
// so the next command goes on from where the last one ended. No command asks
// the network for anything: what a model is made from is given as files.

import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { LandmarkJSON } from "../landmarks/LandmarkFolders.ts";
import { keepMap, keptMap, mapAround, readMapData } from "../osm/MapData.ts";
import { PhotoStore } from "../photos/PhotoStore.ts";
import { readJSON } from "../project/Files.ts";
import { pageRenderer } from "../render/Renders.ts";
import type { ToolResult } from "../tools/Content.ts";
import type { Environment } from "../tools/Environment.ts";
import { referenceKey } from "../tools/References.ts";
import { AgentTools, definitions } from "../tools/Tools.ts";
import { toolsetList } from "../toolsets/Toolsets.ts";
import { DiskFiles } from "./Disk.ts";
import { nodeImaging } from "./NodeImaging.ts";
import { buildingsNear, farthest } from "./Find.ts";
import { begin, beginBlock, blockAt, beginObject, building, objectAt, usePhotos, wholeOf, type Plot } from "./Task.ts";

const work = resolve(import.meta.dirname, "../../work");

interface Asking {
  command: string;
  args: Record<string, unknown>;
  options: Map<string, string>;
}

/** Arguments as JSON, an object. A shell of Windows takes the quotes out of what is given on its line, so the way round that is said. */
function argumentsOf(json: string): Record<string, unknown> {
  let given: unknown;
  try {
    given = JSON.parse(json.replace(/^\uFEFF/, ""));
  } catch (e) {
    throw new Error(`The arguments are not JSON as they came here: ${json.slice(0, 200)}\nIf the shell took their quotes away, write them to a file and give it: --args arguments.json`, { cause: e });
  }
  if (!given || typeof given !== "object" || Array.isArray(given)) throw new Error("The arguments are one JSON object.");
  return given as Record<string, unknown>;
}

/** The command line read: the command, its arguments as JSON or a file of it (`--args`), a long one out of a file (`--file code=part.js`), and the command's own options. */
export async function readLine(line: readonly string[]): Promise<Asking> {
  const [command = "help", ...rest] = line, options = new Map<string, string>();
  let args: Record<string, unknown> = {};
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i]!;
    if (!word.startsWith("--")) {
      args = { ...args, ...argumentsOf(word) };
      continue;
    }
    const value = rest[++i];
    if (value === undefined) throw new Error(`${word} needs a value.`);
    if (word === "--args") args = { ...args, ...argumentsOf(await readFile(value, "utf8")) };
    else if (word === "--file") {
      const m = /^(\w+)=(.+)$/.exec(value);
      if (!m) throw new Error("--file is an argument's name and the file it is read from: --file code=part.js");
      args[m[1]!] = await readFile(m[2]!, "utf8");
    } else if (["--building", "--block", "--without", "--object", "--at", "--size", "--bearing", "--described"].includes(word)) options.set(word.slice(2), value);
    else throw new Error(`No option ${word}.`);
  }
  return { command, args, options };
}

function help(): string {
  const lines = definitions.map((t) => {
    const { properties = {}, required = [] } = t.inputSchema as { properties?: Record<string, unknown>; required?: string[] };
    return `${t.name}\n  ${t.description}\n  Arguments: ${Object.keys(properties).length ? JSON.stringify(properties) + (required.length ? ` Required: ${required.join(", ")}.` : "") : "none"}`;
  });
  return `Everything here works on this computer and asks the network for nothing. What a model is made from is given as files: the map's data, photos, a picture from above.

THE MAP'S DATA is a file of what stands and runs round the place: OpenStreetMap's JSON (Overpass: [out:json];(way(around:400,LAT,LON)[building];relation(around:400,LAT,LON)[building];way(around:400,LAT,LON)["building:part"];way(around:400,LAT,LON)[highway];);out geom;) or GeoJSON with ids "way/123". Give it with --file osm=map.json.

find --file osm=map.json
  The buildings round a place, each with its OSM id and its name. \`at\` [latitude, longitude], \`name\` words of its name or address, \`radius\` metres (150 by default, ${farthest} at most).

start --building way/123 --at lat,lon --file osm=map.json
  Begin a building in a folder of its own under work/. Its surroundings are kept there. Given again, it goes on with one begun before: without the file, or with a newer one for its surroundings.

start --block way/123 --at lat,lon --file osm=map.json [--without way/4,way/5]
  Begin a whole block of ordinary houses as one model: the house named and all that stand wall to wall with it, with their courtyards. Any house of the block names it. It says which that touch it are left out, and why. --without leaves out others, a famous building for one.

start --object "Name" --at lat,lon --size LENGTHxWIDTHxHEIGHT [--bearing DEGREES] [--described "WORDS"] [--file osm=map.json]
  Begin an object that is no building: a monument, a fountain, a sculpture. --at is its middle, --size metres, --bearing the compass bearing its length runs along (0, north, by default). Give it again, at the same place, with another size to correct that. Another place is another object. --described makes it a thing the person wants to stand there, in their words: it is modelled from them and from no photo.

use_photos
  After finish_references: set the imported photos about the building, to model it from. Again after any later import.
  Arguments: none

${lines.join("\n\n")}

Arguments are one JSON object: immersive view_photo '{"photo": 3}'. A long text comes from a file: immersive set_part '{"name": "body", "zoom": 13}' --file code=body.js
Where the shell spoils the quotes (cmd, PowerShell), the arguments come from a file too: immersive view_photo --args arguments.json
With several buildings begun here, name one by its folder in work/: --building way-123.`;
}

/** The folders of what is begun: a building's by its OSM id, an object's by its place and its name. */
const begunFolder = /^((block-)?(way|relation|node)-\d+|object-\d+-\d+-[a-z0-9-]+)$/;

/** The folder of the building meant: the one named, else the only one. */
async function folderOf(options: ReadonlyMap<string, string>): Promise<string> {
  const begun = await readdir(work).catch(() => [] as string[]);
  const named = (options.get("building") ?? options.get("object"))?.replace("/", "-");
  if (named) {
    if (!begun.includes(named)) throw new Error(`Nothing named ${named} is begun here. Name it by its folder in work/: ${begun.filter((n) => begunFolder.test(n)).join(", ") || "there is none"}.`);
    return join(work, named);
  }
  const all = begun.filter((n) => begunFolder.test(n));
  if (all.length === 1) return join(work, all[0]!);
  throw new Error(all.length ? `Several buildings are begun here, name one: --building ${all.join(" or ")}` : "No building is begun here: immersive start --building way/123 --at latitude,longitude --file osm=map.json");
}

function environment(folder: string): Environment {
  const files = new DiskFiles(folder), imaging = nodeImaging();
  return { files, imaging, renderer: pageRenderer, photos: new PhotoStore(files, imaging), map: () => keptMap(files), open: async (path) => new Uint8Array(await readFile(path)) };
}

/** An answer printed, its pictures as files. */
async function show(result: ToolResult, folder: string): Promise<void> {
  const shown = join(folder, "shown");
  await mkdir(shown, { recursive: true });
  let next = (await readdir(shown)).length;
  for (const c of result.content) {
    if (c.type === "text") console.log(c.text);
    else {
      const path = join(shown, `${String(++next).padStart(4, "0")}.${c.mimeType === "image/png" ? "png" : "jpg"}`);
      await writeFile(path, Buffer.from(c.data, "base64"));
      console.log(`PICTURE, open it and look: ${path}`);
    }
  }
}

/** An object's size as it is given, "12x12x20", with the bearing of its length. */
export function plotOf(size: string, bearing = "0"): Plot {
  const m = /^(\d+(?:\.\d+)?)[x×](\d+(?:\.\d+)?)[x×](\d+(?:\.\d+)?)$/i.exec(size.replace(/\s+/g, "")), turn = Number(bearing);
  const [length = 0, width = 0, height = 0] = (m?.slice(1) ?? []).map(Number);
  if (!(length >= 1 && width >= 1 && height >= 1 && height <= 1000)) throw new Error("--size is the object's length, width and height in metres, each 1 or more: --size 12x12x20");
  if (!bearing.trim() || !Number.isFinite(turn)) throw new Error("--bearing is the compass bearing its length runs along, in degrees from north: --bearing 40");
  return { length, width, height, bearing: turn };
}

const next = `1. use_toolset, before anything else: choose what it is modelled with.\n${toolsetList}\n`
  + "2. Find its photos yourself, from every side, save them to files, look at them and import_photos them. Then review_reference_frames and finish_references.\n"
  + "3. use_photos, then get_task, and follow it to the end.\n"
  + "immersive help tells every command.";

/** An object begun, what the map's data has no building for. */
async function startObject(options: ReadonlyMap<string, string>, at: { lat: number; lon: number }, osm: unknown): Promise<void> {
  const name = options.get("object")!.trim(), size = options.get("size");
  if (!size && options.has("bearing")) throw new Error("--bearing goes with --size: --size 30x18x10 --bearing 40");
  const words = options.get("described")?.trim();
  if (words === "") throw new Error("--described is what the person wants to stand there, in their words.");
  const plot = size ? plotOf(size, options.get("bearing")) : null, there = objectAt(name, at.lat, at.lon), map = osm === undefined ? null : readMapData(osm);
  const folder = join(work, referenceKey(`object/${there.id}`)), env = environment(folder), { entry, resized } = await beginObject(env, name, there, plot, words);
  const made = (await readJSON<LandmarkJSON>(env.files, `${entry.folder}landmark.json`))?.object?.described;
  if (map) {
    await keepMap(env.files, mapAround(map, at.lat, at.lon, 600));
    // What stands there already would be drawn twice.
    const stands = buildingsNear(map, at.lat, at.lon, 60).filter((b) => b.far < b.across / 2);
    if (stands.length) {
      console.log(`BE SURE OF IT: the map's data has this at the very place: ${stands.map((b) => `${b.osm} "${b.label}", ${Math.round(b.across)} m across`).join("; ")}. If that is what is to be modelled: `
        + `immersive start --building ${stands[0]!.osm} --at ${stands[0]!.lat.toFixed(6)},${stands[0]!.lon.toFixed(6)} with the same file instead. If the object stands on it or beside it, go on.`);
    }
  }
  console.log(`"${entry.name}", an object that is no building and replaces none, is begun in ${folder}.\n`
    + (resized ? `Its size is set anew: ${made ? "" : "call use_photos again if it was called before, and "}look at view_above.\n` : "")
    + (made ? "It is a thing made up: no photo is looked for. Call use_toolset, then get_task, and follow it to the end.\nimmersive help tells every command." : next));
}

/** A building or an object begun, or gone on with. */
async function start(options: ReadonlyMap<string, string>, args: Record<string, unknown>): Promise<boolean> {
  const osm = options.get("building"), at = options.get("at") === undefined ? null : place(options.get("at")!.split(",").map(Number));
  if (osm !== undefined && !/^(way|relation|node)\/\d+$/.test(osm)) throw new Error("--building is its OSM id: way/123");
  const object = options.get("object");
  if (object !== undefined) {
    if (!object.trim() || !at) throw new Error("An object is begun by its name and the place of its middle: --object \"Name\" --at latitude,longitude");
    await startObject(options, at, args["osm"]);
    return true;
  }
  const inBlock = options.get("block");
  if (inBlock !== undefined) {
    if (!/^(way|relation)\/\d+$/.test(inBlock) || !at || args["osm"] === undefined) throw new Error("A block is begun by the OSM id of one of its houses, its place and the map's data: --block way/123 --at latitude,longitude --file osm=map.json");
    const map = readMapData(args["osm"]), found = blockAt(map, inBlock, at.lon, at.lat, (options.get("without") ?? "").split(",").filter(Boolean)), { whole, members, left } = found.block;
    const folder = join(work, `block-${referenceKey(whole.id)}`), env = environment(folder), before = await building(env);
    if (before) {
      console.log(`"${before.name}" was begun before in ${folder}. Go on with get_task.`);
      return true;
    }
    await mkdir(folder, { recursive: true });
    const entry = await beginBlock(env, map, found, at.lon, at.lat);
    console.log(`"${entry.name}", one model for ${members.length} houses (${members.map((b) => b.id).join(", ")}), is begun in ${folder}.\n`
      + (left.length ? `They touch it and are no part of it: ${left.map((l) => `${l.id} (${l.why})`).join("; ")}. Each is modelled by itself, or stays the map's.\n` : "") + next);
    return true;
  }
  if (!osm) throw new Error("Say what is to be modelled: start --building way/123, --block way/123 or --object \"Name\", with --at latitude,longitude. See immersive help.");
  if (!at) throw new Error("Say where the building is too: --at latitude,longitude, as find gives them.");
  const went = environment(join(work, referenceKey(osm))), before = await building(went);
  if (before) {
    if (args["osm"] !== undefined) await keepMap(went.files, mapAround(readMapData(args["osm"]), at.lat, at.lon, 600));
    console.log(`"${before.name}" (${osm}) was begun before in ${join(work, referenceKey(osm))}. Go on with get_task.`);
    return true;
  }
  if (args["osm"] === undefined) throw new Error("Give the map's data round the building: --file osm=map.json. See immersive help for what it is.");
  // One that stands in another, or has others in it, is modelled whole.
  const map = readMapData(args["osm"]), whole = wholeOf(map, osm, at.lon, at.lat).group[0]!.id, folder = join(work, referenceKey(whole));
  await mkdir(folder, { recursive: true });
  const entry = await begin(environment(folder), map, whole, at.lon, at.lat);
  console.log(`"${entry.name}" (${whole}) is begun in ${folder}.\n${next}`);
  return true;
}

function place(given: unknown): { lat: number; lon: number } {
  const [lat, lon] = Array.isArray(given) ? (given as unknown[]) : [];
  if (typeof lat !== "number" || typeof lon !== "number" || !(Math.abs(lat) <= 85) || !(Math.abs(lon) <= 180)) throw new Error("A place is its latitude and longitude.");
  return { lat, lon };
}

function find(args: Record<string, unknown>): boolean {
  const { lat, lon } = place(args["at"]), radius = typeof args["radius"] === "number" ? Math.max(10, Math.min(farthest, args["radius"])) : 150;
  if (args["osm"] === undefined) throw new Error("Give the map's data round the place: --file osm=map.json. See immersive help for what it is.");
  const near = buildingsNear(readMapData(args["osm"]), lat, lon, radius, typeof args["name"] === "string" ? args["name"] : "");
  if (near.length === 0) throw new Error(`The map's data given has no building within ${radius} m of there: check the place and the file, or give a larger radius.`);
  console.log(near.map((b) => `${b.osm} "${b.label}" --at ${b.lat.toFixed(6)},${b.lon.toFixed(6)}: ${Math.round(b.far)} m away, ${Math.round(b.across)} m across${b.height ? `, ${Math.round(b.height)} m tall` : ""}`).join("\n")
    + "\nBe sure it is the building the person means (ask when two could be), then: immersive start --building way/123 --at latitude,longitude with the same file");
  return true;
}

async function run(line: readonly string[]): Promise<boolean> {
  const { command, args, options } = await readLine(line);
  if (command === "help") {
    console.log(help());
    return true;
  }
  if (options.has("building") && options.has("object")) throw new Error("Name only one project.");
  if (command === "find") return find(args);
  if (command === "start") return start(options, args);
  if (command !== "use_photos" && !definitions.some((t) => t.name === command)) throw new Error(`No command ${command}. See immersive help.`);
  const folder = await folderOf(options);
  const env = environment(folder), entry = await building(env);
  if (!entry) throw new Error("The building's folder is not whole: run start again.");
  if (command === "use_photos") {
    console.log(`${await usePhotos(env, entry)} photos are set about the building. Now get_task.`);
    return true;
  }
  const result = await new AgentTools(env, entry).call(command, args);
  await show(result, folder);
  if (command === "finish" && result.content.some((c) => c.type === "text" && c.text.startsWith("Accepted"))) {
    console.log(`The finished model is in ${join(folder, entry.folder)}: model.glb of zoom 16, levels/ of the others, pieces/ for the map.`);
  }
  return !result.isError;
}

export async function main(line: readonly string[]): Promise<void> {
  let ok = false;
  try {
    ok = await run(line);
  } catch (e) {
    const cause = e instanceof Error && e.cause instanceof Error ? ` (${e.cause.message})` : "";
    console.error(`${e instanceof Error ? e.message : String(e)}${cause}`);
  }
  // A renderer kept warm would hold the process open.
  process.exit(ok ? 0 : 1);
}
