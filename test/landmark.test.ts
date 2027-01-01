// The landmark toolset: its words build what they say, its example is within its triangles at every zoom,
// and a building that did not take it has none of it.

import { readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { DiskFiles } from "../src/cli/Disk.ts";
import { nodeImaging } from "../src/cli/NodeImaging.ts";
import { begin, building } from "../src/cli/Task.ts";
import { loadFont } from "../src/generator/Letters.ts";
import { LandmarkSource } from "../src/generator/LandmarkSource.ts";
import { loadManifold } from "../src/generator/model/Union.ts";
import { cornerNormals, type Shade } from "../src/generator/Smooth.ts";
import { assemble } from "../src/modelling/Assemble.ts";
import { budgetOf } from "../src/modelling/Budget.ts";
import { definitions } from "../src/modelling/Tools.ts";
import { keptMap } from "../src/osm/MapData.ts";
import type { FeatureCollection } from "../src/osm/TileOsm.ts";
import { Palette } from "../src/palette/Palette.ts";
import { PhotoStore } from "../src/photos/PhotoStore.ts";
import { readJSON, writeJSON } from "../src/project/Files.ts";
import type { Environment } from "../src/tools/Environment.ts";
import { AgentTools } from "../src/tools/Tools.ts";
import { enlargedFiles, storeEnlarged } from "../src/toolsets/landmark/Enlarged.ts";
import { house } from "../src/toolsets/house/House.ts";
import { uplightFor } from "../src/render/Uplight.ts";
import { toolsets } from "../src/toolsets/Toolsets.ts";
import { landmark } from "../src/toolsets/landmark/Landmark.ts";
import colours from "./palette.json" with { type: "json" };

const palette = Palette.from(colours).with([["lm_own_tower_warm", "#D6C7B2"], ["lm_own_tower_deep", "#A3937F"], ["lm_own_tower_lamp", "#F2E2B4"]]);
const lon = 12.4, lat = 41.9, id = "way/7";
const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([x, y]) => [lon + x! * 1e-4, lat + y! * 1e-4]);
const map = { type: "FeatureCollection", features: [{ type: "Feature", id, properties: { building: "yes", name: "Tower", height: "300" }, geometry: { type: "Polygon", coordinates: [ring] } }] } as unknown as FeatureCollection;

async function begun() {
  const files = new DiskFiles(await mkdtemp(join(tmpdir(), "models-"))), imaging = nodeImaging();
  const env: Environment = { files, imaging, photos: new PhotoStore(files, imaging), map: () => keptMap(files), open: async () => { throw new Error("none"); }, renderer: async () => { throw new Error("none"); } };
  await begin(env, map, id, lon, lat);
  const entry = (await building(env))!, source = new LandmarkSource(await readJSON(files, `${entry.folder}landmark.json`));
  return { env, files, entry, deps: { wasm: await loadManifold(), font: await loadFont(), source, palette } };
}

const part = (code: string) => [{ name: "part", zoom: 13 as const, code }];
const wall = "b.add(b.geo.Manifold.cube([20, 20, 20], true).translate([0, 0, 10]), 'lm_cream');";

it("has words that no other toolset has, and none of theirs", async () => {
  const { deps } = await begun();
  for (const word of ["paint", "soft", "slab"]) {
    for (const toolset of toolsets) if (toolset !== landmark) await expect(assemble({ ...deps, toolset }, part(`b.${word}({})`), 16)).rejects.toThrow(/not a function/);
  }
  for (const word of ["block", "form", "box", "bay"]) await expect(assemble({ ...deps, toolset: landmark }, part(`b.${word}({})`), 16)).rejects.toThrow(/not a function/);
  await expect(assemble({ ...deps, toolset: house }, part("b.hull({ points: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], colour: 'lm_cream', shade: 'soft' })"), 16)).rejects.toThrow(/"smooth" or "flat"/);
});

it("is taken by a command, which brings its brief, its triangles and its commands", async () => {
  const { env, files, entry } = await begun();
  await writeJSON(files, `${entry.folder}photos.json`, { photos: [{ id: 1, walls: [0], lens: "wide", eye: [0, -60], }] });
  const call = async (name: string, args = {}) => {
    const { content, isError } = await new AgentTools(env, entry).call(name, args);
    return { isError, words: content.map((c) => (c.type === "text" ? c.text : "")).join(" ") };
  };
  expect(definitions.map((d) => d.name)).toContain("enlarge");
  expect(await call("enlarge", { zoom12: 2 })).toMatchObject({ isError: true, words: expect.stringContaining("use_toolset") });
  expect((await call("use_toolset", { toolset: "castle" })).isError).toBe(true);
  expect(await call("use_toolset", { toolset: "object" })).toMatchObject({ isError: true, words: expect.stringContaining("is for objects") });
  expect((await call("use_toolset", { toolset: "landmark" })).words).toContain("Now get_task");
  const told = (await call("get_task")).words;
  expect(told).toContain("A TOY OF ITSELF");
  expect(told).toContain("b.slab(");
  expect(await readJSON(files, `${entry.folder}work.json`)).toMatchObject({ toolset: "landmark", known: true });
  expect((await call("enlarge", { zoom12: 20 })).isError).toBe(true);
  expect((await call("enlarge", { zoom12: 2.5, zoom11: 5 })).words).toContain("2.5 times its size at zoom 12 and 5 times its size at zoom 11");
  await call("use_toolset", { toolset: "house" });
  const work = await readJSON(files, `${entry.folder}work.json`);
  expect(work).toMatchObject({ toolset: "house" });
  for (const gone of ["known", "settings"]) expect(work).not.toHaveProperty(gone);
});

it("builds its example at every zoom within its triangles, and the larger one for zooms 12 and 11", async () => {
  const { deps, files, entry } = await begun(), models = new Map();
  const parts = ["shared", "iron", "top"].map((name) => ({ name, zoom: 13 as const, code: readFileSync(join(import.meta.dirname, `../src/toolsets/landmark/examples/eiffel-tower/${name}.js`), "utf8") }));
  for (const zoom of [13, 14, 15, 16] as const) {
    const { triangles, glb } = await assemble({ ...deps, toolset: landmark }, parts, zoom);
    expect(triangles).toBeGreaterThan(100);
    expect(triangles).toBeLessThanOrEqual(budgetOf(zoom, true));
    models.set(zoom, glb);
  }
  const of = { files, folder: entry.folder, palette, models, centre: [0, 0] as const, outline: [], block: false, around: async () => ({ buildings: [], streets: [] }) };
  await storeEnlarged({ ...of, settings: { enlarged: { 12: 2.5, 11: 5 } } });
  for (const file of Object.values(enlargedFiles)) expect((await files.read(entry.folder + file))!.length).toBeGreaterThan(1000);
  await storeEnlarged({ ...of, settings: { enlarged: { 12: 2.5 } } });
  expect(await files.read(entry.folder + enlargedFiles[11])).toBeNull();
});

it("paints a patch on a face as two triangles, off it by the zoom and its layer, and refuses one that is not flat", async () => {
  const { deps } = await begun(), with_ = { ...deps, toolset: landmark };
  const patch = (last: string, more = "") => part(`${wall} b.paint({ points: [[-5, -10, 5], [5, -10, 5], [5, -10, 15], ${last}], out: [0, -1, 0], colour: 'lm_roof'${more} });`);
  const plain = await assemble(with_, part(wall), 16);
  for (const [zoom, more, off] of [[16, "", 0.05], [16, ", layer: 1", 0.1], [13, "", 0.4]] as const) {
    const built = await assemble(with_, patch("[-5, -10, 15]", more), zoom), corners = built.tris.get("lm_roof")!;
    expect(built.triangles).toBe(plain.triangles + 2);
    for (const p of corners) expect(p.y).toBeCloseTo(-10 - off, 5);
  }
  await expect(assemble(with_, patch("[-5, -9, 15]"), 16)).rejects.toThrow(/not flat/);
});

it("gives a slab as many round edges as its zoom shows, in its own size at all of them", async () => {
  const { deps } = await begun(), counts = [];
  for (const zoom of [13, 14, 15] as const) {
    const built = await assemble({ ...deps, toolset: landmark }, part("b.slab({ ring: [[-20, -10], [20, -10], [20, 10], [-20, 10]], base: 5, top: 15, round: 2, colour: 'lm_cream' });"), zoom);
    counts.push(built.triangles);
    const all = [...built.tris.values()].flat();
    expect([Math.min(...all.map((p) => p.x)), Math.max(...all.map((p) => p.y)), Math.max(...all.map((p) => p.z))].map((v) => Math.round(v * 100) / 100)).toEqual([-20, 10, 15]);
  }
  expect(counts).toEqual([12, 48, 64]);
  await expect(assemble({ ...deps, toolset: landmark }, part("b.slab({ ring: [[0, 0], [20, 0], [5, 5], [0, 20]], base: 0, top: 9, round: 1, colour: 'lm_cream' });"), 16)).rejects.toThrow(/convex/);
});

it("lights a bevel as a round edge and leaves the walls beside it flat", () => {
  const p = (x: number, y: number, z: number) => ({ x, y, z });
  const wall = (a: [number, number], b: [number, number]) => [p(...a, 0), p(...b, 0), p(...b, 10), p(...a, 0), p(...b, 10), p(...a, 10)];
  const tris = new Map([["lm_cream", [...wall([0, 0], [9, 0]), ...wall([9, 0], [10, 1]), ...wall([10, 1], [10, 10])]]]);
  const normals = cornerNormals(tris, new Map([["lm_cream", Array<Shade>(6).fill("soft")]])).get("lm_cream")!;
  for (const n of normals.slice(0, 6)) expect(n.y).toBeCloseTo(-1, 3);
  for (const n of normals.slice(12)) expect(n.x).toBeCloseTo(1, 3);
  expect(normals[6]!.y).toBeCloseTo(-1, 3);
  expect(normals[7]!.x).toBeCloseTo(1, 3);
});

it("carries soft light round the corner where three bevels meet", () => {
  const hull = (r: number, c: number) => { // the corner's small face, the slope beside it, the top and a wall
    const a = [10, 10 - r, 0], b = [10 - r, 10, 0], d = [10 - r, 10 - r - c, r], e = [10 - r - c, 10 - r, r];
    const t = (...v: number[][]) => v.map(([x, y, z]) => ({ x: x!, y: y!, z: z! }));
    return [...t(a, b, e), ...t(a, e, d), ...t([10, -10, 0], a, d), ...t([10, -10, -10], a, [10, -10, 0]), ...t([10, -10, -10], [10, 10 - r, -10], a), ...t([10, 10 - r, -10], b, a), ...t(d, e, [-10, -10, r])];
  };
  const tris = new Map([["lm_cream", hull(3, 1.2426)]]), list = tris.get("lm_cream")!;
  const normals = cornerNormals(tris, new Map([["lm_cream", Array<Shade>(list.length / 3).fill("soft")]])).get("lm_cream")!;
  // Every face at the wall's corner is lit there as the wall is, the small one too.
  const there = normals.filter((_, i) => list[i]!.x === 10 && list[i]!.y === 7 && list[i]!.z === 0);
  expect(there.length).toBeGreaterThan(5);
  for (const n of there) expect(n.x).toBeGreaterThan(0.99);
});

it("lights from a terrace up, the side turned to the lamps most and what looks inward hardly", () => {
  const light = uplightFor([{ colour: "#FFFFFF", strength: 1, height: 50, base: 64, from: [0, -3] }, { colour: "#FFFFFF", strength: 0.5, height: 40 }]);
  // An upright face across y, 10 m wide, turned to -y or away from it.
  const face = (y: number, z0: number, z1: number, south: boolean) => { const [a, c] = south ? [-5, 5] : [5, -5]; return [a, y, z0, c, y, z0, c, y, z1]; };
  const of = (y: number, z0: number, z1: number, south = true) => light("lm_cream", face(y, z0, z1, south), 0, 0);
  expect(of(-20, 64, 114)).toEqual({ rows: [0, 0, 64], tint: [255, 255, 255] });
  expect(of(20, 64, 114, false)!.tint[0]).toBeLessThan(100);
  expect(of(20, 64, 114)!.tint[0]).toBeLessThan(30);
  // Under the terrace the ground's lamps alone reach, and between their end and the terrace there is none.
  expect(of(-20, 0, 40)!.tint[0]).toBe(128);
  expect(of(-20, 41, 60)).toBeNull();
});
