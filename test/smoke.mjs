// The whole way of a building on this computer, as an agent goes it: the
// generator copied to a new folder as a clone has it, its command run there
// (which fetches what it lacks), a building begun from a file of the map's
// data, modelled, drawn beside photos given as files and accepted.
//
//   node test/smoke.mjs [folder for the pictures]

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, ".."), windows = process.platform === "win32";
// A space in the path, as in many a person's folders.
const place = await mkdtemp(join(tmpdir(), "immersive ")), here = join(place, "models");
const lon = 12.4, lat = 41.9, id = "way/7", side = 1.5e-4, tall = 15;
// The object's folder: the tile of its place, its name and the place.
const tile = [Math.floor(((lon + 180) / 360) * 2 ** 15), Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** 15)];
const folderOf = (name) => `object-${tile.join("-")}-${name.toLowerCase().replace(" ", "-")}-at-4190000n-1240000e`;
const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([x, y]) => ({ lon: lon + x * side, lat: lat + y * side }));
const mapData = join(place, "map.json"), osm = ["--file", `osm=${mapData}`];
await writeFile(mapData, JSON.stringify({ elements: [
  { type: "way", id: 7, tags: { building: "yes", name: "Town hall", height: String(tall) }, geometry: ring },
  { type: "way", id: 8, tags: { highway: "residential", name: "Market Street" }, geometry: [-1, 1].map((x) => ({ lon: lon + x * 1e-3, lat: lat - 3e-4 })) },
] }));

let count = 0;
/** One command run as a shell runs it, its JSON given by a file. */
async function run(command, args, ...more) {
  const line = [command, ...more], from = Date.now();
  if (args) {
    const file = join(place, `args-${++count}.json`);
    await writeFile(file, JSON.stringify(args));
    line.push("--args", file);
  }
  const child = windows
    ? spawn(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `"${[join(here, "immersive.cmd"), ...line].map((w) => `"${w}"`).join(" ")}"`], { windowsVerbatimArguments: true, cwd: place })
    : spawn(join(here, "immersive"), line, { cwd: place });
  let words = "";
  child.stdout.on("data", (d) => (words += d));
  child.stderr.on("data", (d) => (words += d));
  const late = setTimeout(() => {
    words += "\nIt took over three minutes.";
    child.kill();
  }, 180_000);
  const status = await new Promise((done, fail) => child.on("error", fail).on("close", done));
  clearTimeout(late);
  console.log(`${command}: ${status}, ${((Date.now() - from) / 1000).toFixed(1)} s`);
  return { status, words };
}
async function ok(command, args, said, ...more) {
  const { status, words } = await run(command, args, ...more);
  assert.equal(status, 0, `${command} failed:\n${words}`);
  if (said) assert.match(words, said, command);
  return words;
}

try {
  await mkdir(here);
  for (const name of ["bin", "dist", "immersive", "immersive.cmd"]) {
    await cp(join(root, name), join(here, name), { recursive: true, filter: (from) => !from.includes("node_modules") });
  }
  // Two first runs at once share one download.
  for (const { status, words } of await Promise.all([run("help"), run("help")])) assert.ok(status === 0 && words.includes("render_view"), words);

  // NYC designs are available before start and leave no active landmark.
  const nyc = join(here, "work", "nyc"), sample = "recipe=" + join(root, "examples", "brooklyn.nyc");
  await ok("nyc_help", null, /New York house recipes/);
  await ok("nyc", { name: "block", check: true }, /No files written/, "--file", sample);
  await assert.rejects(readdir(nyc), { code: "ENOENT" });
  await ok("nyc", { name: "block", size: 480, viewer: "ru" }, /PICTURE/, "--file", sample);
  const saved = await readFile(join(nyc, "block.nyc"), "utf8");
  const html = await readFile(join(nyc, "block.html"), "utf8");
  const data = JSON.parse(/<script id="assets" type="application\/json">(.*?)<\/script>/.exec(html)[1]);
  assert.equal(data.images.length, 2);
  const street = Buffer.from(data.instances, "base64");
  assert.equal(street.toString("ascii", 0, 4), "IMSI");
  assert.equal(street.readUInt32LE(4), 1);
  assert.equal(street.readUInt32LE(8), data.houses * 6);
  assert.ok(street.readUInt32LE(24) > street.readUInt32LE(12));
  assert.equal(Buffer.from(data.recipe, "base64").toString("utf8"), saved);
  assert.equal((await run("nyc", { name: "block", recipe: "nyc(1) bad()" })).status, 1);
  assert.equal(await readFile(join(nyc, "block.nyc"), "utf8"), saved);
  await ok("nyc", { name: "block", yaw: 145, zoom: 15, size: 320 }, /PICTURE/);
  assert.equal((await readdir(nyc)).filter((n) => n.startsWith("nyc-v1-")).length, 2);
  assert.equal((await readdir(nyc)).filter((n) => /^block\.z1[2-7]\.glb$/.test(n)).length, 6);

  // A close-up of map geometry must leave the full local model intact.
  const full = await readFile(join(nyc, "block.z17.glb"));
  await ok("nyc", { name: "block", focus: ["elm", "oak"], mapDetail: true, size: 320 }, /PICTURE/);
  assert.deepEqual(await readFile(join(nyc, "block.z17.glb")), full);
  assert.equal(await readFile(join(nyc, "block.nyc"), "utf8"), saved);
  assert.equal(await readFile(join(nyc, "block.html"), "utf8"), html);
  assert.equal((await run("nyc", { name: "block", focus: "missing" })).status, 1);

  // Keep the placement and party walls of a reviewed subset, including
  // an omitted neighbour. A recipe may change the shared facade style.
  const at = [40.712, -73.96], bearing = 26;
  const site = { osm: "way/7", at, bearing, left: true, right: true, height: 9.3, street: "Sample Street" };
  const row = 'nyc(1) box("w7","rowhouse",{width:6.25,depth:12,floors:2})';
  const survey = { version: 1, name: "surveyed", at, bearing, recipe: row + ' box("w8","rowhouse",{width:6.2,depth:12,floors:2})',
    sites: { w7: site, w8: { ...site, osm: "way/8", at: [40.712, -73.9599] } } };
  await writeFile(join(nyc, "surveyed.nyc"), survey.recipe);
  await writeFile(join(nyc, "surveyed.project.json"), JSON.stringify(survey));
  const subset = { name: "portion", recipe: row.replace("rowhouse", "modern"), from: "surveyed", size: 320 };
  for (const recipe of [row.replace("w7", "w9"), row.replace("6.25", "7.25")])
    assert.equal((await run("nyc", { ...subset, recipe })).status, 1);
  await ok("nyc", subset, /PICTURE/);
  assert.deepEqual(JSON.parse(await readFile(join(nyc, "portion.project.json"), "utf8")),
    { version: 1, name: "portion", at, bearing, sites: { w7: site }, recipe: subset.recipe });
  assert.equal(await readFile(join(nyc, "surveyed.project.json"), "utf8"), JSON.stringify(survey));

  assert.match((await run("find", { at: [lat, lon] })).words, /--file osm=map\.json/);
  await ok("find", { at: [lat, lon] }, /way\/7 "Town hall"/, ...osm);
  assert.match((await run("start", null, "--building", id, "--at", `${lat},${lon}`)).words, /--file osm=map\.json/);
  await ok("start", null, /is begun in/, "--building", id, "--at", `${lat},${lon}`, ...osm);
  await ok("start", null, /was begun before/, "--building", id, "--at", `${lat},${lon}`);
  const wrong = await run("view_photo", null, "{photo: 1}");
  assert.equal(wrong.status, 1);
  assert.match(wrong.words, /--args/);

  // A photo from each side, of a colour of its own at one corner: the same file twice is one photo.
  // Drawn by a process of its own: Windows deletes no library that is loaded.
  execFileSync(process.execPath, ["-e", `
    const { createCanvas } = require("@napi-rs/canvas"), { writeFileSync } = require("node:fs"), { join } = require("node:path");
    for (const [i, side] of ["south", "west", "north", "east", "above"].entries()) {
      const canvas = createCanvas(600, 800), pen = canvas.getContext("2d");
      pen.fillStyle = "#88aacc"; pen.fillRect(0, 0, 600, 800);
      pen.fillStyle = "#ccbb99"; pen.fillRect(100, 250, 400, 400);
      pen.fillStyle = "#0000" + i + "0"; pen.fillRect(0, 0, 40, 40);
      writeFileSync(join(process.argv[1], side + ".jpg"), canvas.toBuffer("image/jpeg"));
    }`, place], { cwd: join(here, "dist", "cli") });
  const far = 45 / 110_574, east = far / Math.cos((lat * Math.PI) / 180);
  const photos = [["south", -far, 0], ["west", 0, -east], ["north", far, 0], ["east", 0, east]].map(([from, up, right]) => (
    { file: join(place, `${from}.jpg`), facades: [`${from}-facade`], at: [lat + up, lon + right], fov: 60, author: "A", license: "CC0", page: "https://example.com" }));
  /** The photos given to what is begun, looked at and set about it. */
  async function photographed(...which) {
    await ok("import_photos", { photos }, /4 imported[^]*Every side has a photo/, ...which);
    await ok("review_reference_frames", null, /PICTURE/, ...which);
    await ok("finish_references", { note: "all four sides" }, /Done: 4 photos/, ...which);
    await ok("use_photos", null, /4 photos/, ...which);
  }
  const folder = join(here, "work", "way-7");
  await photographed();
  await ok("get_task", null, /Town hall/);
  await ok("view_above", null, /No picture from above was given/);
  await ok("add_ortho", { file: join(place, "above.jpg"), bounds: [lon - 4e-4, lat - 4e-4, lon + 4e-4, lat + 4e-4], credit: "A" }, /is kept/);
  await ok("view_above", null, /from straight above[^]*PICTURE[^]*PICTURE/);
  // The photo's wall is a colour of the palette's. A bright one is not, and is made.
  await ok("photo_colour", { photo: 1, box: [0.3, 0.4, 0.7, 0.7] }, /is #C[0-9A-F]B[0-9A-F]9[0-9A-F]/);
  await ok("add_colour", { name: "orange_panel", colour: "#C8602E", photo: 1 }, /lm_own_orange_panel #C8602E is made/);
  const code = join(place, "body.js");
  await writeFile(code, `b.block({ base: 0, top: ${tall}, colour: 'lm_own_orange_panel', openings: [0, 1, 2, 3].flatMap((wall) => [2, 6, 10].flatMap((z) => b.windowRow({ wall, from: 1, to: 23, z, count: 6, width: 1.6, height: 2.2 }))) });`);
  await ok("set_part", { name: "body", zoom: 13 }, /PICTURE/, "--file", `code=${code}`);
  for (const photo of [1, 2, 3, 4]) {
    await ok("view_photo", { photo }, /PICTURE/);
    await ok("render_view", { photo }, /PICTURE/);
  }
  await ok("view_zoom", { zoom: 14, night: true }, /PICTURE/);
  await ok("finish", null, /look at the whole model/);
  const model = /finished model is in (.*): model\.glb/.exec(await ok("finish", null, /^Accepted/))[1];
  const glb = await readFile(join(model, "model.glb"));
  assert.ok(glb.length > 10_000 && glb.includes("glTF"), "the model is empty");
  assert.ok(glb.includes("lm_own_orange_panel"), "the building's own colour is not in the model");
  assert.deepEqual((await readdir(join(model, "pieces"))).length, 4);
  const shown = join(folder, "shown"), pictures = await readdir(shown);
  assert.ok(pictures.length >= 14, `only ${pictures.length} pictures`);

  // An object that is no building, on the same photos: bare walls and no windows are right for it, reaching too far is not.
  await ok("start", null, /an object that is no building/, "--object", "Column", "--at", `${lat},${lon}`, "--size", "24x24x15");
  const its = ["--building", folderOf("Column")];
  await photographed(...its);
  await ok("get_task", null, /THE OBJECT: Column/, ...its);
  await ok("view_above", null, null, ...its);
  for (const [reach, said] of [[260, /reaches 260 m/], [10, /PICTURE/]]) {
    await writeFile(code, `b.box({ at: [0, 0], base: 0, size: [${reach * 2}, 20, 4], colour: 'lm_cream' }); b.box({ at: [0, 0], base: 3.5, size: [14, 14, 11], colour: 'lm_cream' });`);
    await ok("set_part", { name: "column", zoom: 13 }, said, "--file", `code=${code}`, ...its);
  }
  for (const photo of [1, 2, 3, 4]) {
    await ok("view_photo", { photo }, /PICTURE/, ...its);
    await ok("render_view", { photo }, /PICTURE/, ...its);
  }
  await ok("finish", null, /look at the whole model/, ...its);
  assert.match(await ok("finish", null, /^Accepted/, ...its), /object-/);

  // One that the person makes up: from their words, with no photo.
  await ok("start", null, /a thing made up/, "--object", "Red whale", "--at", `${lat},${lon}`, "--size", "24x12x9", "--described", "a red whale");
  const whale = ["--building", folderOf("Red whale")];
  await ok("get_task", null, /"a red whale"/, ...whale);
  await ok("view_above", null, null, ...whale);
  await ok("set_part", { name: "whale", zoom: 13 }, /PICTURE/, "--file", `code=${code}`, ...whale);
  await ok("finish", null, /look at the whole model/, ...whale);
  await ok("finish", null, /^Accepted/, ...whale);

  // In the same checkout the agent can review a road without changing a building.
  const road = ["--road", "road-32768-32768"];
  await ok("road_help", null, /trace_ground/);
  await ok("start", null, /road-32768-32768/, "--road", "Practice junction", "--at", "-0.002746582,0.002746582", "--file", "model=" + join(root, "examples", "junction.road.json"));
  await ok("get_task", null, /Practice junction/, ...road);
  await ok("check", null, /0 paint issues/, ...road);
  await ok("finish", null, /second finish/, ...road);
  await ok("finish", null, /^Accepted/, ...road);
  await ok("get_task", null, /"a red whale"/, ...whale);

  if (process.argv[2]) await cp(shown, resolve(process.argv[2]), { recursive: true });
  console.log(`All of it works on ${process.platform} ${process.arch}: ${pictures.length} pictures, a model of ${Math.round(glb.length / 1024)} KB.`);
} finally {
  await rm(place, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
}
