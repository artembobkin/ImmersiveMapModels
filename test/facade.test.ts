// A facade is the same at every zoom: its windows stand where they stand up close, whether cut in or drawn.

import { expect, it } from "vitest";
import { LandmarkSource } from "../src/generator/LandmarkSource.ts";
import { loadFont } from "../src/generator/Letters.ts";
import { loadManifold } from "../src/generator/model/Union.ts";
import { makeKit, windowBands } from "../src/modelling/Kit.ts";
import { house } from "../src/toolsets/house/House.ts";
import { tower } from "../src/toolsets/tower/Tower.ts";
import { windowShare } from "../src/render/DrawnWalls.ts";
import { Palette } from "../src/palette/Palette.ts";
import colours from "./palette.json" with { type: "json" };

const palette = Palette.from(colours);
const centre = [12.4, 41.9] as const;
const place = ([x, y]: readonly number[]) => [centre[0] + x! / (Math.cos((centre[1] * Math.PI) / 180) * 111_320), centre[1] + y! / 110_574];
const source = new LandmarkSource({ name: "Tower", centre, buildings: [{ osm: "way/7", part: false, height_m: 120, tags: { building: "yes" }, outline: [[[[-13, -13], [13, -13], [13, 13], [-13, 13], [-13, -13]].map(place)]] }] });
const wasm = await loadManifold(), font = await loadFont();
const kitAt = (zoom: 13 | 14 | 15 | 16, toolset = tower) => makeKit(wasm, source, palette, font, { zoom, toolset });
type Rows = { block(a: object): void; form(a: object): void; prism(a: object): void; windowRow(a: object): object[] };

const square = [[-10, -10], [10, -10], [10, 10], [-10, 10]];

it.each([13, 14, 15, 16] as const)("separates each glass tower roof from the walls at zoom %i", (zoom) => {
  for (const shape of ["prism", "form"] as const) {
    const kit = kitAt(zoom), b = kit.b as unknown as Rows;
    if (shape === "prism") b.prism({ ring: square, base: 0, top: 120, colour: "lm_glass", frame: true });
    else b.form({ sections: [{ z: 0, size: 20 }, { z: 120, size: 20 }], colour: "lm_glass" });
    const caps = kit.model.faces.filter(({ a, b, c }) => a.z === 120 && b.z === 120 && c.z === 120);
    expect(caps).toHaveLength(2);
    expect(caps.every((f) => f.colour === "lm_roof")).toBe(true);
    expect(kit.model.faces.filter((f) => !caps.includes(f)).every((f) => f.colour === "lm_glass")).toBe(true);
    if (shape === "prism") expect(kit.drawn.map((wall) => wall.glass)).toEqual(Array(4).fill("lm_glass"));
  }
});

it("keeps low canopies and explicit roof colours while covering even a single framed storey", () => {
  const topOf = (options: object) => {
    const kit = kitAt(16);
    (kit.b as unknown as Rows).prism({ ring: square, base: 117, top: 120, colour: "lm_glass", ...options });
    return kit.model.faces.find(({ a, b, c }) => a.z === 120 && b.z === 120 && c.z === 120)?.colour;
  };
  expect(topOf({})).toBe("lm_glass");
  expect(topOf({ frame: true })).toBe("lm_roof");
  expect(topOf({ base: 0, colour: "lm_sky_glass" })).toBe("lm_roof");
  expect(topOf({ base: 0, colour: "lm_cream" })).toBe("lm_cream");
  expect(topOf({ frame: true, top_colour: "lm_glass" })).toBe("lm_glass");
  expect(topOf({ base: 0, top_colour: "lm_dark" })).toBe("lm_dark");
  expect(() => topOf({ top_colour: "unknown" })).toThrow("prism: top_colour");
});

it.each([13, 14, 15] as const)("keeps every storey and column of a tower at zoom %i", (zoom) => {
  const kit = kitAt(zoom, house), b = kit.b as unknown as Rows;
  b.block({ base: 0, top: 120, colour: "lm_cream", openings: [0, 1, 2, 3].flatMap((wall) => Array.from({ length: 28 }, (_, i) => b.windowRow({ wall, from: 1, to: 25, z: 5 + i * 4, count: 9, width: 1.5, height: 2.2, literal: true })).flat()) });
  expect(kit.drawn).toHaveLength(4);
  for (const { box, grid } of kit.drawn) {
    expect(grid[2]).toBeCloseTo(24 / 9, 1);
    expect(grid[3]).toBeCloseTo(4, 2);
    expect(Math.round(box[4] / grid[2] + 0.4)).toBe(9);
    expect(Math.round(box[5] / grid[3] + 0.4)).toBe(28);
  }
});

it.each([13, 14, 15] as const)("draws the panels of an upright form in their places at zoom %i", (zoom) => {
  const kit = kitAt(zoom), b = kit.b as unknown as Rows;
  b.form({ sections: [{ z: 0, size: 26 }, { z: 120, size: 26 }], colour: "lm_cream", faces: [{ side: "all", panels: { rows: 28, columns: 9, gap: [0.8, 0.3] } }] });
  expect(kit.drawn).toHaveLength(4);
  for (const { box, grid, window } of kit.drawn) {
    expect(box[4] / (grid[2] * 9)).toBeCloseTo(1, 1);
    expect(box[5] / (grid[3] * 28)).toBeCloseTo(1, 1);
    expect(windowShare(window)[0]).toBeLessThan(0.8);
  }
});

it("lays no sheet over a door, another window or a long blank wall", () => {
  const ring = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 10 }, { x: 0, y: 10 }];
  const at = (t: number, sill: number, width = 1.5, height = 2) => ({ edge: 0, t, door: { sill, width, height } });
  const sheets = (openings: ReturnType<typeof at>[]) => windowBands(ring, 0, 20, openings as never, 14).length;
  expect(sheets([at(4, 2), at(7, 2), at(10, 2), at(4, 6), at(7, 6), at(10, 6)])).toBe(1);
  expect(sheets([at(4, 1), at(10, 1)])).toBe(1);
  expect(sheets([at(4, 1), at(7, 0, 2, 3), at(10, 1)])).toBe(2);
  expect(sheets([at(4, 2), at(7, 2.5, 1, 1), at(10, 2)])).toBe(3);
  expect(sheets([at(4, 2), at(20, 2)])).toBe(2);
});
