// Several built folders put into one: `npx tsx src/roads/join.ts OUT FOLDER...`.
// OUT gets a roads.pmtiles with the tiles of all, which may have none in
// common, and one marks.json.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type BuildingMark, joinArchives } from "./Pack.ts";

const [out, ...folders] = process.argv.slice(2);
if (!out || !folders.length) throw new Error("give the folder for what comes of it, and the built folders");
const archive = joinArchives(await Promise.all(folders.map(async (f) => new Uint8Array(await readFile(join(f, "roads.pmtiles"))))));
const marks = (await Promise.all(folders.map(async (f) => JSON.parse(await readFile(join(f, "marks.json"), "utf8")) as BuildingMark[]))).flat();
const twice = marks.flatMap((m) => m[2]).find((osm, i, all) => all.indexOf(osm) !== i);
if (twice) throw new Error(`${twice} is replaced in two of the folders`);
await mkdir(out, { recursive: true });
await writeFile(join(out, "roads.pmtiles"), archive);
await writeFile(join(out, "marks.json"), `${JSON.stringify(marks)}\n`);
console.log(`${join(out, "roads.pmtiles")}, ${archive.length} bytes, and ${marks.length} marks`);
