// The command an agent models a building with, one call a run:
//
//   immersive start --key KEY [--building way/123 --at lat,lon] [--site https://...]
//   immersive find '{"at": [lat, lon], "name": "..."}'
//   immersive <command> ['{"json": "arguments"}'] [--args arguments.json] [--file code=part.js]
//
// The words of an answer are printed, its pictures written to files whose
// paths are printed. Everything of a building is in its folder under `work/`,
// so the next command goes on from where the last one ended.

import { chmod, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { PhotoStore } from "../photos/PhotoStore.ts";
import { pageRenderer } from "../render/Renders.ts";
import type { ToolResult } from "../tools/Content.ts";
import type { Environment } from "../tools/Environment.ts";
import { referenceKey } from "../tools/References.ts";
import { accepted, AgentTools, definitions } from "../tools/Tools.ts";
import { DiskFiles } from "./Disk.ts";
import { host, type SiteAccess } from "./Host.ts";
import { nodeImaging } from "./NodeImaging.ts";
import { buildingsNear, farthest } from "./Find.ts";
import { finishedUnder, publish } from "./Publish.ts";
import { foundOnDisk, modelled, paletteAt, tileCut, upload } from "./Site.ts";
import { begin, building, usePhotos, wholeOf } from "./Task.ts";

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
    const value = rest[++i];
    if (value === undefined) throw new Error(`${word} needs a value.`);
    if (word === "--args") args = { ...args, ...argumentsOf(await readFile(value, "utf8")) };
    else if (word === "--file") {
      const m = /^(\w+)=(.+)$/.exec(value);
      if (!m) throw new Error("--file is an argument's name and the file it is read from: --file code=part.js");
      args[m[1]!] = await readFile(m[2]!, "utf8");
    } else if (["--key", "--site", "--building", "--at"].includes(word)) options.set(word.slice(2), value);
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
  return "immersive start --key KEY [--building way/123 --at lat,lon]\n  Keep the prompt's key, and begin the building, or go on with it. Once the key is kept, --key may be left out.\n\n"
    + `find\n  The buildings round a place, each with its OSM id, its name, and whether the map has a model of it. \`at\` [latitude, longitude], \`name\` words of its name or address, \`radius\` metres (150 by default, ${farthest} at most).\n\n`
    + "use_photos\n  After finish_references: set the imported photos about the building, to model it from. Again after any later import.\n  Arguments: none\n\n"
    + `${lines.join("\n\n")}\n\nupload\n  Send the accepted model to the map again, if sending it after finish failed.\n  Arguments: none\n\n`
    + "publish\n  Send many finished models to the map in one go: every one under a folder that finish accepted, in batches of as many as the site lets the account send. Says what came of each building. "
    + "Run again, it goes on from where it was: what is on the map already is not sent twice, what was refused is tried again. Hundreds of models take long: run it in the background, or again when it is cut short.\n"
    + "  Arguments: `folder`, where the models are (all begun here when left out); `check` true to only say what would be sent and what would not, and why.\n\n"
    + "Arguments are one JSON object: immersive view_photo '{\"photo\": 3}'. A long text comes from a file: immersive set_part '{\"name\": \"body\", \"zoom\": 13}' --file code=body.js\n"
    + "Where the shell spoils the quotes (cmd, PowerShell), the arguments come from a file too: immersive view_photo --args arguments.json\n"
    + "With several buildings begun here, name one: --building way-123.";
}

/** The folder of the building meant: the one named, else the only one. */
async function folderOf(options: ReadonlyMap<string, string>): Promise<string> {
  const begun = await readdir(work).catch(() => [] as string[]);
  const named = options.get("building")?.replace("/", "-");
  if (named) {
    if (!begun.includes(named)) throw new Error(`No building ${named} is begun here.`);
    return join(work, named);
  }
  const all = begun.filter((n) => /^(way|relation|node)-\d+$/.test(n));
  if (all.length === 1) return join(work, all[0]!);
  throw new Error(all.length ? `Several buildings are begun here, name one: --building ${all.join(" or ")}` : "No building is begun here: immersive start --key KEY");
}

function environment(folder: string): Environment {
  const files = new DiskFiles(folder), imaging = nodeImaging();
  return { files, imaging, renderer: pageRenderer, photos: new PhotoStore(files, imaging), tileCut, paletteAt, foundReferences: foundOnDisk(files) };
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

/** The key kept for the commands after it, once the site takes it, and the building begun when one is named. */
async function start(access: SiteAccess, options: ReadonlyMap<string, string>): Promise<boolean> {
  const osm = options.get("building"), at = options.get("at") === undefined ? null : place(options.get("at")!.split(",").map(Number));
  if (osm !== undefined && !/^(way|relation|node)\/\d+$/.test(osm)) throw new Error("--building is its OSM id: way/123");
  if (osm && !at) throw new Error("Say where the building is too: --at latitude,longitude, as find gives them.");
  await modelled([osm ?? "way/1"]);
  await mkdir(work, { recursive: true });
  await writeFile(join(work, accessFile), JSON.stringify(access), { mode: 0o600 });
  await chmod(join(work, accessFile), 0o600);
  if (!osm || !at) {
    console.log("The key is good. Now the building: ask the person which, if they have not said. Find out its latitude and longitude, then\n"
      + "immersive find '{\"at\": [latitude, longitude], \"name\": \"words of its name\"}'");
    return true;
  }
  // One that stands in another, or has others in it, is modelled whole.
  const { group } = await wholeOf(environment(work), osm, at.lon, at.lat), whole = group[0]!.id, whose = Object.values(await modelled(group.map((b) => b.id)));
  if (whose.includes("other")) throw new Error("The map has a model of this building already, by someone else. Only its author can replace it: stop here and tell the person.");
  const folder = join(work, referenceKey(whole));
  await mkdir(folder, { recursive: true });
  const entry = await begin(environment(folder), whole, at.lon, at.lat);
  console.log(`"${entry.name}" (${whole}) is begun in ${folder}.${whose.includes("yours") ? " The map has a model of it by this person, which the new one will replace." : ""}\n`
    + "1. Find its photos: search_references in the archive first, then in the other sources, import_references the good ones from every side, review_reference_frames, finish_references.\n"
    + "2. use_photos, then get_task, and follow it until finish accepts the model. It is then put on the public map.\n"
    + "immersive help tells every command.");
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

/** Every finished model under a folder sent to the map, in batches. */
async function publishAll(access: SiteAccess, args: Record<string, unknown>): Promise<boolean> {
  const { folder = work, check = false } = args;
  if (typeof folder !== "string" || typeof check !== "boolean") throw new Error("publish takes `folder`, a path, and `check`, true or false.");
  const { ready, not } = await finishedUnder(folder);
  for (const { what, why } of not) console.log(`NOT TO BE SENT ${what}: ${why}`);
  console.log(`${ready.length} finished models in ${resolve(folder)}${not.length ? `, ${not.length} more that cannot be sent` : ""}.`);
  if (check) {
    for (const m of ready) console.log(`${m.osm} "${m.name}"`);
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
  const kept = await readFile(join(work, accessFile), "utf8").then((t) => JSON.parse(t) as SiteAccess, () => null);
  const access: SiteAccess = command === "start" && options.has("key") ? { site: siteAddress(options.get("site") ?? publicSite), key: options.get("key")! } : kept ?? { site: publicSite, key: "" };
  if (!access.key) throw new Error("Give the key of the prompt: immersive start --key KEY");
  host(() => access);
  if (command === "start") return await start(access, options);
  if (command === "find") return await find(args);
  if (command === "publish") return await publishAll(access, args);
  const folder = await folderOf(options);
  const env = environment(folder), entry = await building(env);
  if (!entry) throw new Error("The building's folder is not whole: run start again.");
  const send = async () => console.log(`On the public map: ${await upload(env.files, entry, basename(folder).replace("-", "/"))}`);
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
