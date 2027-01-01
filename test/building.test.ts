// A building begun from the map's data and its parts built at the four zooms,
// with no network and no graphics card.

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { DiskFiles } from "../src/cli/Disk.ts";
import { nodeImaging } from "../src/cli/NodeImaging.ts";
import { buildingsNear } from "../src/cli/Find.ts";
import { begin, building, usePhotos } from "../src/cli/Task.ts";
import { loadFont } from "../src/generator/Letters.ts";
import { LandmarkSource } from "../src/generator/LandmarkSource.ts";
import { loadManifold } from "../src/generator/model/Union.ts";
import { assemble } from "../src/modelling/Assemble.ts";
import { budgetOf } from "../src/modelling/Budget.ts";
import { readJSON } from "../src/project/Files.ts";
import { tileAt, tileName } from "../src/map/TileGrid.ts";
import type { FeatureCollection } from "../src/osm/TileOsm.ts";
import { house } from "../src/toolsets/house/House.ts";
import { Palette } from "../src/palette/Palette.ts";
import colours from "./palette.json" with { type: "json" };
import { AgentTools } from "../src/tools/Tools.ts";
import { PhotoStore } from "../src/photos/PhotoStore.ts";
import { keptMap } from "../src/osm/MapData.ts";
import type { Environment } from "../src/tools/Environment.ts";

const palette = Palette.from(colours);
const lon = 12.4, lat = 41.9, id = "way/7";
const ring = [[lon - 1e-4, lat - 1e-4], [lon + 1e-4, lat - 1e-4], [lon + 1e-4, lat + 1e-4], [lon - 1e-4, lat + 1e-4], [lon - 1e-4, lat - 1e-4]];
const map = { type: "FeatureCollection", features: [{ type: "Feature", id, properties: { building: "yes", name: "Town hall", height: "12" }, geometry: { type: "Polygon", coordinates: [ring] } }] } as unknown as FeatureCollection;

async function empty(): Promise<Environment> {
  const files = new DiskFiles(await mkdtemp(join(tmpdir(), "models-"))), imaging = nodeImaging();
  const open = async (path: string) => {
    const bytes = await files.read(path);
    if (!bytes) throw new Error(`no file ${path}`);
    return bytes;
  };
  return { files, imaging, photos: new PhotoStore(files, imaging), map: () => keptMap(files), open, renderer: async () => { throw new Error("none"); } };
}

async function begun(): Promise<Environment> {
  const env = await empty();
  await begin(env, map, id, lon, lat);
  return env;
}

/** What a tool says, its pictures left out. */
const said = async (env: Environment, name: string, args: Record<string, unknown> = {}) =>
  (await new AgentTools(env, (await building(env))!).call(name, args)).content.map((c) => (c.type === "text" ? c.text : "PICTURE")).join(" ");

it("is begun once, named by its name and its OSM id", async () => {
  const env = await begun(), entry = (await building(env))!;
  expect(entry.folder).toBe(`tiles/${tileName(tileAt(lat, lon))}/landmarks/town-hall-way-7/`);
  expect((await begin(env, map, id, lon, lat)).folder).toBe(entry.folder);
  await expect(begin(await empty(), map, "way/8", lon, lat)).rejects.toThrow("no building way/8");
});

it("is begun whole when a building that stands in it is named, as tall as its tallest part", async () => {
  const square = (osm: string, half: number, properties: object) => ({ type: "Feature", id: osm, properties, geometry: { type: "Polygon", coordinates: [[[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([x, y]) => [lon + x! * half, lat + y! * half])] } });
  const block = { type: "FeatureCollection", features: [square("way/7", 2e-4, { building: "yes" }), square("way/8", 1e-4, { building: "yes", name: "Block" }), square("way/9", 5e-5, { "building:part": "yes", height: "80" })] } as unknown as FeatureCollection;
  const env = await empty(), entry = await begin(env, block, "way/8", lon, lat);
  expect(entry.folder).toContain("/block-way-7/");
  const { buildings } = (await readJSON<{ buildings: { osm: string; part: boolean }[] }>(env.files, `${entry.folder}landmark.json`))!;
  expect(buildings.map((b) => [b.osm, b.part])).toEqual([["way/7", false], ["way/8", true], ["way/9", true]]);
  expect(await readJSON(env.files, "references/way-7.json")).toMatchObject({ building: "way/7", top: 80, members: ["way/8", "way/9"] });
  expect(buildingsNear(block, lat, lon, 100).map((b) => [b.osm, b.height]).sort()).toEqual([["way/7", 80], ["way/8", 80]]);
});

it("refuses a tool it does not have, in words", async () => {
  const env = await begun();
  expect((await new AgentTools(env, (await building(env))!).call("no_such_tool", {})).isError).toBe(true);
});

it("takes photos given as files, by the sides they show, and sets them about the building", async () => {
  const env = await begun(), { imaging, files } = env, entry = (await building(env))!;
  for (const [name, shade] of [["south.png", "#ccbb99"], ["east.png", "#99bbcc"]] as const) {
    const s = imaging.surface(80, 60);
    s.context.fillStyle = shade;
    s.context.fillRect(0, 0, 80, 60);
    await files.write(name, await imaging.encode(s, "image/png"));
  }
  expect(await said(env, "import_photos")).toMatch(/4 sides, 12 m tall.*south-facade/);
  expect(await said(env, "get_task")).toContain("no photos to model it from yet");
  // What it is modelled with is chosen before there is a photo.
  expect(await said(env, "use_toolset", { toolset: "house" })).toContain("Now its photos");
  expect(await said(env, "import_photos", { photos: [{ file: "none.jpg", facades: ["south-facade"] }] })).toMatch(/Not imported.*no file none.jpg/);
  expect(await said(env, "import_photos", { photos: [{ file: "south.png", facades: ["the roof"] }] })).toContain("No facade the roof");
  const some = await said(env, "import_photos", { photos: [
    { file: "south.png", facades: ["south-facade"], author: "A", license: "CC0", page: "https://example.com/a" },
    { file: "east.png", facades: ["east facade"], at: [lat, lon + 5e-4], pitch: 10, fov: 60 },
    { file: "landmark.txt", facades: ["west-facade"] },
  ] });
  expect(some).toMatch(/2 imported.*Not imported: landmark.txt.*No photo yet of: .*north-facade/);
  const [south, east] = await env.photos.all();
  expect(south!.pose).toMatchObject({ id: 1, heading: 0 });
  expect(south!.pose.lat).toBeLessThan(lat - 1e-4);
  expect(east!.pose).toMatchObject({ id: 2, lon: lon + 5e-4, heading: 270, fov: 60 });
  expect(await said(env, "finish_references")).toContain("were not looked at");
  expect(await said(env, "review_reference_frames")).toMatch(/#1.*#2.*PICTURE/s);
  expect(await said(env, "finish_references")).toContain("Done: 2 photos");
  expect(await usePhotos(env, entry)).toBe(2);
  expect(await readJSON(files, `${entry.folder}credits.json`)).toMatchObject({ photos: [{ id: 1, author: "A", license: "CC0", link: "https://example.com/a" }, { id: 2, author: null }] });
  // One imported by mistake is taken out, and the photos are to be finished again.
  expect(await said(env, "remove_photos", { photos: ["#1"] })).toMatch(/Taken out: #1/);
  expect(await readJSON(files, "references/way-7.json")).toMatchObject({ done: false, imported: { [`file:${east!.sourceId}`]: 2 }, checked: [2] });
  expect(await said(env, "remove_photos", { photos: ["#1"] })).toContain("No imported photo");
  await expect(usePhotos(env, entry)).rejects.toThrow("finish_references first");
  // Given again it is the same photo, seen from elsewhere, and its frame is to be looked at anew.
  await said(env, "import_photos", { photos: [{ file: "east.png", facades: ["north-facade"] }] });
  expect((await env.photos.all()).map((p) => p.pose.id).sort()).toEqual([1, 2]);
  expect(await readJSON(files, "references/way-7.json")).toMatchObject({ checked: [] });
});

it("is seen from above in the picture given, and as a plan without one", async () => {
  const env = await begun(), { imaging, files } = env, entry = (await building(env))!;
  await files.write(`${entry.folder}photos.json`, JSON.stringify({ photos: [{ id: 1, walls: [0], eye: [0, -40, 1.5], forward: [0, 1, 0], fov: 60, aspect: 1.3, lens: "wide" }] }));
  expect(await said(env, "view_above")).toContain("use_toolset");
  await said(env, "use_toolset", { toolset: "house" });
  expect(await said(env, "view_above")).toMatch(/^No picture from above was given[^]*PICTURE$/);
  const s = imaging.surface(200, 200);
  s.context.fillStyle = "#336633";
  s.context.fillRect(0, 0, 200, 200);
  await files.write("above.png", await imaging.encode(s, "image/png"));
  expect(await said(env, "add_ortho", { file: "above.png", bounds: [lon + 1, lat, lon + 2, lat + 1] })).toContain("does not hold the building");
  expect(await said(env, "add_ortho", { file: "above.png", bounds: [lon - 1e-3, lat - 1e-3, lon + 1e-3, lat + 1e-3], credit: "City" })).toContain("is kept");
  expect(await said(env, "view_above")).toMatch(/^The building from straight above[^]*PICTURE PICTURE$/);
  expect(await readJSON(files, `${entry.folder}work.json`)).toMatchObject({ above: "seen", toolset: "house" });
});

it("is built at every zoom within its triangles, and runs a part's code with no network", async () => {
  const env = await begun(), entry = (await building(env))!;
  const source = new LandmarkSource(await readJSON(env.files, `${entry.folder}landmark.json`));
  const deps = { wasm: await loadManifold(), font: await loadFont(), source, palette, toolset: house };
  const parts = [{ name: "body", zoom: 13 as const, code: "b.block({ base: 0, top: 12, colour: 'lm_cream', openings: b.windowRow({ wall: 0, from: 1, to: 15, z: 4, count: 5, width: 1.4, height: 2 }) });" }];
  for (const zoom of [13, 14, 15, 16] as const) {
    const { triangles } = await assemble(deps, parts, zoom);
    expect(triangles).toBeGreaterThan(0);
    expect(triangles).toBeLessThanOrEqual(budgetOf(zoom));
  }
  await expect(assemble(deps, [{ name: "body", zoom: 13, code: "await fetch('https://example.com')" }], 16)).rejects.toThrow('the part "body" failed');
});

it("refuses a lattice built of bars and takes the same tower as solids", async () => {
  const env = await begun(), entry = (await building(env))!;
  const source = new LandmarkSource(await readJSON(env.files, `${entry.folder}landmark.json`));
  const deps = { wasm: await loadManifold(), font: await loadFont(), source, palette, toolset: house };
  const bars = (count: number) => [{ name: "iron", zoom: 13 as const, code: `for (let i = 0; i < ${count}; i++) { const z = i * 3, s = i % 2 ? 1 : -1; b.hull({ points: [0, 0.5].flatMap((y) => [[-5 * s, y, z], [-5 * s, y, z + 0.5], [5 * s, y, z + 8], [5 * s, y, z + 8.5]]), colour: 'lm_roof' }); }` }];
  await expect(assemble(deps, bars(30), 16)).rejects.toThrow("thin sloping bars");
  expect((await assemble(deps, bars(6), 16)).triangles).toBeGreaterThan(0);
  const legs = [{ name: "legs", zoom: 13 as const, code: "for (const [x, y] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) b.loft({ rings: [[0, 50], [50, 25], [100, 10]].map(([z, r]) => [[-8, -8], [8, -8], [8, 8], [-8, 8]].map(([i, j]) => [x * r + i, y * r + j, z])), colour: 'lm_roof' });" }];
  expect((await assemble(deps, legs, 16)).triangles).toBeGreaterThan(0);
  const panels = [{ name: "panels", zoom: 13 as const, code: "for (let i = 0; i < 30; i++) b.hull({ points: [0, 0.5].flatMap((y) => [[i * 12, y, 0], [i * 12 + 10, y, 0], [i * 12, y + 10, 20], [i * 12 + 10, y + 10, 20]]), colour: 'lm_roof' });" }];
  expect((await assemble(deps, panels, 16)).triangles).toBeGreaterThan(0);
});
