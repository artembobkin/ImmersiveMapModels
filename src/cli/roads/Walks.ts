// Inspect the decoded paint, including the pieces of a crossing carried on
// different polygons or adjacent tiles. A row can be correctly specified in
// UV but lose its last bars to a missing fragment or a corner of the kerb.
import type { XY } from "../../roads/Curves.ts";
import type { Area, Mark, RoadDescription } from "../../roads/Description.ts";
import { paintFaces, type PaintDeck, type PaintFace } from "../../roads/Paint.ts";
import { crosswalkStep, type opened } from "../../roads/Pack.ts";
import { Shape } from "../../roads/Shape.ts";
import { axes } from "./Author.ts";
import { Grid, inTriangle } from "./Grid.ts";
import { made, rounded } from "./Job.ts";

type Segment = [XY, XY];
type Surface = { level: number; material: string };
type Edge = Surface & { points: Segment };
type Triangle = Surface & { points: XY[] };
type Stroke = { level: number; points: XY[]; kind: PaintFace["kind"] };
const minus = (a: XY, b: XY): XY => [a[0] - b[0], a[1] - b[1]];
const plus = (a: XY, b: XY, k: number): XY => [a[0] + b[0] * k, a[1] + b[1] * k];
const dot = (a: XY, b: XY) => a[0] * b[0] + a[1] * b[1];
const cross = (a: XY, b: XY) => a[0] * b[1] - a[1] * b[0];
const dist = (a: XY, b: XY) => Math.hypot(...minus(a, b));
const closest = (p: XY, [a, b]: Segment): XY => {
  const d = minus(b, a);
  return plus(a, d, Math.max(0, Math.min(1, dot(minus(p, a), d) / (dot(d, d) || 1))));
};

// A driveway across a pavement has the same asphalt and elevation but
// does not move the street kerb. Older roadbed surveys used street-* ids.
function family(area?: Area) {
  return (area && made(area).kerbGroup) ?? (area?.id.startsWith("street-") ? "street" : "");
}
function index(decks: PaintDeck[], box: XY[], areas: Map<string, Area>) {
  const triangles = new Grid<Triangle>(),
    edges = new Map<string, Edge>(),
    paint = new Grid<Stroke>();
  const point = (data: number[], k: number): XY => [data[k * 3]!, data[k * 3 + 1]!];
  for (const deck of decks) {
    const { level, positions, triangles: ids } = deck;
    const material = deck.material + ":" + family(areas.get(deck.road));
    for (const { kind, points } of deck.faces)
      paint.add({ level, kind, points: Array.from({ length: points.length / 3 }, (_, i) => point(points, i)) });
    for (let i = 0; i < ids.length; i += 3) {
      const tri = ids.slice(i, i + 3).map((k) => point(positions, k));
      if (Math.abs(cross(minus(tri[1]!, tri[0]!), minus(tri[2]!, tri[0]!))) < 1e-7) continue;
      triangles.add({ level, material, points: tri });
      const key = tri.map((p) => p.map(rounded).join(","));
      for (let j = 0; j < 3; j++) {
        const k = (j + 1) % 3,
          a = tri[j]!,
          b = tri[k]!;
        const name = level + material + ":" + [key[j], key[k]].sort().join(":");
        if (!edges.delete(name)) edges.set(name, { level, material, points: [a, b] });
      }
    }
  }
  const kerbs = new Grid<Edge>();
  for (const e of edges.values()) {
    const [a, b] = e.points;
    if (box.some((p) => p.some((v, i) => Math.abs(a[i]! - v) < 0.02 && Math.abs(b[i]! - v) < 0.02))) continue;
    if (dist(a, b) > 0.001) kerbs.add(e);
  }
  // Where a tile seam has a T-junction, cancelling exact twins leaves a
  // spurious edge. Probe on both sides, on the same level and material.
  function inside(p: XY, e: Surface) {
    for (const tri of triangles.near(p, 0)) {
      if (tri.level !== e.level || tri.material !== e.material) continue;
      if (inTriangle(p, tri.points)) return true;
    }
    return false;
  }
  function exposed(e: Edge, p: XY) {
    const d = minus(e.points[1], e.points[0]),
      normal: XY = [-d[1], d[0]],
      len = Math.hypot(...d);
    const margin = Math.min(0.5, 0.035 / len);
    const q = plus(e.points[0], d, Math.max(margin, Math.min(1 - margin, dot(minus(p, e.points[0]), d) / (len * len))));
    return !(inside(plus(q, normal, 0.013 / len), e) && inside(plus(q, normal, -0.013 / len), e));
  }
  return { paint, kerbs, exposed };
}

// Clip a painted face to a rectangle in the row's local coordinates.
function areaOf(points: XY[], lo: number, hi: number, half: number) {
  if (
    !points.length ||
    points.every((p) => p[0] <= lo) ||
    points.every((p) => p[0] >= hi) ||
    points.every((p) => p[1] >= half) ||
    points.every((p) => p[1] <= -half)
  )
    return 0;
  let ring = points;
  for (const [i, side, limit] of [
    [0, 1, lo],
    [0, -1, hi],
    [1, 1, -half],
    [1, -1, half],
  ] as const) {
    const out: XY[] = [];
    for (let j = 0; j < ring.length; j++) {
      const a = ring[j]!,
        b = ring[(j + 1) % ring.length]!,
        x = (a[i] - limit) * side,
        y = (b[i] - limit) * side;
      if (x >= 0) out.push(a);
      if (x >= 0 !== y >= 0) out.push(plus(a, minus(b, a), x / (x - y)));
    }
    ring = out;
  }
  return Math.abs(ring.reduce((s, p, i) => s + cross(p, ring[(i + 1) % ring.length]!), 0)) / 2;
}

type Warning = { road: string; kind: "coverage" | "landing" | "conflict"; at: XY; metres: number | null; lines: string[] };
export function walkReview(doc: RoadDescription, decks: PaintDeck[], box: XY[], inRoadCoordinates = false) {
  const issues: Warning[] = [],
    measurements: number[][] = [];
  const areas = new Map((doc.areas ?? []).map((a) => [a.id, a]));
  const present = new Set(decks.map((d) => d.road));
  const symbols: { owner: Area; m: Mark; at: XY; across: XY; along: XY }[] = [];
  for (const a of areas.values()) {
    if (!present.has(a.id)) continue;
    const { xy, angle } = axes(a);
    for (const m of a.marks ?? []) {
      if (m.kind !== "crosswalk" && m.kind !== "stop-line") continue;
      const at = xy([m.u, m.v]),
        t = angle + ((m.turn ?? 0) * Math.PI) / 180;
      if (symbols.some((s) => s.owner.level === a.level && s.m.kind === m.kind && dist(s.at, at) < 0.002)) continue;
      symbols.push({ owner: a, m, at, across: [Math.cos(t), -Math.sin(t)], along: [Math.sin(t), Math.cos(t)] });
    }
  }
  const { kerbs, exposed, paint } = index(symbols.length ? decks : [], box, areas);
  let bars = 0,
    rows = 0,
    stops = 0,
    minCoverage = 1,
    maxSetback = 0,
    maxReach = 0;
  for (const { owner, m, at, across, along } of symbols) {
    const [width, depth] = m.size,
      half = depth / 2,
      zebra = m.kind === "crosswalk",
      step = zebra ? (m.step ?? crosswalkStep) : width * 2;
    const warn = (kind: Warning["kind"], msg: string, gap: number | null = null) =>
      issues.push({ kind, road: owner.id, at, metres: gap === null ? null : rounded(gap), lines: [msg] });
    const local = (p: XY): XY => [dot(minus(p, at), across), dot(minus(p, at), along)];
    const faces = [...paint.near(at, (width + depth) / 2 + 0.1)]
      .filter((f) => f.level === owner.level)
      .map((f) => ({ kind: f.kind, ring: f.points.map(local) }));
    if (zebra) rows++;
    else stops++;
    if (zebra && faces.some((f) => f.kind !== m.kind && areaOf(f.ring, -width / 2, width / 2, half) > 0.0001))
      warn("conflict", "paint crosses a zebra or the space between bars");
    const n = Math.round(width / step + 0.5);
    for (let i = 0; i < n; i++) {
      const left = -width / 2 + i * step;
      const ratio =
        faces.reduce((s, f) => (f.kind === m.kind ? s + areaOf(f.ring, left, left + step / 2, half) : s), 0) / ((depth * step) / 2);
      if (zebra) bars++;
      minCoverage = Math.min(ratio, minCoverage);
      if (ratio < 0.98 || ratio > 1.002) warn("coverage", `${m.kind} ${i + 1}, ${(ratio * 100).toFixed(1)}% painted`);
    }
    if (!zebra || (inRoadCoordinates && Math.abs(across[0]) < 0.01)) continue;
    for (const sign of [-1, 1]) {
      const p = plus(at, across, (sign * width) / 2),
        d = minus(plus(p, across, sign), p);
      const end: Segment = [plus(p, along, -half), plus(p, along, half)];
      let from = p,
        to = p,
        gap = Infinity,
        reach = Infinity;
      for (const e of kerbs.near(p, half + 5)) {
        if (e.level !== owner.level || e.material !== (owner.surface ?? "asphalt") + ":" + family(owner)) continue;
        const edge = e.points;
        const consider = (a: XY, b: XY) => {
          const h = dist(a, b);
          if (h < gap && exposed(e, b)) {
            gap = h;
            from = a;
            to = b;
          }
        };
        for (const a of end) consider(a, closest(a, edge));
        for (const b of edge) consider(closest(b, end), b);
        const v = minus(edge[1], edge[0]),
          w = minus(edge[0], p),
          det = cross(d, v);
        if (Math.abs(det) < 1e-9) continue;
        const t = cross(w, v) / det,
          u = cross(w, d) / det;
        if (u >= 0 && u <= 1 && t >= 0 && t < reach && exposed(e, plus(p, d, t))) reach = t;
      }
      if (!Number.isFinite(gap) || gap > 0.55 || gap < 0.06 || reach > 2.4)
        warn("landing", `End ${sign}, check kerb and centre ray (${reach.toFixed(2)} m)`, Number.isFinite(gap) ? gap : null);
      if (Number.isFinite(gap)) measurements.push([...from, ...to, gap].map(rounded));
      maxSetback = Math.max(maxSetback, gap);
      maxReach = Math.max(maxReach, reach);
    }
  }
  return {
    report: {
      rows,
      bars,
      stops,
      minCoverage: Math.round(minCoverage * 1e6) / 1e6,
      ends: measurements.length,
      maxSetback: rounded(maxSetback),
      maxReach: rounded(maxReach),
      issues,
    },
    measurements,
  };
}

// A curved road's bars are straight in its own coordinates. Reproject
// decoded triangles into that plane for the same tests as the area mesh.
// Rotated transverse rumble strips do not lead to pedestrian landings.
export function axialReview(doc: RoadDescription, back: ReturnType<typeof opened>[]) {
  const issues: Warning[] = [];
  let rows = 0,
    bars = 0,
    stops = 0;
  for (const road of doc.roads) {
    const marks = road.marks?.filter((m) => m.kind === "crosswalk" || m.kind === "stop-line");
    if (!marks?.length) continue;
    const decks: PaintDeck[] = [];
    let from = Infinity,
      to = -Infinity;
    for (const data of back)
      if (data.tile.zoom === 16)
        for (const o of data.tile.objects) {
          if (o.kind !== "deck" || o.road !== road.id) continue;
          const positions: number[] = [];
          for (let i = 0; i < o.uv.length; i += 2) {
            const u = o.uv[i]!,
              v = o.uv[i + 1]!;
            positions.push(u, v, 0);
            from = Math.min(from, v);
            to = Math.max(to, v);
          }
          const faces = paintFaces({ ...o, positions }, data);
          decks.push({
            road: road.id,
            level: o.level,
            material: o.material,
            triangles: o.triangles,
            fragment: o.fragment,
            positions,
            faces,
          });
        }
    if (!decks.length) continue;
    const area: Area = {
      id: road.id,
      level: road.level,
      surface: road.surface,
      z: 0,
      ring: [],
      marks: marks.filter((m) => m.v >= from && m.v <= to),
    };
    const part = walkReview({ ...doc, areas: [area] }, decks, [], true).report;
    const shape = new Shape(road);
    for (const issue of part.issues) {
      const p = shape.at(...issue.at);
      issues.push({ ...issue, at: [p.x, p.y], road: road.id });
    }
    rows += part.rows;
    bars += part.bars;
    stops += part.stops;
  }
  return { rows, bars, stops, issues };
}
