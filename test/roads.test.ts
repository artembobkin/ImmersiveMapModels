// The roads' builder on the control scene: a turn, a broken line, a fork, a
// crossing and an overpass over a street, all across the edge of two tiles.

import { expect, it } from "vitest";
import { type Built, type SurfaceObject, buildRoads, mostLines, roadZooms } from "../src/roads/Build.ts";
import { ReferenceLine } from "../src/roads/Curves.ts";
import { type RoadDescription, readRoads } from "../src/roads/Description.ts";
import { Plane } from "../src/roads/Plane.ts";
import { painted } from "../src/roads/Preview.ts";
import { shapesOf } from "../src/roads/Shape.ts";
import { steps } from "../src/roads/Steps.ts";
import scene from "./control-scene.road.json" with { type: "json" };

const copy = () => structuredClone(scene) as unknown as RoadDescription & { roads: { lines: { phase?: number }[] }[] };
const road = (d: RoadDescription, id: string) => d.roads.find((r) => r.id === id)!;
const built = buildRoads(readRoads(scene)), { shapes, phases } = shapesOf(readRoads(scene).road);
const surfaces = (b: Built, zoom: number) => b.tiles.filter((t) => t.zoom === zoom).flatMap((t) => t.objects.filter((o): o is SurfaceObject => o.kind === "surface").map((o) => ({ t, o })));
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
  for (const [zoom, most] of [[16, 0.05], [15, 0.25], [14, 1], [13, 2.5]] as const) for (const { o } of surfaces(built, zoom)) {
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
    for (const { t, o } of surfaces(b, zoom)) if (t.x < 2 ** (zoom - 1) === west) for (let k = 0; k < o.positions.length / 3; k++) {
      const [x, y, z] = corner(o, k);
      if (Math.abs(x - edge) > 1e-6) continue;
      const [sx, sy, sz] = steps(b.plane, t, [x, y, z]);
      expect(sx).toBe(west ? 57_344 : 8_192);
      out.add(`${o.road} ${zoom === 16 ? `${t.y} ${sy}` : ""} ${y.toFixed(6)} ${sz} ${o.uv[k * 2]!.toFixed(6)} ${o.uv[k * 2 + 1]!.toFixed(6)}`);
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
  for (const { o } of surfaces(built, 16)) expect(o.lines.length).toBeLessThanOrEqual(mostLines);
  const seconds = copy();
  road(seconds, "street-n").lines = Array.from({ length: 9 }, (_, i) => ({ id: `l${i}`, style: "solid-white", u: [[2, i - 4], [40, i - 4]] as [number, number][] }));
  expect(() => buildRoads(readRoads(seconds))).toThrow(/more than 8 painted lines/);
});

it("reports the height clear under the overpass and what each tile weighs", () => {
  const [c] = built.report.clearances;
  expect(c).toMatchObject({ over: "over", under: "street-s" });
  expect(c!.metres).toBeGreaterThan(5.8);
  expect(c!.metres).toBeLessThan(6.2);
  expect(built.report.tiles.every((t) => t.triangles > 0 && t.bytes > 0)).toBe(true);
  for (const t of built.tiles) if (t.objects.some((o) => o.kind === "body")) expect(t.shadow.triangles.length).toBeGreaterThan(0);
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
