import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tonedTile } from "../src/archive/MapTone.ts";
import { attributeColumn, colourLayout, modelIDs, putTogether, readPiece } from "../src/archive/PieceTile.ts";
import { DiskFiles } from "../src/cli/Disk.ts";
import { mapTone } from "../src/cli/MapTone.ts";

// A single RGB entry, three vertices, and a triangle. The middle vertex
// stores uplight parameters in the same columns as its neighbours' glass.
function model(id: string, windows: boolean) {
  const name = new TextEncoder().encode(id), columns = 64 + name.length + 3;
  const m = new Uint8Array(columns + (windows ? 19 : 11) * 3 + 6), v = new DataView(m.buffer);
  v.setUint32(0, m.length, true);
  v.setUint32(48, 3, true);
  v.setUint32(52, 3, true);
  v.setUint16(56, name.length, true);
  v.setUint16(58, windows ? 0x8001 : 1, true);
  m.set(name, 64);
  m.set([0, 64, 255], columns - 3);
  m.set([1, 2, 255], columns + 9 * 3); // 255, 0, 128
  m.set([2, 6, 3], columns + 10 * 3);
  if (windows) {
    m.set([2, 30, 29], columns + 15 * 3); // window, 0x10 lighting, window
    for (const c of [16, 17, 18]) m.set([128, 0, 0], columns + c * 3);
  }
  m.set([0, 0, 1, 0, 2, 0], m.length - 6);
  return m;
}
const tile = (zoom: number) => putTogether(zoom, 1, 2, [{ zoom, x: 1, y: 2, models: [model("tower", true), model("neighbour", false)] }])!;
const ids = new Set(["tower"]);

describe("local display tiles", () => {
  it("gives both curtain widths one tint while keeping a shared frame, uplight and neighbour intact", () => {
    const input = tile(16), piece = readPiece(input), original = piece.models[0]!;
    const { columns, vertices, table } = colourLayout(original);
    original.set([254, 221, 220], columns + 15 * vertices); // curtain, uplight, curtain (127, 16, 126)
    const glass = new Map([["tower", { colour: 0x93caee, panels: new Set<number>() }]]);
    const output = readPiece(tonedTile(input, ids, 0, glass).bytes), m = output.models[0]!;
    expect(m.slice(table, columns)).toEqual(original.slice(table, columns));
    expect([...attributeColumn(m, columns, vertices, 9)]).toEqual([255, 0, 255]);
    expect(m.slice(columns + 10 * vertices, columns + 16 * vertices)).toEqual(original.slice(columns + 10 * vertices, columns + 16 * vertices));
    for (const [c, channel] of [147, 202, 238].entries()) {
      expect([...attributeColumn(m, columns, vertices, 16 + c)]).toEqual([channel, 64, channel]);
    }
    expect(output.models[1]).toEqual(piece.models[1]);
  });

  it("only retints the explicitly named solid glass colours", () => {
    const input = tile(14), selected = new Set(["neighbour"]);
    const glass = new Map([["neighbour", { colour: 0x93caee, panels: new Set([0x0040ff]) }]]);
    const output = readPiece(tonedTile(input, selected, undefined, glass).bytes), m = output.models[1]!;
    const { table, columns, vertices } = colourLayout(m);
    expect([...m.slice(table, columns)]).toEqual([147, 202, 238]);
    expect([...attributeColumn(m, columns, vertices, 9)]).toEqual([255, 255, 255]);
    expect(output.models[0]).toEqual(readPiece(input).models[0]);
  });

  it("keeps the source, neighbours, uplighting and non-colour bytes intact", () => {
    const source = tile(16), copy = source.slice();
    const { bytes, matched } = tonedTile(source, ids, 0);
    const output = readPiece(bytes), m = output.models[0]!, { table, columns, vertices } = colourLayout(m);
    const old = readPiece(copy).models[0]!;
    expect(matched).toEqual(["tower"]);
    expect(source).toEqual(copy);
    expect(modelIDs(output)).toEqual(["tower", "neighbour"]);
    expect(output.models[1]).toEqual(model("neighbour", false));
    expect(m.slice(0, table)).toEqual(old.slice(0, table));
    expect([...m.slice(table, columns)]).toEqual([247, 246, 243]);
    expect(m.slice(columns, columns + 27)).toEqual(old.slice(columns, columns + 27));
    expect([...attributeColumn(m, columns, vertices, 9)]).toEqual([255, 255, 255]);
    expect(m.slice(columns + 30, columns + 48)).toEqual(old.slice(columns + 30, columns + 48));
    for (const [c, paper] of [247, 246, 243].entries()) {
      expect([...attributeColumn(m, columns, vertices, 16 + c)]).toEqual([paper, 64, paper]);
    }
    expect(m.slice(-6)).toEqual(old.slice(-6));
  });

  it("softens distant tiles more and honours explicit retention", () => {
    const selected = new Set(["neighbour"]);
    const colour = (z: number) => {
      const m = readPiece(tonedTile(tile(z), selected).bytes).models[1]!;
      return m[colourLayout(m).table];
    };
    expect([13, 14, 15, 16].map(colour)).toEqual([215, 205, 190, 173]);
    expect(tonedTile(tile(15), ids, 1).bytes).toEqual(tile(15));
    expect(tonedTile(tile(15), new Set()).matched).toEqual([]);
    expect(() => tonedTile(tile(16), ids, -1)).toThrow(/retention/);
    expect(() => tonedTile(tile(16).slice(0, -1), ids)).toThrow();
  });

  it("writes a fresh folder and reports requested models that had no geometry", async () => {
    const root = await mkdtemp(join(tmpdir(), "map-tone-"));
    try {
      const files = new DiskFiles(root);
      await files.write("original.tile", tile(15));
      const args = { tiles: ["original.tile"], models: ["tower", "missing"], output: "display" };
      await expect(mapTone(files, { ...args, flatGlass: { outside: { colour: "#93CAEE" } } })).rejects.toThrow(/outside/);
      await expect(mapTone(files, { ...args, flatGlass: { tower: { colour: "blue" } } })).rejects.toThrow(/RRGGBB/);
      const report = await mapTone(files, args);
      expect(report).toEqual({ output: "display", tiles: 1, models: 1, pieces: 1, absent: ["missing"] });
      expect(JSON.parse(await readFile(join(root, "display/report.json"), "utf8"))).toEqual(report);
      expect(await files.read("display/15-1-2.tile")).toEqual(tonedTile(tile(15), ids).bytes);
      await expect(mapTone(files, args)).rejects.toThrow();
      expect(await files.read("original.tile")).toEqual(tile(15));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
