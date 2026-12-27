// Ground streets meet in one pavement. Give a straight approach its own
// paint coordinates without adding a second deck or modelling every dash.
// A slot in the asphalt is replaced by the same polygon at the same height.
// This leaves all kerbs, junctions, islands and crossing symbols untouched.
import { area, difference, intersection, polygonArea, type Polygon } from "../../generator/geometry/Planar.ts";
import { paintFrame } from "../../roads/Build.ts";
import type { XY } from "../../roads/Curves.ts";
import { readRoads, type Area } from "../../roads/Description.ts";
import { most } from "../../roads/RoadTile.ts";
import { checked, named } from "./Author.ts";
import { geom, markFootprint } from "./Crossings.ts";
import { coord, rounded, type Args, type Document, type Made } from "./Job.ts";
import { outlineOf, type Guide, type Survey } from "./Survey.ts";

type Window = [start: number, end: number];
interface Stroke {
  u: number;
  style: string;
}
interface Path {
  id: string;
  points: XY[];
  strokes: Stroke[];
  source?: string;
}
interface Slot {
  mask: Polygon;
  part: Area;
}
type Auto = Area & Made;
const ground = (a: Auto) => a.generated === "survey" && a.surface === "asphalt" && a.level === 0 && a.z === 0;
const laneGuide = (g: Guide) => g.role === "ground" && !g.area && g.surface === "asphalt";

function approach(g: Guide, middle: string, leftHand: boolean): Path | undefined {
  const { oneway, lanes, width } = g;
  if (lanes < 2 || lanes > most.lines + 1 || width < 2.35 * lanes) return;
  const forward = Number(g.tags["lanes:forward"] ?? lanes / 2);
  if (!oneway && (!Number.isInteger(forward) || forward < 1 || forward >= lanes || Number(g.tags["lanes:both_ways"] ?? 0))) return;
  const partition = oneway ? -1 : leftHand ? forward : lanes - forward;
  const strokes = Array.from({ length: lanes - 1 }, (_, i) => ({
    style: i + 1 === partition ? middle : "divider",
    u: rounded(((i + 1) / lanes - 0.5) * width),
  }));
  return { id: g.id, points: g.points, strokes, source: g.id };
}

function free(length: number, cuts: Window[], minimum: number): Window[] {
  const out: Window[] = [];
  let start = 0;
  for (const [a, b] of cuts.sort((a, b) => a[0] - b[0])) {
    if (b <= 0 || a >= length) continue;
    if (a - start >= minimum) out.push([start, a]);
    start = Math.max(start, b);
  }
  if (length - start >= minimum) out.push([start, length]);
  return out;
}

function slotsFor(path: Path, model: Document, paved: Polygon[], reserved: Polygon[], roads: Guide[], minimum: number): Slot[] {
  const origin = path.points[0]!,
    end = path.points.at(-1)!;
  const paintAxis = [origin, end] as const;
  const length = Math.hypot(end[0] - origin[0], end[1] - origin[1]);
  if (length < minimum) return [];
  const { uv, place } = paintFrame({ paintAxis });
  // Stay on a surveyed straight section. Curves and tapers use the axial
  // road tool, where all the lines follow the same reference curve.
  let previous = -1;
  for (const p of path.points) {
    const [u, v] = uv(...p);
    if (Math.abs(u) > 0.28 || v <= previous) return [];
    previous = v;
  }
  const margins = path.strokes.map(({ style }) => {
    const line = model.styles[style];
    if (!line) throw new Error(`Unknown style ${style}.`);
    return Math.max(0.48, line.width + (line.pair ?? 0) / 2 + 0.15);
  });
  const lo = Math.min(...path.strokes.map((s, i) => s.u - margins[i]!));
  const hi = Math.max(...path.strokes.map((s, i) => s.u + margins[i]!));
  const mask = (a: number, b: number) => outlineOf([place(lo, a), place(hi, a), place(hi, b), place(lo, b)]);
  const cuts: Window[] = [];
  // Any kerb entering the envelope makes the whole interval unusable. Use
  // the projection of the unpaved area, not samples several metres apart.
  const all = mask(0, length);
  for (const gap of difference([all], paved)) {
    if (polygonArea(gap) < 1e-6) continue;
    const at = gap.outer.map((p) => uv(p.x, p.y)[1]);
    cuts.push([Math.min(...at) - 0.35, Math.max(...at) + 0.35]);
  }
  for (const symbol of reserved) {
    const points = symbol.outer.map((p) => uv(p.x, p.y));
    if (points.every(([u]) => u > hi + 0.5) || points.every(([u]) => u < lo - 0.5)) continue;
    const at = points.map((p) => p[1]);
    cuts.push([Math.min(...at) - 0.6, Math.max(...at) + 0.6]);
  }
  if (path.source)
    for (const other of roads) {
      if (other.id === path.source) continue;
      const reach = other.width / 2 + 1;
      let [u0, v0] = uv(...other.points[0]!);
      for (const point of other.points.slice(1)) {
        const [u, v] = uv(...point),
          du = u - u0,
          dv = v - v0;
        // Trim up to the side street on both sides of an at-grade
        // intersection. Parallel approaches and decks overhead do not count.
        if (Math.abs(du) > 0.35 * Math.hypot(du, dv) && Math.max(u0, u) >= lo - reach && Math.min(u0, u) <= hi + reach) {
          const at = (s: number) => v0 + dv * Math.max(0, Math.min(1, (s - u0) / du));
          const a = at(lo - reach),
            b = at(hi + reach);
          cuts.push([Math.min(a, b) - reach, Math.max(a, b) + reach]);
        }
        u0 = u;
        v0 = v;
      }
    }
  return free(length, cuts, minimum).map(([a, b], i) => {
    const polygon = mask(a, b);
    const part = {
      id: `paint-${path.id}-${i + 1}`,
      level: 0,
      z: 0,
      surface: "asphalt" as const,
      generated: "survey",
      stripeSource: path.id,
      ring: polygon.outer.map((p) => [p.x, p.y] as XY),
      paintAxis,
      status: "assumed",
      why: "Straight approach, spacing fitted to the local guide. Verify paint and direction against the survey.",
      lines: path.strokes.map(({ style, u }, j) => ({
        id: `stripe-${j + 1}`,
        style,
        u: [
          [a, u],
          [b, u],
        ] as XY[],
      })),
    };
    return { mask: polygon, part };
  });
}

export function paintGround(model: Document, survey: Survey, args: Args) {
  const middle = named(args["middle"] ?? "double");
  const paths: Path[] = [],
    skipped: { guide: string; why: string }[] = [];
  const roads = survey.guides.filter(laneGuide);
  if (args["points"] !== undefined) {
    const pts = args["points"];
    if (!Array.isArray(pts) || pts.length < 2) throw new Error("Give at least two positions in the ground plane.");
    paths.push({ id: named(args["id"]), points: pts.map(coord), strokes: [{ style: named(args["style"]), u: 0 }] });
  } else {
    const names = args["guides"];
    if (names !== undefined && !Array.isArray(names)) throw new Error("Use a list of guide ids.");
    const picked = names
      ? names.map((id) => {
          const g = roads.find((r) => r.id === id);
          if (!g) throw new Error(`${id} is not a ground asphalt centreline.`);
          return g;
        })
      : roads.filter((g) => Number(g.tags.lanes) > 1);
    const exclude = new Set((args["exclude"] ?? []) as string[]);
    for (const g of picked)
      if (!exclude.has(g.id)) {
        const path = approach(g, middle, args["leftHand"] === true);
        if (path) paths.push(path);
        else skipped.push({ guide: g.id, why: "Confirm lane count, width and directional split." });
      }
  }
  if (!paths.length) return { sections: 0, lines: 0, skipped };
  const minimum = checked(args["minimum"] ?? (args["points"] ? 1 : 9), 0.5, 100, "minimum length");
  const source = (readRoads(model).road.areas ?? []).filter(ground);
  const bases = source.filter((a: Auto) => !a.stripeSource);
  if (!bases.length) throw new Error("Run trace_ground first. Only surveyed ground asphalt is painted here.");
  if (bases.some((a) => a.hatches?.length || a.lines?.length))
    throw new Error("This surface already has custom paint. Preserve it with set_part.");
  const paved = bases.map(geom);
  const reserved = source.flatMap((a) => (a.marks ?? []).map((m) => markFootprint(a, m)));
  const made: Slot[] = [];
  const previous = new Set(source.map((a: Auto) => a.stripeSource));
  for (const path of paths) {
    if (previous.has(path.id)) {
      skipped.push({ guide: path.id, why: "Already painted." });
      continue;
    }
    const slots = slotsFor(path, model, paved, reserved, roads, minimum);
    if (!slots.length) {
      skipped.push({ guide: path.id, why: "No clear straight section. Check the kerbs, curves and intersection limits." });
      continue;
    }
    made.push(...slots);
    for (const slot of slots) reserved.push(slot.mask);
    previous.add(path.id);
  }
  if (made.length) {
    const slots = made.map((p) => p.mask);
    const before = area(paved);
    let after = area(slots);
    const byId = new Map(bases.map((a, i) => [a.id, { a, p: paved[i]! }]));
    const replacement = model.areas!.flatMap((item) => {
      const base = byId.get(item.id);
      if (!base || !intersection([base.p], slots).length) return [item];
      return difference([base.p], slots).map((p, i) => ({
        ...item,
        id: i ? item.id + "-split-" + i : item.id,
        ring: p.outer.map((q) => [q.x, q.y] as XY),
        holes: p.holes.map((h) => h.map((q) => [q.x, q.y] as XY)),
        marks: item.marks?.filter((_, j) => intersection([p], [markFootprint(base.a, base.a.marks![j]!)]).length > 0),
      }));
    });
    after += area(replacement.filter((a: Auto) => ground(a) && !a.stripeSource).map(geom));
    if (Math.abs(after - before) > 0.002)
      throw new Error("Paint would change the visible area of the street. Check the requested lines.");
    model.areas = [...replacement, ...made.map((p) => p.part)];
  }
  return { sections: made.length, lines: made.reduce((n, s) => n + s.part.lines!.length, 0), skipped };
}
