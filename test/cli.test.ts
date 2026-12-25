// Tests of the command line: how a line is read, where the key goes, and how a
// building's files are named.

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DiskFiles } from "../src/cli/Disk.ts";
import { buildingsNear } from "../src/cli/Find.ts";
import { addressed } from "../src/cli/Host.ts";
import type { FeatureCollection } from "../src/osm/TileOsm.ts";
import { readLine, siteAddress } from "../src/cli/main.ts";

const access = { site: "https://example.com", key: "k" };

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
    await expect(readLine(["plan", "--wrong", "1"])).rejects.toThrow("No option");
  });

  it("takes a site over https, or this machine's own", () => {
    expect(siteAddress("https://example.com/map/")).toBe("https://example.com");
    expect(siteAddress("http://localhost:8799")).toBe("http://localhost:8799");
    expect(() => siteAddress("http://example.com")).toThrow("https://");
  });
});

describe("the key", () => {
  it("goes to the site's own API alone", () => {
    expect(addressed("/api/internal/sources", access)).toEqual({ url: "https://example.com/api/generator/sources", keyed: true });
    expect(addressed("/map/", access).keyed).toBe(false);
    expect(addressed("https://photos.example.org/api/generator/x", access).keyed).toBe(false);
  });
});

describe("the buildings round a place", () => {
  const house = (id: string, lon: number, name: string) => ({ type: "Feature", id, properties: { building: "yes", name }, geometry: { type: "Polygon", coordinates: [[[lon, 41.9], [lon + 1e-4, 41.9], [lon + 1e-4, 41.9001], [lon, 41.9001], [lon, 41.9]]] } });
  const cut = async () => ({ type: "FeatureCollection", features: [house("way/1", 12.4, "Mill"), house("way/2", 12.401, "Old Town Hall"), house("way/3", 12.45, "Town Hall")] }) as unknown as FeatureCollection;

  it("are the nearest first, the one named before them, none farther than asked", async () => {
    expect((await buildingsNear(cut, 41.9, 12.4, 150)).map((b) => b.osm)).toEqual(["way/1", "way/2"]);
    const [first] = await buildingsNear(cut, 41.9, 12.4, 150, "town hall");
    expect(first).toMatchObject({ osm: "way/2", label: "Old Town Hall" });
    expect(first!.far).toBeCloseTo(87.2, 0);
    expect(await buildingsNear(cut, 41.91, 12.4, 150)).toEqual([]);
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
