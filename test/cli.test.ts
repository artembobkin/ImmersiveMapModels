// Tests of the command line: how a line is read, how the map's data is, and
// how a building's files are named.

import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DiskFiles } from "../src/cli/Disk.ts";
import { buildingsNear } from "../src/cli/Find.ts";
import { readLine } from "../src/cli/main.ts";
import { mapAround, readMapData } from "../src/osm/MapData.ts";
import type { FeatureCollection } from "../src/osm/TileOsm.ts";

describe("a command line", () => {
  it("is a command, its JSON arguments, texts out of files and options", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "models-")), "part.js");
    await writeFile(file, "b.block({})");
    const read = await readLine(["set_part", '{"name":"body"}', "--file", `code=${file}`, "--building", "way/1"]);
    expect(read.command).toBe("set_part");
    expect(read.args).toEqual({ name: "body", code: "b.block({})" });
    expect(read.options.get("building")).toBe("way/1");
    await writeFile(file, '\uFEFF{"photo": 3}');
    expect((await readLine(["view_photo", "--args", file])).args).toEqual({ photo: 3 });
    await expect(readLine(["view_photo", "{photo: 3}"])).rejects.toThrow("--args");
    await expect(readLine(["plan", "[1]"])).rejects.toThrow("one JSON object");
    for (const option of ["--wrong", "--key", "--site"]) await expect(readLine(["plan", option, "1"])).rejects.toThrow("No option");
  });
});

describe("the generator", () => {
  it("asks the network for nothing", async () => {
    const root = join(import.meta.dirname, "../src");
    for (const name of (await readdir(root, { recursive: true })).filter((n) => n.endsWith(".ts"))) {
      expect(await readFile(join(root, name), "utf8"), name).not.toMatch(/\bfetch\(|"node:(https?|http2|net|tls)"|new (XMLHttpRequest|WebSocket)|immersivemap\.dev/);
    }
  });
});

describe("the map's data", () => {
  const nodes = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y], i) => ({ type: "node", id: i + 1, lon: 12.4 + x! * 1e-3, lat: 41.9 + y! * 1e-3 }));

  it("is read out of OpenStreetMap's JSON: ways by their nodes or geometry, a relation's rings joined", () => {
    const { features } = readMapData(JSON.stringify({ elements: [
      ...nodes,
      { type: "way", id: 1, nodes: [1, 2, 3, 4, 1], tags: { building: "yes", height: "12" } },
      { type: "way", id: 2, nodes: [1, 2, 3, 1], tags: { highway: "primary", junction: "roundabout" } },
      { type: "way", id: 3, nodes: [1, 2, 3] },
      { type: "relation", id: 4, tags: { type: "multipolygon", building: "yes" }, members: [
        { type: "way", ref: 3, role: "outer" },
        { type: "way", ref: 5, role: "outer", geometry: [nodes[0], nodes[3], nodes[2]] },
        { type: "way", ref: 6, role: "inner", geometry: [[2, 2], [4, 2], [4, 4], [2, 2]].map(([x, y]) => ({ lon: 12.4 + x! * 1e-4, lat: 41.9 + y! * 1e-4 })) },
      ] },
      { type: "relation", id: 7, tags: { type: "multipolygon", building: "yes" }, members: [{ type: "way", ref: 99, role: "outer" }] },
    ] }));
    expect(features.map((f) => [f.id, f.geometry!.type])).toEqual([["way/1", "Polygon"], ["way/2", "LineString"], ["relation/4", "MultiPolygon"]]);
    const [rings] = features[2]!.geometry!.coordinates as number[][][][];
    expect(rings!.map((r) => r.length)).toEqual([5, 4]);
    expect(() => readMapData({ elements: [{ type: "way", id: 1, nodes: [8, 9], tags: { building: "yes" } }] })).toThrow("missing node");
  });

  it("is read out of GeoJSON, whichever way it writes the ids and the tags", () => {
    const geometry = { type: "Point", coordinates: [12.4, 41.9] };
    const { features } = readMapData({ type: "FeatureCollection", features: [
      { type: "Feature", id: "way/1", properties: { height: 12 }, geometry }, { type: "Feature", properties: { "@id": "way/2" }, geometry }, { type: "Feature", properties: { id: "way/3", tags: { name: "A" } }, geometry },
    ] });
    expect(features.map((f) => f.id)).toEqual(["way/1", "way/2", "way/3"]);
    expect([features[0]!.properties!["height"], features[2]!.properties!["name"]]).toEqual(["12", "A"]);
    expect(() => readMapData("<osm>")).toThrow("not JSON");
    expect(() => readMapData({ remark: "timed out", elements: [] })).toThrow("incomplete");
  });

  it("is cut round a place", () => {
    const at = (lon: number) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [lon, 41.9] } });
    expect(mapAround({ type: "FeatureCollection", features: [at(12.4), at(12.41)] } as unknown as FeatureCollection, 41.9, 12.4, 100).features).toHaveLength(1);
  });
});

describe("the buildings round a place", () => {
  const house = (id: string, lon: number, name: string) => ({ type: "Feature", id, properties: { building: "yes", name }, geometry: { type: "Polygon", coordinates: [[[lon, 41.9], [lon + 1e-4, 41.9], [lon + 1e-4, 41.9001], [lon, 41.9001], [lon, 41.9]]] } });
  const map = ({ type: "FeatureCollection", features: [house("way/1", 12.4, "Mill"), house("way/2", 12.401, "Old Town Hall"), house("way/3", 12.45, "Town Hall")] }) as unknown as FeatureCollection;

  it("are the nearest first, the one named before them, none farther than asked", () => {
    expect(buildingsNear(map, 41.9, 12.4, 150).map((b) => b.osm)).toEqual(["way/1", "way/2"]);
    const [first] = buildingsNear(map, 41.9, 12.4, 150, "town hall");
    expect(first).toMatchObject({ osm: "way/2", label: "Old Town Hall" });
    expect(first!.far).toBeCloseTo(87.2, 0);
    expect(buildingsNear(map, 41.91, 12.4, 150)).toEqual([]);
  });
});

describe("a building's folder", () => {
  it("keeps files inside itself", async () => {
    const files = new DiskFiles(await mkdtemp(join(tmpdir(), "models-")));
    await files.write("a/b.txt", "x");
    expect(new TextDecoder().decode((await files.read("a/b.txt"))!)).toBe("x");
    expect(await files.read("a/none.txt")).toBeNull();
    await expect(files.write("../out.txt", "x")).rejects.toThrow();
  });
});
