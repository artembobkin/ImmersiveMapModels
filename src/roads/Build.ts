// A description built: the roads' surfaces, undersides, sides, rails and piers
// at each zoom, divided by the tiles of that zoom, and at zoom 13 the bridges
// alone, simplified. For a project of some cells a tile of zoom 15 or 14 is the
// project's piece of it: what is in its cells and nothing else. Heights here
// are over the map's plane. `Pack.ts` makes the engines' tiles of it.

import { constrainedDelaunay } from "../generator/geometry/Triangulate.ts";
import { type P2, type V3, cross3, normalize3, sub3, v3 } from "../generator/Vec.ts";
import { type BridgeMesh, bridgeMeshes } from "./Bridge.ts";
import { Along, type XY } from "./Curves.ts";
import { type Corner, type Piece, divide } from "./Cut.ts";
import { type Area, type DeckSurface, type Hatch, type HatchBand, type HatchStyle, type Mark, type PaintedLine, type Pier, type Read, type Road, type RoadDescription, RoadRefusal } from "./Description.ts";
import { Plane } from "./Plane.ts";
import { type Material, type ObjectKind, most } from "./RoadTile.ts";
import { type EndRow, type Shape, type Vertex, shapesOf } from "./Shape.ts";

/** The zooms whose tiles have every road of their squares, and the zoom whose tiles have the bridges alone, as they are seen from afar. */
export const streetZooms = [16, 15, 14] as const, bridgeZoom = 13;
export const roadZooms = [...streetZooms, bridgeZoom] as const;
export type StreetZoom = (typeof streetZooms)[number];
export type RoadZoom = (typeof roadZooms)[number];
/** How far an edge between two sections may be from the exact surface, in metres; a triangle's inside may be a little over twice as far. */
const tolerance: Record<RoadZoom, number> = { 16: 0.02, 15: 0.1, 14: 0.4, 13: 1.5 };
/** How far a flat area's outline may be from the described one. */
const outlineTolerance: Record<StreetZoom, number> = { 16: 0.03, 15: 0.2, 14: 1 };
/** The same for the mesh that casts the shadow, at every zoom of the streets: less than any deck is thick. At the bridges' zoom it is the deck's own. */
const shadowTolerance = 0.25;
const railHeight = 0.9;
/** How far the edge of a deck that is `rounded` goes out and down, in one slant lit as a round, and the zoom rails and it are drawn from. */
const rounding = 0.15, detailFrom = 15;
/** The triangles a tile of a zoom is to have, and the most it may: over that it is not written. */
export const budget: Record<StreetZoom, { aim: number; most: number }> = { 16: { aim: 4_000, most: 8_000 }, 15: { aim: 14_000, most: 28_000 }, 14: { aim: 28_000, most: 56_000 } };
/** The most triangles the bridges' own construction may have in a tile of any zoom, all its bridges together. The decks are roads. */
export const bridgeBudget = 12_000;
/** The most triangles a tile of the bridges' zoom may have in all, the decks, their bodies, the piers and the construction together, and its shadow as many. */
export const farBudget = 12_000;
/** The cells of zoom 16 a project has: west, north, east and south, inclusive. */
export type Cells = readonly [number, number, number, number];
/** How many of a project's cells are in a tile, and how many cells the tile has. */
export function cellsIn(cells: Cells, zoom: number, x: number, y: number): { mine: number; all: number } {
  const k = 2 ** (16 - zoom), [w, n, e, s] = cells;
  const across = Math.min(e, (x + 1) * k - 1) - Math.max(w, x * k) + 1, down = Math.min(s, (y + 1) * k - 1) - Math.max(n, y * k) + 1;
  return { mine: Math.max(across, 0) * Math.max(down, 0), all: k * k };
}
/**
 * What a tile may have of which a project has a `share`. A piece has its share of the tile's triangles. A bridge
 * stands in few cells, so of its construction a piece may have a quarter of the tile's at least. The shadow may have as many as both.
 */
export function limitsOf(zoom: StreetZoom, share = 1): { aim: number; most: number; bridges: number; shadow: number } {
  const most = Math.ceil(budget[zoom].most * share), bridges = Math.ceil(bridgeBudget * Math.max(share, 0.25));
  return { aim: budget[zoom].aim * share, most, bridges, shadow: most + bridges };
}

/** A straight stretch of a painted line, by the road's own u and v. */
export interface LineRecord { style: string; v0: number; v1: number; u0: number; u1: number; phase: number }

export interface Mesh { positions: number[]; normals: number[]; triangles: number[] }
interface Any extends Mesh { road: string; level: number; /** Which piece of the road it is of, at its zoom. */ fragment: number; material: Material; shadow?: { positions: number[]; triangles: number[] } }
export interface SurfaceObject extends Any { kind: "deck"; uv: number[]; lines: LineRecord[]; marks: Mark[]; hatches: Hatch[] }
export interface PlainObject extends Any { kind: Exclude<ObjectKind, "deck">; /** Of a large bridge's construction, which has a limit of its own. */ bridge?: true }
export interface Tile { zoom: RoadZoom; x: number; y: number; objects: (SurfaceObject | PlainObject)[]; /** Why the tile is not written, null when it is. */ missing: string | null }

export interface Report {
  tiles: {
    zoom: number; x: number; y: number; objects: number; /** Of its roads, their plain piers among them. */ triangles: number; /** Of its bridges' construction. */ bridgeTriangles: number; vertices: number; shadowTriangles: number;
    /** How much of the tile's square the project has: 1 of a whole tile, and less of a piece. */ share: number;
    /** The most it may have of each, by its share: at the bridges' zoom `most` is of all its triangles together. */ most: number; bridgeMost: number; shadowMost: number;
    /** Its triangles as a share of what it is to have: at the bridges' zoom all of them, of the most it may. */ ofAim: number; missing: string | null;
  }[];
  /** Where one road goes over another: the least clear height between them. */
  clearances: { over: string; under: string; metres: number }[];
  known: Read["known"];
  /** What a description is refused for, when it was built all the same for a trial. */
  problems: readonly string[];
}
export interface Built { plane: Plane; tiles: Tile[]; report: Report }

/** A changing number as straight stretches no farther than `most` from it: the v of their ends. */
function straightened(of: Along, from: number, to: number, most: number): number[] {
  // Past its first and last point a number goes straight on, so there is no break at them.
  const out = [from], inner = of.points.slice(1, -1).map((p) => p.v).filter((v) => v > from && v < to);
  const split = (a: number, b: number): void => {
    const worst = [0.25, 0.5, 0.75].some((t) => Math.abs(of.at(a + (b - a) * t) - (of.at(a) + (of.at(b) - of.at(a)) * t)) > most);
    if (worst && b - a > 0.5) { split(a, (a + b) / 2); split((a + b) / 2, b); } else out.push(b);
  };
  let a = from;
  for (const b of [...inner, to]) { split(a, b); a = b; }
  return out;
}

/** A stretch as it is painted, and the span from `v0` to `v1` it is counted by where a road is divided. */
interface Stroke { v0: number; v1: number; line: LineRecord }
/** A stretch of a road's line: the line's name, and the zoom it is drawn from, 0 for its style's. */
interface RoadStroke extends Stroke { name: string; from: number }

/** A stretch's u at a v, and past its ends on the same straight way. */
export const offsetAt = (l: LineRecord, v: number) => l.u0 + (l.u1 - l.u0) * (v - l.v0) / (l.v1 - l.v0);

/** The shader filters both ends of a span. At an interior knot two
 * half-covered caps leave a dark tick. Extend each linear equation just
 * over the knot, keeping the exact offsets, dash phase and free ends.
 * Use the original spans to select records, so the number of lines in a
 * tile and where a busy road is divided do not change. */
function strokes(records: LineRecord[]): Stroke[] {
  const slopes = records.map(({ v0, v1, u0, u1 }) => (u1 - u0) / (v1 - v0));
  const overlap = (i: number) => {
    const left = records[i - 1], right = records[i];
    if (!left || !right) return 0;
    // Even around a sharp bend the two extra strokes differ by at most 1 cm.
    return Math.min(0.09, (left.v1 - left.v0) / 4, (right.v1 - right.v0) / 4, 0.01 / Math.max(0.01, Math.abs(slopes[i - 1]! - slopes[i]!)));
  };
  return records.map((r, i) => {
    const { v0, v1 } = r, start = overlap(i), end = overlap(i + 1), slope = slopes[i]!;
    return { v0, v1, line: { ...r, v0: v0 - start, v1: v1 + end, u0: r.u0 - start * slope, u1: r.u1 + end * slope } };
  });
}

/** The painted lines of a road as records, those at its ends going on a little so that a slanting joint is painted to its edge. */
function recordsOf(road: Road, length: number, phases: ReadonlyMap<string, number>): RoadStroke[] {
  return (road.lines ?? []).flatMap((l) => {
    const u = new Along(l.u.map(([v, is]) => ({ v, is }))), first = l.u[0]![0], last = l.u.at(-1)![0];
    // Fit the measured interval first. Including the extra five metres in
    // the fit moves the actual endpoints on curves and creates a step at
    // the joint even when the two input offsets are identical.
    const ends = straightened(u, first, last, 0.01);
    const phase = phases.get(`${road.id}/${l.id}`)!;
    const records = ends.slice(1).map((v1, i) => {
      const v0 = ends[i]!, u0 = u.at(v0), u1 = u.at(v1), slope = (u1 - u0) / (v1 - v0);
      const start = i === 0 && first < 0.01 ? 5 : 0;
      const end = i + 2 === ends.length && last > length - 0.01 ? 5 : 0;
      return { style: l.style, v0: v0 - start, v1: v1 + end, u0: u0 - start * slope, u1: u1 + end * slope, phase };
    });
    return strokes(records).map((s) => ({ ...s, name: l.id, from: l.from ?? 0 }));
  });
}

/** The straight stretches of an area's line, which is told by its points alone. */
const areaStrokes = (l: PaintedLine): Stroke[] => strokes(l.u.slice(1).map(([v1, u1], i) => {
  const [v0, u0] = l.u[i]!;
  return { style: l.style, v0, u0, v1, u1, phase: l.phase ?? 0 };
}));

/** An area's paint has a u and a v of its own: x and y, or v along its `paintAxis` from the axis's first point and u to the right. */
export function paintFrame(a: Pick<Area, "paintAxis">) {
  const [[x0, y0], [x1, y1]] = a.paintAxis ?? [[0, 0], [0, 1]];
  const length = Math.hypot(x1 - x0, y1 - y0), dx = (x1 - x0) / length, dy = (y1 - y0) / length;
  return {
    uv: (x: number, y: number): XY => [(x - x0) * dy - (y - y0) * dx, (x - x0) * dx + (y - y0) * dy],
    place: (u: number, v: number): XY => [x0 + u * dy + v * dx, y0 - u * dx + v * dy],
  };
}

/** The two sides of a band as [v, u] at the same v's, the left one first, and the zoom the band is drawn from: none before its lines. */
function bandSides(s: Shape, records: readonly RoadStroke[], d: RoadDescription, band: HatchBand, owner: string): { lo: XY[]; hi: XY[]; zoom: number } {
  const { between, range: [start, end] } = band, stations = new Set([start, end]);
  let zoom = band.from ?? d.hatchStyles![band.style]!.from;
  const boundary = (name: string | null, left: boolean) => {
    if (name === null) {
      const edge = left ? s.left : s.right;
      straightened(edge, start, end, 0.02).forEach((v) => stations.add(v));
      return (v: number) => edge.at(v) + (left ? 0.2 : -0.2);
    }
    const runs = records.filter((r) => r.name === name);
    const first = runs[0];
    if (!first || first.v0 > start + 1e-5 || runs.at(-1)!.v1 < end - 1e-5) {
      throw new RoadRefusal([`${owner}: "${name}" does not cover v ${start} to ${end}`]);
    }
    zoom = Math.max(zoom, first.from || d.styles[first.line.style]!.from);
    for (const { v0 } of runs) if (v0 > start && v0 < end) stations.add(v0);
    return (v: number) => offsetAt((runs.find((r) => v <= r.v1) ?? runs.at(-1)!).line, v);
  };
  const a = boundary(between[0], true), b = boundary(between[1], false), lo: XY[] = [], hi: XY[] = [];
  for (const v of [...stations].sort((x, y) => x - y)) {
    const left = a(v), right = b(v);
    if (right <= left) throw new RoadRefusal([`${owner}: the boundaries cross at v ${v.toFixed(2)}`]);
    lo.push([v, left]);
    hi.push([v, right]);
  }
  return { lo, hi, zoom };
}

/** Where a band begins and ends, by a number that grows along both its sides: v, or the place across its stripes. */
interface BandCut { value: (p: XY) => number; begin: number; finish: number }

/** A square cut across an oblique pattern leaves short triangles of
 * paint. Trim both sides in the *pattern's* coordinate before cutting
 * into records. The caps then fall in the gaps between complete bars. */
function wholeStripes(h: HatchStyle, lo: readonly XY[], hi: readonly XY[], owner: string): BandCut {
  const period = h.stripe + h.gap, angle = h.turn * Math.PI / 180;
  const coord = ([v, u]: XY) => v * Math.sin(angle) - u * Math.cos(angle);
  const sign = Math.sign(coord(lo.at(-1)!) - coord(lo[0]!)), value = (p: XY) => sign * coord(p);
  for (const side of [lo, hi]) if (side.some((p, i) => i > 0 && value(p) <= value(side[i - 1]!)))
    throw new RoadRefusal([`${owner}: a whole stripe must cross each boundary once`]);
  const shift = sign > 0 ? 0 : -h.stripe;
  const begin = Math.max(value(lo[0]!), value(hi[0]!)), finish = Math.min(value(lo.at(-1)!), value(hi.at(-1)!));
  const first = Math.ceil((begin - shift) / period) * period + shift;
  const last = Math.floor((finish - shift - h.stripe) / period) * period + shift;
  if (first > last + 1e-6) throw new RoadRefusal([`${owner}: no whole stripe fits in this range`]);
  return { value, begin: Math.max(begin, first - h.gap / 2), finish: Math.min(finish, last + h.stripe + h.gap / 2) };
}

/** A band as rings of no more points than a hatch may have. The two
 * boundaries are monotone in the cutting coordinate. Stop when either
 * would need more than half a record. Reuse the same cut on both sides
 * even when a cap is longer than a short section. */
function bandRings(lo: readonly XY[], hi: readonly XY[], { value, begin, finish }: BandCut): XY[][] {
  const at = (side: readonly XY[], t: number): XY => {
    const i = side.findIndex((p) => value(p) >= t);
    if (i <= 0) return i === 0 ? side[0]! : side.at(-1)!;
    const a = side[i - 1]!, b = side[i]!, f = (t - value(a)) / (value(b) - value(a));
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  };
  const rings: XY[][] = [];
  for (let t = begin; t < finish - 1e-8;) {
    const next = (side: readonly XY[]) => {
      const i = side.findIndex((p) => value(p) > t + 1e-8);
      const p = i < 0 ? undefined : side[i + Math.floor(most.hatchPoints / 2) - 2];
      return p ? value(p) : finish;
    };
    const cut = Math.min(next(lo), next(hi), finish);
    const piece = (side: readonly XY[]) => [at(side, t), ...side.filter((p) => value(p) > t + 1e-8 && value(p) < cut - 1e-8), at(side, cut)];
    rings.push([...piece(lo), ...piece(hi).reverse()]);
    t = cut;
  }
  return rings;
}

/** Cut a hatched shoulder or gore out of its two lane boundaries. Work in
 * the same road coordinates as the line records, before any cuts by tile.
 * Two consecutive rings share their entire cut and the same stripe phase. */
function bandsOf(s: Shape, records: readonly RoadStroke[], d: RoadDescription): Hatch[] {
  return (s.road.bands ?? []).flatMap((band) => {
    const { style, between, range: [start, end] } = band;
    const owner = `${s.road.id}: hatch between ${between[0] ?? "left kerb"} and ${between[1] ?? "right kerb"}`;
    if (end > s.line.length + 0.01) throw new RoadRefusal([`${owner} exceeds the end of the road`]);
    const { lo, hi, zoom } = bandSides(s, records, d, band, owner);
    const cut = band.wholeStripes ? wholeStripes(d.hatchStyles![style]!, lo, hi, owner) : { value: (p: XY) => p[0], begin: start, finish: end };
    return bandRings(lo, hi, cut).map((ring) => ({ style, from: zoom, ring }));
  });
}

/** How far along the road a mark reaches either way, however it is turned. */
const reach = (m: Mark) => Math.hypot(...m.size) / 2;
const spanOf = (h: Hatch) => [Math.min(...h.ring.map((q) => q[0])), Math.max(...h.ring.map((q) => q[0]))] as const;

/** Where a road is divided along into objects, so that none has more paint than the format carries. The same at every zoom. */
function stretchesOf(s: Shape, records: readonly Stroke[], hatches: readonly Hatch[]): number[] {
  const low = Math.max(...s.start.points.map((q) => q.v), 0) + 0.1, high = Math.min(...s.end.points.map((q) => q.v), s.line.length) - 0.1;
  const paint: { name: string; most: number; spans: (readonly [number, number])[] }[] = [
    { name: "painted lines", most: most.lines, spans: records.map((r) => [r.v0, r.v1]) },
    { name: "marks", most: most.marks, spans: (s.road.marks ?? []).map((m) => [m.v - reach(m), m.v + reach(m)]) },
    { name: "hatches", most: most.hatches, spans: hatches.map(spanOf) },
  ];
  const steps = [...new Set(paint.flatMap((p) => p.spans.flat()).filter((v) => v > low && v < high))].sort((a, b) => a - b);
  const over = (a: number, b: number) => paint.find((p) => p.spans.filter(([v0, v1]) => v1 > a + 1e-9 && v0 < b - 1e-9).length > p.most);
  const out = [0];
  let from = -Infinity;
  steps.push(Infinity);
  steps.forEach((v, i) => {
    const heavy = over(from, v);
    if (!heavy) return;
    const cut = steps[i - 1];
    if (cut === undefined || cut <= from || over(cut, v)) throw new RoadRefusal([`${s.road.id}: more than ${heavy.most} ${heavy.name} side by side at v ${(cut ?? 0).toFixed(1)}`]);
    out.push((from = cut));
  });
  // Everything near a fork's row would fan out to its nose: a row of its own a metre off keeps that fan short.
  const far = s.line.length, forks = [...(s.start.points.length > 2 ? [low + 0.9] : []), ...(s.end.points.length > 2 ? [high - 0.9] : [])];
  return [...new Set([...out, ...forks, far])].sort((a, b) => a - b);
}

const distance = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

const isBridge = (o: SurfaceObject | PlainObject) => "bridge" in o && o.bridge === true;

/** Two areas can traverse the very same kerb in opposite directions. Pin
 * where the neighbours change, not every sample along the shared curve.
 * Otherwise each polygon chooses its own chord and the ground shows through.
 * Says whether a corner of a level area is such a place. */
function junctionsOf(areas: readonly Area[]): (a: Area, p: P2) => boolean {
  const junctions = new Set<string>(), beside = new Map<string, [XY, XY]>();
  const same = (a: XY, b: XY) => a[0] === b[0] && a[1] === b[1];
  const node = (a: Area, x: number, y: number) => [a.level, a.z, x, y].join(",");
  for (const a of areas) if (typeof a.z === "number") for (const ring of [a.ring, ...(a.holes ?? [])]) ring.forEach(([x, y], i) => {
    const key = node(a, x, y), before = ring[(i + ring.length - 1) % ring.length]!, after = ring[(i + 1) % ring.length]!;
    const pair = beside.get(key);
    if (!pair) beside.set(key, [before, after]);
    else if (!(same(pair[0], before) && same(pair[1], after)) && !(same(pair[0], after) && same(pair[1], before))) junctions.add(key);
  });
  return (a, p) => junctions.has(node(a, p.x, p.y));
}

/** What of a description is drawn. A buried road still says where an open
 * approach is cut at a portal, including a fork with one buried branch, so
 * the shapes are made of all of it; its surfaces are dropped here, before
 * tessellation, paint, support placement, shadows and clearance tests. */
function aboveGround(d: RoadDescription, shapes: Map<string, Shape>): RoadDescription {
  const buried = new Set(d.roads.filter((r) => r.surface === "tunnel" || r.kind === "tunnel").map((r) => r.id));
  for (const id of buried) shapes.delete(id);
  return {
    ...d,
    roads: d.roads.filter((r) => !buried.has(r.id)),
    areas: d.areas?.filter((a) => a.surface !== "tunnel"),
    structures: d.structures?.filter((p) => !buried.has(p.under)),
    bridges: d.bridges?.flatMap((b) => {
      const carries = b.carries.filter((id) => !buried.has(id));
      return b.carries.length && !carries.length ? [] : [{ ...b, carries }];
    }),
  };
}

/**
 * `trial` builds what would be refused for lying over another, to look at it and weigh it: no tile of it is whole.
 * With a project's `cells` a tile of zoom 15 or 14 is its piece of that tile, cut along the cells' outer edge, and
 * there is one for every tile of those zooms the cells are in. The map puts the pieces of all projects together.
 */
export function buildRoads({ road: description, known }: Read, trial = false, cells?: Cells): Built {
  const { shapes, phases } = shapesOf(description), d = aboveGround(description, shapes);
  const plane = new Plane(d.origin[0], d.origin[1]), ground = d.ground.z;
  const tiles = new Map<string, Tile>();
  const tileOf = (zoom: RoadZoom, x: number, y: number): Tile => {
    const key = `${zoom}/${x}/${y}`;
    let t = tiles.get(key);
    if (!t) tiles.set(key, (t = { zoom, x, y, objects: [], missing: null }));
    return t;
  };
  const tileAt = (zoom: RoadZoom, p: P2): Tile => tileOf(zoom, ...(plane.grid(zoom, p.x, p.y).map(Math.floor) as [number, number]));
  /** The outer edge of the project's cells: lines of the finest zoom's grid. */
  const frame = cells && { x: [plane.column(16, cells[0]), plane.column(16, cells[2] + 1)] as const, y: [plane.row(16, cells[3] + 1), plane.row(16, cells[1])] as const };
  /** Whether a tile of the zoom is the project's piece of it. At the finest zoom a tile is a cell, and at the bridges' the map keeps its own roads. */
  const pieced = (zoom: number) => !!frame && zoom < 16 && zoom !== bridgeZoom;
  /** Whether a place is in what the project sends at a zoom: for a piece, inside its cells. */
  const kept = (zoom: number, p: P2) => !pieced(zoom) || (p.x > frame!.x[0] && p.x < frame!.x[1] && p.y > frame!.y[0] && p.y < frame!.y[1]);
  /** The lines of a zoom's grid between two values, with the finest zoom's marked: a coarse tile's edge has a vertex wherever a finer one beside it has a corner. */
  const gridLines = (zoom: number, axis: "x" | "y", from: number, to: number): number[] => {
    const side = plane.tileSide(zoom), zero = axis === "x" ? plane.column(zoom, 0) : plane.row(zoom, 0), sign = axis === "x" ? 1 : -1;
    const [a, b] = [(from - zero) / side * sign, (to - zero) / side * sign].sort((p, q) => p - q) as [number, number], out: number[] = [];
    for (let k = Math.ceil(a); k <= Math.floor(b); k++) out.push(axis === "x" ? plane.column(zoom, k) : plane.row(zoom, k));
    return out;
  };
  /**
   * The lines a zoom's surfaces are cut by: its grid's, and for a piece the outer edge of the project's cells as well.
   * That edge is of lines of the finest grid, so a piece is cut there as the finest tiles are, and has the same points.
   */
  const cutLines = (zoom: number, axis: "x" | "y", from: number, to: number): number[] => {
    const lines = gridLines(zoom, axis, from, to);
    if (!pieced(zoom)) return lines;
    const [low, high] = from < to ? [from, to] : [to, from];
    return [...lines, ...frame![axis].filter((at) => at >= low && at <= high && !lines.some((l) => Math.abs(l - at) < 1e-6))];
  };

  /** A piece divided by the tiles of a zoom. `over` is the exact surface over a point, null where the piece is flat. */
  const intoTiles = (zoom: RoadZoom, piece: Piece, over: ((x: number, y: number, near: Vertex) => Vertex) | null): Piece[] => {
    let pieces = [piece];
    for (const axis of ["x", "y"] as const) {
      const other = axis === "x" ? "y" : "x", all = piece.map((c) => c.q.p[axis]);
      for (const at of cutLines(zoom, axis, Math.min(...all), Math.max(...all))) {
        const along = (a: Vertex, b: Vertex): Vertex[] => {
          const put = (w: number, near: Vertex): Vertex => {
            const [x, y] = axis === "x" ? [at, w] : [w, at];
            if (over) return over(x, y, near);
            const t = (w - a.p[other]) / (b.p[other] - a.p[other]), mix = (p: number, q: number) => p + (q - p) * t;
            return { p: v3(x, y, mix(a.p.z, b.p.z)), n: a.n, u: mix(a.u, b.u), v: mix(a.v, b.v) };
          };
          const out: Vertex[] = [];
          const fill = (p: Vertex, q: Vertex): void => {
            if (!over || q.p[other] - p.p[other] < 0.2) return;
            const m = put((p.p[other] + q.p[other]) / 2, { ...p, v: (p.v + q.v) / 2 });
            if (Math.abs(m.u - (p.u + q.u) / 2) < 0.02 && Math.abs(m.v - (p.v + q.v) / 2) < 0.05 && Math.abs(m.p.z - (p.p.z + q.p.z) / 2) < 0.01) return;
            fill(p, m); out.push(m); fill(m, q);
          };
          let last = a;
          for (const w of gridLines(16, other, a.p[other], b.p[other]).sort((p, q) => p - q)) {
            if (w - a.p[other] < 1e-6 || b.p[other] - w < 1e-6) continue;
            const corner = put(w, last);
            fill(last, corner); out.push(corner); last = corner;
          }
          fill(last, b);
          return out;
        };
        pieces = pieces.flatMap((p) => divide(p, axis, at, along).flat());
      }
    }
    // Of a piece of a tile, what lies past the project's cells is left out, as the finest tiles there are not sent.
    return pieced(zoom) ? pieces.filter((p) => kept(zoom, middleOf(p.map((c) => c.q.p)))) : pieces;
  };

  const middleOf = (points: readonly V3[]) => ({ x: points.reduce((s, p) => s + p.x, 0) / points.length, y: points.reduce((s, p) => s + p.y, 0) / points.length });
  /** The triangles of a piece, by the numbers of its corners. */
  const trianglesOf = (piece: Piece, name: string): number[] => {
    const index = new Map(piece.map((c, i) => [`${c.q.p.x},${c.q.p.y}`, i])), points = piece.map((c) => ({ x: c.q.p.x, y: c.q.p.y }));
    const out = constrainedDelaunay(points).flatMap((t) => {
      const [a, b, c] = t.map((p) => index.get(`${p.x},${p.y}`)!) as [number, number, number], pa = points[a]!, pb = points[b]!, pc = points[c]!;
      return (pb.x - pa.x) * (pc.y - pa.y) - (pb.y - pa.y) * (pc.x - pa.x) >= 0 ? [a, b, c] : [a, c, b];
    });
    if (out.length !== (piece.length - 2) * 3) throw new Error(`${name}: a piece of ${piece.length} corners at ${points[0]!.x.toFixed(1)}, ${points[0]!.y.toFixed(1)} came to ${out.length / 3} triangles`);
    return out;
  };
  const lifted = (p: V3, down = 0) => [p.x, p.y, p.z - ground - down];

  const plain = (kind: PlainObject["kind"], material: Material, road: string, level: number, fragment: number) => {
    const m: PlainObject = { kind, material, road, level, fragment, positions: [], normals: [], triangles: [] };
    /** A flat face of three or four corners, counter-clockwise from outside; where a side comes down to the ground two of them are one. */
    const face = (...given: V3[]) => {
      const corners = given.filter((p, i) => distance(p, given.at(i - 1)!) > 1e-4);
      if (corners.length < 3) return;
      const n = normalize3(cross3(sub3(corners[1]!, corners[0]!), sub3(corners.at(-1)!, corners[0]!))), first = m.positions.length / 3;
      for (const p of corners) { m.positions.push(...lifted(p)); m.normals.push(n.x, n.y, n.z); }
      for (let i = 2; i < corners.length; i++) m.triangles.push(first, first + i - 1, first + i);
    };
    const known = new Map<string, number>();
    /** A corner of a rounded body, one for all the faces that have it with the same normal. */
    const corner = (p: V3, n: V3): number => {
      const key = [p.x, p.y, p.z, n.x, n.y, n.z].map((x) => x.toFixed(4)).join();
      let i = known.get(key);
      if (i === undefined) { known.set(key, (i = m.positions.length / 3)); m.positions.push(...lifted(p)); m.normals.push(n.x, n.y, n.z); }
      return i;
    };
    /** Triangles of a ring of corners, those of no size left out. */
    const fan = (...ring: [V3, V3][]) => {
      for (let i = 2; i < ring.length; i++) { const t = [ring[0]!, ring[i - 1]!, ring[i]!]; if (!t.some(([p], k) => distance(p, t[(k + 1) % 3]![0]) < 1e-3)) m.triangles.push(...t.map(([p, n]) => corner(p, n))); }
    };
    return { m, face, fan };
  };
  /** Under a deck, but never under the ground: nothing is built below the map's plane. */
  const under = (p: V3, by: number) => v3(p.x, p.y, Math.max(Math.min(p.z, ground), p.z - by));
  const grounded = (...points: V3[]) => points.every((p) => p.z - ground < 0.005);

  /** The surface of a road as one polygon for each of its stretches, with what a tile of any zoom needs to have vertices at. */
  const roadPieces = (s: Shape, bounds: readonly number[], zoom: RoadZoom | null, most: number): { piece: Piece; from: number; to: number }[] => {
    const crossings = (side: "left" | "right"): Vertex[] => {
      if (zoom === null) return [];
      const out: Vertex[] = [], steps = Math.ceil(s.line.length / 0.5), pos = (v: number) => s.edge(side, v);
      for (let i = 0; i < steps; i++) {
        const v0 = (i / steps) * s.line.length, v1 = ((i + 1) / steps) * s.line.length, a = pos(v0), b = pos(v1);
        for (const axis of ["x", "y"] as const) for (const at of cutLines(zoom, axis, a[axis], b[axis])) {
          let lo = v0, hi = v1;
          for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2; (pos(m)[axis] - at) * (a[axis] - at) > 0 ? (lo = m) : (hi = m); }
          const q = s.vertex(s[side].at(hi), hi);
          // A step may end on the line, and the next begin there; and an edge may go through a corner of the grid. Either is one point.
          const same = out.find((o) => Math.abs(o.v - hi) < 1e-6);
          if (same) same.p = { ...same.p, [axis]: at };
          else out.push({ ...q, p: { ...q.p, [axis]: at } });
        }
      }
      return out;
    };
    const fixed = { left: crossings("left"), right: crossings("right") };
    const strays = (a: number, b: number) => {
      const n = Math.min(64, Math.max(4, Math.ceil((b - a) / 1.5)));
      return (["left", "right"] as const).some((side) => {
        const p = s.edge(side, a), q = s.edge(side, b);
        for (let i = 1; i < n; i++) { const t = i / n; if (distance(s.edge(side, a + (b - a) * t), v3(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t, p.z + (q.z - p.z) * t)) > most) return true; }
        return false;
      });
    };
    const row = (v: number): EndRow => ({ points: [s.vertex(s.left.at(v), v), s.vertex(s.right.at(v), v)], open: [false], joined: true });
    const rows = bounds.map((v, i) => (i === 0 ? s.start : i === bounds.length - 1 ? s.end : row(v)));
    return bounds.slice(1).map((to, i) => {
      const from = bounds[i]!, a = rows[i]!, b = rows[i + 1]!, stations: number[] = [];
      // Each section as far from the last as the zoom allows.
      for (let at = from; strays(at, to); ) {
        let near = at, far = to;
        while (far - near > 0.1) { const v = (near + far) / 2; strays(at, v) ? (far = v) : (near = v); }
        at = Math.max(near, at + 0.2);
        if (at >= to - 0.1) break;
        stations.push(at);
      }
      const chain = (side: "left" | "right"): Vertex[] => {
        const first = side === "left" ? a.points[0]! : a.points.at(-1)!, end = side === "left" ? b.points[0]! : b.points.at(-1)!;
        const mine = fixed[side].filter((q) => q.v > first.v + 1e-6 && q.v < end.v - 1e-6);
        return [...mine, ...stations.filter((v) => v > first.v + 0.02 && v < end.v - 0.02 && !mine.some((q) => Math.abs(q.v - v) < 0.02)).map((v) => s.vertex(s[side].at(v), v))].sort((p, q) => p.v - q.v);
      };
      const piece: Piece = [];
      a.points.forEach((q, k) => piece.push({ q, edge: k === a.points.length - 1 ? "right" : a.open[k] ? "open" : "row" }));
      for (const q of chain("right")) piece.push({ q, edge: "right" });
      [...b.points].reverse().forEach((q, k) => piece.push({ q, edge: k === b.points.length - 1 ? "left" : b.open[b.points.length - 2 - k] ? "open" : "row" }));
      for (const q of chain("left").reverse()) piece.push({ q, edge: "left" });
      return { piece, from, to };
    });
  };

  const surface = (piece: Piece, name: string, level: number, laid: DeckSurface | undefined, fragment: number, painted: Pick<SurfaceObject, "lines" | "marks" | "hatches">): SurfaceObject => ({
    kind: "deck", material: laid ?? "asphalt", road: name, level, fragment, triangles: trianglesOf(piece, name),
    positions: piece.flatMap((c) => lifted(c.q.p)), normals: piece.flatMap((c) => [c.q.n.x, c.q.n.y, c.q.n.z]), uv: piece.flatMap((c) => [c.q.u, c.q.v]), ...painted,
  });

  /** What makes a slab of a piece of deck: its underside, its sides with the upper edge rounded, and a rail where one is asked for. */
  const bodyOf = (s: Shape, piece: Piece, top: SurfaceObject, zoom: RoadZoom): PlainObject[] => {
    const { thickness, rails = [], rail, rounded = false } = s.road.body!, slanted = rounded && zoom >= detailFrom, of = [s.road.id, s.road.level, top.fragment] as const, down = v3(0, 0, -1), up = v3(0, 0, 1);
    const below = plain("underside", "body", ...of), body = plain("side", "body", ...of), walls = plain("rail", "rail", ...of);
    const lowest = piece.map((c) => under(c.q.p, thickness));
    for (let i = 0; i < top.triangles.length; i += 3) {
      const ring = [top.triangles[i]!, top.triangles[i + 2]!, top.triangles[i + 1]!].map((k) => lowest[k]!);
      if (!grounded(...ring)) below.fan(...ring.map((p): [V3, V3] => [p, down]));
    }
    piece.forEach((c, i) => {
      if (c.edge === "row" || c.edge === "cut") return;
      const j = (i + 1) % piece.length, next = piece[j]!, a = c.q.p, b = next.q.p;
      if (c.edge === "open") { if (!grounded(a, b)) body.face(lowest[i]!, lowest[j]!, b, a); return; }
      /** Outwards along the road's own cross-section, so that the next piece's side begins where this one ends. */
      const out = (q: Vertex) => { const { h } = s.line.at(q.v), k = c.edge === "left" ? -1 : 1; return v3(h.y * k, -h.x * k, 0); };
      const [na, nb] = [out(c.q), out(next.q)];
      if (!grounded(a, b)) {
        const round = (p: V3, n: V3) => { const by = !slanted ? 0 : Math.max(0, Math.min(rounding, thickness / 3, p.z - ground)); return v3(p.x + n.x * by, p.y + n.y * by, p.z - by); };
        const [ra, rb] = [round(a, na), round(b, nb)];
        body.fan([lowest[i]!, na], [lowest[j]!, nb], [rb, nb], [ra, na]);
        if (slanted) body.fan([ra, na], [rb, nb], [b, up], [a, up]);
        // Where the road ends in the air the rounded edge is closed.
        for (const [q, r, low, last] of [[c.q, ra, lowest[i]!, false], [next.q, rb, lowest[j]!, true]] as const) if ([s.start, s.end].some((e) => !e.joined && e.points.includes(q))) last ? body.face(low, q.p, r) : body.face(low, r, q.p);
      }
      if (!rails.includes(c.edge) || zoom < detailFrom) return;
      const [at, bt] = [a, b].map((p) => v3(p.x, p.y, p.z + (rail?.height ?? railHeight))) as [V3, V3];
      const inwards = (n: V3) => v3(-n.x, -n.y, 0);
      walls.fan([a, na], [b, nb], [bt, nb], [at, na]);
      walls.fan([b, inwards(nb)], [a, inwards(na)], [at, inwards(na)], [bt, inwards(nb)]);
    });
    return [below.m, body.m, walls.m].filter((m) => m.triangles.length);
  };

  const heights = new Map<string, Map<string, number>>();
  const cell = 0.5;
  /** The heights of a road's surface over a grid of points, for what lies over what. */
  const survey = (o: SurfaceObject) => {
    const p = o.positions;
    for (let i = 0; i < o.triangles.length; i += 3) {
      const [a, b, c] = o.triangles.slice(i, i + 3).map((k) => v3(p[k * 3]!, p[k * 3 + 1]!, p[k * 3 + 2]!)) as [V3, V3, V3];
      const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      if (area < 1e-9) continue;
      for (let gx = Math.ceil(Math.min(a.x, b.x, c.x) / cell); gx * cell <= Math.max(a.x, b.x, c.x); gx++) for (let gy = Math.ceil(Math.min(a.y, b.y, c.y) / cell); gy * cell <= Math.max(a.y, b.y, c.y); gy++) {
        const x = gx * cell, y = gy * cell, s = ((b.x - x) * (c.y - y) - (b.y - y) * (c.x - x)) / area, t = ((c.x - x) * (a.y - y) - (c.y - y) * (a.x - x)) / area;
        if (s <= 1e-6 || t <= 1e-6 || s + t >= 1 - 1e-6) continue;
        const key = `${gx},${gy}`, at = heights.get(key) ?? new Map<string, number>();
        heights.set(key, at.set(o.road, s * a.z + t * b.z + (1 - s - t) * c.z));
      }
    }
  };

  const pinned = junctionsOf(d.areas ?? []);
  /** A closed outline with fewer points. Tile seams and junctions stay fixed. */
  const fewer = (area: Area, ring: readonly P2[], most: number): P2[] => {
    const edges = [14, 15, 16].flatMap((z) => (["x", "y"] as const).map((axis) => ({ axis, side: plane.tileSide(z), zero: axis === "x" ? plane.column(z, 0) : plane.row(z, 0) })));
    // Only the finest zoom's grid matters: the others' lines are among its own.
    const grid = edges.slice(4), cut: { p: P2; fixed: boolean }[] = [];
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length]!, on = grid.flatMap(({ axis, side, zero }) => {
        const [a, b] = [(p[axis] - zero) / side, (q[axis] - zero) / side], out: { t: number; p: P2 }[] = [];
        for (let k = Math.floor(Math.min(a, b)) + 1; k < Math.max(a, b); k++) { const t = (k - a) / (b - a); out.push({ t, p: { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, [axis]: zero + k * side } }); }
        return out;
      });
      cut.push({ p, fixed: pinned(area, p) }, ...on.sort((m, n) => m.t - n.t).map((o) => ({ p: o.p, fixed: true })));
    });
    let first = cut.findIndex((c) => c.fixed);
    const earlier = (p: P2, q: P2) => p.x < q.x || (p.x === q.x && p.y < q.y);
    // A ring around an island may have no junction. Pick the same origin
    // for it and for the hole in its neighbour, even if their order differs.
    if (first < 0) first = cut.reduce((k, c, i) => earlier(c.p, cut[k]!.p) ? i : k, 0);
    const round = [...cut.slice(first), ...cut.slice(0, first + 1)], keep = new Set([0, round.length - 1]);
    const split = (a: number, b: number): void => {
      if (b - a < 2) return;
      const u = round[a]!.p, v = round[b]!.p;
      const [p, q] = earlier(v, u) ? [v, u] : [u, v], l = Math.hypot(q.x - p.x, q.y - p.y);
      let far = -1, at = a;
      for (let i = a + 1; i < b; i++) {
        const c = round[i]!.p, off = l > 1e-9 ? Math.abs((q.x - p.x) * (c.y - p.y) - (q.y - p.y) * (c.x - p.x)) / l : Math.hypot(c.x - p.x, c.y - p.y);
        if (off > far || (off === far && earlier(c, round[at]!.p))) { far = off; at = i; }
      }
      if (far > most) { keep.add(at); split(a, at); split(at, b); }
    };
    let start = 0;
    for (let i = 1; i < round.length; i++) if (round[i]!.fixed || i === round.length - 1) {
      keep.add(i);
      split(start, i);
      start = i;
    }
    const out = [...keep].sort((x, y) => x - y).slice(0, -1).map((i) => round[i]!.p);
    return out.filter((p, i) => { const q = out[(i + 1) % out.length]!; return Math.hypot(p.x - q.x, p.y - q.y) > 1e-4; });
  };
  const around = (ring: readonly P2[]) => Math.abs(ring.reduce((n, p, i) => { const q = ring[(i + 1) % ring.length]!; return n + p.x * q.y - q.x * p.y; }, 0)) / 2;
  /** The flat triangles of an area at a zoom: of its described outline, or, when it is level, of one with fewer points. */
  const areaPieces = (a: Area, zoom: StreetZoom): Piece[] => {
    const level = typeof a.z === "number", at = new Map(level ? [] : a.ring.map(([x, y], i) => [`${x},${y}`, (a.z as number[])[i]!])), points = (ring: readonly XY[]) => ring.map(([x, y]) => ({ x, y }));
    for (const most of level ? [outlineTolerance[zoom], outlineTolerance[zoom] / 4, 0] : [null]) {
      const thin = (ring: readonly XY[]) => (most === null ? points(ring) : fewer(a, points(ring), most)), ring = thin(a.ring), holes = (a.holes ?? []).map(thin).filter((h) => h.length > 2 && around(h) > 0.05);
      if (ring.length < 3) return [];
      const flat = constrainedDelaunay(ring, holes), size = around(ring) - holes.reduce((n, h) => n + around(h), 0);
      // An outline of fewer points may cross itself: its triangles then do not come to its area.
      if (!flat.length || Math.abs(flat.reduce((n, t) => n + around(t), 0) - size) > 1e-3 + size * 1e-6) continue;
      return flat.filter((t) => around(t) > 1e-7).map((t) => {
        let corners = t.map((p) => v3(p.x, p.y, level ? (a.z as number) : at.get(`${p.x},${p.y}`)!)), n = normalize3(cross3(sub3(corners[1]!, corners[0]!), sub3(corners[2]!, corners[0]!)));
        if (n.z < 0) { corners = corners.reverse(); n = v3(-n.x, -n.y, -n.z); }
        return corners.map((p): Corner => ({ q: { p, n, u: p.x, v: p.y }, edge: "row" }));
      });
    }
    throw new RoadRefusal([`${a.id}: its ring crosses itself or repeats a point`]);
  };

  const twiceArea = (piece: Piece) => piece.reduce((n, { q }, i) => { const b = piece[(i + 1) % piece.length]!.q; return n + q.p.x * b.p.y - b.p.x * q.p.y; }, 0);
  /** A pier under a deck, whole in the tile of its middle. At the finest zoom its head flares out to its `cap`. */
  const pierOf = (pier: Pier, zoom: RoadZoom, error: number) => {
    const s = shapes.get(pier.under);
    if (!s?.road.body) throw new RoadRefusal([`${pier.id}: under "${pier.under}", which is no road with a body`]);
    const u = pier.u ?? 0, c = s.vertex(u, pier.v), foot = pier.foot ?? ground, slab = s.road.body.thickness;
    const cap = zoom === 16 ? pier.cap : undefined, [width, length] = pier.size;
    // Use the local grade and crossfall at each corner. Bury the head just inside the slab
    // to accommodate the chord error and the centimetre grid without showing a gap.
    const ring = (w: number, down?: number) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => {
      const v = pier.v + j! * length / 2, across = u + i! * w / 2;
      if (v < 0 || v > s.line.length || across < s.left.at(v) || across > s.right.at(v)) throw new RoadRefusal([`${pier.id}: outside the deck of ${pier.under}`]);
      const p = s.at(across, v), top = p.z - slab;
      if (top - foot < (cap?.height ?? 0) + 0.1 || foot < ground) throw new RoadRefusal([`${pier.id}: the deck over it is ${(top - foot).toFixed(2)} m from its foot`]);
      return v3(p.x, p.y, down === undefined ? foot : top + Math.min(slab / 2, 2 * error + 0.01) - down);
    });
    const { m, face } = plain("pier", "pier", pier.id, s.road.level, 0);
    const base = ring(width), top = ring(width, 0);
    const rows = cap ? [base, ring(width, cap.height), ring(cap.width, 0)] : [base, top];
    // Lighting needs a separate normal on each face. The shadow has
    // no normals, so all four faces share the same eight corners.
    m.shadow = { positions: [...base, ...top].flatMap((p) => lifted(p)), triangles: [] };
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      rows.slice(1).forEach((b, k) => face(rows[k]![i]!, rows[k]![j]!, b[j]!, b[i]!));
      m.shadow.triangles.push(i, j, j + 4, i, j + 4, i + 4);
    }
    if (kept(zoom, c.p)) tileAt(zoom, c.p).objects.push(m);
  };

  const plans = d.roads.map((r) => {
    const s = shapes.get(r.id)!, records = recordsOf(r, s.line.length, phases);
    const hatches = [...(r.hatches ?? []), ...bandsOf(s, records, d)];
    return { r: { ...r, hatches }, s, records, bounds: stretchesOf(s, records, hatches) };
  });
  /** The roads the bridges carry: they alone, with the piers under them, are in a tile of the bridges' zoom. */
  const carried = new Set((d.bridges ?? []).flatMap((b) => b.carries));
  for (const zoom of roadZooms) {
    const far = zoom === bridgeZoom;
    const error = zoom === 16 ? d.edgeTolerance16 ?? tolerance[16] : tolerance[zoom];
    const drawn = (style: { from: number } | undefined, own?: number) => (own || style!.from) <= zoom;
    const paint = (of: { marks?: Mark[]; hatches?: Hatch[] }, within: (v0: number, v1: number) => boolean) => ({
      marks: (of.marks ?? []).filter((m) => (m.from ?? 16) <= zoom && within(m.v - reach(m), m.v + reach(m))),
      hatches: (of.hatches ?? []).filter((h) => drawn(d.hatchStyles![h.style], h.from) && within(...spanOf(h))),
    });
    for (const { r, s, records, bounds: stretches } of plans) {
      if (far && !carried.has(r.id)) continue;
      let fragment = 0;
      const exact = (x: number, y: number, near: Vertex) => s.over(x, y, near);
      // From afar a road has no paint to be divided by, and its shadow is no finer than it is.
      const bounds = far ? [0, s.line.length] : stretches;
      const fine = roadPieces(s, bounds, zoom, error), coarse = !r.body ? [] : far ? fine : roadPieces(s, bounds, zoom, shadowTolerance);
      fine.forEach(({ piece, from, to }, stretch) => {
        /** The first underside of the stretch in each tile, which carries the stretch's shadow there. */
        const casters = new Map<Tile, PlainObject>();
        for (const part of intoTiles(zoom, piece, exact)) {
          const low = Math.max(from, Math.min(...part.map((c) => c.q.v))), high = Math.min(to, Math.max(...part.map((c) => c.q.v))), within = (a: number, b: number) => b > low + 1e-9 && a < high - 1e-9;
          const lines = far ? [] : records.filter((l) => within(l.v0, l.v1) && drawn(d.styles[l.line.style], l.from)).map((l) => l.line);
          const top = surface(part, r.id, r.level, r.surface, fragment++, { lines, ...(far ? { marks: [], hatches: [] } : paint(r, within)) }), t = tileAt(zoom, middleOf(part.map((c) => c.q.p))), body = r.body ? bodyOf(s, part, top, zoom) : [];
          t.objects.push(top, ...body);
          if (body[0] && !casters.has(t)) casters.set(t, body[0] as PlainObject);
          if (zoom === 16) survey(top);
        }
        // What casts the shadow lies at the deck's underside, so that it is under the deck it is coarser than.
        for (const part of coarse[stretch] ? intoTiles(zoom, coarse[stretch].piece, exact) : []) {
          const low = part.map((c) => under(c.q.p, r.body!.thickness));
          if (grounded(...low)) continue;
          const caster = casters.get(tileAt(zoom, middleOf(part.map((c) => c.q.p))));
          if (!caster) continue; // the finer deck has all of its underside on the ground here
          const m = (caster.shadow ??= { positions: [], triangles: [] }), first = m.positions.length / 3;
          m.positions.push(...low.flatMap((p) => lifted(p)));
          m.triangles.push(...trianglesOf(part, r.id).map((i) => i + first));
        }
      });
    }
    if (zoom !== bridgeZoom) for (const a of d.areas ?? []) {
      // Rotate only the shader coordinates. The surveyed polygon and its
      // triangle count stay the same, including where a stripe crosses tiles.
      const frame = paintFrame(a), lines = (a.lines ?? []).filter((l) => drawn(d.styles[l.style], l.from)).flatMap(areaStrokes);
      /** What of the area is in each tile, one object of it: its corners once each. */
      const objects = new Map<Tile, { o: SurfaceObject; at: Map<string, number> }>();
      for (const piece of areaPieces(a, zoom)) for (const part of intoTiles(zoom, piece, null)) {
        const t = tileAt(zoom, middleOf(part.map((c) => c.q.p))), whole = surface(part, a.id, a.level, a.surface, 0, { lines: [], marks: [], hatches: [] });
        let mine = objects.get(t);
        if (!mine) {
          objects.set(t, (mine = { o: { ...whole, fragment: objects.size, positions: [], normals: [], uv: [], triangles: [] }, at: new Map() }));
          t.objects.push(mine.o);
        }
        const { o, at } = mine, index = part.map((_, i) => {
          const p = whole.positions.slice(i * 3, i * 3 + 3), n = whole.normals.slice(i * 3, i * 3 + 3), key = [...p, ...n].map((x) => x.toFixed(5)).join();
          if (!at.has(key)) {
            at.set(key, o.positions.length / 3); o.positions.push(...p); o.normals.push(...n);
            o.uv.push(...frame.uv(p[0]!, p[1]!));
          }
          return at.get(key)!;
        });
        for (let i = 0; i < whole.triangles.length; i += 3) { const k = whole.triangles.slice(i, i + 3).map((j) => index[j]!); if (new Set(k).size === 3) o.triangles.push(...k); }
      }
      for (const { o } of objects.values()) {
        const north = o.uv.filter((_, i) => i % 2 === 1), [low, high] = north.reduce(([p, q], y) => [Math.min(p, y), Math.max(q, y)], [Infinity, -Infinity]);
        Object.assign(o, paint(a, (v0, v1) => v1 > low && v0 < high));
        o.lines = lines.filter((l) => l.v1 > low && l.v0 < high).map((l) => l.line);
        if (o.lines.length > most.lines) throw new RoadRefusal([`${a.id}: more than ${most.lines} painted line segments in one tile: make two areas of it`]);
        if (o.marks.length > most.marks || o.hatches.length > most.hatches) throw new RoadRefusal([`${a.id}: more than ${most.marks} marks or ${most.hatches} hatches in one tile: make two areas of it`]);
        if (zoom === 16) survey(o);
      }
    }
    // From afar a pier is drawn when it is at zoom 14, under a carried road.
    for (const pier of d.structures ?? []) if (far ? carried.has(pier.under) && (pier.from ?? 14) === 14 : zoom >= (pier.from ?? 14)) pierOf(pier, zoom, error);
  }

  const amiss: string[] = [];
  for (const b of d.bridges ?? []) for (const zoom of roadZooms) {
    /** Where the straight way from one point to another goes over the finest tiles' edges, as shares of it. */
    const crossings = (p: P2, q: P2) => (["x", "y"] as const).flatMap((axis) => gridLines(16, axis, p[axis], q[axis]).map((at) => (at - p[axis]) / (q[axis] - p[axis]))).filter((k) => k > 1e-6 && k < 1 - 1e-6);
    const said: string[] = [], objects = new Map<string, PlainObject>(), drawn = new Set<string>();
    for (const m of bridgeMeshes(b, shapes, zoom, ground, crossings, said)) {
      drawn.add(`${b.id}/${m.part}`);
      // A part is whole in the tile of its place, and in a piece when its place is in the project's cells.
      if (!kept(zoom, m.at)) continue;
      const t = tileAt(zoom, m.at), key = `${t.x}/${t.y}/${m.part}`;
      let o = objects.get(key);
      if (!o) {
        objects.set(key, (o = { kind: "structure", material: m.material, road: `${b.id}/${m.part}`, level: b.level, fragment: objects.size, bridge: true, positions: [], normals: [], triangles: [] }));
        t.objects.push(o);
      }
      const add = (to: { positions: number[]; triangles: number[] }, from: Pick<BridgeMesh, "positions" | "triangles">) => { const first = to.positions.length / 3; to.positions.push(...from.positions.flatMap((p) => lifted(p))); to.triangles.push(...from.triangles.map((i) => first + i)); };
      add(o, m);
      o.normals.push(...m.normals.flatMap((n) => [n.x, n.y, n.z]));
      if (m.shadow) add((o.shadow ??= { positions: [], triangles: [] }), m.shadow);
    }
    if (zoom === 16) amiss.push(...said);
    for (const p of b.parts) if (p.replaces?.length && !drawn.has(`${b.id}/${p.id}`)) amiss.push(`${b.id}/${p.id}: replaces a building, and has nothing at zoom ${zoom}`);
  }

  const levels = new Map<string, { level: number; thick: number }>([...d.roads.map((r) => [r.id, { level: r.level, thick: r.body?.thickness ?? 0 }] as const), ...(d.areas ?? []).map((a) => [a.id, { level: a.level, thick: 0 }] as const)]);
  const least = new Map<string, number>(), shared = new Map<string, number>();
  /** Where two of them were first found over one another. */
  const place = new Map<string, string>();
  for (const [where, at] of heights) {
    if (at.size < 2) continue;
    const all = [...at].sort((a, b) => levels.get(b[0])!.level - levels.get(a[0])!.level || (a[0] < b[0] ? -1 : 1));
    all.forEach(([over, high], i) => all.slice(i + 1).forEach(([below, low]) => {
      const key = `${over}\n${below}`, up = levels.get(over)!, down = levels.get(below)!;
      if (!place.has(key)) place.set(key, where.split(",").map((k) => (Number(k) * cell).toFixed(0)).join(", "));
      if (up.level === down.level) shared.set(key, (shared.get(key) ?? 0) + cell * cell);
      else least.set(key, Math.min(least.get(key) ?? Infinity, high - up.thick - low));
    }));
  }
  const problems = [...shared].filter(([, m2]) => m2 > 0.5).map(([k, m2]) => `${k.replace("\n", " and ")} are of one level and lie over each other on ${m2.toFixed(1)} m², at ${place.get(k)}`);
  for (const [k, m] of least) if (m <= 0) problems.push(`${k.replace("\n", " goes over ")} with ${m.toFixed(2)} m between them, at ${place.get(k)}`);
  problems.push(...amiss);
  for (const t of tiles.values()) for (const o of t.objects) if (o.positions.length / 3 > 65_535) problems.push(`${o.road}: more than 65,535 vertices in one object`);
  if (problems.length && !trial) throw new RoadRefusal(problems);

  // A project has its piece of every tile its cells are in, be there nothing of its roads in it.
  if (cells) for (const zoom of streetZooms) if (pieced(zoom)) {
    const k = 2 ** (16 - zoom), [w, n, e, s] = cells;
    for (let x = Math.floor(w / k); x * k <= e; x++) for (let y = Math.floor(n / k); y * k <= s; y++) tileOf(zoom, x, y);
  }
  /** How much of a tile's square the project has: all of a whole tile, and of a piece its cells there. */
  const shares = new Map<Tile, { mine: number; all: number }>();
  for (const zoom of roadZooms) {
    const here = [...tiles.values()].filter((t) => t.zoom === zoom), side = plane.tileSide(zoom);
    /** How much of the tile's square the rings have, in what the project sends of it. */
    const shareOf = (t: Tile, rings: readonly (readonly XY[])[]) => {
      let twice = 0;
      const west = plane.column(zoom, t.x), south = plane.row(zoom, t.y + 1);
      const [x0, x1, y0, y1] = pieced(zoom) ? [Math.max(west, frame!.x[0]), Math.min(west + side, frame!.x[1]), Math.max(south, frame!.y[0]), Math.min(south + side, frame!.y[1])] : [west, west + side, south, south + side];
      for (const ring of rings) {
        // The ring is cut to the tile's own square alone: it may reach over thousands of others.
        const flat: Piece = ring.map(([x, y]) => ({ q: { p: v3(x, y, 0), n: v3(0, 0, 1), u: x, v: y }, edge: "row" }));
        let pieces = [twiceArea(flat) < 0 ? flat.reverse() : flat];
        for (const [axis, at, over] of [["x", x0, 1], ["x", x1, 0], ["y", y0, 1], ["y", y1, 0]] as const) pieces = pieces.flatMap((p) => divide(p, axis, at, () => [])[over]);
        twice += pieces.reduce((n, p) => n + twiceArea(p), 0);
      }
      return twice / 2 / side / side;
    };
    for (const t of here) {
      const { mine, all } = pieced(zoom) ? cellsIn(cells!, zoom, t.x, t.y) : { mine: 1, all: 1 };
      shares.set(t, { mine, all });
      const [triangles, bridges] = [false, true].map((of) => t.objects.reduce((n, o) => n + (isBridge(o) === of ? o.triangles.length / 3 : 0), 0)) as [number, number];
      if (problems.length) { t.missing = "built for a trial, with what is refused"; continue; }
      if (zoom === bridgeZoom) {
        // The map keeps its own roads under such a tile, so its square need not be described whole: it has its limit alone.
        const shadow = t.objects.reduce((n, o) => n + (o.shadow?.triangles.length ?? 0) / 3, 0);
        if (triangles + bridges > farBudget) t.missing = `${triangles + bridges} triangles in all, over the ${farBudget} a tile of zoom ${zoom} may have of its bridges, their decks and piers`;
        else if (shadow > farBudget) t.missing = `${shadow} triangles of shadow, over the ${farBudget} a tile of zoom ${zoom} may have`;
        continue;
      }
      const share = mine / all, described = shareOf(t, d.whole ?? []) / share, open = (d.open ?? []).filter((o) => shareOf(t, [o.ring]) > 1e-9);
      const limits = limitsOf(zoom, share), shadow = t.objects.reduce((n, o) => n + (o.shadow?.triangles.length ?? 0) / 3, 0);
      const whose = mine < all ? `a piece of ${mine} of the ${all} cells of a tile of zoom ${zoom}` : `a tile of zoom ${zoom}`;
      if (described < 1 - 1e-6) t.missing = `${(described * 100).toFixed(1)}% of ${mine < all ? "the project's cells in it" : "it"} is described`;
      else if (open.length) t.missing = `not settled: ${open.map((o) => o.why).join("; ")}`;
      else if (triangles > limits.most) t.missing = `${triangles} triangles, over the ${limits.most} ${whose} may have`;
      else if (bridges > limits.bridges) t.missing = `${bridges} triangles of bridges, over the ${limits.bridges} ${whose} may have`;
      else if (shadow > limits.shadow) t.missing = `${shadow} triangles of shadow, over the ${limits.shadow} ${whose} may have`;
    }
  }

  const list = [...tiles.values()].sort((a, b) => b.zoom - a.zoom || a.x - b.x || a.y - b.y);
  return {
    plane, tiles: list,
    report: {
      known, problems, clearances: [...least].map(([k, metres]) => { const [over, below] = k.split("\n") as [string, string]; return { over, under: below, metres }; }),
      tiles: list.map((t) => {
        const sum = (f: (o: Tile["objects"][number]) => number) => t.objects.reduce((n, o) => n + f(o), 0), roads = sum((o) => (isBridge(o) ? 0 : o.triangles.length / 3)), all = sum((o) => o.triangles.length / 3);
        const { mine, all: of } = shares.get(t)!, share = mine / of, limits = t.zoom === bridgeZoom ? { aim: farBudget, most: farBudget, bridges: farBudget, shadow: farBudget } : limitsOf(t.zoom, share);
        return { zoom: t.zoom, x: t.x, y: t.y, objects: t.objects.length, triangles: roads, bridgeTriangles: all - roads, vertices: sum((o) => o.positions.length / 3), shadowTriangles: sum((o) => (o.shadow?.triangles.length ?? 0) / 3), share, most: limits.most, bridgeMost: limits.bridges, shadowMost: limits.shadow, ofAim: (t.zoom === bridgeZoom ? all : roads) / limits.aim, missing: t.missing };
      }),
    },
  };
}
