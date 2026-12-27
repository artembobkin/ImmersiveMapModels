// Proof sheet and machine-readable measurements. Geometry comes from the
// decoded IMRD stream; only the identity of paired strokes needs the source.
import { Along, type XY } from "./Curves.ts";
import type { LineOf, RoadDescription, End } from "./Description.ts";
import { type SurfaceObject, paintFrame } from "./Build.ts";
import { crosswalkStep } from "./Pack.ts";
import { paintTile } from "./Paint.ts";
import { shapesOf, type Shape } from "./Shape.ts";

type Readback = Parameters<typeof paintTile>[0];
type Issue = { kind: "gap" | "phase" | "join" | "bar"; road: string; lines: string[]; at: XY; metres: number | null };
type Hit = { x: number; y: number; phase: number; period: number };
const mm = (v: number) => Math.round(v * 1000) / 1000;
const distance = (x: number, y: number) => Math.hypot(x, y);
const cycle = (x: number, period: number) => (period ? Math.abs(x - Math.round(x / period) * period) : 0);

// A cut can cross the axis obliquely. Do not compare u at the two
// nominal endpoints: even a straight line can miss by several decimetres.
function hit(s: Shape, end: End, name: string, pieces: SurfaceObject[], d: RoadDescription): Hit | undefined {
  const line = s.road.lines!.find((l) => l.id === name)!,
    style = d.styles[line.style]!;
  const ref = new Along(line.u.map(([v, is]) => ({ v, is })));
  const row = s[end].points,
    a = row[0]!,
    b = row.at(-1)!;
  const slope = (b.v - a.v) / (b.u - a.u);
  const onCut = (u: number, v: number) => Math.abs(v - a.v - slope * (u - a.u)) < 0.002;
  let best: Hit | undefined,
    error = 0.055;
  for (const { uv, positions, triangles, lines } of pieces) {
    for (let i = 0; i < triangles.length; i++) {
      const j = triangles[i]!,
        k = triangles[i % 3 === 2 ? i - 2 : i + 1]!;
      const u = uv[2 * j]!,
        v = uv[2 * j + 1]!,
        u2 = uv[2 * k]!,
        v2 = uv[2 * k + 1]!;
      if (!onCut(u, v) || !onCut(u2, v2)) continue;
      for (const l of lines) {
        const rate = (l.u1 - l.u0) / (l.v1 - l.v0),
          denom = u2 - u - rate * (v2 - v);
        if (Math.abs(denom) < 1e-8) continue;
        const t = (l.u0 + rate * (v - l.v0) - u) / denom,
          station = v + t * (v2 - v);
        if (t < -1e-5 || t > 1.00001 || station < l.v0 - 1e-4 || station > l.v1 + 1e-4) continue;
        const delta = Math.abs(u + (u2 - u) * t - ref.at(station));
        if (delta >= error) continue;
        const at = (m: number) => positions[3 * j + m]! * (1 - t) + positions[3 * k + m]! * t;
        error = delta;
        best = { x: at(0), y: at(1), phase: station + l.phase, period: (style.dash ?? 0) + (style.gap ?? 0) };
      }
    }
  }
  return best;
}

export function reviewPaint(d: RoadDescription, tiles: readonly Readback[]) {
  const { shapes, phases } = shapesOf(d);
  const issues: Issue[] = [];
  const surfaces = new Map<string, SurfaceObject[]>();
  const sheets = tiles
    .filter((t) => t.tile.zoom === 16)
    .map((t) => {
      for (const o of t.tile.objects) {
        if (o.kind !== "deck") continue;
        const list = surfaces.get(o.road) ?? [];
        list.push(o);
        surfaces.set(o.road, list);
      }
      return paintTile(t);
    });
  const joins = [];
  const reached = ([id, name]: LineOf, end: End) => hit(shapes.get(id)!, end, name, surfaces.get(id) ?? [], d);
  for (const j of d.joints ?? [])
    for (const { from, to } of j.lines ?? []) {
      if (!surfaces.has(from[0]) || !surfaces.has(to[0])) continue;
      const p = reached(from, "end"),
        q = reached(to, "start");
      const gap = p && q ? distance(p.x - q.x, p.y - q.y) : null;
      const phase = p && q ? cycle(p.phase - q.phase, p.period) : null;
      joins.push({ from, to, gap, phase });
      if (gap === null || phase === null || gap > 0.02 || phase > 0.005) {
        const point = p ?? q ?? shapes.get(from[0])!.end.points[0]!.p;
        issues.push({
          kind: "join",
          road: from[0],
          lines: [from[1], to.join("/")],
          at: [point.x, point.y],
          metres: gap === null || phase === null ? null : mm(Math.max(gap, phase)),
        });
      }
    }
  // Source-level hints. Only look for neighbours that can be mistaken for
  // one stripe. An intentional interruption is possible, so report these
  // for inspection rather than inventing a connection in the compiler.
  for (const s of shapes.values()) {
    const r = s.road,
      lines = r.lines ?? [];
    if (!surfaces.has(r.id)) continue;
    for (const l of lines)
      for (const k of lines) {
        if (l === k || l.style !== k.style) continue;
        const style = d.styles[l.style]!;
        const [start, u] = k.u[0]!,
          [end, w] = l.u.at(-1)!;
        const note = (kind: Issue["kind"], metres: number) => {
          const p = s.at(u, start);
          issues.push({ kind, road: r.id, lines: [l.id, k.id], at: [p.x, p.y], metres: mm(metres) });
        };
        if (!style.dash) {
          if (Math.abs(start - end) <= 2.5 && Math.abs(u - w) <= 1.15 && distance(start - end, u - w) > 0.05)
            note("gap", distance(start - end, u - w));
        } else if (l.id < k.id && Math.abs(l.u[0]![0] - start) < 0.1 && Math.min(end, k.u.at(-1)![0]) - start > 40) {
          const separation = Math.abs(l.u[0]![1] - u);
          if (separation < 2.4 || separation > 5) continue;
          const diff = cycle(phases.get(r.id + "/" + l.id)! - phases.get(r.id + "/" + k.id)!, style.dash + style.gap!);
          if (diff > 0.02) note("phase", diff);
        }
      }
  }
  // Detect short final bars in the declared symbol. Completeness on a
  // street made of several polygons is checked on their union by the pilot.
  for (const r of [...d.roads, ...(d.areas ?? [])])
    for (const m of r.marks ?? []) {
      if (m.kind !== "crosswalk" || !surfaces.has(r.id)) continue;
      const period = m.step ?? crosswalkStep,
        rest = m.size[0] % period;
      if (rest < 0.0002 || rest >= period / 2 - 0.0002) continue;
      const s = shapes.get(r.id),
        p = s?.at(m.u, m.v);
      // A road has a shape to place its mark by, and an area the frame of its paint.
      const at: XY = p ? [p.x, p.y] : paintFrame("paintAxis" in r ? r : {}).place(m.u, m.v);
      issues.push({ kind: "bar", road: r.id, lines: [], at, metres: mm(rest) });
    }
  const counts = sheets.map(({ decks, ...row }) => ({ ...row, withPaint: row.triangles + row.paintTriangles }));
  const report = { id: d.id, origin: d.origin, units: "metres", zoom: 16, tiles: counts, joins, issues };
  return { report, sheets };
}
