// The Paris constructor: a few words make a whole building on any outline, within its triangles at every zoom.

import { expect, it } from "vitest";
import { loadFont } from "../src/generator/Letters.ts";
import { LandmarkSource } from "../src/generator/LandmarkSource.ts";
import { loadManifold } from "../src/generator/model/Union.ts";
import { assemble } from "../src/modelling/Assemble.ts";
import { budgetOf } from "../src/modelling/Budget.ts";
import { projectPalette } from "../src/palette/ProjectPalette.ts";
import { inOrder, rounded } from "../src/toolsets/paris/constructor/Yards.ts";
import { siteOf } from "../src/toolsets/paris/constructor/Site.ts";
import { isShown } from "../src/toolsets/paris/constructor/Chosen.ts";
import { eiffel } from "../src/toolsets/paris/eiffel/Eiffel.ts";
import { OsmBuilding } from "../src/osm/OsmBuilding.ts";
import { blockOf } from "../src/osm/Block.ts";
import { toon } from "../src/toolsets/paris/toon/Toon.ts";
import { paris } from "../src/toolsets/paris/ordinary/Ordinary.ts";
import { signedArea, type P2 } from "../src/generator/Vec.ts";

const centre = [2.3, 48.857] as const, kx = 111_320 * Math.cos((centre[1] * Math.PI) / 180), ky = 110_574;
const degrees = (ring: readonly (readonly [number, number])[]) => [...ring, ring[0]!].map(([x, y]) => [centre[0] + x / kx, centre[1] + y / ky]);
const points = (ring: readonly (readonly [number, number])[]): P2[] => ring.map(([x, y]) => ({ x, y }));
const square = [[-10, -10], [10, -10], [10, 10], [-10, 10]] as const;
/** The palette every project begins with: the constructor's own colours are all in it. */
const palette = await projectPalette({ read: async () => null, write: async () => undefined } as never);
/** A street before the south side, a neighbour against the east one. */
const around = { buildings: [points([[10, -10], [30, -10], [30, 10], [10, 10]])], streets: [{ name: "Rue", line: points([[-90, -20], [90, -20]]) }] };

async function built(rings: readonly (readonly (readonly [number, number])[])[], words: string, zoom: 13 | 14 | 15 | 16, tags: Record<string, string> = { building: "yes", "building:levels": "7" }, toolset = paris) {
  const source = new LandmarkSource({ id: "x", name: "x", tile: "15/1/1", centre, buildings: [{ osm: "way/1", part: false, tags, min_height_m: 0, height_m: 23.8, outline: [rings.map(degrees)] }] } as never);
  return assemble({ wasm: await loadManifold(), font: await loadFont(), source, palette, toolset, around }, [{ name: "building", zoom: 13, code: `b.building(${words})` }], zoom);
}

const outlines = {
  "a square": [square],
  "one with a courtyard": [[[-15, -15], [15, -15], [15, 15], [-15, 15]], [[-5, -5], [5, -5], [5, 5], [-5, 5]]],
  "a narrow wing and a sharp corner": [[[-20, -10], [25, -10], [4, 0], [4, 18], [0, 18], [0, 0], [-20, 0]]],
  "an arc": [[...Array.from({ length: 14 }, (_, i) => [30 * Math.cos(Math.PI + (i * Math.PI) / 13), 30 * Math.sin(Math.PI + (i * Math.PI) / 13)] as const), ...Array.from({ length: 14 }, (_, i) => [18 * Math.cos(-(i * Math.PI) / 13), 18 * Math.sin(-(i * Math.PI) / 13)] as const)]],
} as const;

it.each(Object.entries(outlines))("builds on %s, the same height at every zoom", async (_, rings) => {
  const heights = new Set<number>();
  for (const zoom of [13, 14, 15, 16] as const) {
    const model = await built(rings, "{ chimneys: false, roof: 'zinc' }", zoom);
    expect(model.triangles).toBeGreaterThan(10);
    expect(model.triangles).toBeLessThanOrEqual(budgetOf(zoom));
    expect([...model.tris.keys()].some((c) => c.endsWith(".glass"))).toBe(true);
    heights.add(Math.round(model.bounds["building"]!.hi[2]));
  }
  expect(heights.size).toBe(1);
});

it("tells a street, a yard and a neighbour apart by the map", () => {
  const site = siteOf({ id: "way/1", outer: points(square), holes: [], tags: {}, neighbours: [...around.buildings, points([[-10, 20], [10, 20], [10, 40], [-10, 40]])], streets: [around.streets[0]!.line] });
  const side = (i: number) => site.side(site.outer[i]!, site.outer[(i + 1) % 4]!, false);
  expect([side(0), side(1), side(2)]).toEqual(["street", "party", "court"]);
  expect(site.onStreet).toBe(true);
});

it("builds what is said and no more, and refuses what it does not know", async () => {
  const height = async (words: string) => (await built([square], words, 16)).bounds["building"]!.hi[2];
  expect(await height("{ storeys: 'base plain*2', roof: 'flat' }")).toBeLessThan(await height("{ storeys: 'base plain*6', roof: 'flat' }"));
  expect((await built([square], "{ storeys: 'shop noble plain', shop: 'lm_burgundy' }", 16)).tris.has("lm_burgundy")).toBe(true);
  // The neighbour's wall is shut: with the street and the yards said shut too, there is no window.
  const shut = await built([square], "{ sides: { 0: 'party', 1: 'party', 2: 'party', 3: 'party' } }", 16);
  expect([...shut.tris.keys()].some((c) => c.endsWith(".glass"))).toBe(false);
  for (const wrong of ["{ storeys: 'shop penthouse' }", "{ roof: 'onion' }", "{ windows: 5 }", "{ storeys: 'shop plain', height: 90 }", "{ corner: 'dome', sides: { 0: 'party', 2: 'court', 3: 'court' } }"]) {
    await expect(built([square], wrong, 16), wrong).rejects.toThrow(/building:/);
  }
});

it("has its walls and roof in one skin, with no crack between them", async () => {
  const model = await built([square], "{ roof: 'mansard', chimneys: false }", 13), edges = new Set<string>();
  const key = (p: { x: number; y: number; z: number }) => [p.x, p.y, p.z].map((v) => v.toFixed(3)).join();
  for (const [colour, list] of model.tris) if (!colour.endsWith(".glass")) for (let i = 0; i < list.length; i++) edges.add(`${key(list[i]!)}|${key(list[i % 3 === 2 ? i - 2 : i + 1]!)}`);
  const open = [...edges].filter((e) => !edges.has(e.split("|").reverse().join("|")));
  // The foot on the ground is all that is open.
  for (const e of open) expect(e.split("|").every((p) => Math.abs(Number(p.split(",")[2])) < 1e-6)).toBe(true);
});

it("keeps the districts apart: one's words are no other's, and each has its own houses", async () => {
  await expect(built([square], "{ bows: 1 }", 16)).rejects.toThrow(/no `bows`/);
  const tags = { building: "yes", "building:levels": "7" }, plain = await built([square], "{ bows: 0 }", 16, tags, eiffel), bowed = await built([square], "{ bows: 1 }", 16, tags, eiffel);
  expect(bowed.triangles).toBeGreaterThan(plain.triangles);
  // By the year the map has: one of 1965 is a white block without a tall roof, one of 1910 is not.
  const [modern, old] = [await built([square], "{}", 16, { ...tags, start_date: "1965" }, eiffel), await built([square], "{}", 16, { ...tags, start_date: "1910" }, eiffel)];
  expect([modern.tris.has("lm_roof"), old.tris.has("lm_roof")]).toEqual([true, false]);
  for (const zoom of [13, 14, 15, 16] as const) expect((await built([square], "{ bows: 2 }", zoom, tags, eiffel)).triangles).toBeLessThanOrEqual(budgetOf(zoom));
});

it("shows one house of a square from very far, the same whichever house is asked", () => {
  // A street of twelve houses 20 m apart, each a little larger than the one before.
  const houses = Array.from({ length: 12 }, (_, i) => points([[i * 20, 0], [i * 20 + 12 + i / 4, 0], [i * 20 + 12 + i / 4, 14], [i * 20, 14]]));
  const shown = houses.filter((own, i) => {
    const mid = { x: i * 20 + 6, y: 7 }, about = (ring: readonly P2[]) => ring.map((p) => ({ x: p.x - mid.x, y: p.y - mid.y }));
    return isShown(about(own), houses.filter((h) => h !== own).map(about), [centre[0] + mid.x / kx, centre[1] + mid.y / ky], 180);
  });
  expect(shown.length).toBeGreaterThanOrEqual(1);
  expect(shown.length).toBeLessThanOrEqual(3);
});

const house = (id: string, x: number, y: number, w: number, d: number, tags: Record<string, string> = {}) => new OsmBuilding(id, { building: "apartments", "building:levels": "6", ...tags }, [[[{ x, y }, { x: x + w, y }, { x: x + w, y: y + d }, { x, y: y + d }]]], false);

it("gathers a block out of the houses that stand wall to wall, its courtyard kept", () => {
  // Four wings round a yard, a hand's breadth between two of them, a shed in the yard, a church at the end, a house across the street.
  const wings = [house("way/1", 0, 0, 40, 10), house("way/2", 0, 10.2, 10, 20), house("way/3", 30, 10, 10, 20), house("way/4", 0, 30, 40, 10)];
  const all = [...wings, house("way/5", 15, 15, 5, 5, { "building:levels": "1" }), house("way/6", 40, 0, 10, 40, { building: "church" }), house("way/7", 60, 0, 10, 10), house("way/8", -10, 0, 10, 40, { "building:levels": "14" })];
  for (const id of ["way/1", "way/3"]) {
    const { whole, members, left } = blockOf(all, id);
    expect(members.map((b) => b.id).sort()).toEqual(["way/1", "way/2", "way/3", "way/4", "way/5"]);
    expect(left.map((l) => l.id).sort()).toEqual(["way/6", "way/8"]);
    expect([whole.polygons.length, whole.polygons[0]!.length]).toEqual([1, 2]);
    expect(Math.abs(whole.area - 1200)).toBeLessThan(5);
  }
  expect(blockOf(all, "way/1", ["way/4"]).members.map((b) => b.id)).not.toContain("way/4");
  expect(() => blockOf(all, "way/6")).toThrow(/of its own kind/);
});

it("builds a whole block as a toy within one building's triangles, with the same roof at every zoom", async () => {
  const ring = [[-60, -25], [60, -25], [60, 25], [-60, 25]] as const, yards = [[[-40, -8], [-10, -8], [-10, 8], [-40, 8]], [[20, -3], [45, -3], [45, 2], [20, 2]]] as const;
  for (const zoom of [13, 14, 15, 16] as const) {
    const model = await built([ring, ...yards], "{}", zoom, { building: "apartments", "building:levels": "7", block: "9" }, toon);
    expect(model.triangles).toBeLessThanOrEqual(budgetOf(zoom));
    expect(model.bounds["building"]!.hi[2]).toBeGreaterThan(24);
    expect(model.tris.has("lm_soft_slate")).toBe(true);
  }
});

it("puts a toy's courtyards in order at the cost of the yards and never of the houses", () => {
  const holes = [
    // Two yards with a wing between them, a wedge running out of the second.
    [[-45, -12], [-25, -12], [-25, 12], [-45, 12]], [[-17, -12], [5, -12], [5, 8], [19, 11.5], [-17, 12]],
    // A shaft, and a yard drawn up to the street front.
    [[40, -3], [46, -3], [46, 3], [40, 3]], [[30, -28], [55, -28], [55, -20], [30, -20]],
  ] as const;
  const site = siteOf({ id: "way/1", outer: points([[-70, -30], [70, -30], [70, 30], [-70, 30]]), holes: holes.map((h) => points(h)), tags: { block: "9" }, neighbours: [], streets: [] }), { holes: yards } = inOrder(site);
  expect(yards.length).toBe(2);
  const size = (rings: readonly (readonly P2[])[]) => rings.reduce((s, r) => s + Math.abs(signedArea(r)) / 2, 0), span = (r: readonly P2[]) => [Math.min(...r.map((p) => p.x)), Math.max(...r.map((p) => p.x))] as const;
  expect(size(yards)).toBeLessThan(size(holes.map((h) => points(h))));
  const [west, east] = [...yards].sort((p, q) => p[0]!.x - q[0]!.x).map(span) as [readonly [number, number], readonly [number, number]];
  // The wing between them stands, and the wedge is built over.
  expect(east[0] - west[1]).toBeGreaterThan(7.9);
  expect(east[1]).toBeLessThan(10);
  // Its corners are round: none is left as it was.
  expect(rounded(yards[0]!, 4, 3).length).toBeGreaterThan(yards[0]!.length * 3);
});

it("sets a toy's windows into its walls at the closest zoom alone", async () => {
  const ring = [[-30, -12], [30, -12], [30, 12], [-30, 12]] as const, tags = { building: "apartments", "building:levels": "7" };
  /** How far behind the south wall its panes stand, in metres. */
  const behind = async (zoom: 15 | 16) => {
    const model = await built([ring], "{}", zoom, tags, toon), glass = [...model.tris].filter(([colour]) => colour.endsWith(".glass")).flatMap(([, points]) => points);
    return Math.max(...glass.filter((p) => p.z < 15 && Math.abs(p.x) < 25 && p.y < 0).map((p) => p.y + 12));
  };
  expect(await behind(16)).toBeGreaterThan(0.4);
  expect(await behind(15)).toBeLessThan(0.1);
});

it("gives a toy a mansard that goes in from its walls and never stands out over them, at its true height", async () => {
  const ring = [[-30, -12], [30, -12], [30, 12], [-30, 12]] as const;
  for (const zoom of [14, 15, 16] as const) {
    const model = await built([ring], "{}", zoom, { building: "apartments", "building:levels": "7" }, toon), slate = model.tris.get("lm_soft_slate")!;
    expect(Math.min(...slate.map((p) => p.y))).toBeGreaterThan(-12.1);
    expect(Math.max(...slate.map((p) => p.z))).toBeGreaterThan(23);
    expect(Math.max(...slate.map((p) => p.z))).toBeLessThan(29);
  }
});

it("gives a toy its white cornice at the closest zoom alone: farther off so thin a line flickers", async () => {
  for (const zoom of [13, 14, 15, 16] as const) expect((await built(outlines["one with a courtyard"], "{ wall: 'lm_soft_peach' }", zoom, undefined, toon)).tris.has("lm_soft_white")).toBe(zoom === 16);
});
