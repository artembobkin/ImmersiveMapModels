import { describe, expect, it } from "vitest";
import { buildRoads, type SurfaceObject } from "../src/roads/Build.ts";
import { type XY } from "../src/roads/Curves.ts";
import { type HatchBand, type RoadDescription, markKinds, readRoads } from "../src/roads/Description.ts";
import { opened, packRoads } from "../src/roads/Pack.ts";
import { outlines, paintFaces, paintTile } from "../src/roads/Paint.ts";
import { reviewPaint } from "../src/roads/PaintReview.ts";
import { painted } from "../src/roads/Preview.ts";
import { decodeRoadTile, most } from "../src/roads/RoadTile.ts";
import scene from "./control-scene.road.json" with { type: "json" };

const fresh = () => structuredClone(scene) as unknown as RoadDescription;
function readback(input: RoadDescription) {
  const data = readRoads(input),
    built = buildRoads(data);
  return { road: data.road, tiles: packRoads(built, data.road).tiles.map((t) => opened(built.plane, decodeRoadTile(t.bytes))) };
}
const control = readback(fresh());
const band: HatchBand = { style: "gore", between: ["edge-l", "edge-r"], range: [0, 50], wholeStripes: true };
function ramp(change: Partial<HatchBand> = {}) {
  const data = fresh(),
    road = data.roads[1]!;
  // Keep the straight ramp and its measured coordinates, apart from the fork.
  data.roads = [road];
  data.areas = [];
  data.joints = [];
  data.structures = [];
  road.bands = [{ ...band, ...change }];
  return { data, road };
}

describe("island and shoulder hatching", () => {
  it("keeps the measured offset on both end cuts when extending a curved line", () => {
    const { data, road } = ramp();
    road.lines![0]!.u = [
      [0, -2],
      [12, -2.25],
      [39, -1.9],
      [50, -2.2],
    ];
    const { tiles } = readback(data);
    const lines = tiles.filter((t) => t.tile.zoom === 16).flatMap((t) => t.tile.objects.flatMap((o) => (o.kind === "deck" ? o.lines : [])));
    for (const [v, offset] of [
      [0, -2],
      [50, -2.2],
    ] as const) {
      const hit = lines.find((l) => l.v0 < v && l.v1 > v && l.u0 < -1);
      expect(hit).toBeDefined();
      const { v0, v1, u0, u1 } = hit!;
      expect(u0 + ((v - v0) / (v1 - v0)) * (u1 - u0)).toBeCloseTo(offset, 5);
    }
  });
  it.each([45, -45])("fits only complete stripes across a curved island, turn %i", (turn) => {
    const { data, road } = ramp();
    data.hatchStyles!.gore!.turn = turn;
    const left = road.lines![0]!;
    left.u = Array.from({ length: 21 }, (_, i) => [2.5 * i, -2 + Math.sin(i * 0.6) * 0.35] as const);
    const { tiles } = readback(data);
    const decks = tiles.flatMap((x) => x.tile.objects.filter((o): o is SurfaceObject => o.kind === "deck" && x.tile.zoom === 16));
    // A ring crossing a fragment boundary is stored on both pieces of deck.
    const rings = [...new Map(decks.flatMap((d) => d.hatches.map((h) => [JSON.stringify(h.ring), h.ring] as const))).values()];
    expect(rings.length).toBeGreaterThan(1);
    const t = (turn * Math.PI) / 180;
    const project = ([v, u]: XY) => v * Math.sin(t) - u * Math.cos(t);
    const spans = rings
      .map((r) => {
        expect(r.length).toBeLessThanOrEqual(most.hatchPoints);
        expect(r.length).toBeGreaterThanOrEqual(4);
        const vs = r.map(project);
        const lo = Math.min(...vs),
          hi = Math.max(...vs);
        for (const limit of [lo, hi]) expect(vs.filter((x) => Math.abs(x - limit) < 1e-4)).toHaveLength(2);
        for (const [v, u] of r) {
          const matches = decks.flatMap((deck) => deck.lines).filter((l) => l.v0 - 1e-4 <= v && v <= l.v1 + 1e-4);
          expect(matches.some((l) => Math.abs(l.u0 + ((l.u1 - l.u0) * (v - l.v0)) / (l.v1 - l.v0) - u) < 1e-4)).toBe(true);
        }
        return [lo, hi] as const;
      })
      .sort(([a], [b]) => a - b);
    for (let k = 1; k < spans.length; k++) expect(spans[k]![0]).toBeCloseTo(spans[k - 1]![1], 4);
    for (const c of [spans[0]![0], spans.at(-1)![1]]) expect(((c % 1.8) + 1.8) % 1.8).toBeGreaterThanOrEqual(0.5999);
    expect(tiles.filter((x) => x.tile.zoom < 16).every((x) => x.tile.objects.every((o) => o.kind !== "deck" || !o.hatches.length))).toBe(true);
  });
  it("lets a shoulder follow a kerb without adding a painted outline", () => {
    const { data } = ramp({ between: [null, "edge-l"], wholeStripes: false });
    const { tiles } = readback(data);
    const hatches = tiles.flatMap((x) => x.tile.objects.flatMap((o) => (o.kind === "deck" ? o.hatches : [])));
    expect(hatches).toHaveLength(1);
    expect(hatches[0]!.ring[0]![1]).toBeCloseTo(-3.8, 5);
  });
  it("refuses missing, dashed, double or crossing boundaries and invalid ranges", () => {
    expect(() => readRoads(ramp({ between: ["bad", "edge-r"] }).data)).toThrow(/name exactly one/);
    expect(() => readRoads(ramp({ between: ["mid", "edge-r"] }).data)).toThrow(/single solid/);
    const { data, road } = ramp();
    road.lines![0]!.style = "double-yellow";
    expect(() => readRoads(data)).toThrow(/single solid/);
    road.lines![0]!.style = "solid-white";
    road.lines![0]!.u = [
      [10, -1],
      [40, -1],
    ];
    expect(() => buildRoads(readRoads(data))).toThrow(/does not cover/);
    road.lines![0]!.u = [
      [0, -2],
      [23, 3],
      [50, -2],
    ];
    expect(() => buildRoads(readRoads(data))).toThrow(/boundaries cross/);
    expect(() => readRoads(ramp({ range: [25, 0] }).data)).toThrow(/start and end/);
    expect(() => buildRoads(readRoads(ramp({ range: [0, 51] }).data))).toThrow(/exceeds/);
    expect(() => buildRoads(readRoads(ramp({ range: [0, 4] }).data))).toThrow(/no whole stripe/);
  });
  it("rejects non-finite patterns and duplicate knots before building the tile", () => {
    const { data, road } = ramp();
    data.hatchStyles!.gore!.turn = NaN;
    road.lines![0]!.u = [
      [0, 0],
      [0, 1],
    ];
    road.marks = [{ kind: "crosswalk", u: 1, v: 2, size: [3, 4], step: 0 }];
    expect(() => readRoads(data)).toThrow(/finite angle/);
    expect(() => readRoads(data)).toThrow(/increasing v/);
    expect(() => readRoads(data)).toThrow(/step of a crossing/);
  });
});

type Records = Pick<SurfaceObject, "marks" | "hatches" | "lines">;
const empty: Records = { marks: [], hatches: [], lines: [] };
const styles = { styles: scene.styles as RoadDescription["styles"], hatchStyles: scene.hatchStyles as NonNullable<RoadDescription["hatchStyles"]> };
function compare(records: Records) {
  const patches = outlines(records, styles);
  // The polygons are convex, counter-clockwise, and sampled away from
  // their boundaries. Compare with the pointwise software renderer.
  let covered = 0;
  for (let i = 0; i < 89; i++)
    for (let j = 0; j < 91; j++) {
      const x = (i - 42.23) * 0.071,
        y = (j - 46.777) * 0.092;
      const patch = patches.find((p) =>
        p.ring.every(([a, b], k) => {
          const [u, v] = p.ring[(k + 1) % p.ring.length]!;
          return (u - a) * (y - b) >= (v - b) * (x - a);
        }),
      );
      const expected = painted(records, styles.styles, styles.hatchStyles, x, y);
      if ((patch?.colour ?? null) !== expected) throw new Error("Paint differs at " + [x, y]);
      if (patch) covered++;
    }
  expect(covered).toBeGreaterThan(30);
}

describe("vector proof for packed road markings", () => {
  it.each(markKinds)("matches the outline of rotated %s", (kind) => {
    compare({ ...empty, marks: [{ kind, u: 0.2, v: -0.5, size: [3, 5], turn: 31, step: 1.2 }] });
  });
  it("splits concave hatches, handles negative phases and keeps double lines apart", () => {
    compare({
      ...empty,
      hatches: [
        {
          style: "gore",
          ring: [
            [-3, -2],
            [3, -2],
            [3, 2],
            [2, 2],
            [2, -1],
            [-2, -1],
            [-2, 2],
            [-3, 2],
          ],
        },
      ],
    });
    const line = { u0: -0.5, u1: 1, v0: -5, v1: 5, phase: -1.9 };
    for (const style of ["double-yellow", "dash-white"]) compare({ ...empty, lines: [{ ...line, style }] });
  });
  it("clips across a shared triangle edge, keeps slope and adds no paint off the deck", () => {
    const deck: SurfaceObject = {
      ...empty,
      kind: "deck",
      road: "plane",
      material: "asphalt",
      fragment: 0,
      level: 0,
      normals: [],
      uv: [-1, 0, 1, 0, 1, 2, -1, 2],
      positions: [9, 0, 0, 11, 0, 0, 11, 2, 1, 9, 2, 1],
      triangles: [0, 1, 2, 3, 2, 0],
      marks: [{ kind: "stop-line", u: 0.5, v: 1, size: [2, 1] }],
    };
    const faces = paintFaces(deck, styles);
    expect(faces).toHaveLength(2);
    let area = 0;
    for (const { points } of faces)
      for (let i = 0; i < points.length; i += 3) {
        const x = points[i]!,
          y = points[i + 1]!,
          next = (i + 3) % points.length;
        expect(points[i + 2]).toBeCloseTo(y / 2);
        expect(x).toBeLessThanOrEqual(11);
        area += (x * points[next + 1]! - y * points[next]!) / 2;
      }
    expect(area).toBeCloseTo(1.5, 6);
  });
  it("reads z16 pieces, counts a separate decal mesh and never mutates the tile", () => {
    const copy = structuredClone(control.tiles);
    const { report, sheets } = reviewPaint(control.road, control.tiles);
    expect(report.issues).toEqual([]);
    expect(report.joins).toHaveLength(4);
    expect(sheets).toHaveLength(control.tiles.filter((t) => t.tile.zoom === 16).length);
    for (const t of control.tiles.filter((t) => t.tile.zoom === 16)) {
      const proof = paintTile(t);
      expect(proof.triangles).toEqual(t.tile.objects.reduce((sum, o) => sum + o.triangles.length / 3, 0));
      expect(proof.paintTriangles).toEqual(proof.decks.flatMap((o) => o.faces).reduce((sum, f) => sum + f.points.length / 3 - 2, 0));
    }
    expect(control.tiles).toEqual(copy);
  });
  it("reports a lost packed continuation as missing, and a changed phase in metres", () => {
    const tiles = structuredClone(control.tiles);
    const decks = tiles
      .filter((t) => t.tile.zoom === 16)
      .flatMap((t) => t.tile.objects.filter((o): o is SurfaceObject => o.kind === "deck" && o.road === "ramp-l"));
    for (const o of decks) for (const l of o.lines) if (Math.abs(l.u0) < 0.01) l.phase += 0.1;
    expect(reviewPaint(control.road, tiles).report.issues).toMatchObject([{ kind: "join", metres: 0.1 }]);
    for (const o of decks) o.lines = o.lines.filter((l) => Math.abs(l.u0) > 0.01);
    expect(reviewPaint(control.road, tiles).report.issues).toMatchObject([{ kind: "join", metres: null }]);
  });
  it("flags broken solids, out-of-step lane dashes and truncated final bars", () => {
    const { data, road } = ramp();
    road.lines!.push(
      {
        id: "a",
        style: "solid-white",
        u: [
          [2, 1],
          [15, 1],
        ],
      },
      {
        id: "b",
        style: "solid-white",
        u: [
          [15.5, 1],
          [48, 1],
        ],
      },
      {
        id: "second",
        style: "dash-white",
        phase: 0.105,
        u: [
          [0, 2.5],
          [50, 2.5],
        ],
      },
    );
    road.marks = [{ kind: "crosswalk", u: 0, v: 18, size: [5.1, 3], step: 1.2 }];
    const built = readback(data);
    const { issues } = reviewPaint(built.road, built.tiles).report;
    expect(issues.map((x) => [x.kind, x.metres])).toEqual(
      expect.arrayContaining([
        ["gap", 0.5],
        ["phase", 0.105],
        ["bar", 0.3],
      ]),
    );
  });
});
