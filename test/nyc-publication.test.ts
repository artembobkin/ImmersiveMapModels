import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { publication } from "../src/architecture/Publication.ts";
import type { Project } from "../src/architecture/Project.ts";
import { publishBlock } from "../src/cli/NycPublish.ts";
import { blockView, verifyBlock } from "../src/cli/NycVerify.ts";
import { MemoryFiles, readJSON } from "../src/project/Files.ts";

const site = "https://immersivemap.dev", template = "https://tiles.immersivemap.dev/buildings/2/{z}/{x}/{y}.mvt";
const project: Project = {
  version: 1, name: "sample", at: [40.712, -73.96], bearing: 0,
  recipe: 'nyc(1) // keep this comment private\nbox("lot","rowhouse",{width:6.2,depth:12,floors:2})',
  sites: { lot: { at: [40.712, -73.96], bearing: 0, osm: "way/7", street: "Only saved here", height: 8.1, left: true, right: true } },
};
const args = { name: project.name }, receipt = "sample.map.receipt.json";
async function built() {
  const files = new MemoryFiles(), { bytes, houses, tiles } = await publication(project);
  await files.write("sample.project.json", JSON.stringify(project));
  await files.write("sample.nyc", project.recipe);
  for (const { path, data } of tiles) await files.write("sample.tiles/" + path, data);
  const result = { ...args, target: "map", template, buildings: houses.length, tiles: tiles.length,
    revision: createHash("sha256").update(bytes).digest("hex") };
  return { files, bytes, houses, tiles, result };
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Publishing finished surveyed buildings", () => {
  it("packs only the placement manifest and renderer bytes without private names, comments, code or styles", async () => {
    const { bytes, tiles, houses } = await built();
    const out = Buffer.from(bytes);
    expect(out.subarray(0, 4).toString()).toBe("IMNY");
    let pos = 8 + out.readUInt32LE(4);
    const text = out.subarray(8, pos).toString();
    expect(JSON.parse(text)).toEqual({ version: 1, target: "map", name: "sample", at: project.at, houses,
      cells: tiles.map(t => ({ cell: t.path.slice(12, -4), bytes: t.data.length })) });
    expect(text).not.toMatch(/recipe|rowhouse|comment|Only saved|street|code|key/);
    for (const tile of tiles) {
      expect(out.subarray(pos, pos + tile.data.length).equals(tile.data)).toBe(true);
      pos += tile.data.length;
    }
    expect(pos).toBe(out.length);
    await expect(publication({ ...project, sites: undefined })).rejects.toThrow(/OSM block/);
  });

  it("keeps checks offline and refuses an old preview target, changed recipe or edited tile", async () => {
    const { files, tiles } = await built(), network = vi.fn();
    vi.stubGlobal("fetch", network);
    await publishBlock(files, "", { ...args, check: true }, false);
    await expect(publishBlock(files, site, { ...args, target: "preview" }, false)).rejects.toThrow();
    await expect(publishBlock(files, site, { ...args, check: true }, true)).rejects.toThrow();
    await files.write("sample.nyc", project.recipe + "\n");
    await expect(publishBlock(files, site, args, false)).rejects.toThrow(/recipe changed/);
    await files.write("sample.nyc", project.recipe);
    await files.write("sample.tiles/" + tiles[0]!.path, "wrong file");
    await expect(publishBlock(files, site, args, false)).rejects.toThrow(/local tile/);
    expect(network).not.toHaveBeenCalled();
    expect(await files.read(receipt)).toBeNull();
  });

  it("checks the digest before retaining a receipt and uses it for updates and removal", async () => {
    const { files, result, bytes } = await built();
    const network = vi.fn().mockResolvedValueOnce(Response.json({ ...result, revision: "0".repeat(64) }))
      .mockResolvedValueOnce(Response.json(result)).mockResolvedValueOnce(Response.json(result))
      .mockResolvedValueOnce(Response.json({ ...args, target: "map", removed: true }));
    vi.stubGlobal("fetch", network);
    await expect(publishBlock(files, site, args, false)).rejects.toThrow(/receipt/);
    expect(await files.read(receipt)).toBeNull();
    await publishBlock(files, site, args, false);
    expect(await readJSON(files, receipt)).toEqual({ ...result, site });
    const [url, init] = network.mock.calls[1]!;
    expect(url).toBe("/api/generator/nyc");
    expect(init.headers.get("content-type")).toBe("application/octet-stream");
    expect(init.headers.has("if-match")).toBe(false);
    expect(Buffer.from(init.body).equals(bytes)).toBe(true);
    await publishBlock(files, site, args, false);
    expect(network.mock.calls[2]![1].headers.get("if-match")).toBe('"' + result.revision + '"');
    await publishBlock(files, site, args, true);
    expect(JSON.parse(network.mock.calls[3]![1].body)).toEqual({ ...args, target: "map", revision: result.revision });
    expect(await files.read(receipt)).toBeNull();
    expect(await files.read("sample.nyc")).not.toBeNull();
  });

  it("frames the chosen lots even when the original survey centre is several streets away", async () => {
    const { houses } = await built();
    const view = (list: typeof houses) => new URL(blockView({ ...project, at: [40.713, -73.963] }, list), site).searchParams;
    const close = view([{ ...houses[0]!, bearing: -154 }]);
    expect(Number(close.get("bearing"))).toBe(154);
    expect(Number(close.get("lon"))).toBeCloseTo(-73.96, 3);
    expect(Number(close.get("lat"))).toBeCloseTo(40.712, 3);
    const wide = view([...houses, { ...houses[0]!, longitude: -73.963 }]);
    expect(Number(wide.get("zoom"))).toBeLessThan(Number(close.get("zoom")));
  });

  it("checks public models and instance placements even when another MVT layer is present", async () => {
    const { files, result, tiles } = await built();
    await files.write(receipt, JSON.stringify({ ...result, site }));
    let change = false;
    const network = vi.fn(async (url: string, init: RequestInit) => {
      expect(new Headers(init.headers).has("authorization")).toBe(false);
      const tile = tiles.find(t => "https://tiles.immersivemap.dev/" + t.path === url)!;
      const bytes = Buffer.concat([Buffer.from([26, 0]), tile.data]);
      if (change) bytes[bytes.length - 4] = bytes[bytes.length - 4]! ^ 1;
      return new Response(bytes);
    });
    vi.stubGlobal("fetch", network);
    await verifyBlock(files, site, args);
    expect(network).toHaveBeenCalledTimes(tiles.length);
    change = true;
    await expect(verifyBlock(files, site, args)).rejects.toThrow(/public geometry/);
    await files.write(receipt, JSON.stringify({ ...result, site, template: "https://example.test/" }));
    await expect(verifyBlock(files, site, args)).rejects.toThrow(/receipt/);
    expect(network).toHaveBeenCalledTimes(tiles.length + 1);
  });
});
