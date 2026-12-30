// The command an agent models with, one call a run:
//
//   immersive start --key KEY [--building way/123 --at lat,lon] [--site https://...]
//   immersive start --road "Name" --at lat,lon [--size 600x300] [--bearing 40]
//   immersive start --object "Name" --at lat,lon --size 12x12x20 [--bearing 40] [--described "a thing made up"]
//   immersive find '{"at": [lat, lon], "name": "..."}'
//   immersive <command> ['{"json": "arguments"}'] [--args arguments.json] [--file code=part.js]
//
// The words of an answer are printed, its pictures written to files whose
// paths are printed. Everything of a building is in its folder under `work/`,
// so the next command goes on from where the last one ended.

import { chmod, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type { LandmarkEntry, LandmarkJSON } from "../landmarks/LandmarkFolders.ts";
import { PhotoStore } from "../photos/PhotoStore.ts";
import { readJSON } from "../project/Files.ts";
import { pageRenderer } from "../render/Renders.ts";
import type { ToolResult } from "../tools/Content.ts";
import type { Environment } from "../tools/Environment.ts";
import { referenceKey } from "../tools/References.ts";
import { accepted, AgentTools, definitions } from "../tools/Tools.ts";
import { DiskFiles } from "./Disk.ts";
import { host, type SiteAccess } from "./Host.ts";
import { mapTone } from "./MapTone.ts";
import { nyc } from "./Nyc.ts";
import { block } from "./NycSurvey.ts";
import { publishArea, verifyArea } from "./NycAreaDelivery.ts";
import { areaView } from "./NycAreaView.ts";
import { nycArea } from "./NycArea.ts";
import { nycAreaSurvey } from "./NycAreaSurvey.ts";
import { nycReferences } from "./NycReferences.ts";
import { verifyBlock } from "./NycVerify.ts";
import { publishBlock } from "./NycPublish.ts";
import { nodeImaging } from "./NodeImaging.ts";
import { buildingsNear, farthest } from "./Find.ts";
import { finishedUnder, publish } from "./Publish.ts";
import { foundOnDisk, modelled, objectAt, tileCut, upload, type Sent } from "./Site.ts";
import { begin, beginObject, building, usePhotos, wholeOf, type Plot } from "./Task.ts";

import { roadProject, startRoad } from "./roads/Begin.ts";
import { roadCommand } from "./roads/Commands.ts";
import { type Job, jobFile } from "./roads/Job.ts";

const source = import.meta.url.endsWith(".ts");
const paintPage = new URL(source ? "../roads/paint.html" : "./paint.html", import.meta.url);
const roadHelp = new URL(source ? "../../docs/road-workflow.md" : "./road-workflow.md", import.meta.url);
const publicSite = "https://immersivemap.dev";
const work = resolve(import.meta.dirname, "../../work");
const accessFile = "access.json", batchesFile = "batches.json";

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
    if (word === "--local") { options.set("local", "yes"); continue; }
    const value = rest[++i];
    if (value === undefined) throw new Error(`${word} needs a value.`);
    if (word === "--args") args = { ...args, ...argumentsOf(await readFile(value, "utf8")) };
    else if (word === "--file") {
      const m = /^(\w+)=(.+)$/.exec(value);
      if (!m) throw new Error("--file is an argument's name and the file it is read from: --file code=part.js");
      args[m[1]!] = await readFile(m[2]!, "utf8");
    } else if (["--key", "--site", "--building", "--object", "--at", "--size", "--bearing", "--described", "--road", "--cells"].includes(word)) options.set(word.slice(2), value);
    else throw new Error(`No option ${word}.`);
  }
  return { command, args, options };
}

/** The site's address as it may be used: over https, or this machine's own. */
export function siteAddress(given: string): string {
  const url = new URL(given);
  if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("The site's address begins with https://");
  return url.origin;
}

function help(): string {
  const lines = definitions.map((t) => {
    const { properties = {}, required = [] } = t.inputSchema as { properties?: Record<string, unknown>; required?: string[] };
    return `${t.name}\n  ${t.description}\n  Arguments: ${Object.keys(properties).length ? JSON.stringify(properties) + (required.length ? ` Required: ${required.join(", ")}.` : "") : "none"}`;
  });
  return "immersive start --key KEY [--building way/123 --at lat,lon]\n  Keep the prompt's key for all models. Once the key is kept, --key may be left out.\n  Model colours are local to each project. Use photo_colour and add_colour to match a material.\n\n"
    + "immersive map_tone --args tone.json\n  Make pale copies of local model tiles under work/. Supply tiles (paths), models (exact archive IDs) and output (new folder). Use flatGlass for models that keep original materials and use one glass colour. See docs/map-tone.md. Nothing is sent.\n\n"
    + "immersive nyc --file recipe=examples/orchard.nyc\n  Build local stylized New York houses from .nyc recipes. Use immersive nyc_help for rules and examples.\n\n"
    + 'immersive nyc_block \'{"name":"williamsburg","at":[40.7174,-73.9578],"radius":85}\'\n  Make a local recipe and six levels (z12 through z17) for simple NYC footprints on the map.\n\n'
    + 'immersive nyc_references \'{"name":"williamsburg"}\'\n  Look up OSM tags and archive photos by exact building id for a surveyed block.\n\n'
    + 'immersive nyc_publish or nyc_remove with name\n  Publish finished local geometry or withdraw a surveyed block only when requested. nyc_publish with check:true verifies the files offline.\n\n'
    + "immersive nyc_verify with name\n  Compare the receipt and every surveyed model with the public building tiles. No key needed.\n\n"
    + "immersive nyc_area_survey with name and boundary\n  Survey an NYC polygon of [latitude, longitude] points after start. See nyc_help for a complete example.\n\n"
    + "immersive nyc_area with name, then nyc_area_view with name and at or osm\n  Build the district locally. Inspect both directions at zooms 15 to 17. Overview zooms keep ordinary blocks.\n\n"
    + "immersive nyc_area_publish with name and check:true\n  Check the local district offline. Only on request, omit check to publish or use nyc_area_remove to withdraw it.\n\n"
    + "immersive nyc_area_verify with name\n  Verify all published district tiles and footprint replacements and print the map link. No key needed.\n\n"
    + 'immersive start --road "Name" --at lat,lon [--size LENGTHxWIDTH] [--file model=place.road.json] [--local]\n  Begin or resume roads, a bridge or a junction. Use immersive road_help for tools, survey, review and publication.\n\n'
    + "immersive start --object \"Name\" --at lat,lon --size LENGTHxWIDTHxHEIGHT [--bearing DEGREES] [--described \"WORDS\"]\n  Begin an object that is no building and replaces none: a monument, a fountain, a sculpture. No bridges: they are of the roads. --at is its middle, --size metres, --bearing the compass bearing its length runs along (0, north, by default). Give it again, at the same place, with another size to correct that. Another place is another object. --described makes it a thing the person wants to stand there, in their words: it is modelled from them and from no photo.\n\n"
    + `find\n  The buildings round a place, each with its OSM id, its name, and whether the map has a model of it. \`at\` [latitude, longitude], \`name\` words of its name or address, \`radius\` metres (150 by default, ${farthest} at most).\n\n`
    + "use_photos\n  After finish_references: set the imported photos about the building, to model it from. Again after any later import.\n  Arguments: none\n\n"
    + `${lines.join("\n\n")}\n\nupload\n  Send the accepted model to the map again, if sending it after finish failed.\n  Arguments: none\n\n`
    + "publish\n  With --road, publish the reviewed road. For buildings, give folder to send finished buildings together: every one under a folder that finish accepted, in batches of as many as the site lets the account send. Says what came of each building. "
    + "Run again, it goes on from where it was: what is on the map already is not sent twice, what was refused is tried again. Hundreds of models take long: run it in the background, or again when it is cut short.\n"
    + "  Arguments: `folder`, where the models are (all begun here when left out); `check` true to only say what would be sent and what would not, and why.\n\n"
    + "Arguments are one JSON object: immersive view_photo '{\"photo\": 3}'. A long text comes from a file: immersive set_part '{\"name\": \"body\", \"zoom\": 13}' --file code=body.js\n"
    + "Where the shell spoils the quotes (cmd, PowerShell), the arguments come from a file too: immersive view_photo --args arguments.json\n"
    + "With several buildings begun here, name one by its folder in work/: --building way-123.";
}

/** The folders of what is begun: a building's by its OSM id, an object's by the site's name of it. */
const begunFolder = /^((way|relation|node)-\d+|object-\d+-\d+-[a-z0-9-]+)$/;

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
  throw new Error(all.length ? `Several buildings are begun here, name one: --building ${all.join(" or ")}` : "No building is begun here: immersive start --key KEY");
}

function environment(folder: string): Environment {
  const files = new DiskFiles(folder), imaging = nodeImaging();
  return { files, imaging, renderer: pageRenderer, photos: new PhotoStore(files, imaging), tileCut, foundReferences: foundOnDisk(files) };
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

const next = "1. Find its photos: search_references in the archive first, then in the other sources, import_references the good ones from every side, review_reference_frames, finish_references.\n"
  + "2. use_photos, then get_task, and follow it through the first complete preview. Call finish again to publish only when the person asks.\n"
  + "immersive help tells every command.";

/** Whether a name is a bridge's: its first or its last word says so ("Pont Neuf", "Tower Bridge"), and not one in the middle, as of a monument to a bridge's builders. */
export function isBridge(name: string): boolean {
  const words = name.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  return [words[0], words.at(-1)].some((w) => !!w && /^(\p{L}*bridge|\p{L}*viaduct|\p{L}*overpass|\p{L}*brücke|\p{L}*brug|pont|ponte|puente|most|мост|путепровод|виадук|эстакада|міст)$/u.test(w));
}

/** An object begun, what the map's data has no building for. */
async function startObject(options: ReadonlyMap<string, string>, at: { lat: number; lon: number }): Promise<void> {
  const name = options.get("object")!.trim(), size = options.get("size");
  if (!size && options.has("bearing")) throw new Error("--bearing goes with --size: --size 30x18x10 --bearing 40");
  if (isBridge(name)) throw new Error("A bridge belongs to the roads. Continue with immersive start --road NAME --at latitude,longitude and immersive road_help.");
  const words = options.get("described")?.trim();
  if (words === "") throw new Error("--described is what the person wants to stand there, in their words.");
  const plot = size ? plotOf(size, options.get("bearing")) : null, there = await objectAt(name, at.lat, at.lon);
  const folder = join(work, referenceKey(`object/${there.id}`)), { entry, resized } = await beginObject(environment(folder), name, there, plot, words), made = (await readJSON<LandmarkJSON>(new DiskFiles(folder), `${entry.folder}landmark.json`))?.object?.described;
  // What the map draws already would be drawn twice.
  const stands = (await buildingsNear(tileCut, there.centre[1], there.centre[0], 60)).filter((b) => b.far < b.across / 2);
  if (stands.length) {
    console.log(`BE SURE OF IT: the map's data has this at the very place: ${stands.map((b) => `${b.osm} "${b.label}", ${Math.round(b.across)} m across`).join("; ")}. If that is what is to be modelled, the object would stand in it and both be drawn: `
      + `immersive start --building ${stands[0]!.osm} --at ${stands[0]!.lat.toFixed(6)},${stands[0]!.lon.toFixed(6)} instead. If the object stands on it or beside it, go on.`);
  }
  console.log(`"${entry.name}", an object that is no building and replaces none, is begun in ${folder}.${there.yours ? " The map has a model of it by this person, which the new one will replace." : ""}\n`
    + (resized ? `Its size is set anew: ${made ? "" : "call use_photos again if it was called before, and "}look at view_above.\n` : "")
    + (made ? "It is a thing made up: no photo is searched for. Call get_task, and follow it through the first complete preview. Call finish again to publish only when the person asks.\nimmersive help tells every command." : next));
}

/** The key kept for the commands after it, once the site takes it, and the building begun when one is named. */
async function start(access: SiteAccess, options: ReadonlyMap<string, string>): Promise<boolean> {
  const osm = options.get("building"), at = options.get("at") === undefined ? null : place(options.get("at")!.split(",").map(Number));
  if (osm !== undefined && !/^(way|relation|node)\/\d+$/.test(osm)) throw new Error("--building is its OSM id: way/123");
  const object = options.get("object");
  if (osm !== undefined && object !== undefined) throw new Error("Name a building or an object, not both.");
  if (object !== undefined && (!object.trim() || !at)) throw new Error("An object is begun by its name and the place of its middle: --object \"Name\" --at latitude,longitude");
  if (osm && !at) throw new Error("Say where the building is too: --at latitude,longitude, as find gives them.");
  await modelled([osm ?? "way/1"]);
  await keep(access);
  if (object !== undefined && at) {
    await startObject(options, at);
    return true;
  }
  if (!osm || !at) {
    console.log("The key is good. Follow the person's request. If the place or subject is missing ask what they want to model and where. Choose the tools yourself. Show the result in chat. Publish only on request.\n"
      + "Road, bridge, cycle path or junction: immersive start --road \"Name\" --at latitude,longitude and immersive road_help.\n"
      + "For a building use "
      + "immersive find '{\"at\": [latitude, longitude], \"name\": \"words of its name\"}'\n"
      + "What is no building (a monument, a fountain, a sculpture) is begun as an object: immersive start --object \"Name\" --at latitude,longitude --size LENGTHxWIDTHxHEIGHT");
    return true;
  }
  // One that stands in another, or has others in it, is modelled whole.
  const { group } = await wholeOf(environment(work), osm, at.lon, at.lat), whole = group[0]!.id, whose = Object.values(await modelled(group.map((b) => b.id)));
  if (whose.includes("other")) throw new Error("The map has a model of this building already, by someone else. Only its author can replace it: stop here and tell the person.");
  const folder = join(work, referenceKey(whole));
  await mkdir(folder, { recursive: true });
  const entry = await begin(environment(folder), whole, at.lon, at.lat);
  console.log(`"${entry.name}" (${whole}) is begun in ${folder}.${whose.includes("yours") ? " The map has a model of it by this person, which the new one will replace." : ""}\n`
    + next);
  return true;
}

function place(given: unknown): { lat: number; lon: number } {
  const [lat, lon] = Array.isArray(given) ? (given as unknown[]) : [];
  if (typeof lat !== "number" || typeof lon !== "number" || !(Math.abs(lat) <= 85) || !(Math.abs(lon) <= 180)) throw new Error("A place is its latitude and longitude.");
  return { lat, lon };
}

async function find(args: Record<string, unknown>): Promise<boolean> {
  const { lat, lon } = place(args["at"]), radius = typeof args["radius"] === "number" ? Math.max(10, Math.min(farthest, args["radius"])) : 150;
  const near = await buildingsNear(tileCut, lat, lon, radius, typeof args["name"] === "string" ? args["name"] : "");
  if (near.length === 0) throw new Error(`The map's data has no building within ${radius} m of there: check the place, or give a larger radius.`);
  const whose = await modelled(near.map((b) => b.osm));
  const has = { yours: "; the map has this person's model of it, which can be replaced", other: "; HAS A MODEL by someone else, cannot be modelled" };
  console.log(near.map((b) => `${b.osm} "${b.label}" --at ${b.lat.toFixed(6)},${b.lon.toFixed(6)}: ${Math.round(b.far)} m away, ${Math.round(b.across)} m across${b.height ? `, ${Math.round(b.height)} m tall` : ""}${whose[b.osm] ? has[whose[b.osm]!] : ""}`).join("\n")
    + "\nBe sure it is the building the person means (ask when two could be), then: immersive start --building way/123 --at latitude,longitude");
  return true;
}

/** What the model is sent to the map as. */
async function sentAs(env: Environment, entry: LandmarkEntry, folder: string): Promise<Sent> {
  const { object, name, centre } = (await readJSON<LandmarkJSON>(env.files, `${entry.folder}landmark.json`))!;
  return object ? { object: name, at: `${centre[1]},${centre[0]}` } : { building: basename(folder).replace("-", "/") };
}

async function keep(access: SiteAccess) {
  await mkdir(work, { recursive: true });
  await writeFile(join(work, accessFile), JSON.stringify(access), { mode: 0o600 });
  await chmod(join(work, accessFile), 0o600);
}

/** Every finished model under a folder sent to the map, in batches. */
async function publishAll(access: SiteAccess, args: Record<string, unknown>): Promise<boolean> {
  const { folder = work, check = false } = args;
  if (typeof folder !== "string" || typeof check !== "boolean") throw new Error("publish takes `folder`, a path, and `check`, true or false.");
  const { ready, not } = await finishedUnder(folder);
  for (const { what, why } of not) console.log(`NOT TO BE SENT ${what}: ${why}`);
  console.log(`${ready.length} finished models in ${resolve(folder)}${not.length ? `, ${not.length} more that cannot be sent` : ""}.`);
  if (check) {
    for (const m of ready) console.log(`${m.osm} "${m.name}"` + (m.also ? " with " + m.also.join(", ") : ""));
    console.log("Nothing was sent.");
    return not.length === 0;
  }
  if (!ready.length) return false;
  const { sent, before, refused, left } = await publish(ready, access.site, new DiskFiles(work), batchesFile, (line) => console.log(line));
  console.log(`On the public map: ${sent} sent now, ${before} before. Refused: ${refused}. Left: ${left}.${left ? " Run the same command again to go on." : ""}${refused ? " Mend the refused ones by what is said of each, finish them, and run it again." : ""}`);
  return refused + left + not.length === 0;
}

async function run(line: readonly string[]): Promise<boolean> {
  const { command, args, options } = await readLine(line);
  if (command === "help") {
    console.log(help());
    return true;
  }
  if (command === "map_tone") {
    if (options.size) throw new Error("Give the map tone arguments in one JSON object.");
    console.log(JSON.stringify(await mapTone(new DiskFiles(work), args)));
    return true;
  }
  if (command === "nyc_help") {
    console.log(await readFile(new URL(source ? "../../docs/nyc.md" : "./nyc.md", import.meta.url), "utf8"));
    return true;
  }
  if (command === "nyc_area_verify") {
    if (options.size) throw new Error("Give only the area name.");
    await verifyArea(new DiskFiles(join(work, "nyc")), publicSite, args);
    return true;
  }
  if (command === "nyc_area_view") {
    if (options.size) throw new Error("Give only JSON arguments for nyc_area_view.");
    await areaView(new DiskFiles(join(work, "nyc")), args, nodeImaging());
    return true;
  }
  if (command === "nyc_area") {
    if (options.size) throw new Error("Give only JSON arguments for nyc_area.");
    await nycArea(new DiskFiles(join(work, "nyc")), args);
    return true;
  }
  if (command === "nyc_verify") {
    if (options.size) throw new Error("Give the NYC block name in JSON only.");
    await verifyBlock(new DiskFiles(join(work, "nyc")), publicSite, args);
    return true;
  }
  if (command === "nyc_block") {
    if (options.size) throw new Error("nyc_block accepts JSON arguments only.");
    const files = new DiskFiles(join(work, "nyc")), survey = await block(files, args);
    await nyc(files, survey.args, nodeImaging(), survey.sites);
    return true;
  }
  if (command === "nyc") {
    if (options.size) throw new Error("nyc is local. Give JSON arguments and --file recipe=street.nyc only.");
    await nyc(new DiskFiles(join(work, "nyc")), args, nodeImaging());
    return true;
  }
  if (command === "road_help") {
    console.log(await readFile(roadHelp, "utf8"));
    return true;
  }
  if (["building", "object", "road"].filter((key) => options.has(key)).length > 1) throw new Error("Name only one project.");
  if (options.has("local") && (command !== "start" || !options.has("road") || options.has("key") || options.has("site")))
    throw new Error("Use --local only with start --road, without --key or --site.");
  if (options.has("site") && !(command === "start" && options.has("key"))) throw new Error("Use --site with start --key.");
  if (options.has("cells") && !(command === "start" && options.has("road"))) throw new Error("Use --cells with start --road.");
  const batch = command === "publish" && ("folder" in args || "check" in args);
  if (command === "publish" && (options.has("building") || options.has("object") || (batch && options.has("road"))))
    throw new Error("Use publish with --road for a road or with folder for a batch of buildings.");
  const sendsArea = command === "nyc_area_publish" || command === "nyc_area_remove";
  const sendsBlock = command === "nyc_publish" || command === "nyc_remove" || sendsArea;
  if (sendsBlock && options.size) throw new Error("Give the NYC project name and target in JSON only.");
  if (command === "nyc_area_publish" && args.check === true) {
    await publishArea(new DiskFiles(join(work, "nyc")), "", args, false);
    return true;
  }
  if (command === "nyc_publish" && args.check === true) {
    await publishBlock(new DiskFiles(join(work, "nyc")), "", args, false);
    return true;
  }
  const references = command === "nyc_references" || command === "nyc_area_survey";
  if (references && options.size) throw new Error("Give the NYC survey arguments in JSON only.");
  const roads = batch || sendsBlock || references || command === "start" || command === "find" ? null : await roadProject(work, options, begunFolder);
  const local = options.has("local") || (roads && (await readJSON<Job>(new DiskFiles(roads), jobFile))?.site === null);
  const kept = local ? null : await readFile(join(work, accessFile), "utf8").then((t) => JSON.parse(t) as SiteAccess, () => null);
  const access: SiteAccess = command === "start" && options.has("key") ? { site: siteAddress(options.get("site") ?? publicSite), key: options.get("key")! } : kept ?? { site: publicSite, key: "" };
  if (!local && !access.key) throw new Error("Give the key of the prompt: immersive start --key KEY");
  host(() => access);
  if (references) {
    await (command === "nyc_references" ? nycReferences : nycAreaSurvey)(new DiskFiles(join(work, "nyc")), args);
    return true;
  }
  if (sendsArea) {
    await publishArea(new DiskFiles(join(work, "nyc")), access.site, args, command === "nyc_area_remove");
    return true;
  }
  if (sendsBlock) {
    await publishBlock(new DiskFiles(join(work, "nyc")), access.site, args, command === "nyc_remove");
    return true;
  }
  if (command === "start" && options.has("road")) {
    await startRoad(work, options, args, access);
    if (!local && options.has("key")) await keep(access);
    return true;
  }
  if (roads) return roadCommand(roads, environment(roads), access, command, args, paintPage, show);
  if (command === "start") return await start(access, options);
  if (command === "find") return await find(args);
  if (command === "publish") return await publishAll(access, args);
  const folder = await folderOf(options);
  const env = environment(folder), entry = await building(env);
  if (!entry) throw new Error("The building's folder is not whole: run start again.");
  const send = async () => console.log(`On the public map: ${await upload(env.files, entry, await sentAs(env, entry, folder))}`);
  if (command === "upload") {
    if (!entry.accepted) throw new Error("The model is not finished: call finish until it accepts it.");
    await send();
    return true;
  }
  if (command === "use_photos") {
    console.log(`${await usePhotos(env, entry)} photos are set about the building. Now get_task.`);
    return true;
  }
  const result = await new AgentTools(env, entry).call(command, args);
  await show(result, folder);
  if (command === "finish" && accepted(result)) await send();
  return !result.isError;
}

export async function main(line: readonly string[]): Promise<void> {
  let ok = false;
  try {
    ok = await run(line);
  } catch (e) {
    // Why a request failed is in the error's cause.
    const cause = e instanceof Error && e.cause instanceof Error ? ` (${e.cause.message})` : "";
    console.error(`${e instanceof Error ? e.message : String(e)}${cause}`);
  }
  // A connection kept alive would hold the process open.
  process.exit(ok ? 0 : 1);
}
