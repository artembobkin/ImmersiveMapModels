// A building begun from the map's data and its parts built at the four zooms,
// with no network and no graphics card.

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { DiskFiles } from "../src/cli/Disk.ts";
import { nodeImaging } from "../src/cli/NodeImaging.ts";
import { foundOnDisk } from "../src/cli/Site.ts";
import { begin, building } from "../src/cli/Task.ts";
import { loadFont } from "../src/generator/Letters.ts";
import { LandmarkSource } from "../src/generator/LandmarkSource.ts";
import { loadManifold } from "../src/generator/model/Union.ts";
import { assemble } from "../src/modelling/Assemble.ts";
import { budgetOf } from "../src/modelling/Budget.ts";
import { readJSON } from "../src/project/Files.ts";
import { tileAt, tileName } from "../src/map/TileGrid.ts";
import type { FeatureCollection } from "../src/osm/TileOsm.ts";
import { Palette } from "../src/palette/Palette.ts";
import { AgentTools } from "../src/tools/Tools.ts";
import type { Environment } from "../src/tools/Environment.ts";

const lon = 12.4, lat = 41.9, id = "way/7";
const ring = [[lon - 1e-4, lat - 1e-4], [lon + 1e-4, lat - 1e-4], [lon + 1e-4, lat + 1e-4], [lon - 1e-4, lat + 1e-4], [lon - 1e-4, lat - 1e-4]];
const cut = { type: "FeatureCollection", features: [{ type: "Feature", id, properties: { building: "yes", name: "Town hall", height: "12" }, geometry: { type: "Polygon", coordinates: [ring] } }] } as unknown as FeatureCollection;

async function begun(): Promise<Environment> {
  const files = new DiskFiles(await mkdtemp(join(tmpdir(), "models-")));
  const env = { files, tileCut: async () => cut, foundReferences: { load: async () => [], save: async () => undefined } } as unknown as Environment;
  await begin(env, id, lon, lat);
  return env;
}

it("is begun once, named by its name and its OSM id", async () => {
  const env = await begun(), entry = (await building(env))!;
  expect(entry.folder).toBe(`tiles/${tileName(tileAt(lat, lon))}/landmarks/town-hall-way-7/`);
  expect((await begin(env, id, lon, lat)).folder).toBe(entry.folder);
  await expect(begin({ ...env, files: new DiskFiles(await mkdtemp(join(tmpdir(), "models-"))) }, "way/8", lon, lat)).rejects.toThrow("no building way/8");
});

it("refuses a tool it does not have, in words", async () => {
  const env = await begun(), entry = (await building(env))!;
  const said = await new AgentTools(env, entry).call("no_such_tool", {});
  expect(said.isError).toBe(true);
});

it("asks the archive first, then the services, and takes the agent's own photos last", async () => {
  const env = await begun(), entry = (await building(env))!, tools = new AgentTools(env, entry);
  const words = async (name: string, args: Record<string, unknown>) => (await tools.call(name, args)).content.map((c) => (c.type === "text" ? c.text : "")).join("");
  const own = { photos: [{ page: "https://example.com/a", picture: "https://example.com/a.jpg", facade: "south-facade" }] };
  expect(await words("search_references", { source: "files" })).toContain("archive comes first");
  expect(await words("import_own_photos", own)).toContain('source: "archive"');
  // The archive that does not answer holds nobody up.
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 503 }));
  expect(await words("search_references", { source: "archive" })).toContain("did not answer");
  expect(await words("import_own_photos", own)).toMatch(/sources come first.*street.*facade.*files/s);
  vi.unstubAllGlobals();
});

it("goes on with its own search after something was decided of a photo", async () => {
  const env = await begun(), entry = (await building(env))!, kept = foundOnDisk(env.files);
  await kept.save([{ source: "street", id: "k:1", verdict: "rejected", why: "blurred" }]);
  await kept.save([{ source: "street", id: "k:1", verdict: "seen" }]);
  expect(await kept.load()).toEqual([{ source: "street", id: "k:1", verdict: "rejected", why: "blurred", photo: null }]);
  const photo = { id: "k:2", lon, lat: lat - 5e-4, compass: 0, pitch: null, pano: false, camera: "perspective", fov: 60, width: 1920, height: 1080, captured: 1.7e12, sequence: "k:s", quality: null, fromDevice: true, poseDoubt: false, author: "A", license: "CC0", link: "https://example.com/2", small: "https://example.com/2.jpg" };
  vi.stubGlobal("fetch", async (url: string) => (String(url).includes("photos/street") ? Response.json({ photos: [photo], notes: ["One service did not answer."] }) : new Response("{}", { status: 503 })));
  // Each command is a run of its own.
  const words = async (args: object) => (await new AgentTools({ ...env, foundReferences: kept, imaging: nodeImaging() }, entry).call("search_references", args as Record<string, unknown>)).content.map((c) => (c.type === "text" ? c.text : "")).join("");
  await words({ source: "archive" });
  expect(await words({ source: "street", facade: "south-facade" })).toMatch(/1 of 1 street photos.*One service did not answer.*s1 44 m, from the south, shows the south facade whole/s);
  vi.unstubAllGlobals();
});

it("is built at every zoom within its triangles, and runs a part's code with no network", async () => {
  const env = await begun(), entry = (await building(env))!;
  const source = new LandmarkSource(await readJSON(env.files, `${entry.folder}landmark.json`));
  const deps = { wasm: await loadManifold(), font: await loadFont(), source, palette: Palette.standard };
  const parts = [{ name: "body", zoom: 13 as const, code: "b.block({ base: 0, top: 12, colour: 'lm_cream', openings: b.windowRow({ wall: 0, from: 1, to: 15, z: 4, count: 5, width: 1.4, height: 2 }) });" }];
  for (const zoom of [13, 14, 15, 16] as const) {
    const { triangles } = await assemble(deps, parts, zoom);
    expect(triangles).toBeGreaterThan(0);
    expect(triangles).toBeLessThanOrEqual(budgetOf(zoom));
  }
  await expect(assemble(deps, [{ name: "body", zoom: 13, code: "await fetch('https://example.com')" }], 16)).rejects.toThrow('the part "body" failed');
});
