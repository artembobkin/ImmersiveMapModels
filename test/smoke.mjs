// The whole way of a building on this computer, as an agent goes it: the
// generator copied to a new folder as a clone has it, its command run there
// (which fetches what it lacks), a building begun, modelled, drawn beside
// photos and accepted. The site is a small one of this test's own.
//
//   node test/smoke.mjs [folder for the pictures]

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, ".."), windows = process.platform === "win32";
// A space in the path, as in many a person's folders.
const place = await mkdtemp(join(tmpdir(), "immersive ")), here = join(place, "models");
const lon = 12.4, lat = 41.9, id = "way/7", side = 1.5e-4, tall = 15;

const sent = [], lengths = [], batch = "0123456789abcdef0123456789abcdef", colours = JSON.parse(await readFile(join(root, "test", "palette.json"), "utf8"));
const site = createServer((request, response) => {
  const { pathname } = new URL(request.url, "http://localhost"), chunks = [];
  const answer = (status, body) => response.writeHead(status, { "Content-Type": "application/json", Connection: "close" }).end(JSON.stringify(body));
  request.on("data", (c) => chunks.push(c)).on("end", () => {
    if (request.headers.authorization !== "Bearer smoke") answer(401, { error: "no key" });
    else if (pathname === "/api/generator/modelled") answer(200, {});
    else if (pathname === "/api/generator/palette") answer(200, colours);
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

  await ok("start", null, /is begun in/, "--site", address, "--key", "smoke", "--building", id, "--at", `${lat},${lon}`);
  await ok("find", { at: [lat, lon] }, /Town hall/);
  const wrong = await run("view_photo", null, "{photo: 1}");
  assert.equal(wrong.status, 1);
  assert.match(wrong.words, /--args/);

  // A photo from each side, as an import leaves them.
  const folder = join(here, "work", "way-7");
  // Drawn by a process of its own: Windows deletes no library that is loaded.
  const drawn = execFileSync(process.execPath, ["-e", `
    const { createCanvas } = require("@napi-rs/canvas"), canvas = createCanvas(600, 800), pen = canvas.getContext("2d");
    pen.fillStyle = "#88aacc"; pen.fillRect(0, 0, 600, 800);
    pen.fillStyle = "#ccbb99"; pen.fillRect(100, 250, 400, 400);
    process.stdout.write(canvas.toBuffer("image/jpeg").toString("base64"));`], { cwd: join(here, "dist", "cli"), encoding: "utf8" });
  await mkdir(join(folder, "photos"), { recursive: true });
  const photos = [0, 90, 180, 270].map((heading, i) => {
    const a = ((270 - heading) * Math.PI) / 360, h = (heading * Math.PI) / 180, far = 45;
    return {
      pose: { id: i + 1, lat: lat - (Math.cos(h) * far) / 110_574, lon: lon - (Math.sin(h) * far) / (Math.cos((lat * Math.PI) / 180) * 111_320), heading, headingAccuracy: null, accuracy: null,
        attitude: [Math.cos(a), Math.cos(a), Math.sin(a), Math.sin(a)].map((v) => v * Math.SQRT1_2), fov: 60, lens: null, width: 600, height: 800 },
      source: "street", sourceId: `k:${i + 1}`, taken: 1.7e9, author: "A", license: "CC0", link: "https://example.com",
    };
  });
  await writeFile(join(folder, "photos", "photos.json"), JSON.stringify({ photos }));
  for (const { pose } of photos) for (const size of ["view", "full"]) await writeFile(join(folder, "photos", `${pose.id}.${size}`), Buffer.from(drawn, "base64"));
  const search = join(folder, "references", "way-7.json");
  await writeFile(search, JSON.stringify({ ...JSON.parse(await readFile(search, "utf8")), done: true, archive: true, checked: [1, 2, 3, 4], imported: Object.fromEntries(photos.map((p) => [`street:${p.sourceId}`, p.pose.id])) }));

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
  if (process.argv[2]) await cp(shown, resolve(process.argv[2]), { recursive: true });
  console.log(`All of it works on ${process.platform} ${process.arch}: ${pictures.length} pictures, a model of ${Math.round(sent[0].length / 1024)} KB sent.`);
} finally {
  site.closeAllConnections();
  site.close();
  await rm(place, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
}
