import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { planBlock, type Survey } from "../src/architecture/Block.ts";
import { compile, mapHouse, mapLimits, nycZooms } from "../src/architecture/Compiler.ts";
import { exportStreet } from "../src/architecture/Export.ts";
import { balconyAt, floorBase, gardenLevel, groundGrid, openingSize, planStreet, type House } from "../src/architecture/Layout.ts";
import { palette, textureSpan } from "../src/architecture/Materials.ts";
import { Forms, type Geometry } from "../src/architecture/Mesh.ts";
import { projectHouses, type Project } from "../src/architecture/Project.ts";
import { readStreet } from "../src/architecture/Recipe.ts";
import { room } from "../src/architecture/Rooms.ts";
import { tileAt } from "../src/map/TileGrid.ts";
import { TileProjection } from "../src/osm/TileProjection.ts";

const street = planStreet(readStreet(readFileSync(new URL("../examples/williamsburg.nyc", import.meta.url), "utf8")));
const design = (fields = "", size = "width:7.6, depth:15, floors:4", kind = "rowhouse") =>
  'nyc(1) recipe("a","' + kind + '",{' + fields + '}) box("b","a",{' + size + '})';
const house = (...args: Parameters<typeof design>) => planStreet(readStreet(design(...args)))[0]!;
const sides = { cos: 1, sin: 0 };
const front = (g: Geometry) => g.parts.filter((p) => p.surface === "glass" && p.cos === 1);

describe("Observed NYC facades", () => {
  it("preserves existing v1 names without letting a definition change midway through a row", () => {
    for (const name of ["modern", "rowhouse"]) {
      const local = `recipe("${name}", "loft", {})`;
      const box = `box("house", "${name}", {width:8,depth:14,floors:4})`;
      expect(readStreet("nyc(1)" + local + box)[0]!.style.kind).toBe("loft");
      expect(() => readStreet("nyc(1)" + box + local)).toThrow(/already exists/);
      expect(() => readStreet("nyc(1)" + local + local + box)).toThrow(/already exists/);
    }
  });

  it("fits the three different facades of one row without moving a shared wall", () => {
    const houses = street.slice(2, 5);
    expect(houses.map((h) => [h.bays, h.floors, h.height])).toEqual([[3, 3, 11.9], [2, 4, 11.8], [4, 4, 12.6]]);
    const [a, b, c] = houses as [House, House, House];
    expect(b.x - b.width / 2).toBeCloseTo(a.x + a.width / 2);
    expect(b.x + b.width / 2).toBeCloseTo(c.x - c.width / 2);
    expect(b.left && b.right).toBe(true);
    expect(compile(b, 17).parts.some((p) => p.surface === "glass" && p.sin !== 0)).toBe(false);
    expect(palette(a).wall.surface).toBe("solid");
    expect(palette(b).plinth.surface).toBe("stone");
    expect(textureSpan(palette(c).wall)).toBe(0.86);
    expect(palette(c).crown.colour).toBe(0x302d2b);
    expect(palette(c).trim.colour).toBe(0xdfc8a5);
    const decks = mapHouse(a, 17, new Forms()).geometry.parts.filter((p) => p.surface === "iron" && p.scale[2] === 1.2 && p.scale[1] === 0.17);
    expect(decks).toHaveLength(2);
    expect(decks[1]!.origin[0] - decks[0]!.origin[0]).toBeCloseTo(a.pitch);
  });

  it("reserves the raised entrance and lights the lower rooms separately", () => {
    const h = street[0]!;
    expect(groundGrid(h)).toMatchObject({ bays: 3, door: 0 });
    expect(openingSize(h, "door", h.pitch, 0, true).sill).toBe(gardenLevel);
    const lower = room(h, sides, h.pitch, 1, -1, "sash"), parlour = room(h, sides, h.pitch, 1, 0, "hung");
    expect(lower.v).toBe(parlour.v - 1);
    for (const g of [compile(h, 17), mapHouse(h, 17, new Forms()).geometry]) {
      const glass = front(g);
      expect(glass.filter((p) => p.uv[1] === lower.v + 0.5)).toHaveLength(h.bays - 1);
      expect(glass.some((p) => p.uv[1] === parlour.v + 0.5 && p.origin[1] > gardenLevel)).toBe(true);
      expect(g.parts.filter((p) => p.scale[2] === 2.46 / 9)).toHaveLength(9);
    }
  });

  it("sets independent shop bays, balcony floors and glazing at a measured height", () => {
    const [a, b] = street.slice(5) as [House, House];
    expect(floorBase(b, 4)).toBeCloseTo(16.76);
    expect(groundGrid(b)).toMatchObject({ door: 0, bays: 3 });
    expect(b.bays).toBe(2);
    expect(balconyAt(a, 2)).toBeUndefined();
    expect(balconyAt(b, 1)).toBeUndefined();
    expect(balconyAt(b, 2)?.x).toBe(0);
    expect(openingSize(b, "casement", b.pitch, 2, true, 0).sill).toBeCloseTo(floorBase(b, 2) + 0.13);
    const top = floorBase(a, 3);
    for (const g of [compile(a, 17), mapHouse(a, 17, new Forms()).geometry]) {
      expect(g.parts.some((p) => p.cos === 1 && p.surface === "brick" && p.origin[1] >= top)).toBe(false);
      expect(g.parts.some((p) => p.cos === 1 && p.surface === "brick" && p.origin[1] < top)).toBe(true);
    }
    for (const g of [compile(b, 17), mapHouse(b, 17, new Forms()).geometry]) {
      const decks = g.parts.filter((p) => p.scale[2] === 1.13 && p.scale[1] === 0.18);
      expect(decks.map((p) => p.origin[1])).toEqual([floorBase(b, 2) - 0.09, floorBase(b, 3) - 0.09]);
      expect(new Set(front(g).filter((p) => p.origin[1] < b.groundHeight).map((p) => p.uv[0])).size).toBe(3);
    }
  });

  it("keeps a centre door between the windows at both distances", () => {
    const h = house('ground:lobby("center"), street:facade("one-over-one",3), base:brick("#A04433"), wall:smooth("#b7a999")');
    expect(groundGrid(h).door).toBe(1);
    const entry = room(h, sides, h.pitch, 1, 0, "door");
    for (const z of [14, 16, 17] as const) {
      const g = mapHouse(h, z, new Forms()).geometry;
      const pane = front(g).find((p) => p.uv[1] === entry.v + 0.5 && p.lamp === entry.lamp)!;
      expect(pane.uv[0]).toBe(entry.u + 0.5);
      expect(Math.abs(pane.origin[0])).toBeLessThan(h.pitch / 2);
    }
  });

  it("rejects inconsistent details, malformed colours and a height on a mapped box", () => {
    for (const fields of ['trim:"#ff0"', 'base:"ffffff"', 'frames:"#fffffx"', 'wall:smooth("#abcdef0")',
      'ground:garden("center")', 'ground:lobby("center"),baseBays:4', 'ground:lobby("center"),street:facade("hung",2)',
      'baseBays:12', 'balcony:balconies("left",3,2)', 'balcony:balconies("center",5)', 'balcony:balconies("left"),escape:"right"',
      'escape:"staggered",street:facade("hung",2)']) expect(() => house(fields)).toThrow();
    expect(() => house('balcony:balconies("right",4)', "width:8,depth:16,floors:4,step:1")).toThrow(/below the setback/);
    const explicit = design("", "width:8,depth:16,floors:4,height:12");
    expect(() => readStreet(explicit, true)).toThrow(/surveyed/);
    expect(() => house("", "width:8,depth:16,floors:4,height:8")).toThrow(/Implausible/);
  });

  it("keeps all map limits, even on free returns and the largest permitted lot", () => {
    const rows = ["williamsburg-rows", "williamsburg-avenue"].flatMap(name =>
      planStreet(readStreet(readFileSync(new URL(`../examples/${name}.nyc`, import.meta.url), "utf8"))));
    expect(new Set([...street, ...rows].map(h => h.recipe)).size).toBe(19);
    const houses = [...street, ...rows,
      house('ground:lobby("center"),baseBays:5,balcony:balconies("full"),sides:"windows",roof:flat("tank")',
        "width:27,depth:32,floors:10,step:2", "modern"),
      house('street:facade("hung",14),sides:"windows",roof:flat("tank")', "width:32,depth:32,floors:10,step:3")];
    for (const z of nycZooms) {
      if (z === 12) continue;
      const { models, counts } = exportStreet(houses, z, new Forms(), true);
      for (const [i, model] of models.entries()) {
        expect(counts[i]).toBeLessThanOrEqual(mapLimits[z].triangles);
        expect(model.parts.length).toBeLessThanOrEqual(mapLimits[z].parts);
        expect(model.parts.every((p) => p.scale.every((v) => v > 0) && [...p.origin, ...p.scale, ...p.uv].every(Number.isFinite))).toBe(true);
      }
    }
  });
});

describe("Block survey", () => {
  it("reuses styles on narrow side streets and keeps the measured height of each lot", () => {
    const at: Project["at"] = [40.71, -73.96], c = new TileProjection(tileAt(...at)).metres(...at);
    const point = (x: number, y: number) => ({ x: c.x + x, y: c.y + y });
    const survey: Survey = { at, roads: [{ a: point(-70, -10), b: point(70, -10), name: "Sample Street", major: false }],
      shops: [], buildings: Array.from({ length: 12 }, (_, i) => {
        const x = (i - 6) * 7;
        return { osm: "way/" + (i + 1), height: 9 + 0.05 * i,
          ring: [point(x, 0), point(x + 7, 0), point(x + 7, 12), point(x, 12)], protected: false, part: false, simple: true };
      }) };
    const { project } = planBlock(survey, "terrace", 60, 12);
    const houses = projectHouses(project);
    const styles = new Set(houses.map((h) => h.recipe));
    expect(styles.size).toBeGreaterThan(1);
    expect(styles.size).toBeLessThan(houses.length);
    expect(project.recipe.match(/^recipe\(/gm)).toHaveLength(styles.size);
    expect(houses.every((h) => h.style.ground.kind === "garden" && h.height === project.sites![h.id]!.height)).toBe(true);
    expect(planBlock({ ...survey, buildings: survey.buildings.slice().reverse() }, "terrace", 60, 12).project).toEqual(project);
  });

  it("requires a shop POI, preserves neighbours and never fabricates a tank or stair", () => {
    const at: Project["at"] = [40.71, -73.96], c = new TileProjection(tileAt(...at)).metres(...at);
    const point = (x: number, y: number) => ({ x: c.x + x, y: c.y + y });
    const survey: Survey = { at, roads: [{ a: point(-70, -10), b: point(70, -10), name: "Example Avenue", major: true }],
      shops: [point(8, 1)], buildings: [-8, 0, 8].map((x, i) => ({ osm: "way/" + (i + 1), height: 12,
        ring: [point(x - 4, 0), point(x + 4, 0), point(x + 4, 12), point(x - 4, 12)], protected: i === 0, part: false, simple: true })) };
    const { project, counts } = planBlock(survey, "row", 50, 12);
    expect(counts.model).toBe(1);
    const houses = projectHouses(project);
    expect(houses.map((h) => h.style.ground.kind)).toEqual(["lobby", "shop"]);
    expect(houses[0]!.left && houses[0]!.right).toBe(true);
    expect(houses.every((h) => !h.style.roof.length && h.style.escape === "none" && h.style.ground.awning === "none")).toBe(true);
  });
});
