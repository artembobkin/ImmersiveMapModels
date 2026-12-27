// Fit the full rectangle between kerbs, splitting it at pedestrian
// refuges. A centre line alone would let the corner bars run off the road.
import { type XY } from "../../roads/Curves.ts";
import { type Area, type Mark, readRoads } from "../../roads/Description.ts";
import { Plane } from "../../roads/Plane.ts";
import { most } from "../../roads/RoadTile.ts";
import { contains, intersection, polygonArea, unaryUnion, type Polygon } from "../../generator/geometry/Planar.ts";
import { p2, type P2 } from "../../generator/Vec.ts";
import { axes, checked, zebra } from "./Author.ts";
import { type Args, type Document, coord, made, outline } from "./Job.ts";
import { outlineOf, type Survey } from "./Survey.ts";

const xy = (p: P2): XY => [p.x, p.y];
export const geom = (a: Area) => outlineOf(a.ring, a.holes);
function frame(a: XY, b: XY) {
  const len = Math.hypot(a[0] - b[0], a[1] - b[1]);
  if (len < 0.3) throw new Error("The guide needs two distinct ends at the kerbs.");
  const x = (b[0] - a[0]) / len,
    y = (b[1] - a[1]) / len;
  return {
    turn: (Math.atan2(-y, x) * 180) / Math.PI,
    len,
    at: (p: P2): XY => [(p.x - a[0]) * x + (p.y - a[1]) * y, (p.y - a[1]) * x - (p.x - a[0]) * y],
    world: (t: number, v = 0): XY => [a[0] + t * x - v * y, a[1] + t * y + v * x],
  };
}

// Collect the projection of every kerb inside the band. Its complement
// consists of intervals that either fit at full depth or are wholly off-road.
function spans(p: Polygon, axis: ReturnType<typeof frame>, depth: number) {
  const d = depth / 2,
    cuts: [number, number][] = [];
  for (const ring of [p.outer, ...p.holes]) {
    const pts = ring.map(axis.at);
    pts.forEach(([x, y], i) => {
      const [u, v] = pts[(i + 1) % pts.length]!;
      if (Math.min(y, v) > d || Math.max(y, v) < -d) return;
      const at = (h: number) => (y === v ? x : x + (u - x) * Math.min(1, Math.max(0, (h - y) / (v - y))));
      const [a, b] = y === v ? [x, u] : [at(-d), at(d)];
      cuts.push([Math.min(a, b), Math.max(a, b)]);
    });
  }
  const out: [number, number][] = [];
  let prev = -Infinity;
  for (const [left, right] of cuts.sort((a, b) => a[0] - b[0])) {
    if (
      left - prev > 2.7 &&
      prev > -Infinity &&
      left > 0 &&
      prev < axis.len &&
      Math.min(left, axis.len) - Math.max(prev, 0) > 0.5 * (left - prev) &&
      contains(p, p2(...axis.world((left + prev) / 2)))
    )
      out.push([prev, left]);
    prev = Math.max(prev, right);
  }
  return out;
}

export function markFootprint(a: Area, m: Mark) {
  const t = ((m.turn ?? 0) * Math.PI) / 180,
    c = Math.cos(t),
    s = Math.sin(t),
    [w, h] = m.size,
    frame = axes(a);
  return outlineOf(
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([x, y]) => frame.xy([m.u + (x! * w * c + y! * h * s) / 2, m.v + (y! * h * c - x! * w * s) / 2])),
  );
}
const touches = (a: Polygon, b: Polygon) => intersection([a], [b]).some((p) => polygonArea(p) > 0.0001);

// The engine's fixed mark array is per fragment. Divide a busy draft in
// metres and carry a straddling symbol into *both* frames. No paper-thin
// duplicate decks and no second mesh for the stripes.
function divide(area: Area, depth = 0): Area[] {
  const marks = area.marks ?? [];
  if (marks.length <= most.marks) return [area];
  if (depth >= 12 || Array.isArray(area.z) || area.lines?.length || area.hatches?.length)
    throw new Error(`${area.id} needs separate surfaces. More than ${most.marks} marks in one fragment.`);
  const centre = marks.map((m) => axes(area).xy([m.u, m.v]));
  const span = (i: 0 | 1) => Math.max(...centre.map((p) => p[i])) - Math.min(...centre.map((p) => p[i]));
  const i = span(0) > span(1) ? 0 : 1;
  if (span(i) < 0.5) throw new Error(`Overlapping symbols on ${area.id}.`);
  const order = centre.map((p) => p[i]).sort((a, b) => a - b),
    mid = Math.floor(order.length / 2),
    at = (order[mid - 1]! + order[mid]!) / 2;
  const ext = ([x, y]: XY) => [i ? y : x, i ? x : y] as XY;
  const pts = area.ring.map(ext),
    lo = Math.min(...pts.map((p) => p[0])) - 1,
    hi = Math.max(...pts.map((p) => p[0])) + 1;
  const b = Math.min(...pts.map((p) => p[1])) - 1,
    t = Math.max(...pts.map((p) => p[1])) + 1;
  const pieces = (
    [
      [lo, at],
      [at, hi],
    ] as XY[]
  ).flatMap(([l, r]) => intersection([geom(area)], [outlineOf([ext([l, b]), ext([r, b]), ext([r, t]), ext([l, t])])]));
  if (pieces.length < 2) throw new Error(`Could not subdivide ${area.id} for more marks.`);
  return pieces.flatMap((p, j) =>
    divide(
      {
        ...area,
        id: `${area.id}-${j + 1}`,
        ring: p.outer.map(xy),
        holes: p.holes.map((h) => h.map(xy)),
        marks: marks.filter((m) => touches(p, markFootprint(area, m))),
      },
      depth + 1,
    ),
  );
}

export function across(model: Document, args: Args, frameBox?: readonly XY[]) {
  const given = args["across"];
  if (!Array.isArray(given) || given.length !== 2) throw new Error("Give across as two points between sidewalks, in metres.");
  const axis = frame(coord(given[0]), coord(given[1])),
    depth = checked(args["depth"] ?? 3.05, 1, 9, "depth");
  const areas = (readRoads(model).road.areas ?? []).filter(
    (a) => a.level === (args["level"] ?? 0) && (args["id"] ? a.id === args["id"] : (a.surface ?? "asphalt") === "asphalt"),
  );
  if (!areas.length) throw new Error("No surface area at this level. For an axial road give id and v.");
  const rows = unaryUnion(areas.map(geom)).flatMap((p) => spans(p, axis, depth));
  if (!rows.length) throw new Error("No full-width crossing fits here. Check the endpoints, level and the nearby kerbs.");
  const added = new Map<string, Mark[]>();
  for (const [left, right] of rows) {
    // A survey is cut to its work area. Its artificial edge cannot be used
    // as a pavement, even if a row of full bars would fit up to it.
    if (frameBox?.length) {
      const [w, s] = frameBox[0]!,
        [e, n] = frameBox[2]!;
      for (const end of [left, right])
        for (const side of [-depth / 2, depth / 2]) {
          const [x, y] = axis.world(end, side);
          if (x <= w + 0.04 || x >= e - 0.04 || y <= s + 0.04 || y >= n - 0.04)
            throw new Error("Crossing reaches the edge of the survey. Include both pavements before fitting its bars.");
        }
    }
    const p = axis.world((left + right) / 2);
    if (left < -3 || right > axis.len + 3) throw new Error("The guide ends well inside a road. Move it closer to the kerbs.");
    for (const a of areas) {
      const { angle, uv } = axes(a),
        [u, v] = uv(p);
      const mark = {
        ...zebra(right - left, u, v, axis.turn - (angle * 180) / Math.PI, depth),
        status: "assumed",
        why: "Whole bars fitted between kerbs along the walking direction.",
      };
      const shape = markFootprint(a, mark);
      if (!touches(geom(a), shape)) continue;
      if (a.marks?.some((m) => touches(markFootprint(a, m), shape))) throw new Error(`There is a mark in the way on ${a.id}.`);
      added.set(a.id, [...(added.get(a.id) ?? []), mark]);
    }
  }
  if (!added.size) throw new Error("Could not locate the crossing on its surfaces.");
  model.areas = model.areas!.flatMap((a) => {
    const marks = added.get(a.id);
    if (!marks) return [a];
    const piece = { ...a, marks: [...(a.marks ?? []), ...marks] };
    return made(a).generated === "survey" ? divide(piece) : [piece];
  });
  return rows.length;
}

export function traceCrossings(model: Document, survey: Survey) {
  const skipped: { guide: string; why: string }[] = [];
  const box = outline(survey.cells, new Plane(...model.origin));
  let laid = 0;
  for (const g of survey.guides.filter((g) => g.role === "crossing")) {
    const tags = g.tags;
    if (
      !["zebra", "ladder", "lines:paired", "yes"].includes(tags["crossing:markings"] ?? "") &&
      tags.crossing !== "zebra" &&
      tags["crossing_ref"] !== "zebra"
    ) {
      skipped.push({ guide: g.id, why: "Check the markings in a photo." });
      continue;
    }
    try {
      laid += across(model, { across: [g.points[0], g.points.at(-1)] }, box);
    } catch (e) {
      skipped.push({ guide: g.id, why: (e as Error).message });
    }
  }
  return { laid, skipped };
}
