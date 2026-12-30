import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Glb } from "../src/archive/Glb.ts";
import { modelZooms } from "../src/archive/ModelZooms.ts";
import { compile } from "../src/architecture/Compiler.ts";
import { exportStreet } from "../src/architecture/Export.ts";
import { planStreet } from "../src/architecture/Layout.ts";
import { masonry, masonryMaps, pixels, textureNames } from "../src/architecture/Materials.ts";
import { decodeStreet, preview } from "../src/architecture/Preview.ts";
import { readStreet } from "../src/architecture/Recipe.ts";
import { budget } from "../src/modelling/Budget.ts";

const example = (name: string) => planStreet(readStreet(readFileSync(new URL(`../examples/${name}.nyc`, import.meta.url), "utf8")));
const box = (name: string, width = 12, more = "", style = "tenement") =>
  `box("${name}", "${style}", {width: ${width}, depth: 14, floors: 5${more}})`;
const plan = (recipe: string) => planStreet(readStreet("nyc(1)\n" + recipe));

describe("New York recipes", () => {
  it("expands one style at different dimensions, in metres, with repeatable room seeds", () => {
    const recipe = 'recipe("shop", "tenement", {street: facade("sash"), wall: brick("clay"), roof: flat()})';
    const boxes = [8, 15, 30].map((w, i) => box("s" + i, w, "", "shop"));
    const [a, b, c] = plan(recipe + boxes.join("\n"));
    expect([a!.bays, b!.bays, c!.bays]).toEqual([3, 6, 12]);
    expect(a!.style).toEqual(c!.style);
    expect(b!.seed).toBe(plan(recipe + boxes[1])[0]!.seed);
    expect(a!.x + 4).toBe(b!.x - 7.5);
    expect(b!.x + 7.5).toBe(c!.x - 15);
    expect(a!.left || c!.right).toBe(false);
    expect(b!.left && b!.right).toBe(true);
    expect(plan(box("a") + box("b", 10, ",gap: 2"))[0]!.right).toBe(false);
  });

  it("accepts comments and commas, but never JS statements, misspellings or inherited properties", () => {
    expect(plan("// Assembly\n" + box("corner", 8, ",") + ";")).toHaveLength(1);
    for (const code of [
      'process.exit(1)', 'import("x")', 'recipe("style", "loft", {constructor: 1})', 'recipe("a","loft",{roof: flat("tank","tank")})',
      'box("a","tenement",{width:12,depth:10})', box("house", 10, ", depth: 8"), box("x") + box("x"),
      box("a", 5), box("y", 12, ",level:1"), box("x", 10, ",step:1"), box("x", 8, "", "missing"),
    ]) expect(() => plan(code)).toThrow(/NYC 2:\d+/);
    expect(() => plan('recipe("x","loft",{street:facade("factory", 5)})' + box("a", 6, "", "x"))).toThrow(/do not fit/);
    expect(() => plan(Array.from({ length: 13 }, (_, i) => box("b" + i)).join(""))).toThrow(/12 houses/);
  });

  it("seals touching walls, leaves the free return glazed and rounds only free corners", () => {
    const [h] = example("brooklyn"), geo = compile(h!, 16), half = h!.width / 2;
    const panes = geo.batches.get("glass")!, skin = geo.batches.get("brick")!;
    const xs = panes.positions.filter((_, i) => i % 3 === 0);
    expect(Math.max(...xs)).toBeLessThan(half - 0.3);
    expect(Math.min(...xs)).toBeCloseTo(-half + 0.205);
    expect(skin.normals.some((v, i) => i % 3 === 0 && v < -0.1 && v > -0.95)).toBe(true);
    expect(skin.normals.some((v, i) => i % 3 === 0 && v > 0.1 && v < 0.95)).toBe(false);
    expect(Math.max(...skin.positions.filter((_, i) => i % 3 === 0))).toBe(half);
  });

  it("keeps a room in each bay on all facade meshes, including the largest stepped box", () => {
    for (const style of ["tenement", "loft", "brownstone"]) {
      const [h] = plan(`box("big","${style}",{width:32,depth:32,floors:10,step:${style === "tenement" ? 0 : 2}})`);
      for (const z of modelZooms) {
        const g = compile(h!, z);
        expect(g.count).toBeLessThanOrEqual(budget[z]);
        if (z === 13) continue;
        const b = g.batches.get("glass")!, rooms = new Set<string>();
        for (let i = 0; i < b.positions.length; i += 3) {
          if (b.normals[i + 2]! < 0.99 || b.positions[i + 1]! < h!.groundHeight) continue;
          const bay = Math.floor(b.positions[i]! / h!.pitch + h!.bays / 2);
          const floor = Math.floor((b.positions[i + 1]! - h!.groundHeight) / h!.storey);
          rooms.add(`${bay}/${floor}`);
        }
        expect(rooms.size).toBe(h!.bays * (h!.floors - 1));
      }
    }
  });
});

describe("NYC geometry and materials", () => {
  it("shares a single external albedo and normal pair across every building, surface and zoom", () => {
    const houses = example("brooklyn");
    for (const z of modelZooms) {
      const { glb, counts } = exportStreet(houses, z);
      const doc = Glb.open(glb);
      const nodes = doc.array("nodes");
      expect(nodes.slice(0, houses.length).map((n) => n.name)).toEqual(houses.map((h) => h.id));
      expect(doc.json.extensionsRequired).toEqual(["EXT_mesh_gpu_instancing"]);
      expect(nodes.slice(houses.length).every((n) => n.extensions !== undefined)).toBe(true);
      if (z >= 14) expect(doc.primitives().some((p) => p.instance?._ROOM?.length === 2)).toBe(true);
      expect(doc.array("images")).toEqual(z === 13 ? [] : textureNames.map((uri) => ({ uri })));
      expect(doc.array("materials").length).toBeLessThanOrEqual(5);
      if (z !== 13) {
        expect(doc.array("samplers")[0]).toMatchObject({ wrapS: 10497, wrapT: 10497 });
        for (const surface of ["brick", "stone"] as const) {
          expect(doc.array("materials").find((m) => m.name === surface)).toMatchObject({
            pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
            normalTexture: { index: 1, scale: masonry[surface].relief },
          });
        }
      }
      const { mesh } = decodeStreet(glb);
      expect(mesh.positions.length / 9).toBe(counts.reduce((sum, n) => sum + n, 0));
      expect(mesh.lo[1]).toBeCloseTo(0);
      expect(mesh.hi[1]).toBeGreaterThan(20);
      expect(counts.every((n) => n <= budget[z])).toBe(true);
    }
  });

  it("has consistent tangent space, fixed UV scale and no collapsed triangles after float32 conversion", () => {
    const street = [...example("orchard"), ...example("brooklyn"), ...example("williamsburg")];
    for (const z of modelZooms) for (const h of street) for (const [name, b] of compile(h, z).batches) {
      const p = Float32Array.from(b.positions), n = b.normals;
      const fine = h.style.kind === "rowhouse" || h.style.kind === "modern";
      const metres = name === "brick" && fine ? 0.86 : name === "brick" || name === "stone" ? masonry[name].metres : 0;
      let minArea = Infinity, minFacing = Infinity, error = 0;
      for (let i = 0; i < b.indices.length; i += 3) {
        const a = b.indices[i]! * 3, c = b.indices[i + 1]! * 3, d = b.indices[i + 2]! * 3;
        const ux = p[c]! - p[a]!, uy = p[c + 1]! - p[a + 1]!, uz = p[c + 2]! - p[a + 2]!;
        const vx = p[d]! - p[a]!, vy = p[d + 1]! - p[a + 1]!, vz = p[d + 2]! - p[a + 2]!;
        const x = uy * vz - vy * uz, y = uz * vx - vz * ux, zz = ux * vy - vx * uy;
        minArea = Math.min(minArea, Math.hypot(x, y, zz) / 2);
        for (const o of [a, c, d]) {
          minFacing = Math.min(minFacing, x * n[o]! + y * n[o + 1]! + zz * n[o + 2]!);
          if (metres) {
            const t = o / 3 * 4;
            error = Math.max(error, Math.abs(n[o]! * b.tangents[t]! + n[o + 2]! * b.tangents[t + 2]!),
              Math.abs(b.tangents[t + 3]! + 1), Math.abs(b.uv[o / 3 * 2 + 1]! * metres + p[o + 1]!));
          }
        }
        if (metres) {
          const u = Math.abs(b.uv[a / 3 * 2]! - b.uv[c / 3 * 2]!) * metres;
          error = Math.max(error, Math.abs(u - Math.hypot(ux, uz)));
        }
      }
      expect(minArea).toBeGreaterThan(1e-8);
      expect(minFacing).toBeGreaterThan(0);
      expect(error).toBeLessThan(0.00001);
    }
  });

  it("renders relief from the normal map and exports reproducible bytes", async () => {
    const street = example("orchard"), { glb } = exportStreet(street, 16), maps = masonryMaps();
    expect(Buffer.from(exportStreet(street, 16).glb).equals(glb)).toBe(true);
    expect(maps.normal.length).toBe(pixels * pixels * 4);
    const original = await preview(glb, maps)(480, 480, -22, 19);
    for (let i = 0; i < maps.normal.length; i += 4) maps.normal.set([128, 128, 255, 255], i);
    const plain = await preview(glb, maps)(480, 480, -22, 19);
    expect(plain.filter((v, i) => v !== original[i]).length).toBeGreaterThan(500);
  });
});
