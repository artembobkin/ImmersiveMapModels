// The whole way of a building on this computer, as an agent goes it: the
// generator copied to a new folder as a clone has it, its command run there
// (which fetches what it lacks), a building begun, modelled, drawn beside
// photos and accepted. The site is a small one of this test's own.
//
//   node test/smoke.mjs [folder for the pictures]

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, ".."), windows = process.platform === "win32";
// A space in the path, as in many a person's folders.
const place = await mkdtemp(join(tmpdir(), "immersive ")), here = join(place, "models");
const lon = 12.4, lat = 41.9, id = "way/7", side = 1.5e-4, tall = 15;
// The object's: the tile of the place and the site's name of it.
const tile = [Math.floor(((lon + 180) / 360) * 2 ** 15), Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** 15)], slugOf = (name) => `${name.toLowerCase().replace(" ", "-")}-at-4190000n-1240000e`;

const sent = [], lengths = [], batch = "0123456789abcdef0123456789abcdef", colours = JSON.parse(await readFile(join(root, "test", "palette.json"), "utf8"));
const site = createServer((request, response) => {
  const { pathname } = new URL(request.url, "http://localhost"), chunks = [];
  const answer = (status, body) => response.writeHead(status, { "Content-Type": "application/json", Connection: "close" }).end(JSON.stringify(body));
  request.on("data", (c) => chunks.push(c)).on("end", () => {
    if (request.headers.authorization !== "Bearer smoke") answer(401, { error: "no key" });
    else if (pathname === "/api/generator/nyc") {
      assert.equal(request.method, "POST");
      assert.equal(request.headers["content-type"], "application/octet-stream");
      const bytes = Buffer.concat(chunks);
      assert.equal(bytes.subarray(0, 4).toString(), "IMNY");
      const end = 8 + bytes.readUInt32LE(4), header = JSON.parse(bytes.subarray(8, end));
      const { name, target, houses, cells } = header;
      assert.equal(name, "portion");
      assert.equal(houses.length, 1);
      assert.equal(cells.reduce((sum, cell) => sum + cell.bytes, end), bytes.length);
      assert(!bytes.includes("Sample Street") && !bytes.includes("rowhouse") && !bytes.includes("modern"));
      answer(200, { name, target, revision: createHash("sha256").update(bytes).digest("hex"),
        buildings: houses.length, tiles: cells.length, template: "https://tiles.immersivemap.dev/buildings/2/{z}/{x}/{y}.mvt" });
    }
    else if (pathname === "/api/generator/modelled") answer(200, {});
    else if (pathname === "/api/generator/palette") answer(200, colours);
    else if (pathname === "/api/generator/object") {
      const slug = slugOf(new URL(request.url, "http://localhost").searchParams.get("name"));
      answer(200, { tile: `15/${tile.join("/")}`, slug, id: `${tile.join("-")}-${slug}`, centre: [lon, lat], reach: 250 });
    }
    else if (pathname.startsWith("/api/generator/osm/tiles/")) {
      const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([x, y]) => [lon + x * side, lat + y * side]);
      answer(200, { type: "FeatureCollection", features: [{ type: "Feature", id, properties: { building: "yes", name: "Town hall", height: String(tall) }, geometry: { type: "Polygon", coordinates: [ring] } }] });
    } else if (pathname === "/api/generator/models") {
      sent.push(Buffer.concat(chunks));
      lengths.push(Number(request.headers["content-length"]));
      answer(200, { map: "https://example.com/map/#way/7" });
    } else if (pathname === "/api/generator/batches") answer(200, request.method === "POST" ? { batch, buildings: 1, size: 50 } : { size: 50 });
    else if (pathname === `/api/generator/batches/${batch}`) answer(200, { batch, buildings: 1, sent: sent.length > 1 ? [id] : [], refused: [], left: sent.length > 1 ? [] : [id] });
    else answer(404, { error: "not here" });
  });
});
await new Promise((done) => site.listen(0, "127.0.0.1", done));
const address = `http://127.0.0.1:${site.address().port}`;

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

  // Local NYC designs are available before start, need no account and
  // leave neither an active landmark nor a publishable building.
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

  await ok("nyc_publish", { name: "portion", check: true }, /Nothing sent/);
  await ok("start", null, /is begun in/, "--site", address, "--key", "smoke", "--building", id, "--at", `${lat},${lon}`);
  await ok("nyc_publish", { name: "portion" }, /portion on map/);
  assert.equal(JSON.parse(await readFile(join(nyc, "portion.map.receipt.json"), "utf8")).buildings, 1);
  await ok("nyc_references", { name: "surveyed" }, /Local references/);
  const notes = JSON.parse(await readFile(join(nyc, "surveyed.references.json"), "utf8"));
  assert.equal(notes.w7.tags.name, "Town hall");
  assert.equal(notes.w8.tags, null);
  await ok("find", { at: [lat, lon] }, /Town hall/);
  const wrong = await run("view_photo", null, "{photo: 1}");
  assert.equal(wrong.status, 1);
  assert.match(wrong.words, /--args/);

  // A photo from each side, as an import leaves them.
  // Drawn by a process of its own: Windows deletes no library that is loaded.
  const drawn = execFileSync(process.execPath, ["-e", `
    const { createCanvas } = require("@napi-rs/canvas"), canvas = createCanvas(600, 800), pen = canvas.getContext("2d");
    pen.fillStyle = "#88aacc"; pen.fillRect(0, 0, 600, 800);
    pen.fillStyle = "#ccbb99"; pen.fillRect(100, 250, 400, 400);
    process.stdout.write(canvas.toBuffer("image/jpeg").toString("base64"));`], { cwd: join(here, "dist", "cli"), encoding: "utf8" });
  const photos = [0, 90, 180, 270].map((heading, i) => {
    const a = ((270 - heading) * Math.PI) / 360, h = (heading * Math.PI) / 180, far = 45;
    return {
      pose: { id: i + 1, lat: lat - (Math.cos(h) * far) / 110_574, lon: lon - (Math.sin(h) * far) / (Math.cos((lat * Math.PI) / 180) * 111_320), heading, headingAccuracy: null, accuracy: null,
        attitude: [Math.cos(a), Math.cos(a), Math.sin(a), Math.sin(a)].map((v) => v * Math.SQRT1_2), fov: 60, lens: null, width: 600, height: 800 },
      source: "street", sourceId: `k:${i + 1}`, taken: 1.7e9, author: "A", license: "CC0", link: "https://example.com",
    };
  });
  /** The photos put in the folder of what is begun, its search done. */
  async function photographed(name) {
    const folder = join(here, "work", name);
    await mkdir(join(folder, "photos"), { recursive: true });
    await writeFile(join(folder, "photos", "photos.json"), JSON.stringify({ photos }));
    for (const { pose } of photos) for (const size of ["view", "full"]) await writeFile(join(folder, "photos", `${pose.id}.${size}`), Buffer.from(drawn, "base64"));
    const search = join(folder, "references", `${name}.json`);
    await writeFile(search, JSON.stringify({ ...JSON.parse(await readFile(search, "utf8")), done: true, archive: true, checked: [1, 2, 3, 4], imported: Object.fromEntries(photos.map((p) => [`street:${p.sourceId}`, p.pose.id])) }));
    return folder;
  }
  const folder = await photographed("way-7");

  await ok("use_photos", null, /4 photos/);
  await ok("get_task", null, /Town hall/);
  await ok("view_above", null);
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
  await ok("finish", null, /On the public map: https:\/\/example\.com/);
  assert.equal(sent.length, 1);
  assert.ok(sent[0].length > 10_000 && sent[0].includes("glTF"), "the model sent is empty");
  // The same finished model again, as one of many: once, however often it is asked for.
  await ok("publish", { check: true }, /1 finished models[^]*Nothing was sent/);
  assert.equal(sent.length, 1);
  await ok("publish", null, /1\/1 way\/7 "Town hall": https:\/\/example\.com[^]*1 sent now, 0 before/);
  await ok("publish", null, /0 sent now, 1 before/);
  assert.equal(sent.length, 2);
  assert.ok(sent[1].includes(batch), "the batch is not named");
  assert.deepEqual(lengths, sent.map((b) => b.length), "a model comes without its length");
  const shown = join(folder, "shown"), pictures = await readdir(shown);
  assert.ok(pictures.length >= 14, `only ${pictures.length} pictures`);
  assert.ok(sent[0].includes("lm_own_orange_panel"), "the building's own colour is not in the model sent");

  // An object that is no building, on the same photos: bare walls and no windows are right for it, reaching too far is not.
  await ok("start", null, /an object that is no building/, "--object", "Column", "--at", `${lat},${lon}`, "--size", "24x24x15");
  const column = `object-${tile.join("-")}-${slugOf("Column")}`, its = ["--building", column];
  await photographed(column);
  await ok("use_photos", null, /4 photos/, ...its);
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
  await ok("finish", null, /On the public map/, ...its);
  const fields = sent[2].toString("latin1");
  assert.match(fields, /name="object"\r\n\r\nColumn\r\n/);
  assert.ok(!fields.includes('name="building"'), "an object is sent as a building");
  assert.ok(!fields.includes("z13"), "an object is sent with a model of zoom 13");

  // One that the person makes up: from their words, with no photo.
  await ok("start", null, /a thing made up/, "--object", "Red whale", "--at", `${lat},${lon}`, "--size", "24x12x9", "--described", "a red whale");
  const whale = ["--building", `object-${tile.join("-")}-${slugOf("Red whale")}`];
  await ok("get_task", null, /"a red whale"/, ...whale);
  await ok("view_above", null, null, ...whale);
  await ok("set_part", { name: "whale", zoom: 13 }, /PICTURE/, "--file", `code=${code}`, ...whale);
  await ok("finish", null, /look at the whole model/, ...whale);
  await ok("finish", null, /On the public map/, ...whale);

  // In the same checkout the agent can review a road without changing
  // a building, sending a practice model or losing the building key.
  const road = ["--road", "road-32768-32768"], before = sent.length;
  await ok("road_help", null, /trace_ground/);
  await ok("start", null, /road-32768-32768/, "--local", "--road", "Practice junction", "--at", "-0.002746582,0.002746582", "--file", "model=" + join(root, "examples", "junction.road.json"));
  await ok("get_task", null, /Local only/, ...road);
  await ok("check", null, /0 paint issues/, ...road);
  await ok("finish", null, /second finish/, ...road);
  await ok("finish", null, /Accepted locally/, ...road);
  assert.equal((await run("upload", null, ...road)).status, 1);
  assert.equal(sent.length, before);
  await ok("get_task", null, /"a red whale"/, ...whale);

  if (process.argv[2]) await cp(shown, resolve(process.argv[2]), { recursive: true });
  console.log(`All of it works on ${process.platform} ${process.arch}: ${pictures.length} pictures, a model of ${Math.round(sent[0].length / 1024)} KB sent.`);
} finally {
  site.closeAllConnections();
  site.close();
  await rm(place, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
}
