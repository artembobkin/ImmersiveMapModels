import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { gunzipSync } from "node:zlib";
import { loadArchiveWasm } from "../src/archive/ArchiveWasm.ts";
import { modelGeometry, modelIDs, type PieceContents } from "../src/archive/PieceTile.ts";
import { houseLimit } from "../src/architecture/Compiler.ts";
import { build, levels, locate, neighbours } from "../src/architecture/area/Build.ts";
import { cleanRing, Grid, footprint, structures, type Road } from "../src/architecture/area/Plan.ts";
import { asTile, packet, digest, unpack } from "../src/architecture/area/Package.ts";
import { design, mapPaint, paintOf } from "../src/architecture/area/Style.ts";
import { inspectArea, keyForArea, publishArea } from "../src/cli/NycAreaDelivery.ts";
import { covers, surveyTiles } from "../src/cli/NycAreaSurvey.ts";
import { viewMesh } from "../src/cli/NycAreaView.ts";
import { tileAt } from "../src/map/TileGrid.ts";
import { TileProjection } from "../src/osm/TileProjection.ts";
import { MemoryFiles } from "../src/project/Files.ts";

const frame = new TileProjection(tileAt(40.72, -73.99)), dir = "test.area/";
const rect = (x: number, y: number, w: number, h: number) => [
  { x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h },
];
const shape = (x: number, w: number) => [{ outer: rect(x, 0, w, 12), holes: [] }];
const a = footprint("way/1", shape(-8, 8), { building: "apartments" }, false, 0, 16);
const b = footprint("way/2", shape(1, 8), { building: "commercial" }, false, 0, 23);
const part = footprint("relation/3", shape(2, 5), { "building:part": "yes" }, true, 12, 23);
const plan = structures([a, b, part], new Set()).buildings;
const grid = neighbours(plan), roads = new Grid<Road>(35);
const pieces = () => plan.flatMap(b => levels.map(z => build("area/test/w" + b.source.osm.split("/")[1],
  locate(b, frame), b, z, roads, grid).piece));
beforeAll(async () => { await loadArchiveWasm(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("district footprints", () => {
  it("includes all source tiles crossed by the boundary, including thin diagonal slivers", () => {
    const band: [number, number][] = [[40.722, -74.02], [40.7218, -74.02], [40.718, -73.98], [40.7182, -73.98]];
    expect(surveyTiles(band).length).toBeGreaterThan(3);
    expect(covers(band, 40.72, -74)).toBe(true);
    expect(covers(band, 40.722, -74)).toBe(false);
    expect(() => surveyTiles([[0, 0], [0, 1], [1, 0]])).toThrow(/NYC/);
    expect([15, 16, 17].map(houseLimit)).toEqual([Infinity, Infinity, Infinity]);
  });
  it("preserves the podium below a raised part, hides covered envelopes and never splits a protected model", () => {
    expect(plan).toHaveLength(2);
    expect(plan[1]!.replaces).toEqual(["way/2", "relation/3"]);
    expect(plan[1]!.solids.map(v => [v.min, v.height])).toEqual([[0, 12], [12, 23]]);
    const covered = { ...part, ...footprint("way/7", shape(1, 8), part.tags, true, 0, 12) };
    expect(structures([b, covered], new Set()).buildings[0]!.solids).toEqual([covered]);
    expect(structures([b, part], new Set([part.osm])).buildings).toEqual([]);
    expect(structures([b, { ...part, min: 30, height: 42 }], new Set()).buildings).toHaveLength(2);
  });
  it("keeps courtyards open in the baked tile, in both ring orientations", () => {
    const p = footprint("way/4", [{ outer: cleanRing(rect(-10, -10, 20, 20).reverse(), false),
      holes: [cleanRing(rect(-3, -3, 6, 6), true)] }], { building: "yes" }, false, 0, 12);
    const [h] = structures([p], new Set()).buildings;
    const { piece } = build("area/test/w4", locate(h!, frame), h!, 15, roads, neighbours([h!]));
    const { triangles, positions } = modelGeometry(piece);
    let area = 0;
    for (let i = 0; i < triangles.length; i += 3) {
      const a = triangles[i]! * 3, b = triangles[i + 1]! * 3, c = triangles[i + 2]! * 3;
      area += ((positions[b]! - positions[a]!) * (positions[c + 1]! - positions[a + 1]!) -
        (positions[b + 1]! - positions[a + 1]!) * (positions[c]! - positions[a]!)) / 2;
    }
    expect(area / frame.unitsPerMetre ** 2).toBeCloseTo(364, 1);
  });
  it("uses observed materials before a deterministic neighbourhood palette", () => {
    const old = { ...a, city: { year: 1884, floors: 5, district: "SoHo-Cast Iron Historic District" } };
    expect(design(old).kind).toBe("loft");
    expect(design({ ...a, city: { year: 1884, floors: 5 } }).kind).toBe("tenement");
    expect(design({ ...old, tags: { "building:material": "glass", "building:colour": "#aabbcc" } }))
      .toMatchObject({ kind: "glass", wall: 0xaabbcc });
    expect(paintOf("#abc")).toBe(0xaabbcc);
    expect(paintOf("constructor")).toBeUndefined();
  });
  it("keeps every district owner from z15 and brings out window contrast at street level", () => {
    expect(levels).toEqual([15, 16, 17]);
    const built = pieces();
    for (const z of levels) {
      expect(built.filter(p => p.zoom === z).flatMap(modelIDs)).toEqual(["area/test/w1", "area/test/w2"]);
      const { surface, glass } = mapPaint(z, 16);
      const wall = surface(0xac5443);
      expect(Math.min(wall >> 16, wall >> 8 & 255, wall & 255)).toBeGreaterThan(210);
      expect(glass(0x39546a)).toBeLessThan(wall);
    }
    expect(mapPaint(15, 16).glass(0x39546a)).toBeGreaterThan(mapPaint(17, 16).glass(0x39546a));
  });
});

async function filesFor(parts: PieceContents[]) {
  const files = new MemoryFiles(), p = packet("test", parts);
  await files.write(dir + "packets/" + p.sha + ".imna.gz", p.bytes);
  const tiles = [];
  for (const [key, models] of p.cells) {
    const path = "buildings/2/" + key + ".mvt", data = asTile(models);
    await files.write(dir + "preview.tiles/" + path, data);
    tiles.push({ path, bytes: data.length, sha: digest(data) });
  }
  await files.write(dir + "survey.json", "{}");
  const ids = [...new Set(parts.flatMap(modelIDs))];
  await files.write(dir + "preview.tiles/manifest.json", JSON.stringify({ name: "test", ids, version: 1, firstZoom: 15, complete: true, tiles,
    survey: digest("{}"), packets: [{ sha: p.sha, models: p.models, bytes: p.bytes.length }] }));
  return { files, p, tiles };
}
describe("ready district geometry", () => {
  it("joins the north and south neighbours in a street view across a tile seam", () => {
    const homes = [-13, 1].map((y, i) => footprint("way/" + (8 + i), [{ outer: rect(-4, y, 8, 12), holes: [] }],
      { building: "house" }, false, 0, 9));
    const street = structures(homes, new Set()).buildings;
    const items = street.map((s, i) => ({
      piece: build("area/test/w" + (8 + i), locate(s, frame), s, 17, roads, neighbours(street)).piece, index: 0,
    }));
    expect(items[0]!.piece.y).toBe(items[1]!.piece.y + 1);
    const at = [frame.centre.latitude, frame.centre.longitude] as const;
    const mesh = viewMesh([...at], items);
    expect(mesh.lo[2]).toBeCloseTo(-13, 1);
    expect(mesh.hi[2]).toBeCloseTo(13, 1);
    expect(mesh.hi[0] - mesh.lo[0]).toBeCloseTo(8, 1);
  });

  it("checks every submitted owner without network and renders the actual compact window attributes", async () => {
    const { files, p } = await filesFor(pieces());
    const network = vi.fn();
    vi.stubGlobal("fetch", network);
    await publishArea(files, "", { name: "test", check: true }, false);
    expect(network).not.toHaveBeenCalled();
    const cells = unpack("test", gunzipSync(p.bytes));
    const [first] = [...cells.values()].filter(p => p.zoom === 17);
    const mesh = viewMesh([40.72, -73.99], [{ piece: first!, index: 0 }]);
    expect(mesh.positions.every(Number.isFinite)).toBe(true);
    expect(mesh.windows.some(Boolean)).toBe(true);
    expect(mesh.colours.every(x => x >= 0 && x <= 1)).toBe(true);
  });
  it("stops before a write when a reviewed tile or its survey changed", async () => {
    const { files, tiles } = await filesFor(pieces());
    const network = vi.fn();
    vi.stubGlobal("fetch", network);
    await files.write(dir + "preview.tiles/" + tiles[0]!.path, new Uint8Array());
    await expect(publishArea(files, "https://example.invalid", { name: "test" }, false)).rejects.toThrow(/Changed preview/);
    await files.write(dir + "survey.json", "changed");
    await expect(inspectArea(files, "test")).rejects.toThrow(/Survey/);
    expect(network).not.toHaveBeenCalled();
  });

  it("resumes a checked upload after an interrupted commit and saves only the matching receipt", async () => {
    const { files, p, tiles } = await filesFor(pieces());
    const name = "test", site = "https://example.invalid", target = "map", packets = [p.sha];
    const receipt = { name, target, revision: keyForArea(name, packets), buildings: p.models, tiles: tiles.length,
      template: "https://tiles.immersivemap.dev/buildings/2/{z}/{x}/{y}.mvt" };
    const network = vi.fn()
      .mockResolvedValueOnce(Response.json({ name, revision: p.sha, models: p.models, staged: true }))
      .mockRejectedValueOnce(new Error("interrupted"))
      .mockResolvedValueOnce(Response.json({ ...receipt, buildings: p.models + 1 }))
      .mockResolvedValueOnce(Response.json(receipt));
    vi.stubGlobal("fetch", network);
    const commit = () => publishArea(files, site, { name }, false);
    await expect(commit()).rejects.toThrow("interrupted");
    expect(await files.read(dir + "staged.json")).not.toBeNull();
    await expect(commit()).rejects.toThrow(/receipt/);
    expect(await files.read(dir + "map.receipt.json")).toBeNull();
    await commit();
    expect(network).toHaveBeenCalledTimes(4);
    expect(network.mock.calls[0]![1].body).toEqual(new Uint8Array(p.bytes));
    for (const [, init] of network.mock.calls.slice(1)) expect(JSON.parse(init.body)).toEqual({ name, target, packets });
    expect(await files.read(dir + "staged.json")).toBeNull();
    expect(JSON.parse(new TextDecoder().decode((await files.read(dir + "map.receipt.json"))!))).toEqual({ ...receipt, site });
  });
});
