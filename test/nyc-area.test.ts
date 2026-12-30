import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { loadArchiveWasm } from "../src/archive/ArchiveWasm.ts";
import { modelGeometry, modelIDs, readPiece } from "../src/archive/PieceTile.ts";
import { houseLimit } from "../src/architecture/Compiler.ts";
import { build, levels, locate, neighbours } from "../src/architecture/area/Build.ts";
import { cleanRing, Grid, footprint, structures, type Road } from "../src/architecture/area/Plan.ts";
import { groupByTile } from "../src/architecture/area/Package.ts";
import { design, mapPaint, paintOf } from "../src/architecture/area/Style.ts";
import { DiskFiles } from "../src/cli/Disk.ts";
import { nycArea, type SavedArea } from "../src/cli/NycArea.ts";
import { covers, nycAreaSurvey, surveyTiles } from "../src/cli/NycAreaSurvey.ts";
import { block } from "../src/cli/NycSurvey.ts";
import { viewMesh } from "../src/cli/NycAreaView.ts";
import { tileAt } from "../src/map/TileGrid.ts";
import { TileProjection } from "../src/osm/TileProjection.ts";
import { readJSON } from "../src/project/Files.ts";

const frame = new TileProjection(tileAt(40.72, -73.99));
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

  it("renders the actual compact window attributes", () => {
    const [first] = [...groupByTile(pieces()).values()].map(readPiece).filter(p => p.zoom === 17);
    const mesh = viewMesh([40.72, -73.99], [{ piece: first!, index: 0 }]);
    expect(mesh.positions.every(Number.isFinite)).toBe(true);
    expect(mesh.windows.some(Boolean)).toBe(true);
    expect(mesh.colours.every(x => x >= 0 && x <= 1)).toBe(true);
  });
});

describe("surveys of a file of the map's data", () => {
  const { latitude, longitude } = frame.centre;
  const line = (id: string, tags: object, points: { x: number; y: number }[], closed = false) => ({ type: "way", id: Number(id), tags,
    geometry: [...points, ...(closed ? [points[0]!] : [])].map(p => { const [lon, lat] = frame.lonLat(p); return { lon, lat }; }) });
  const street = line("1", { highway: "residential", name: "Sample Street" }, [{ x: -80, y: -8 }, { x: 80, y: -8 }]);
  const house = (id: number, x: number, tags = {}) => line(String(id), { building: "yes", height: "9.3", ...tags }, rect(x, 0, 6.4, 12), true);
  const osm = JSON.stringify({ elements: [street, house(11, -13), house(12, -6.5), house(13, 0), house(14, 6.5, { min_height: "3" })] });

  it("make a recipe of the houses along a street, and leave the ones to keep", () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const args = { name: "row", at: [latitude, longitude], radius: 60, osm };
    const { sites, args: made } = block(args);
    expect(Object.values(sites).map(s => [s.osm, s.street, s.height]).sort()).toEqual([11, 12, 13].map(n => ["way/" + n, "Sample Street", 9.3]));
    expect(made.recipe).toContain('box("w12"');
    expect(Object.keys(block({ ...args, keep: ["way/12"] }).sites).sort()).toEqual(["w11", "w13"]);
    expect(() => block({ ...args, osm: undefined })).toThrow("--file osm=map.json");
  });

  it("build a district without the network", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const files = new DiskFiles(await mkdtemp(join(tmpdir(), "models-"))), boundary = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => [latitude + y! * 1e-3, longitude + x! * 1e-3]);
    await expect(nycAreaSurvey(files, { name: "test", boundary })).rejects.toThrow("--file osm=map.json");
    await nycAreaSurvey(files, { name: "test", boundary, osm, keep: ["way/13"], lots: "[]" });
    await nycArea(files, { name: "test" });
    const manifest = (await readJSON<SavedArea>(files, "test.area/preview.tiles/manifest.json"))!;
    expect(manifest.ids.sort()).toEqual(["area/test/w11", "area/test/w12", "area/test/w14"]);
    for (const { path, bytes } of manifest.tiles) expect((await files.read("test.area/preview.tiles/" + path))!.length).toBe(bytes);
    expect(await readJSON(files, "test.area/coverage.json")).toMatchObject({ protectedIds: ["way/13"], missing: [] });
    await files.remove("test.area/data/map.geojson");
    await expect(nycArea(files, { name: "test" })).rejects.toThrow("nyc_area_survey again");
  });
});
