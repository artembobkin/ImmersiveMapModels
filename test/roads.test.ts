// The roads' builder on the control scene: a turn, a broken line, a fork, a
// crossing and an overpass over a street, all across the edge of two tiles.

import { describe, expect, it } from "vitest";
import { type Built, type SurfaceObject, bridgeBudget, budget, buildRoads, roadZooms } from "../src/roads/Build.ts";
import { ReferenceLine } from "../src/roads/Curves.ts";
import { type RoadDescription, readRoads } from "../src/roads/Description.ts";
import { Plane } from "../src/roads/Plane.ts";
import { painted } from "../src/roads/Preview.ts";
import { shapesOf } from "../src/roads/Shape.ts";
import { most } from "../src/roads/RoadTile.ts";
import { readFile } from "node:fs/promises";
import { archiveBounds, readArchive, tileNumber } from "../src/roads/Archive.ts";
import { buildingMarks, joinArchives, packRoads, replacesOf, opened, roadTileOf } from "../src/roads/Pack.ts";
import { decodeRoadTile, encodeRoadTile, gridOrigin, gridTile } from "../src/roads/RoadTile.ts";
import scene from "./control-scene.road.json" with { type: "json" };

const copy = () => structuredClone(scene) as unknown as RoadDescription & { roads: { lines: { phase?: number }[] }[] };
const road = (d: RoadDescription, id: string) => d.roads.find((r) => r.id === id)!;
const built = buildRoads(readRoads(scene)), { shapes, phases } = shapesOf(readRoads(scene).road);
const surfaces = (b: Built, zoom: number) => b.tiles.filter((t) => t.zoom === zoom).flatMap((t) => t.objects.filter((o): o is SurfaceObject => o.kind === "deck").map((o) => ({ t, o })));
const corner = (o: SurfaceObject, k: number) => [o.positions[k * 3]!, o.positions[k * 3 + 1]!, o.positions[k * 3 + 2]!] as const;

it("goes from the plane to longitude and latitude and back, and has a tile's edge where the map has it", () => {
  const p = new Plane(-73.99, 40.7), [x, y] = p.at(-74.002, 40.711), [lon, lat] = p.place(x, y);
  expect(lon).toBeCloseTo(-74.002, 10);
  expect(lat).toBeCloseTo(40.711, 10);
  const n = 2 ** 16, [gx, gy] = p.grid(16, x, y);
  expect(gx).toBeCloseTo(((-74.002 + 180) / 360) * n, 6);
  expect(gy).toBeCloseTo(((1 - Math.asinh(Math.tan((40.711 * Math.PI) / 180)) / Math.PI) / 2) * n, 6);
});

it("follows an arc and refuses a line that breaks", () => {
  const l = new ReferenceLine([{ to: [0, 0] }, { to: [10, 0] }, { to: [30, -20], arc: 20 }]);
  expect(l.length).toBeCloseTo(10 + 10 * Math.PI, 9);
  expect(l.at(10 + 5 * Math.PI)).toMatchObject({ x: expect.closeTo(10 + 20 * Math.SQRT1_2, 6), y: expect.closeTo(-20 + 20 * Math.SQRT1_2, 6) });
  expect(() => new ReferenceLine([{ to: [0, 0] }, { to: [10, 0] }, { to: [10, 10] }])).toThrow(/breaks by 90/);
});

it("puts every point of the surface where its u and v say, within a few of the zoom's tolerances", () => {
  for (const [zoom, most] of [[16, 0.05], [15, 0.25], [14, 1]] as const) for (const { o } of surfaces(built, zoom)) {
    const s = shapes.get(o.road);
    if (!s) continue;
    for (let i = 0; i < o.triangles.length; i += 3) for (const w of [[1 / 3, 1 / 3, 1 / 3], [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5]]) {
      const ks = o.triangles.slice(i, i + 3), mix = (f: (k: number) => number) => ks.reduce((n, k, j) => n + f(k) * w[j]!, 0);
      const v = mix((k) => o.uv[k * 2 + 1]!), p = s.at(mix((k) => o.uv[k * 2]!), v), { h } = s.line.at(v);
      const [dx, dy, dz] = [mix((k) => corner(o, k)[0]) - p.x, mix((k) => corner(o, k)[1]) - p.y, mix((k) => corner(o, k)[2]) + 3 - p.z];
      // Across and in height it is what a line's place is seen by; along, on a turn, a triangle from edge to edge is off by more.
      expect(Math.hypot(dx * h.y - dy * h.x, dz), `${o.road} at ${zoom}, v ${v}`).toBeLessThan(most);
      expect(Math.abs(dx * h.x + dy * h.y), `${o.road} at ${zoom}, along, v ${v}`).toBeLessThan(most * 4);
    }
  }
});

/** The scene moved so that a corner of the finest tiles is on the turn. */
const moved = () => {
  const row = 23_575, lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / 2 ** 16))) * 180) / Math.PI, d = copy();
  d.origin = new Plane(0, lat).place(-61, -18);
  return buildRoads(readRoads(d));
};

it("gives both sides of a tile's edge the same steps, and every zoom the same points on it", () => {
  // The edge of longitude 0 is an edge of the tiles of every zoom.
  for (const b of [built, moved()]) {
  const edge = b.plane.column(16, 32_768);
  const on = (zoom: number, west: boolean) => {
    const out = new Set<string>();
    for (const t of b.tiles) if (t.zoom === zoom && t.x < 2 ** (zoom - 1) === west) {
      const written = roadTileOf(b.plane, scene as unknown as RoadDescription, t);
      t.objects.forEach((o, i) => {
        if (o.kind !== "deck") return;
        const { places } = written.objects[i]!;
        for (let k = 0; k < o.positions.length / 3; k++) {
          const y = o.positions[k * 3 + 1]!;
          if (Math.abs(o.positions[k * 3]! - edge) > 1e-6) continue;
          expect(places[k * 3]).toBe(west ? gridOrigin + gridTile : gridOrigin);
          out.add(`${o.road} ${zoom === 16 ? `${t.y} ${places[k * 3 + 1]}` : ""} ${y.toFixed(6)} ${places[k * 3 + 2]! + written.base} ${o.uv[k * 2]!.toFixed(6)} ${o.uv[k * 2 + 1]!.toFixed(6)}`);
        }
      });
    }
    return [...out].sort();
  };
  const bare = (list: string[]) => [...new Set(list.map((s) => s.replace(/ \d+ \d+ /, "  ")))].sort();
  for (const zoom of roadZooms) {
    expect(on(zoom, true)).toEqual(on(zoom, false));
    expect(bare(on(zoom, true))).toEqual(bare(on(16, true)));
  }
  expect(on(16, true).length).toBeGreaterThanOrEqual(4);
  }
});

it("divides the turn at the corner of four tiles, each with its own share", () => {
  const b = moved(), at = surfaces(b, 16).filter(({ o }) => o.road === "over"), four = new Set(at.map(({ t }) => `${t.x} ${t.y}`));
  expect(four.size).toBe(4);
  const x = b.plane.column(16, 32_768), y = b.plane.row(16, 23_575);
  const corners = at.flatMap(({ o }) => Array.from({ length: o.positions.length / 3 }, (_, k) => corner(o, k))).filter((p) => Math.hypot(p[0] - x, p[1] - y) < 1e-6);
  expect(corners.length).toBeGreaterThanOrEqual(4);
  expect(new Set(corners.map((p) => p[2].toFixed(9))).size).toBe(1);
});

it("loses nothing and lays nothing twice: the pieces' areas come to the whole at every zoom", () => {
  const area = (id: string, zoom: number) => surfaces(built, zoom).filter(({ o }) => o.road === id).reduce((sum, { o }) => {
    for (let i = 0; i < o.triangles.length; i += 3) {
      const [a, b, c] = o.triangles.slice(i, i + 3).map((k) => corner(o, k)) as unknown as [readonly number[], readonly number[], readonly number[]], twice = (b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!);
      expect(twice).toBeGreaterThan(-1e-9);
      sum += twice / 2;
    }
    return sum;
  }, 0);
  for (const zoom of roadZooms) {
    expect(area("street-s", zoom)).toBeCloseTo(1000, 4);
    expect(area("crossing", zoom)).toBeCloseTo(120, 4);
    expect(area("ramp-l", zoom)).toBeCloseTo(375, 4);
  }
});

it("has no vertex of one piece on the bare edge of the next where the road forks", () => {
  const at = (id: string) => new Set(surfaces(built, 16).filter(({ o }) => o.road === id).flatMap(({ o }) => Array.from({ length: o.positions.length / 3 }, (_, k) => corner(o, k)).filter((p) => p[1] === 60 || Math.abs(p[1] - 60) < 1e-6).map((p) => p.join())));
  const main = at("over"), all = [...at("ramp-l"), ...at("ramp-r")];
  expect(main.size).toBe(4);
  expect(new Set(all)).toEqual(main);
});

it("carries a dash on through a tile's edge and a joint, and begins it anew where told", () => {
  const { styles } = scene as unknown as RoadDescription, period = 9;
  const length = shapes.get("over")!.line.length;
  expect(phases.get("ramp-l/mid")).toBeCloseTo(length % period, 9);
  // The edge of the tiles is at v 110, two metres into the dash of 108 to 111.
  for (const west of [true, false]) {
    const { o } = surfaces(built, 16).find(({ t, o }) => o.road === "over" && t.x < 32_768 === west && o.lines.some((l) => l.v0 <= 110 && l.v1 >= 110))!;
    expect(painted({ ...o, marks: [], hatches: [] }, styles, {}, 0, west ? 109.9 : 110.1)).toBe("white");
    expect(painted({ ...o, marks: [], hatches: [] }, styles, {}, 0, west ? 107.9 : 111.1)).toBeNull();
  }
  const anew = copy();
  road(anew, "ramp-l").lines![1] = { ...road(anew, "ramp-l").lines![1]!, phase: 4 };
  expect(shapesOf(readRoads(anew).road).phases.get("ramp-l/mid")).toBe(4);
});

it("draws at each zoom what the styles say, and never more lines in an object than the format has", () => {
  const drawn = (zoom: number) => new Set(surfaces(built, zoom).flatMap(({ o }) => o.lines.map((l) => l.style)));
  expect(drawn(16)).toEqual(new Set(["solid-white", "dash-white", "double-yellow"]));
  expect(drawn(15)).toEqual(new Set(["dash-white", "double-yellow"]));
  expect(drawn(14).size).toBe(0);
  for (const { o } of surfaces(built, 16)) expect(o.lines.length).toBeLessThanOrEqual(most.lines);
  const seconds = copy();
  road(seconds, "street-n").lines = Array.from({ length: 9 }, (_, i) => ({ id: `l${i}`, style: "solid-white", u: [[2, i - 4], [40, i - 4]] as [number, number][] }));
  expect(() => buildRoads(readRoads(seconds))).toThrow(/more than 8 painted lines/);
});

it("reports the height clear under the overpass and what each tile weighs", () => {
  const [c] = built.report.clearances;
  expect(c).toMatchObject({ over: "over", under: "street-s" });
  expect(c!.metres).toBeGreaterThan(5.8);
  expect(c!.metres).toBeLessThan(6.2);
  expect(built.report.tiles.every((t) => t.triangles > 0 && t.missing === null)).toBe(true);
  for (const t of built.tiles) if (t.objects.some((o) => o.kind === "underside")) expect(t.objects.some((o) => o.shadow && o.shadow.triangles.length > 0)).toBe(true);
});

it("refuses what does not meet, lies over another or does not say how it is known", () => {
  const refused = (change: (d: ReturnType<typeof copy>) => void) => { const d = copy(); change(d); return () => buildRoads(readRoads(d)); };
  expect(refused((d) => (road(d, "ramp-l").profile = [{ v: 0, z: 10.05 }]))).toThrow(/heights of over and ramp-l are 5\.0 cm apart/);
  expect(refused((d) => (road(d, "ramp-l").sections = [{ v: 0, left: -4.2, right: 3.5 }]))).toThrow(/left edges are 20\.0 cm apart/);
  expect(refused((d) => (road(d, "over").level = 0))).toThrow(/of one level and lie over each other/);
  expect(refused((d) => { d.structures = []; road(d, "over").profile = [{ v: 0, z: 3 }, { v: 185, z: 3 }, { v: 224.247779, z: 10 }]; })).toThrow(/over goes over street-s with -0\.\d+ m/);
  expect(refused((d) => Object.assign(road(d, "over"), { why: undefined }))).toThrow(/what is assumed says "why"/);
  expect(refused((d) => Object.assign(road(d, "over"), { status: undefined }))).toThrow(/does not say how it is known/);
  expect(refused((d) => (d.areas![0]!.ring[0] = [34.1, 37]))).toThrow(/has no corners there/);
});

it("reads the engines' reference tiles and writes them back to the byte", async () => {
  for (const x of [19_296, 19_297]) {
    const bytes = new Uint8Array(await readFile(new URL(`imrd/16-${x}-24633.imrd`, import.meta.url))), t = decodeRoadTile(bytes);
    expect([t.zoom, t.x, t.y]).toEqual([16, x, 24_633]);
    expect(Buffer.compare(encodeRoadTile(t), bytes)).toBe(0);
    expect(() => decodeRoadTile(bytes.subarray(0, bytes.length - 1))).toThrow(/cut short/);
  }
});

it("reads out of the archive what was built, within a step of the grid", () => {
  const { archive, tiles } = packRoads(built, readRoads(scene).road), back = readArchive(archive!);
  expect(back.size).toBe(built.tiles.length);
  expect(tileNumber(1, 1, 0)).toBe(4);
  expect(tileNumber(2, 0, 0)).toBe(5);
  built.tiles.forEach((t, i) => {
    const bytes = back.get(tileNumber(t.zoom, t.x, t.y))!, { tile } = opened(built.plane, decodeRoadTile(bytes)), step = built.plane.tileSide(t.zoom) / gridTile;
    expect(Buffer.compare(bytes, tiles[i]!.bytes)).toBe(0);
    expect(tile.objects.length).toBe(t.objects.length);
    tile.objects.forEach((o, k) => {
      const was = t.objects[k]!;
      expect([o.kind, o.road, o.level, o.material, o.triangles]).toEqual([was.kind, was.road, was.level, was.material, was.triangles]);
      const off = o.positions.reduce((n, x, j) => Math.max(n, Math.abs(x - was.positions[j]!) / (j % 3 === 2 ? 0.01 : step)), 0);
      expect(off).toBeLessThan(0.501);
      const dot = o.normals.reduce((n, x, j) => n + x * was.normals[j]!, 0) / (o.normals.length / 3);
      expect(dot).toBeGreaterThan(0.999);
    });
  });
});

it("joins archives that have no tile in common, their tiles as they were", () => {
  const far = copy();
  far.origin = [-74, 40.7];
  const d = readRoads(far), one = packRoads(built, readRoads(scene).road).archive!, two = packRoads(buildRoads(d), d.road, true).archive!, joined = joinArchives([one, two]), all = readArchive(joined);
  const each = [...readArchive(one), ...readArchive(two)];
  expect(all.size).toBe(each.length);
  for (const [n, bytes] of each) expect(Buffer.compare(all.get(n)!, bytes)).toBe(0);
  const [a, b, c] = [one, two, joined].map(archiveBounds) as unknown as [number[], number[], number[]];
  expect(c).toEqual([b[0], b[1], a[2], a[3]]);
  expect(() => joinArchives([one, one])).toThrow(/twice/);
});

it("puts into the archive only the tiles whose every road is described and settled", () => {
  const d = copy(), side = built.plane.tileSide(16), south = built.plane.row(16, 23_575);
  d.whole = [[[-1, south - 1], [side + 1, south - 1], [side + 1, south + side + 1], [-1, south + side + 1]]];
  const only = (b: Built) => b.tiles.filter((t) => t.missing === null).map((t) => `${t.zoom}/${t.x}/${t.y}`);
  const one = buildRoads(readRoads(d));
  expect(only(one)).toEqual(["16/32768/23574"]);
  expect(readArchive(packRoads(one, d).archive!).size).toBe(1);
  expect(one.report.tiles.find((t) => t.zoom === 14)!.missing).toMatch(/% of it is described/);
  d.open = [{ ring: [[60, 0], [70, 0], [70, 10]], why: "works on the site" }];
  const none = buildRoads(readRoads(d));
  expect(only(none)).toEqual([]);
  expect(packRoads(none, d).archive).toBeNull();
  expect(none.report.tiles.find((t) => t.x === 32_768)!.missing).toBe("not settled: works on the site");
});

it("divides a road where it has more marks than an object carries", () => {
  const d = copy();
  road(d, "street-n").marks = Array.from({ length: 20 }, (_, i) => ({ kind: "stop-line" as const, v: 1 + i * 1.9, u: 0, size: [4, 0.4] as const }));
  const b = buildRoads(readRoads(d)), seen = new Set(surfaces(b, 16).filter(({ o }) => o.road === "street-n").flatMap(({ o }) => { expect(o.marks.length).toBeLessThanOrEqual(most.marks); return o.marks.map((m) => m.v); }));
  expect(seen.size).toBe(20);
});

it("builds nothing under the ground: a deck on it has a top alone", () => {
  for (const t of built.tiles) for (const o of t.objects) for (const p of [o.positions, o.shadow?.positions ?? []]) for (let i = 2; i < p.length; i += 3) expect(p[i]!).toBeGreaterThanOrEqual(-1e-9);
  const d = copy();
  road(d, "over").profile = [{ v: 0, z: 3 }];
  road(d, "over").sections = [{ v: 0, left: -4, right: 4 }];
  Object.assign(d, { roads: d.roads.filter((r) => r.id === "over"), joints: [], structures: [], areas: [] });
  expect(new Set(buildRoads(readRoads(d)).tiles.flatMap((t) => t.objects.map((o) => o.kind)))).toEqual(new Set(["deck", "rail"]));
});

it("draws a level area with fewer corners at the coarser zooms, with the same ones at a tile's edge", () => {
  const d = copy(), round = (r: number, n: number) => Array.from({ length: n }, (_, i) => [r * Math.cos((i * 2 * Math.PI) / n), r * Math.sin((i * 2 * Math.PI) / n)] as [number, number]);
  Object.assign(d, { roads: [], joints: [], structures: [], areas: [{ id: "ring", level: 0, status: "assumed", why: "a test", ring: round(40, 200), holes: [round(20, 100)], z: 3 }] });
  const b = buildRoads(readRoads(d)), n = (zoom: number) => b.report.tiles.filter((t) => t.zoom === zoom).reduce((k, t) => k + t.triangles, 0);
  expect(n(16)).toBeGreaterThan(n(15));
  expect(n(15)).toBeGreaterThan(n(14));
  const edge = (zoom: number) => [...new Set(surfaces(b, zoom).flatMap(({ o }) => Array.from({ length: o.positions.length / 3 }, (_, k) => corner(o, k)).filter((p) => Math.abs(p[0]) < 1e-6).map((p) => p[1].toFixed(4))))].map(Number);
  for (const y of [-40, -20, 20, 40]) for (const zoom of roadZooms) expect(edge(zoom).some((k) => Math.abs(k - y) < 0.02), `${y} at ${zoom}`).toBe(true);
  expect(b.tiles.every((t) => t.objects.length === 1)).toBe(true);
});

it("keeps a tile over its limit out of the archive", () => {
  const d = copy(), star = (n: number, x: number) => Array.from({ length: n }, (_, i) => { const a = (i * 2 * Math.PI) / n, r = i % 2 ? 60 : 50; return [x + r * Math.cos(a), 100 + r * Math.sin(a)] as [number, number]; });
  Object.assign(d, { roads: [], joints: [], structures: [], areas: Array.from({ length: 9 }, (_, i) => ({ id: `star-${i}`, level: i, status: "assumed", why: "a test", ring: star(1000, 100), z: 3 + i })) });
  const b = buildRoads(readRoads(d)), heavy = b.report.tiles.find((t) => t.zoom === 16)!;
  expect(heavy.triangles).toBeGreaterThan(budget[16].most);
  expect(heavy.ofAim).toBeGreaterThan(2);
  expect(heavy.missing).toMatch(/over the 8000 a tile of zoom 16 may have/);
});

it("rounds the edge of a deck that asks for it, from zoom 15, and leaves the others sharp", () => {
  const d = copy();
  road(d, "over").body!.rounded = true;
  const b = buildRoads(readRoads(d)), side = (zoom: number, of = b) => of.tiles.filter((t) => t.zoom === zoom).flatMap((t) => t.objects.filter((o) => o.kind === "side"));
  const up = (zoom: number) => side(zoom).some((o) => o.normals.some((n, i) => i % 3 === 2 && n > 0.9));
  expect([up(16), up(15), up(14)]).toEqual([true, true, false]);
  expect(side(16, built).some((o) => o.normals.some((n, i) => i % 3 === 2 && n > 0.9))).toBe(false);
});

it("divides a straight road that a step of it ends on a tile's edge, or that runs along one", () => {
  const known = { status: "assumed", why: "a test" };
  for (const [from, to] of [[[-100, 0], [100, 0]], [[-100, 1], [100, 1]], [[-100, 4], [100, 4]], [[0, -100], [0, 100]], [[-100, -100], [100, 100]]] as const) {
    const d = copy();
    Object.assign(d, { joints: [], structures: [], areas: [], whole: [], roads: [{ id: "straight", level: 1, kind: "street", ...known, line: [{ to: from }, { to }], profile: [{ v: 0, z: 23 }], sections: [{ v: 0, left: -4, right: 4 }], body: { thickness: 1 } }] });
    const b = buildRoads(readRoads(d)), area = surfaces(b, 16).reduce((n, { o }) => { for (let i = 0; i < o.triangles.length; i += 3) { const [p, q, r] = o.triangles.slice(i, i + 3).map((k) => corner(o, k)) as unknown as [number[], number[], number[]]; n += ((q[0]! - p[0]!) * (r[1]! - p[1]!) - (q[1]! - p[1]!) * (r[0]! - p[0]!)) / 2; } return n; }, 0);
    expect(area).toBeCloseTo(Math.hypot(to[0] - from[0], to[1] - from[1]) * 8, 3);
  }
});

describe("a large bridge", () => {
  /** A level road 200 m long, 20 m up, through a tower at its middle, and an arch bridge's rib over it. */
  const bridged = (change: (b: any, d: any) => void = () => {}) => {
    const d = copy(), known = { status: "assumed", why: "a test" };
    const b = {
      id: "bridge", level: 1, ...known, axis: [[-100, 0], [100, 0]], carries: ["deck"],
      parts: [
        { id: "tower", kind: "tower", s: 100, blocks: [{ size: [20, 6], from: 0, to: 60, openings: [{ t: 0, width: 10, from: 19, spring: 30, crown: 38 }] }] },
        { id: "cable", kind: "cable", from: { s: 0, t: 6, z: 29 }, to: { tower: "tower", t: 6, z: 58 }, sag: 8, thick: 0.4 },
        { id: "rods", kind: "hangers", of: "cable", from: 10, to: 90, step: 5, thick: 0.1 },
        { id: "fan", kind: "stays", from: { tower: "tower", t: 6, z: 55 }, to: { first: 90, last: 50, count: 9 }, thick: 0.1 },
        { id: "rib", kind: "arch", from: { s: 110, t: -6, z: 2 }, to: { s: 190, t: -6, z: 2 }, rise: 30, size: [1, 1.5] },
        { id: "truss", kind: "truss", t: 4, from: 5, to: 95, below: 1, above: 3, panel: 5, thick: 0.2 },
        { id: "pier", kind: "pier", s: 195, t: 0, size: [8, 3] },
      ],
    };
    Object.assign(d, { joints: [], structures: [], areas: [], bridges: [b], whole: [], roads: [{ id: "deck", level: 1, kind: "trunk", ...known, line: [{ to: [-100, 0] }, { to: [100, 0] }], profile: [{ v: 0, z: 23 }], sections: [{ v: 0, left: -4, right: 4 }], body: { thickness: 1 } }] });
    change(b, d);
    return buildRoads(readRoads(d));
  };
  const parts = (b: Built, zoom: number, part: string) => b.tiles.filter((t) => t.zoom === zoom).flatMap((t) => t.objects.filter((o) => o.road === `bridge/${part}`));
  const heights = (b: Built, zoom: number, part: string) => parts(b, zoom, part).flatMap((o) => o.positions.filter((_, i) => i % 3 === 2));

  it("meets the deck: rods and stays end on it, and a pier reaches its underside", () => {
    const b = bridged();
    expect(Math.min(...heights(b, 16, "rods"))).toBeCloseTo(20, 1);
    expect(Math.min(...heights(b, 16, "fan"))).toBeCloseTo(20, 0);
    expect(Math.max(...heights(b, 16, "pier"))).toBeCloseTo(19, 6);
    expect(Math.min(...heights(b, 16, "pier"))).toBeCloseTo(0, 6);
    expect(Math.max(...heights(b, 16, "rib"))).toBeGreaterThan(28);
  });

  it("is coarser by the zoom: rods at 16 alone, openings from 15, towers and cables at every one", () => {
    const b = bridged(), n = (zoom: number, part: string) => parts(b, zoom, part).reduce((k, o) => k + o.triangles.length / 3, 0);
    for (const part of ["rods", "fan"]) expect([n(15, part), n(14, part)]).toEqual([0, 0]);
    expect(n(16, "tower")).toBeGreaterThan(n(15, "tower"));
    expect(n(15, "tower")).toBeGreaterThan(n(14, "tower"));
    expect(n(14, "cable")).toBeGreaterThan(0);
    expect(n(16, "cable")).toBeGreaterThan(n(14, "cable"));
  });

  it("is closed and faces outwards: the tower's faces enclose its stone less its opening", () => {
    const [o] = parts(bridged(), 16, "tower"), p = o!.positions, at = (i: number) => [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!] as const;
    let volume = 0;
    for (let i = 0; i < o!.triangles.length; i += 3) { const [a, b, c] = o!.triangles.slice(i, i + 3).map(at) as [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]]; volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6; }
    // The ground is at 3, where its foot is left open and adds nothing. A pointed top fills from half to all of its square.
    expect(volume).toBeGreaterThan(20 * 6 * 57 - 10 * 6 * (38 - 19));
    expect(volume).toBeLessThan(20 * 6 * 57 - 10 * 6 * (30 - 19) - (10 * 6 * 8) / 2);
  });

  it("refuses a road through a tower's stone, a cable tied to no stone and rods over no deck", () => {
    expect(() => bridged((b) => (b.parts[0].blocks[0].openings[0].width = 7))).toThrow(/deck goes through its stone/);
    expect(() => bridged((b) => (b.parts[1].to.t = 12))).toThrow(/has no stone/);
    expect(() => bridged((b) => (b.carries = ["none"]))).toThrow(/carries "none"/);
    expect(() => bridged((b) => (b.parts[2].from = -20))).toThrow(/no deck at s/);
  });

  it("says which of the map's buildings its parts are, by names that are one in every tile and at every zoom", () => {
    const whole = [[[-9000, -9000], [9000, -9000], [9000, 9000], [-9000, 9000]]];
    let d: any;
    const b = bridged((b, all) => { b.parts[0].replaces = ["way/7", "relation/8"]; all.whole = whole; d = all; }), road = readRoads(d).road;
    expect(replacesOf(b, road)).toEqual({ "relation/8": "road:bridge/tower", "way/7": "road:bridge/tower" });
    // The tower stands on the corner of four tiles, or within an eighth of one of it.
    const [mark, ...more] = buildingMarks(b, road), [x, y] = b.plane.grid(15, 0, 0), near = (k: number, by: number) => Math.floor(k + by / 8);
    expect(more).toEqual([]);
    expect([mark![0], mark![2].toSorted()]).toEqual(["road:bridge/tower", ["relation/8", "way/7"]]);
    expect(mark![1]).toEqual([near(x, -1.1), near(y, -1.1), near(x, 1.1), near(y, 1.1)]);
    for (const zoom of [14, 15, 16]) expect(packRoads(b, road, true).tiles.filter((t) => t.zoom === zoom).some((t) => decodeRoadTile(t.bytes).objects.some((o) => o.id === "road:bridge/tower"))).toBe(true);
    expect(replacesOf({ ...b, tiles: b.tiles.map((t) => ({ ...t, missing: "not whole" })) }, road)).toEqual({});
    expect(() => bridged((b) => (b.parts[0].replaces = ["tower"]))).toThrow(/a building is named way\/123/);
    expect(() => bridged((b) => { b.parts[0].replaces = ["way/7"]; b.parts[6].replaces = ["way/7"]; })).toThrow(/replaced by two parts/);
    expect(() => bridged((b) => (b.parts[2].replaces = ["way/7"]))).toThrow(/nothing at zoom 1[45]/);
    expect(() => bridged((b, d) => (d.roads[0].id = "bridge/tower", b.carries = ["bridge/tower"]))).toThrow(/two are named "bridge\/tower"/);
  });

  it("has a limit of its own, apart from the roads'", () => {
    const b = bridged((b, d) => { b.parts[5].panel = 0.6; b.parts.push(...Array.from({ length: 9 }, (_, i) => ({ ...b.parts[5], id: `truss-${i}` }))); d.whole = [[[-9000, -9000], [9000, -9000], [9000, 9000], [-9000, 9000]]]; });
    const heavy = b.report.tiles.filter((t) => t.bridgeTriangles > bridgeBudget);
    expect(heavy.length).toBeGreaterThan(0);
    for (const t of heavy) { expect(t.triangles).toBeLessThan(budget[16].most); expect(t.missing).toMatch(/triangles of bridges, over the 12000/); }
  });
});
