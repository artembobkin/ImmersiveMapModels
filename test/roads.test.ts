// The roads' builder on the control scene: a turn, a broken line, a fork, a
// crossing and an overpass over a street, all across the edge of two tiles.

import { describe, expect, it } from "vitest";
import { type Built, type Cells, type SurfaceObject, bridgeBudget, budget, buildRoads, cellsIn, farBudget, limitsOf, roadZooms, streetZooms } from "../src/roads/Build.ts";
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
  for (const zoom of streetZooms) {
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
  for (const zoom of streetZooms) {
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

it("keeps a portal cut without drawing the tunnel, its piers, paint or shadows at any zoom", () => {
  const d = copy();
  road(d, "ramp-l").surface = "tunnel";
  road(d, "street-n").kind = "tunnel";
  d.areas![0]!.surface = "tunnel";
  const read = readRoads(d), open = buildRoads(read);
  for (const zoom of streetZooms) {
    const objects = open.tiles.filter((t) => t.zoom === zoom).flatMap((t) => t.objects);
    const ids = new Set(objects.map((o) => o.road));
    for (const id of ["ramp-l", "pier-4", "street-n", "crossing"]) expect(ids.has(id)).toBe(false);
    for (const id of ["over", "ramp-r", "street-s", "pier-5"]) expect(ids.has(id)).toBe(true);
    const portal = (b: Built) => surfaces(b, zoom).filter(({ o }) => o.road === "over").map(({ o }) => o.positions);
    expect(portal(open)).toEqual(portal(built));
  }
  expect(read.road.roads).toHaveLength(scene.roads.length);
  expect(open.report.clearances.every(({ over, under }) => over !== "ramp-l" && under !== "street-n")).toBe(true);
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

describe("paint on a surveyed roadbed", () => {
  const roadbed = () => {
    const d = copy();
    Object.assign(d, { joints: [], structures: [], roads: [], areas: [{
      id: "avenue", level: 0, status: "assumed", why: "a test", z: 3,
      ring: [[-37, -20], [37, -20], [37, 20], [-37, 20]],
      paintAxis: [[-30, -10], [30, 10]],
      lines: [{ id: "a", style: "dash-white", from: 16, u: [[0, 0], [60, 0]], phase: 1.25 }],
      marks: [{ kind: "stop-line", v: 31, u: 2, size: [3, 0.4] }],
    }] });
    return d;
  };

  it("keeps the same metric coordinates and phase on both sides of the tile cut without adding triangles", () => {
    const d = roadbed(), b = buildRoads(readRoads(d)), a = surfaces(b, 16);
    expect(a).toHaveLength(2);
    for (const { t, o } of a) {
      const decoded = decodeRoadTile(encodeRoadTile(roadTileOf(b.plane, d, t))).objects[0]!;
      expect(decoded.lines).toMatchObject([{ phase: 1.25, v0: 0, v1: 60 }]);
      expect(decoded.marks).toHaveLength(1);
      for (let i = 0; i < o.uv.length / 2; i++) {
        const [x, y] = corner(o, i);
        expect(decoded.uv[2 * i]).toBeCloseTo((x - 3 * y) / Math.sqrt(10), 4);
        expect(decoded.uv[2 * i + 1]).toBeCloseTo((3 * x + y + 100) / Math.sqrt(10), 4);
      }
    }
    for (const { o } of surfaces(b, 15)) expect(o.lines).toHaveLength(0);
    const area = d.areas![0]!;
    delete area.lines;
    delete area.paintAxis;
    const bare = surfaces(buildRoads(readRoads(d)), 16);
    expect(a.map(({ o }) => [o.positions, o.triangles])).toEqual(bare.map(({ o }) => [o.positions, o.triangles]));
  });

  it("covers a stripe's internal knot without moving the centre line, the dash phase or either free end", () => {
    const d = roadbed();
    d.areas![0]!.lines![0]!.u = [[0, -1], [30, 1], [60, 0]];
    const b = buildRoads(readRoads(d));
    for (const { o } of surfaces(b, 16)) {
      expect(o.lines).toHaveLength(2);
      const [a, z] = o.lines;
      expect(a).toMatchObject({ v0: 0, u0: -1, phase: 1.25 });
      expect(z).toMatchObject({ v1: 60, u1: 0, phase: 1.25 });
      expect(a!.v1).toBeGreaterThan(30);
      expect(z!.v0).toBeLessThan(30);
      for (const l of o.lines) expect(l.u0 + (l.u1 - l.u0) * (30 - l.v0) / (l.v1 - l.v0)).toBeCloseTo(1, 10);
    }
  });

  it("refuses an undefined direction, a reversed run and too many lines on a polygon", () => {
    const d = roadbed(), a = d.areas![0]!;
    a.paintAxis = [[0, 0], [0, 0]];
    expect(() => readRoads(d)).toThrow(/paint axis/);
    Object.assign(a, { paintAxis: [] });
    expect(() => readRoads(d)).toThrow(/paint axis/);
    delete a.paintAxis;
    a.lines![0]!.u = [[0, NaN], [1, 0]];
    expect(() => readRoads(d)).toThrow(/finite offsets/);
    a.lines![0]!.u = [[1, 0], [0, 0]];
    expect(() => readRoads(d)).toThrow(/increasing v/);
    a.lines = Array.from({ length: most.lines + 1 }, (_, i) => ({ id: "stripe-" + i, u: [[-10, i], [10, i]], style: "solid-white" }));
    expect(() => buildRoads(readRoads(d))).toThrow(/painted line segments/);
  });
});

it("keeps the default tolerance, and simplifies only the finest zoom on request", () => {
  const d = copy();
  d.edgeTolerance16 = 0.04;
  const light = buildRoads(readRoads(d));
  const size = (b: Built, zoom: number) => surfaces(b, zoom).reduce((n, { o }) => n + o.triangles.length, 0);
  expect(size(light, 16)).toBeLessThan(size(built, 16));
  expect(size(light, 15)).toBe(size(built, 15));
  for (const v of [0, 0.051, NaN]) expect(() => readRoads({ ...d, edgeTolerance16: v })).toThrow(/edgeTolerance16/);
});

it("puts a flared head under the sloping deck at 16, with a shaft alone in the shadow and at 15", () => {
  const d = copy(), pier = d.structures![0]!;
  Object.assign(pier, { from: 15, size: [1.6, 2], cap: { width: 6, height: 1 } });
  const b = buildRoads(readRoads(d));
  const at = (zoom: number) => b.tiles.filter((t) => t.zoom === zoom).flatMap((t) => t.objects.filter((o) => o.road === pier.id));
  expect(at(14)).toHaveLength(0);
  expect(at(15)[0]!.triangles).toHaveLength(8 * 3);
  const head = at(16)[0]!;
  expect(head.triangles).toHaveLength(16 * 3);
  expect(head.shadow!.triangles).toHaveLength(8 * 3);
  expect(head.shadow!.positions).toHaveLength(8 * 3);
  expect(new Set(head.shadow!.triangles).size).toBe(8);
  const top = head.positions.flatMap((x, i, p) => i % 3 === 0 && Math.abs(p[i + 1]!) === 3 ? [[x, p[i + 2]!] as const] : []);
  expect(new Set(top.map((p) => p[1])).size).toBe(2);
  for (const [x, z] of top) {
    const deck = shapes.get("over")!.at(0, x + 110).z - d.ground.z;
    expect(z).toBeGreaterThan(deck - 0.9);
    expect(z).toBeLessThan(deck);
  }
  pier.cap!.width = 12;
  expect(() => buildRoads(readRoads(d))).toThrow(/outside the deck/);
  pier.cap!.width = 1;
  expect(() => readRoads(d)).toThrow(/cap has positive height/);
  delete pier.cap;
  Object.assign(pier, { from: 17 });
  expect(() => readRoads(d)).toThrow(/14, 15 or 16/);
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
  for (const y of [-40, -20, 20, 40]) for (const zoom of streetZooms) expect(edge(zoom).some((k) => Math.abs(k - y) < 0.02), `${y} at ${zoom}`).toBe(true);
  expect(b.tiles.every((t) => t.objects.length === 1)).toBe(true);
});

it("simplifies both sides of a curved shared edge to the same samples, including a third neighbour", () => {
  const d = copy();
  const edge = Array.from({ length: 81 }, (_, i) => [10 + i, 30 + 4 * Math.sin(i * Math.PI / 80) + 0.008 * (i % 2)]);
  const area = (id: string, ring: number[][]) => ({ id, ring, level: 0, status: "assumed", why: "a test", z: 3 });
  const north = [...edge, [90, 52], [10, 52]];
  Object.assign(d, { roads: [], joints: [], structures: [], areas: [
    area("north", [...north.slice(21), ...north.slice(0, 21)]),
    area("west", [...edge.slice(0, 38).reverse(), [10, 10], [47, 10]]),
    area("east", [...edge.slice(37).reverse(), [47, 10], [90, 10]]),
  ] });
  const b = buildRoads(readRoads(d));
  for (const zoom of streetZooms) {
    const endpoints = [new Set<string>(), new Set<string>()];
    for (const { o } of surfaces(b, zoom)) for (let k = 0; k < o.positions.length / 3; k++) {
      const [x, y] = corner(o, k);
      if (y > 25 && y < 40) endpoints[o.road === "north" ? 0 : 1]!.add([x, y].join(","));
    }
    expect(endpoints[0]).toEqual(endpoints[1]);
    expect(endpoints[0]).toContain(edge[37]!.join(","));
    expect(endpoints[0]!.size).toBeLessThan(edge.length / 2);
  }
});

it("uses one contour for a traffic island and its cutout with different starts and winding", () => {
  const d = copy(), points = Array.from({ length: 96 }, (_, i) => {
    const a = i * Math.PI / 48;
    return [50 + 16 * Math.cos(a), 50 + 11 * Math.sin(a)];
  });
  const level = { level: 0, z: 3, status: "assumed", why: "test island" };
  Object.assign(d, { roads: [], joints: [], structures: [], areas: [
    { ...level, id: "island", surface: "concrete", ring: points },
    { ...level, id: "street", ring: [[15, 15], [85, 15], [85, 85], [15, 85]],
      holes: [[...points.slice(17), ...points.slice(0, 17)].reverse()] },
  ] });
  const b = buildRoads(readRoads(d));
  for (const zoom of streetZooms) {
    const contour = (id: string) => new Set(surfaces(b, zoom).filter(({ o }) => o.road === id).flatMap(({ o }) =>
      Array.from({ length: o.positions.length / 3 }, (_, k) => corner(o, k))
        .filter(([x, y]) => Math.hypot(x - 50, y - 50) < 20).map(([x, y]) => [x, y].join(","))));
    expect(contour("island").size).toBeGreaterThan(4);
    expect(contour("street")).toEqual(contour("island"));
  }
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

  it("omits structures entirely when every carried road is underground", () => {
    const b = bridged((_bridge, d) => { d.roads[0].surface = "tunnel"; });
    expect(b.tiles.flatMap((t) => t.objects)).toHaveLength(0);
    expect(b.report.clearances).toHaveLength(0);
  });
  const heights = (b: Built, zoom: number, part: string) => parts(b, zoom, part).flatMap((o) => o.positions.filter((_, i) => i % 3 === 2));

  it("gives transverse beams a cross section in the plane perpendicular to the beam", () => {
    const b = bridged((bridge) => bridge.parts.push({ id: "beam", kind: "beams", between: [-4, 4], from: 20, to: 30, step: 10, above: -1, thick: 1 }));
    expect(parts(b, 15, "beam")).toHaveLength(0);
    const points = parts(b, 16, "beam").flatMap((o) => o.positions);
    const xs = points.slice(0, 9).filter((_, i) => i % 3 === 0);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(Math.sqrt(3) / 2);
    expect(new Set(points.slice(0, 9).filter((_, i) => i % 3 === 1)).size).toBe(1);
  });

  it("widens the distant silhouette without extra triangles or changes to the near views", () => {
    const a = bridged(), b = bridged((bridge) => { bridge.parts[1].thick14 = 1.8; });
    for (const zoom of [15, 16]) expect(parts(b, zoom, "cable")).toEqual(parts(a, zoom, "cable"));
    const far = (built: Built) => parts(built, 14, "cable");
    expect(far(b).flatMap((p) => p.triangles)).toEqual(far(a).flatMap((p) => p.triangles));
    expect(Math.max(...heights(b, 14, "cable")) - Math.max(...heights(a, 14, "cable"))).toBeCloseTo(0.7);
    expect(() => bridged((bridge) => { bridge.parts[1].thick14 = -1; })).toThrow(/thick14/);
  });

  it("keeps a sparse subset of the close-up hangers on the same stations at 15 when requested", () => {
    const b = bridged((bridge) => { bridge.parts[2].at15 = { every: 4, thick: 0.6 }; });
    // A tile groups the rods in one mesh. Each has two triangular end rings.
    const stations = (zoom: number) => parts(b, zoom, "rods").flatMap(({ positions: p }) =>
      Array.from({ length: p.length / 18 }, (_, i) => (p[18 * i]! + p[18 * i + 3]! + p[18 * i + 6]!) / 3)
    ).sort((x, y) => x - y);
    expect(stations(14)).toEqual([]);
    expect(stations(15)).toHaveLength(5);
    stations(16).filter((_, i) => i % 4 === 0).forEach((s, i) => expect(stations(15)[i]).toBeCloseTo(s));
    expect(() => bridged((bridge) => { bridge.parts[2].at15 = { every: 0, thick: 0.5 }; })).toThrow(/at15/);
  });

  it("meets the deck: rods and stays end on it, and a pier reaches its underside", () => {
    const b = bridged();
    expect(Math.min(...heights(b, 16, "rods"))).toBeCloseTo(20, 1);
    expect(Math.min(...heights(b, 16, "fan"))).toBeCloseTo(20, 0);
    expect(Math.max(...heights(b, 16, "pier"))).toBeCloseTo(19, 6);
    expect(Math.min(...heights(b, 16, "pier"))).toBeCloseTo(0, 6);
    expect(Math.max(...heights(b, 16, "rib"))).toBeGreaterThan(28);
  });

  it("keeps flat-sided bands visible at each zoom and seats the edge girder on the deck", () => {
    const b = bridged((bridge) => {
      Object.assign(bridge.parts[1], { section: "square", thick14: 4, thick15: 2, thick: 1 });
      Object.assign(bridge.parts[2], { section: "square", at14: { every: 8, thick: 2 }, at15: { every: 4, thick: 1 } });
      bridge.parts.push({ id: "edge", kind: "girder", from: 0, to: 99, t: 4, size: [1, 2], above: 0.5 });
    });
    for (const [zoom, width, count] of [[14, 4, 3], [15, 2, 5], [16, 1, 17]] as const) {
      expect(Math.max(...heights(b, zoom, "cable"))).toBeCloseTo(55 + width / 2);
      expect(parts(b, zoom, "rods").flatMap((o) => o.triangles)).toHaveLength(count * 4 * 6);
      expect(Math.min(...heights(b, zoom, "edge"))).toBeCloseTo(18.5);
      expect(Math.max(...heights(b, zoom, "edge"))).toBeCloseTo(20.5);
      for (const part of ["cable", "rods", "edge"]) for (const o of parts(b, zoom, part)) {
        expect(o.normals.every(Number.isFinite)).toBe(true);
        for (let i = 0; i < o.triangles.length; i += 3) {
          const p = o.triangles.slice(i, i + 3).map((index) => o.positions.slice(3 * index, 3 * index + 3));
          const diff = (x: number[]) => x.map((s, j) => s - p[0]![j]!);
          const u = diff(p[1]!), v = diff(p[2]!);
          const cross = u.map((_, j) => u[(j + 1) % 3]! * v[(j + 2) % 3]! - u[(j + 2) % 3]! * v[(j + 1) % 3]!);
          expect(Math.hypot(...cross)).toBeGreaterThan(0);
        }
      }
    }
    expect(() => bridged((bridge) => { bridge.parts[2].at14 = { every: 1.5, thick: 1 }; })).toThrow(/at14/);
    expect(() => bridged((bridge) => { bridge.parts[1].thick15 = 0; })).toThrow(/thick15/);
    expect(() => bridged((bridge) => bridge.parts.push({ id: "short", kind: "girder", from: 5, to: 5, size: [1, 1] }))).toThrow(/girder/);
  });

  it("can centre sparse suspenders between the towers without moving them between zooms", () => {
    const b = bridged((bridge) => {
      Object.assign(bridge.parts[2], { section: "square", at14: { every: 8, offset: 4, thick: 1 }, at15: { every: 4, thick: 1 } });
    });
    const places = (zoom: number) => parts(b, zoom, "rods").flatMap((o) => o.positions);
    expect(places(14)).toHaveLength(2 * 4 * 4 * 3);
    const fine = places(15);
    for (const v of places(14)) expect(fine).toContain(v);
    for (const offset of [-1, 0.25, 4]) {
      expect(() => bridged((bridge) => { bridge.parts[2].at14 = { every: 4, offset, thick: 1 }; })).toThrow(/at14 offset/);
    }
  });

  it("retains open portals at 14, cuts a side arch across the pier and bevels only the close views", () => {
    const change = (bridge: any) => {
      const t = bridge.parts[0];
      t.openFrom = 14;
      t.blocks[0].openings[0].bevel = 0.7;
      bridge.parts.push({ id: "outer", kind: "tower", s: 100, t: -10, blocks: [
        { from: 5, to: 49, size: [2, 10], drawn: 15, sideOpenings: [{ t: 0, width: 6, from: 8, spring: 31, crown: 41, bevel: 0.5 }] },
        { from: 49, to: 52, size: [3, 11], top: [4, 12], s: 1, drawn: 16, chamfer: 1 },
      ] });
    };
    const b = bridged(change);
    expect(parts(b, 14, "outer")).toEqual([]);
    expect(heights(b, 14, "tower")).toContain(35);
    expect(heights(b, 16, "tower")).toContain(35.7);
    const shadow = parts(b, 16, "tower")[0]!.shadow!;
    expect(shadow).toEqual(parts(b, 14, "tower")[0]!.shadow);
    expect(shadow.positions.filter((_, i) => i % 3 === 2)).toContain(35);
    const vertices = Array.from({ length: shadow.positions.length / 3 }, (_, i) => shadow.positions.slice(i * 3, i * 3 + 3).join());
    expect(new Set(vertices).size).toBe(vertices.length);
    const [side] = parts(b, 16, "outer");
    expect(side!.shadow).toBeUndefined();
    const crown = side!.positions.filter((_, i) => i % 3 === 1 && side!.positions[i + 1] === 38);
    expect([Math.min(...crown), Math.max(...crown)]).toEqual([9.5, 10.5]);
    const roof = side!.positions.filter((_, i) => i % 3 === 0 && side!.positions[i + 2] === 49);
    expect([Math.min(...roof), Math.max(...roof)]).toEqual([-5, 7]);
    expect(() => bridged((bridge) => { change(bridge); bridge.parts.at(-1).blocks[1].chamfer = 2; })).toThrow(/chamfer/);
    expect(() => bridged((bridge) => { change(bridge); bridge.parts.at(-1).blocks[0].sideOpenings[0].bevel = 1; })).toThrow(/bevel/);
  });

  it("prunes faces enclosed in one solid while keeping a block that shows through a portal", () => {
    const run = (extra: boolean) => bridged((bridge) => {
      const blocks: any[] = [{ from: 44, to: 54, size: [9, 8], top: [7, 6], chamfer: 1 }];
      if (extra) blocks.push({ from: 45, to: 52, size: [2, 2], drawn: 16 });
      bridge.parts.push({ id: "cap", kind: "tower", s: 85, blocks });
    });
    const cap = (b: ReturnType<typeof run>) => parts(b, 16, "cap")[0]!;
    const before = cap(run(false)), after = cap(run(true));
    expect(after.positions.length).toBe(before.positions.length);
    expect(after.triangles.length).toBe(before.triangles.length);
    expect(Math.max(...after.triangles)).toBeLessThan(after.positions.length / 3);
    const portal = bridged((bridge) => {
      bridge.parts.push({ id: "niche", kind: "tower", s: 85, blocks: [
        { from: 44, to: 54, size: [9, 8], openings: [{ t: 0, width: 5, from: 44, spring: 49, crown: 52 }] },
        { from: 45, to: 48, size: [2, 2] },
      ] });
    });
    expect(heights(portal, 16, "niche")).toContain(48 - scene.ground.z);
  });

  it("is coarser by the zoom: rods at 16 alone, openings from 15, towers and cables at every one", () => {
    const b = bridged(), n = (zoom: number, part: string) => parts(b, zoom, part).reduce((k, o) => k + o.triangles.length / 3, 0);
    for (const part of ["rods", "fan"]) expect([n(15, part), n(14, part), n(13, part)]).toEqual([0, 0, 0]);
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
    for (const zoom of roadZooms) expect(packRoads(b, road, true).tiles.filter((t) => t.zoom === zoom).some((t) => decodeRoadTile(t.bytes).objects.some((o) => o.id === "road:bridge/tower"))).toBe(true);
    expect(replacesOf({ ...b, tiles: b.tiles.map((t) => ({ ...t, missing: "not whole" })) }, road)).toEqual({});
    expect(() => bridged((b) => (b.parts[0].replaces = ["tower"]))).toThrow(/a building is named way\/123/);
    expect(() => bridged((b) => { b.parts[0].replaces = ["way/7"]; b.parts[6].replaces = ["way/7"]; })).toThrow(/replaced by two parts/);
    expect(() => bridged((b) => (b.parts[2].replaces = ["way/7"]))).toThrow(/nothing at zoom 1[45]/);
    expect(() => bridged((b, d) => (d.roads[0].id = "bridge/tower", b.carries = ["bridge/tower"]))).toThrow(/two are named "bridge\/tower"/);
  });

  it("has at zoom 13 the bridges alone, simplified: the carried deck, its piers, towers and cables, with no paint", () => {
    const known = { status: "assumed", why: "a test" };
    let d: any;
    const b = bridged((bridge, all) => {
      all.roads[0].lines = [{ id: "mid", style: "far", u: [[0, 0], [200, 0]] }];
      all.styles.far = { colour: "white", width: 0.3, from: 14 };
      all.roads.push({ id: "street", level: 0, kind: "street", ...known, line: [{ to: [-100, 60] }, { to: [100, 60] }], profile: [{ v: 0, z: 3 }], sections: [{ v: 0, left: -4, right: 4 }] });
      all.areas = [{ id: "square", level: 0, ...known, ring: [[-90, 80], [-70, 80], [-70, 95], [-90, 95]], z: 3 }];
      all.structures = [{ id: "prop", kind: "pier", under: "deck", v: 50, size: [2, 2], ...known }, { id: "prop-close", kind: "pier", under: "deck", v: 60, size: [2, 2], from: 15, ...known }];
      bridge.parts[0].replaces = ["way/7"];
      d = all;
    });
    const far = b.tiles.filter((t) => t.zoom === 13), objects = far.flatMap((t) => t.objects), n = (zoom: number, part: string) => parts(b, zoom, part).reduce((k, o) => k + o.triangles.length / 3, 0);
    expect(far.length).toBeGreaterThan(0);
    expect(new Set(objects.map((o) => o.road))).toEqual(new Set(["deck", "prop", "bridge/tower", "bridge/cable", "bridge/rib", "bridge/pier"]));
    expect(new Set(objects.map((o) => o.kind))).toEqual(new Set(["deck", "underside", "side", "pier", "structure"]));
    for (const { o } of surfaces(b, 13)) expect([o.lines, o.marks, o.hatches]).toEqual([[], [], []]);
    expect(surfaces(b, 14).some(({ o }) => o.lines.length > 0)).toBe(true);
    // The tower is the one of zoom 14, and no rod, stay or truss is left.
    expect(n(13, "tower")).toBe(n(14, "tower"));
    expect(n(13, "cable")).toBeGreaterThan(0);
    expect(n(13, "cable")).toBeLessThanOrEqual(n(14, "cable"));
    expect(n(13, "rib")).toBeLessThan(n(14, "rib"));
    const deck = (zoom: number) => b.tiles.filter((t) => t.zoom === zoom).flatMap((t) => t.objects).filter((o) => o.road === "deck").reduce((k, o) => k + o.triangles.length / 3, 0);
    expect(deck(13)).toBeLessThanOrEqual(deck(14));
    // Its square need not be described whole, as a tile of the streets' zooms must be.
    for (const t of b.report.tiles) {
      if (t.zoom !== 13) { expect(t.missing).toMatch(/% of it is described/); continue; }
      expect(t.missing).toBeNull();
      expect(t.triangles + t.bridgeTriangles).toBeLessThanOrEqual(farBudget);
      expect(t.shadowTriangles).toBeLessThanOrEqual(farBudget);
    }
    // The archive's least zoom is 13, and the tower has the name there it has at every zoom.
    const road = readRoads(d).road, packed = packRoads(b, road);
    expect(packed.tiles.map((t) => t.zoom)).toEqual(far.map(() => 13));
    expect([...packed.archive!.subarray(100, 102)]).toEqual([13, 13]);
    expect(packed.tiles.some((t) => decodeRoadTile(t.bytes).objects.some((o) => o.id === "road:bridge/tower"))).toBe(true);
    expect(replacesOf(b, road)).toEqual({ "way/7": "road:bridge/tower" });
  });

  it("widens a cable at zoom 13 by its own width, or by that of zoom 14", () => {
    const top = (b: Built, zoom: number) => Math.max(...heights(b, zoom, "cable"));
    const as14 = bridged((b) => Object.assign(b.parts[1], { section: "square", thick14: 4 })), own = bridged((b) => Object.assign(b.parts[1], { section: "square", thick14: 4, thick13: 8 }));
    expect(top(as14, 13)).toBeCloseTo(top(as14, 14));
    expect(top(own, 13)).toBeCloseTo(top(own, 14) + 2);
    expect(() => bridged((b) => (b.parts[1].thick13 = 0))).toThrow(/thick13 needs a positive thickness/);
  });

  it("keeps a tile of zoom 13 over its limit out of the archive, and says by how much", () => {
    const known = { status: "assumed", why: "a test" };
    const b = bridged((_bridge, d) => { d.structures = Array.from({ length: 1700 }, (_, i) => ({ id: `prop-${i}`, kind: "pier", under: "deck", v: 102 + i * 0.055, size: [0.5, 0.02], ...known })); });
    const heavy = b.report.tiles.filter((t) => t.zoom === 13 && t.missing);
    expect(heavy).toHaveLength(1);
    expect(heavy[0]!.triangles + heavy[0]!.bridgeTriangles).toBeGreaterThan(farBudget);
    expect(heavy[0]!.missing).toMatch(/^\d+ triangles in all, over the 12000 a tile of zoom 13 may have/);
  });

  it("has a limit of its own, apart from the roads'", () => {
    const b = bridged((b, d) => { b.parts[5].panel = 0.6; b.parts.push(...Array.from({ length: 9 }, (_, i) => ({ ...b.parts[5], id: `truss-${i}` }))); d.whole = [[[-9000, -9000], [9000, -9000], [9000, 9000], [-9000, 9000]]]; });
    const heavy = b.report.tiles.filter((t) => t.bridgeTriangles > bridgeBudget);
    expect(heavy.length).toBeGreaterThan(0);
    for (const t of heavy) { expect(t.triangles).toBeLessThan(budget[16].most); expect(t.missing).toMatch(/triangles of bridges, over the 12000/); }
  });
});

describe("a project's pieces of the tiles of zooms 15 and 14", () => {
  // The scene a tile west: the edge it lies across is of two cells of one tile of zoom 15, and of one of zoom 14.
  const d = copy(), side = built.plane.tileSide(16);
  d.origin = new Plane(0, 45).place(-side, 0);
  const west: Cells = [32_766, 23_574, 32_766, 23_574], east: Cells = [32_767, 23_574, 32_767, 23_574], read = readRoads(d);
  const [ofWest, ofEast, whole] = [buildRoads(read, false, west), buildRoads(read, false, east), buildRoads(read)];
  const plane = whole.plane, seam = plane.column(16, 32_767);
  const far = (b: Built, zoom: number) => b.tiles.filter((t) => t.zoom === zoom);
  /** The points of the decks on the line between the two cells, with all a vertex has. */
  const onSeam = (b: Built, zoom: number, x: number) => {
    const out = new Set<string>();
    for (const t of far(b, zoom)) if (zoom < 16 || t.x === x) for (const o of t.objects) if (o.kind === "deck") for (let k = 0; k < o.positions.length / 3; k++)
      if (Math.abs(o.positions[k * 3]! - seam) < 1e-6) out.add(`${o.road} ${[o.positions[k * 3 + 1]!, o.positions[k * 3 + 2]!, o.uv[k * 2]!, o.uv[k * 2 + 1]!].map((n) => n.toFixed(6)).join(" ")}`);
    return out;
  };

  it("sends its piece of every tile its cells are in, with its share of the tile's limits", () => {
    expect(cellsIn(west, 15, 16_383, 11_787)).toEqual({ mine: 1, all: 4 });
    expect(cellsIn([32_764, 23_572, 32_769, 23_574], 14, 8191, 5893)).toEqual({ mine: 12, all: 16 });
    expect(cellsIn(west, 14, 8192, 5893).mine).toBe(0);
    expect(limitsOf(15, 0.25)).toEqual({ aim: 3500, most: 7000, bridges: 3000, shadow: 10_000 });
    expect(limitsOf(14, 1 / 16)).toEqual({ aim: 1750, most: 3500, bridges: 3000, shadow: 6500 });
    expect(limitsOf(14, 0.5)).toEqual({ aim: 14_000, most: 28_000, bridges: 6000, shadow: 34_000 });
    expect(limitsOf(14)).toEqual({ aim: 28_000, most: 56_000, bridges: 12_000, shadow: 68_000 });
    for (const b of [ofWest, ofEast]) {
      expect(b.report.tiles.filter((t) => t.zoom < 16).map((t) => [t.zoom, t.x, t.y, t.share, t.most, t.bridgeMost, t.shadowMost, t.missing])).toEqual([[15, 16_383, 11_787, 0.25, 7000, 3000, 10_000, null], [14, 8191, 5893, 1 / 16, 3500, 3000, 6500, null]]);
      // The finest tiles are as they are without cells: whole, each a cell.
      expect(b.tiles.filter((t) => t.zoom === 16)).toEqual(whole.tiles.filter((t) => t.zoom === 16));
    }
  });

  it("has nothing in a piece that is outside the project's cells", () => {
    for (const [b, cells] of [[ofWest, west], [ofEast, east]] as const) for (const zoom of [15, 14]) {
      const [x0, x1, y0, y1] = [plane.column(16, cells[0]), plane.column(16, cells[2] + 1), plane.row(16, cells[3] + 1), plane.row(16, cells[1])];
      const piece = far(b, zoom)[0]!, finest = b.tiles.find((t) => t.zoom === 16 && t.x === cells[0] && t.y === cells[1])!;
      expect(piece.objects.length).toBeGreaterThan(0);
      for (const o of piece.objects) for (const p of [o.positions, o.shadow?.positions ?? []]) for (let k = 0; k < p.length; k += 3) {
        // A pier is whole where its middle is, and a rounded side leans out by its rounding.
        const loose = o.kind === "pier" ? 5 : o.kind === "deck" ? 1e-6 : 0.2;
        expect(p[k]!, `${o.kind} of ${o.road} at ${zoom}`).toBeGreaterThan(x0 - loose);
        expect(p[k]!).toBeLessThan(x1 + loose);
        expect(p[k + 1]!).toBeGreaterThan(y0 - loose);
        expect(p[k + 1]!).toBeLessThan(y1 + loose);
      }
      // The same roads and piers as the cell's own tile has, and the same ground under them.
      expect(new Set(piece.objects.map((o) => `${o.kind} ${o.road}`))).toEqual(new Set(finest.objects.filter((o) => zoom >= 15 || o.kind !== "rail").map((o) => `${o.kind} ${o.road}`)));
      const paved = (t: typeof piece) => t.objects.reduce((n, o) => { if (o.kind !== "deck") return n; for (let i = 0; i < o.triangles.length; i += 3) { const [a, c, e] = [0, 1, 2].map((j) => corner(o, o.triangles[i + j]!)); n += Math.abs((c![0] - a![0]) * (e![1] - a![1]) - (c![1] - a![1]) * (e![0] - a![0])) / 2; } return n; }, 0);
      expect(Math.abs(paved(piece) / paved(finest) - 1)).toBeLessThan(0.02);
      // Written, it is in the steps of its own cells in the tile, as the site checks it.
      const k = 2 ** (16 - zoom), unit = gridTile / k, cx = cells[0] - piece.x * k, cy = cells[1] - piece.y * k;
      for (const o of decodeRoadTile(encodeRoadTile(roadTileOf(plane, d, piece))).objects) if (o.kind === 0) for (let i = 0; i < o.places.length; i += 3) {
        expect(o.places[i]!).toBeGreaterThanOrEqual(gridOrigin + cx * unit);
        expect(o.places[i]!).toBeLessThanOrEqual(gridOrigin + (cx + 1) * unit);
        expect(o.places[i + 1]!).toBeGreaterThanOrEqual(gridOrigin + (k - 1 - cy) * unit);
        expect(o.places[i + 1]!).toBeLessThanOrEqual(gridOrigin + (k - cy) * unit);
      }
    }
  });

  it("gives the edge between two projects' pieces the points the finest tiles have there, from either side", () => {
    const finest = onSeam(whole, 16, 32_766);
    expect(finest.size).toBeGreaterThanOrEqual(4);
    expect(onSeam(whole, 16, 32_767)).toEqual(finest);
    for (const zoom of [15, 14]) {
      expect(onSeam(ofWest, zoom, 0), `west at ${zoom}`).toEqual(finest);
      expect(onSeam(ofEast, zoom, 0), `east at ${zoom}`).toEqual(finest);
      // Without cells the tile is whole and is not cut there at all.
      expect(onSeam(whole, zoom, 0).size).toBeLessThan(finest.size);
    }
  });

  it("is whole when the project's cells in the tile are described, and has an empty piece where it has no road", () => {
    const one = structuredClone(d), [x0, y0] = [plane.column(16, 32_766), plane.row(16, 23_575)];
    one.whole = [[[x0, y0], [x0 + side, y0], [x0 + side, y0 + side], [x0, y0 + side]]];
    expect(buildRoads(readRoads(one)).report.tiles.find((t) => t.zoom === 14)!.missing).toMatch(/% of it is described/);
    expect(buildRoads(readRoads(one), false, west).report.tiles.filter((t) => t.missing).map((t) => `${t.zoom}/${t.x}/${t.y}`)).toEqual(["16/32766/23575", "16/32767/23574"]);
    expect(buildRoads(readRoads(one), false, east).report.tiles.find((t) => t.zoom === 14)!.missing).toBe("0.0% of the project's cells in it is described");
    const wide = buildRoads(read, false, [32_760, 23_574, 32_766, 23_574]), packed = packRoads(wide, d);
    expect(far(wide, 15).map((t) => [t.x, t.objects.length > 0])).toEqual([[16_380, false], [16_381, false], [16_382, false], [16_383, true]]);
    expect(far(wide, 14).map((t) => [t.x, t.objects.length > 0])).toEqual([[8190, false], [8191, true]]);
    expect(wide.report.tiles.find((t) => t.zoom === 14 && t.x === 8191)).toMatchObject({ share: 3 / 16, most: 10_500, bridgeMost: 3000 });
    const empty = packed.tiles.find((t) => t.zoom === 15 && t.x === 16_380)!;
    expect(empty.bytes.length).toBe(60);
    expect(decodeRoadTile(empty.bytes)).toMatchObject({ zoom: 15, x: 16_380, y: 11_787, objects: [] });
  });

  it("keeps a piece over its share of the limit out of the archive", () => {
    const heavy = structuredClone(d), star = (n: number, x: number) => Array.from({ length: n }, (_, i) => { const a = (i * 2 * Math.PI) / n, r = i % 2 ? 60 : 50; return [x + r * Math.cos(a), 100 + r * Math.sin(a)] as [number, number]; });
    Object.assign(heavy, { roads: [], joints: [], structures: [], areas: Array.from({ length: 4 }, (_, i) => ({ id: `star-${i}`, level: i, status: "assumed", why: "a test", ring: star(1000, 100), z: 3 + i })) });
    const b = buildRoads(readRoads(heavy), false, east), of = (zoom: number) => b.report.tiles.find((t) => t.zoom === zoom)!;
    expect(of(16).missing).toBeNull();
    expect(of(15).missing).toBeNull();
    expect(of(14).triangles).toBeGreaterThan(3500);
    expect(of(14).missing).toMatch(/triangles, over the 3500 a piece of 1 of the 16 cells of a tile of zoom 14 may have/);
    expect(buildRoads(readRoads(heavy)).report.tiles.find((t) => t.zoom === 14)!.missing).toBeNull();
  });
});
