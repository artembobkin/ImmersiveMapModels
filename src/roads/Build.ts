// A description built: the roads' surfaces, undersides, sides, rails and piers
// at each zoom, divided by the tiles of that zoom. Heights here are over the
// map's plane. `Pack.ts` makes the engines' tiles of it.

import { constrainedDelaunay } from "../generator/geometry/Triangulate.ts";
import { type P2, type V3, cross3, normalize3, sub3, v3 } from "../generator/Vec.ts";
import { type BridgeMesh, bridgeMeshes } from "./Bridge.ts";
import { Along, type XY } from "./Curves.ts";
import { type Corner, type Piece, divide } from "./Cut.ts";
import { type Area, type DeckSurface, type Hatch, type Mark, type Road, RoadRefusal, type Read } from "./Description.ts";
import { Plane } from "./Plane.ts";
import { type Material, type ObjectKind, most } from "./RoadTile.ts";
import { type EndRow, type Shape, type Vertex, shapesOf } from "./Shape.ts";

export const roadZooms = [16, 15, 14] as const;
export type RoadZoom = (typeof roadZooms)[number];
/** How far an edge between two sections may be from the exact surface, in metres; a triangle's inside may be a little over twice as far. */
const tolerance: Record<RoadZoom, number> = { 16: 0.02, 15: 0.1, 14: 0.4 };
/** How far a flat area's outline may be from the described one. */
const outlineTolerance: Record<RoadZoom, number> = { 16: 0.03, 15: 0.2, 14: 1 };
/** The same for the mesh that casts the shadow, at every zoom: less than any deck is thick. */
const shadowTolerance = 0.25;
const railHeight = 0.9;
/** How far the edge of a deck that is `rounded` goes out and down, in one slant lit as a round, and the zoom rails and it are drawn from. */
const rounding = 0.15, detailFrom = 15;
/** The triangles a tile of a zoom is to have, and the most it may: over that it is not written. */
export const budget: Record<RoadZoom, { aim: number; most: number }> = { 16: { aim: 4_000, most: 8_000 }, 15: { aim: 14_000, most: 28_000 }, 14: { aim: 28_000, most: 56_000 } };
/** The most triangles the bridges' own construction may have in a tile of any zoom, all its bridges together. The decks are roads. */
export const bridgeBudget = 12_000;

/** A straight stretch of a painted line, by the road's own u and v. */
export interface LineRecord { style: string; v0: number; v1: number; u0: number; u1: number; phase: number }

export interface Mesh { positions: number[]; normals: number[]; triangles: number[] }
interface Any extends Mesh { road: string; level: number; /** Which piece of the road it is of, at its zoom. */ fragment: number; material: Material; shadow?: { positions: number[]; triangles: number[] } }
export interface SurfaceObject extends Any { kind: "deck"; uv: number[]; lines: LineRecord[]; marks: Mark[]; hatches: Hatch[] }
export interface PlainObject extends Any { kind: Exclude<ObjectKind, "deck">; /** Of a large bridge's construction, which has a limit of its own. */ bridge?: true }
export interface Tile { zoom: RoadZoom; x: number; y: number; objects: (SurfaceObject | PlainObject)[]; /** Why the tile is not written, null when it is. */ missing: string | null }

export interface Report {
  tiles: { zoom: number; x: number; y: number; objects: number; /** Of its roads, their plain piers among them. */ triangles: number; /** Of its bridges' construction. */ bridgeTriangles: number; vertices: number; shadowTriangles: number; /** Its triangles as a share of what a tile of its zoom is to have. */ ofAim: number; missing: string | null }[];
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

/** The painted lines of a road as records, those at its ends going on a little so that a slanting joint is painted to its edge. */
function recordsOf(road: Road, length: number, phases: ReadonlyMap<string, number>): (LineRecord & { from: number })[] {
  return (road.lines ?? []).flatMap((l) => {
    const u = new Along(l.u.map(([v, is]) => ({ v, is }))), first = l.u[0]![0], last = l.u.at(-1)![0];
    const from = first < 0.01 ? first - 5 : first, to = last > length - 0.01 ? last + 5 : last, ends = straightened(u, from, to, 0.01);
    return ends.slice(1).map((v1, i) => ({ style: l.style, v0: ends[i]!, v1, u0: u.at(ends[i]!), u1: u.at(v1), phase: phases.get(`${road.id}/${l.id}`)!, from: l.from ?? 0 }));
  });
}

/** How far along the road a mark reaches either way, however it is turned. */
const reach = (m: Mark) => Math.hypot(...m.size) / 2;
const spanOf = (h: Hatch) => [Math.min(...h.ring.map((q) => q[0])), Math.max(...h.ring.map((q) => q[0]))] as const;

/** Where a road is divided along into objects, so that none has more paint than the format carries. The same at every zoom. */
function stretchesOf(s: Shape, records: readonly LineRecord[]): number[] {
  const low = Math.max(...s.start.points.map((q) => q.v), 0) + 0.1, high = Math.min(...s.end.points.map((q) => q.v), s.line.length) - 0.1;
  const paint: { name: string; most: number; spans: (readonly [number, number])[] }[] = [
    { name: "painted lines", most: most.lines, spans: records.map((r) => [r.v0, r.v1]) },
    { name: "marks", most: most.marks, spans: (s.road.marks ?? []).map((m) => [m.v - reach(m), m.v + reach(m)]) },
    { name: "hatches", most: most.hatches, spans: (s.road.hatches ?? []).map(spanOf) },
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

/** `trial` builds what would be refused for lying over another, to look at it and weigh it: no tile of it is whole. */
export function buildRoads({ road: d, known }: Read, trial = false): Built {
  const plane = new Plane(d.origin[0], d.origin[1]), { shapes, phases } = shapesOf(d), ground = d.ground.z;
  const tiles = new Map<string, Tile>();
  const tileAt = (zoom: RoadZoom, p: P2): Tile => {
    const [x, y] = plane.grid(zoom, p.x, p.y).map(Math.floor) as [number, number], key = `${zoom}/${x}/${y}`;
    let t = tiles.get(key);
    if (!t) tiles.set(key, (t = { zoom, x, y, objects: [], missing: null }));
    return t;
  };
  /** The lines of a zoom's grid between two values, with the finest zoom's marked: a coarse tile's edge has a vertex wherever a finer one beside it has a corner. */
  const gridLines = (zoom: number, axis: "x" | "y", from: number, to: number): number[] => {
    const side = plane.tileSide(zoom), zero = axis === "x" ? plane.column(zoom, 0) : plane.row(zoom, 0), sign = axis === "x" ? 1 : -1;
    const [a, b] = [(from - zero) / side * sign, (to - zero) / side * sign].sort((p, q) => p - q) as [number, number], out: number[] = [];
    for (let k = Math.ceil(a); k <= Math.floor(b); k++) out.push(axis === "x" ? plane.column(zoom, k) : plane.row(zoom, k));
    return out;
  };

  /** A piece divided by the tiles of a zoom. `over` is the exact surface over a point, null where the piece is flat. */
  const intoTiles = (zoom: RoadZoom, piece: Piece, over: ((x: number, y: number, near: Vertex) => Vertex) | null): Piece[] => {
    let pieces = [piece];
    for (const axis of ["x", "y"] as const) {
      const other = axis === "x" ? "y" : "x", all = piece.map((c) => c.q.p[axis]);
      for (const at of gridLines(zoom, axis, Math.min(...all), Math.max(...all))) {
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
    return pieces;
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
        for (const axis of ["x", "y"] as const) for (const at of gridLines(zoom, axis, a[axis], b[axis])) {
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

  const cells = new Map<string, Map<string, number>>();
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
        const key = `${gx},${gy}`, at = cells.get(key) ?? new Map<string, number>();
        cells.set(key, at.set(o.road, s * a.z + t * b.z + (1 - s - t) * c.z));
      }
    }
  };

  /** A closed outline with fewer points, none of them farther than `most` from it. What lies on a tile's edge stays. */
  const fewer = (ring: readonly P2[], most: number): P2[] => {
    const edges = [14, 15, 16].flatMap((z) => (["x", "y"] as const).map((axis) => ({ axis, side: plane.tileSide(z), zero: axis === "x" ? plane.column(z, 0) : plane.row(z, 0) })));
    // Only the finest zoom's grid matters: the others' lines are among its own.
    const grid = edges.slice(4), cut: { p: P2; fixed: boolean }[] = [];
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length]!, on = grid.flatMap(({ axis, side, zero }) => {
        const [a, b] = [(p[axis] - zero) / side, (q[axis] - zero) / side], out: { t: number; p: P2 }[] = [];
        for (let k = Math.floor(Math.min(a, b)) + 1; k < Math.max(a, b); k++) { const t = (k - a) / (b - a); out.push({ t, p: { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, [axis]: zero + k * side } }); }
        return out;
      });
      cut.push({ p, fixed: false }, ...on.sort((m, n) => m.t - n.t).map((o) => ({ p: o.p, fixed: true })));
    });
    let first = cut.findIndex((c) => c.fixed);
    if (first < 0) first = 0;
    const round = [...cut.slice(first), ...cut.slice(0, first + 1)], keep = new Set([0, round.length - 1]);
    const split = (a: number, b: number): void => {
      if (b - a < 2) return;
      const p = round[a]!.p, q = round[b]!.p, l = Math.hypot(q.x - p.x, q.y - p.y);
      let far = -1, at = a;
      for (let i = a + 1; i < b; i++) { const c = round[i]!.p, off = round[i]!.fixed ? Infinity : l > 1e-9 ? Math.abs((q.x - p.x) * (c.y - p.y) - (q.y - p.y) * (c.x - p.x)) / l : Math.hypot(c.x - p.x, c.y - p.y); if (off > far) { far = off; at = i; } }
      if (far > most) { keep.add(at); split(a, at); split(at, b); }
    };
    split(0, round.length - 1);
    const out = [...keep].sort((x, y) => x - y).slice(0, -1).map((i) => round[i]!.p);
    return out.filter((p, i) => { const q = out[(i + 1) % out.length]!; return Math.hypot(p.x - q.x, p.y - q.y) > 1e-4; });
  };
  const around = (ring: readonly P2[]) => Math.abs(ring.reduce((n, p, i) => { const q = ring[(i + 1) % ring.length]!; return n + p.x * q.y - q.x * p.y; }, 0)) / 2;
  /** The flat triangles of an area at a zoom: of its described outline, or, when it is level, of one with fewer points. */
  const areaPieces = (a: Area, zoom: RoadZoom): Piece[] => {
    const level = typeof a.z === "number", at = new Map(level ? [] : a.ring.map(([x, y], i) => [`${x},${y}`, (a.z as number[])[i]!])), points = (ring: readonly XY[]) => ring.map(([x, y]) => ({ x, y }));
    for (const most of level ? [outlineTolerance[zoom], outlineTolerance[zoom] / 4, 0] : [null]) {
      const thin = (ring: readonly XY[]) => (most === null ? points(ring) : fewer(points(ring), most)), ring = thin(a.ring), holes = (a.holes ?? []).map(thin).filter((h) => h.length > 2 && around(h) > 0.05);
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
  const plans = d.roads.map((r) => {
    const s = shapes.get(r.id)!, records = recordsOf(r, s.line.length, phases);
    return { r, s, records, bounds: stretchesOf(s, records) };
  });
  for (const zoom of roadZooms) {
    const drawn = (style: { from: number } | undefined, own?: number) => (own || style!.from) <= zoom;
    const paint = (of: { marks?: Mark[]; hatches?: Hatch[] }, within: (v0: number, v1: number) => boolean) => ({
      marks: (of.marks ?? []).filter((m) => (m.from ?? 16) <= zoom && within(m.v - reach(m), m.v + reach(m))),
      hatches: (of.hatches ?? []).filter((h) => drawn(d.hatchStyles![h.style], h.from) && within(...spanOf(h))),
    });
    for (const { r, s, records, bounds } of plans) {
      let fragment = 0;
      const exact = (x: number, y: number, near: Vertex) => s.over(x, y, near);
      const fine = roadPieces(s, bounds, zoom, tolerance[zoom]), coarse = r.body ? roadPieces(s, bounds, zoom, shadowTolerance) : [];
      fine.forEach(({ piece, from, to }, stretch) => {
        /** The first underside of the stretch in each tile, which carries the stretch's shadow there. */
        const casters = new Map<Tile, PlainObject>();
        for (const part of intoTiles(zoom, piece, exact)) {
          const low = Math.max(from, Math.min(...part.map((c) => c.q.v))), high = Math.min(to, Math.max(...part.map((c) => c.q.v))), within = (a: number, b: number) => b > low + 1e-9 && a < high - 1e-9;
          const lines = records.filter((l) => within(l.v0, l.v1) && drawn(d.styles[l.style], l.from)).map(({ from: _, ...l }) => l);
          const top = surface(part, r.id, r.level, r.surface, fragment++, { lines, ...paint(r, within) }), t = tileAt(zoom, middleOf(part.map((c) => c.q.p))), body = r.body ? bodyOf(s, part, top, zoom) : [];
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
    for (const a of d.areas ?? []) {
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
          const [p, n, uv] = [whole.positions.slice(i * 3, i * 3 + 3), whole.normals.slice(i * 3, i * 3 + 3), whole.uv.slice(i * 2, i * 2 + 2)], key = [...p, ...n].map((x) => x.toFixed(5)).join();
          if (!at.has(key)) { at.set(key, o.positions.length / 3); o.positions.push(...p); o.normals.push(...n); o.uv.push(...uv); }
          return at.get(key)!;
        });
        for (let i = 0; i < whole.triangles.length; i += 3) { const k = whole.triangles.slice(i, i + 3).map((j) => index[j]!); if (new Set(k).size === 3) o.triangles.push(...k); }
      }
      for (const { o } of objects.values()) {
        const north = o.uv.filter((_, i) => i % 2 === 1), [low, high] = north.reduce(([p, q], y) => [Math.min(p, y), Math.max(q, y)], [Infinity, -Infinity]);
        Object.assign(o, paint(a, (v0, v1) => v1 > low && v0 < high));
        if (o.marks.length > most.marks || o.hatches.length > most.hatches) throw new RoadRefusal([`${a.id}: more than ${most.marks} marks or ${most.hatches} hatches in one tile: make two areas of it`]);
        if (zoom === 16) survey(o);
      }
    }
    for (const pier of d.structures ?? []) {
      const s = shapes.get(pier.under);
      if (!s?.road.body) throw new RoadRefusal([`${pier.id}: under "${pier.under}", which is no road with a body`]);
      const c = s.vertex(pier.u ?? 0, pier.v), h = s.line.at(pier.v).h, foot = pier.foot ?? ground, { m, face } = plain("pier", "pier", pier.id, s.road.level, 0);
      const corner = (i: number, z: number) => { const a = ([-1, 1, 1, -1][i]! * pier.size[0]) / 2, b = ([-1, -1, 1, 1][i]! * pier.size[1]) / 2; return v3(c.p.x + h.y * a + h.x * b, c.p.y - h.x * a + h.y * b, z); };
      const top = c.p.z - s.road.body.thickness;
      if (top - foot < 0.1) throw new RoadRefusal([`${pier.id}: the deck over it is ${(top - foot).toFixed(2)} m from its foot`]);
      for (let i = 0; i < 4; i++) face(corner(i, foot), corner((i + 1) % 4, foot), corner((i + 1) % 4, top), corner(i, top));
      m.shadow = { positions: [...m.positions], triangles: [...m.triangles] };
      tileAt(zoom, c.p).objects.push(m);
    }
  }

  const amiss: string[] = [];
  for (const b of d.bridges ?? []) for (const zoom of roadZooms) {
    /** Where the straight way from one point to another goes over the finest tiles' edges, as shares of it. */
    const crossings = (p: P2, q: P2) => (["x", "y"] as const).flatMap((axis) => gridLines(16, axis, p[axis], q[axis]).map((at) => (at - p[axis]) / (q[axis] - p[axis]))).filter((k) => k > 1e-6 && k < 1 - 1e-6);
    const said: string[] = [], objects = new Map<string, PlainObject>();
    for (const m of bridgeMeshes(b, shapes, zoom, ground, crossings, said)) {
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
    const drawn = new Set([...objects.values()].map((o) => o.road));
    for (const p of b.parts) if (p.replaces?.length && !drawn.has(`${b.id}/${p.id}`)) amiss.push(`${b.id}/${p.id}: replaces a building, and has nothing at zoom ${zoom}`);
  }

  const levels = new Map<string, { level: number; thick: number }>([...d.roads.map((r) => [r.id, { level: r.level, thick: r.body?.thickness ?? 0 }] as const), ...(d.areas ?? []).map((a) => [a.id, { level: a.level, thick: 0 }] as const)]);
  const least = new Map<string, number>(), shared = new Map<string, number>();
  /** Where two of them were first found over one another. */
  const place = new Map<string, string>();
  for (const [where, at] of cells) {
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

  for (const zoom of roadZooms) {
    const here = [...tiles.values()].filter((t) => t.zoom === zoom), side = plane.tileSide(zoom);
    const shareOf = (t: Tile, rings: readonly (readonly XY[])[]) => {
      let twice = 0;
      const west = plane.column(zoom, t.x), south = plane.row(zoom, t.y + 1);
      for (const ring of rings) {
        // The ring is cut to the tile's own square alone: it may reach over thousands of others.
        const flat: Piece = ring.map(([x, y]) => ({ q: { p: v3(x, y, 0), n: v3(0, 0, 1), u: x, v: y }, edge: "row" }));
        let pieces = [twiceArea(flat) < 0 ? flat.reverse() : flat];
        for (const [axis, at, over] of [["x", west, 1], ["x", west + side, 0], ["y", south, 1], ["y", south + side, 0]] as const) pieces = pieces.flatMap((p) => divide(p, axis, at, () => [])[over]);
        twice += pieces.reduce((n, p) => n + twiceArea(p), 0);
      }
      return twice / 2 / side / side;
    };
    for (const t of here) {
      const share = shareOf(t, d.whole ?? []), open = (d.open ?? []).filter((o) => shareOf(t, [o.ring]) > 1e-9);
      const [triangles, bridges] = [false, true].map((of) => t.objects.reduce((n, o) => n + (isBridge(o) === of ? o.triangles.length / 3 : 0), 0)) as [number, number];
      if (problems.length) t.missing = "built for a trial, with what is refused";
      else if (share < 1 - 1e-6) t.missing = `${(share * 100).toFixed(1)}% of it is described`;
      else if (open.length) t.missing = `not settled: ${open.map((o) => o.why).join("; ")}`;
      else if (triangles > budget[zoom].most) t.missing = `${triangles} triangles, over the ${budget[zoom].most} a tile of zoom ${zoom} may have`;
      else if (bridges > bridgeBudget) t.missing = `${bridges} triangles of bridges, over the ${bridgeBudget} a tile may have`;
    }
  }

  const list = [...tiles.values()].sort((a, b) => b.zoom - a.zoom || a.x - b.x || a.y - b.y);
  return {
    plane, tiles: list,
    report: {
      known, problems, clearances: [...least].map(([k, metres]) => { const [over, below] = k.split("\n") as [string, string]; return { over, under: below, metres }; }),
      tiles: list.map((t) => {
        const sum = (f: (o: Tile["objects"][number]) => number) => t.objects.reduce((n, o) => n + f(o), 0), roads = sum((o) => (isBridge(o) ? 0 : o.triangles.length / 3));
        return { zoom: t.zoom, x: t.x, y: t.y, objects: t.objects.length, triangles: roads, bridgeTriangles: sum((o) => o.triangles.length / 3) - roads, vertices: sum((o) => o.positions.length / 3), shadowTriangles: sum((o) => (o.shadow?.triangles.length ?? 0) / 3), ofAim: roads / budget[t.zoom].aim, missing: t.missing };
      }),
    },
  };
}
