// An object that is no building: begun by its name and place on a plot of its
// size, searched for by them, and baked into pieces that replace nothing.

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { modelZooms } from "../src/archive/ModelZooms.ts";
import { bakePieces, pieceInputs } from "../src/archive/Pieces.ts";
import { modelCounts, modelShadow, readPiece } from "../src/archive/PieceTile.ts";
import { DiskFiles } from "../src/cli/Disk.ts";
import { isBridge, plotOf } from "../src/cli/main.ts";
import { objectFiles, objectAt, upload, type ObjectPlace } from "../src/cli/Site.ts";
import { beginObject, plotCorners, usePhotos } from "../src/cli/Task.ts";
import { LandmarkSource } from "../src/generator/LandmarkSource.ts";
import { loadFont } from "../src/generator/Letters.ts";
import { loadManifold } from "../src/generator/model/Union.ts";
import { signedArea } from "../src/generator/Vec.ts";
import { tileAt, tileName } from "../src/map/TileGrid.ts";
import { assemble } from "../src/modelling/Assemble.ts";
import type { FeatureCollection } from "../src/osm/TileOsm.ts";
import { searchWords } from "../src/photos/Subject.ts";
import { readJSON } from "../src/project/Files.ts";
import { Palette } from "../src/palette/Palette.ts";
import type { Environment } from "../src/tools/Environment.ts";
import { objectScene } from "../src/tools/street/SceneOf.ts";
import { AgentTools } from "../src/tools/Tools.ts";
import colours from "./palette.json" with { type: "json" };

const lon = 12.4, lat = 41.9, key = tileAt(lat, lon), slug = "column-at-4190000n-1240000e";
const place: ObjectPlace = { tile: tileName(key), slug, id: `${key.x}-${key.y}-${slug}`, centre: [lon, lat], reach: 250 };
const plot = { length: 40, width: 10, height: 30, bearing: 90 };
const cut = { type: "FeatureCollection", features: [] } as unknown as FeatureCollection;

afterEach(() => vi.unstubAllGlobals());

async function empty(): Promise<Environment> {
  return { files: new DiskFiles(await mkdtemp(join(tmpdir(), "models-"))), tileCut: async () => cut, paletteAt: async () => colours, foundReferences: { load: async () => [], save: async () => undefined } } as unknown as Environment;
}

it("is begun on a plot of its size, turned to its bearing, and replaces no building", async () => {
  const env = await empty();
  await expect(beginObject(env, "Column", place, null)).rejects.toThrow("--size");
  await expect(beginObject(env, "Column", place, { ...plot, length: 600 })).rejects.toThrow("may reach 250 m");
  const { entry } = await beginObject(env, "Column", place, plot);
  expect(entry.folder).toBe(`tiles/${place.tile}/landmarks/${slug}/`);
  const source = new LandmarkSource(await readJSON(env.files, `${entry.folder}landmark.json`)), ring = source.ring(source.buildings[0]!.osm)!;
  expect(source).toMatchObject({ object: { reach: 250 }, isMonument: true });
  const across = (k: "x" | "y") => Math.max(...ring.map((p) => p[k])) - Math.min(...ring.map((p) => p[k]));
  expect([Math.round(across("x")), Math.round(across("y"))]).toEqual([40, 10]);
  expect(signedArea(ring)).toBeGreaterThan(0);
  const { source: piece } = await pieceInputs(env.files, entry.folder, null, new Map());
  expect(piece).toMatchObject({ id: place.id, replaces: [], longitude: lon, latitude: lat });
});

it("carries its coarsest model as the shadow of its three pieces, and a building carries none", async () => {
  const env = await empty(), { entry } = await beginObject(env, "Column", place, plot), palette = Palette.from(colours), folder = entry.folder;
  const deps = { wasm: await loadManifold(), font: await loadFont(), source: new LandmarkSource(await readJSON(env.files, `${folder}landmark.json`)), palette };
  const code = "b.box({ at: [0, 0], base: 0, size: [6, 6, 30], colour: 'lm_cream' }); b.from(14, () => b.cylinder({ at: [0, 0], base: 29, radius: 2, height: 9, colour: 'lm_cream' }));";
  const meshes = new Map(await Promise.all(modelZooms.map(async (zoom) => [zoom, (await assemble(deps, [{ name: "column", zoom: 13, code }], zoom)).glb] as const)));
  const inputs = await pieceInputs(env.files, folder, null, meshes), pieces = await bakePieces(inputs, palette);
  expect(Object.keys(pieces).sort()).toEqual(["high", "low", "medium"]);
  const shadows = Object.values(pieces).map((piece) => readPiece(piece).models[0]!).map((m) => ({ shadow: modelShadow(m)!.triangles, shown: modelCounts(m).triangles }));
  for (const { shadow, shown } of shadows) {
    expect(shadow).toBeGreaterThan(0);
    expect(shadow).toBeLessThanOrEqual(50);
    expect(shown).toBeGreaterThan(shadow);
  }
  const house = await bakePieces({ ...inputs, source: { ...inputs.source, object: false, replaces: ["way/1"] } }, palette);
  expect(Object.keys(house)).toHaveLength(4);
  for (const piece of Object.values(house)) expect(modelShadow(readPiece(piece).models[0]!)).toBeNull();
});

it("is gone on with as it is, and set on another plot when one is given", async () => {
  const env = await empty(), search = `references/object-${place.id}.json`;
  await beginObject(env, "Column", place, plot);
  expect((await beginObject(env, "Column", place, null)).resized).toBe(false);
  expect((await beginObject(env, "Column", place, plot)).resized).toBe(false);
  expect((await beginObject(env, "Column", place, { ...plot, height: 50 })).resized).toBe(true);
  expect(await readJSON(env.files, search)).toMatchObject({ top: 50, object: { name: "Column", lat, lon } });
});

it("is searched for by its name, place and plot", async () => {
  const env = await empty(), { entry } = await beginObject(env, "Column", place, plot), asked: URL[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(new URL(url, "https://example.com"));
    return Response.json({ photos: [], notes: [] });
  });
  for (const source of ["archive", "files", "air"]) expect((await new AgentTools(env, entry).call("search_references", { source })).isError).toBe(false);
  expect(asked.map((u) => u.pathname.split("/").at(-1))).toEqual(["of", "files", "air"]);
  for (const { searchParams: q } of asked) {
    expect([q.get("object"), q.get("at"), q.has("osm"), q.has("building")]).toEqual(["Column", "41.900000,12.400000", false, false]);
  }
  expect(asked[1]!.searchParams.get("outline")!.split(";")).toHaveLength(4);
  expect(asked[1]!.searchParams.get("tall")).toBe("30");
});

it("is searched for near its place when it is longer than a search goes", () => {
  const long = plotCorners([lon, lat], { ...plot, length: 3000 }), { outline } = searchWords({ name: "Wall", lat, lon, outline: long, tall: 30 }, { lat, lon });
  for (const [x, y] of outline!.split(";").map((c) => c.split(",").map(Number))) expect(Math.hypot((x! - lon) * Math.cos((lat * Math.PI) / 180) * 111_320, (y! - lat) * 110_574)).toBeLessThan(600);
});

it("is not hidden by a building it stands on", async () => {
  const square = (id: string, x: number, half: number) => ({ type: "Feature", id, properties: { building: "yes" }, geometry: { type: "Polygon", coordinates: [[[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([a, b]) => [lon + x + a! * half, lat + b! * half])] } });
  const round = { type: "FeatureCollection", features: [square("way/1", 0, 2e-4), square("way/2", 1e-3, 1e-4)] } as unknown as FeatureCollection;
  const scene = await objectScene(plotCorners([lon, lat], plot), 30, async () => round);
  expect(scene.others).toHaveLength(1);
  expect(scene.top).toBe(30);
});

it("is filed where the site says, and sent by its name and place", async () => {
  const answers = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(place));
  vi.stubGlobal("fetch", answers);
  expect(await objectAt("Column", lat, lon)).toEqual(place);
  answers.mockResolvedValueOnce(Response.json({ ...place, slug: "../out" }));
  await expect(objectAt("Column", lat, lon)).rejects.toThrow("download the generator anew");
  answers.mockResolvedValueOnce(Response.json({ error: "by someone else" }, { status: 409 }));
  await expect(objectAt("Column", lat, lon)).rejects.toThrow("by someone else");
  const env = await empty(), { entry } = await beginObject(env, "Column", place, plot);
  expect(objectFiles).toHaveLength(13);
  for (const name of objectFiles) await env.files.write(entry.folder + name, "x");
  await upload(env.files, entry, { object: "Column", at: `${lat},${lon}` });
  const form = answers.mock.lastCall![1]!.body as FormData;
  expect([form.get("object"), form.get("at"), form.get("tile"), form.has("building"), form.has("pieces/z13.tile")]).toEqual(["Column", "41.9,12.4", place.tile, false, false]);
});

it("may be a thing made up, modelled from the person's words with no photo", async () => {
  const env = await empty(), { entry } = await beginObject(env, "Red whale", place, plot, "a red whale, jumping");
  const said = async (name: string, args = {}) => (await new AgentTools(env, entry).call(name, args)).content.map((c) => (c.type === "text" ? c.text : "")).join("");
  const brief = await said("get_task");
  expect(brief).toContain('"a red whale, jumping"');
  expect(brief).not.toContain("THE PHOTOS:");
  expect(await said("add_colour", { name: "whale", colour: "#C8302E" })).toMatch(/lm_own_whale #\w{6} is made/);
  expect(await readJSON(env.files, `${entry.folder}credits.json`)).toMatchObject({ photos: [] });
  await expect(usePhotos(env, entry)).rejects.toThrow("from no photo");
  // Begun again without the words, it is the same thing.
  await beginObject(env, "Red whale", place, null);
  expect(await said("get_task")).toContain("a red whale, jumping");
});

it("is no bridge, which is of the roads", () => {
  for (const name of ["Ha'penny Bridge", "Pont Neuf", "Крымский мост", "Köhlbrandbrücke"]) expect(isBridge(name)).toBe(true);
  for (const name of ["Buckingham Fountain", "Памятник строителям моста у реки", "Monument to the bridge builders"]) expect(isBridge(name)).toBe(false);
});

it("has its size given in metres", () => {
  expect(plotOf("120x18.5x10", "40")).toEqual({ length: 120, width: 18.5, height: 10, bearing: 40 });
  for (const size of ["12", "12x12", "0x5x5", "5x5x2000"]) expect(() => plotOf(size)).toThrow("--size");
  expect(() => plotOf("5x5x5", "north")).toThrow("--bearing");
});
