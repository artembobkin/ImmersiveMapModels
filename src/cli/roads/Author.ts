// Editing tools for the small, repeated decisions. The JSON remains the
// authority: hand-written joints, bridge parts and surveyed sections work too.
import type { XY } from "../../roads/Curves.ts";
import { ReferenceLine } from "../../roads/Curves.ts";
import { readRoads, type Road, type Area, type Mark, type PaintedLine } from "../../roads/Description.ts";
import { buildRoads, paintFrame } from "../../roads/Build.ts";
import { roomFor } from "./Piers.ts";
import { most } from "../../roads/RoadTile.ts";
import { Shape } from "../../roads/Shape.ts";
import { type Args, type Document, coord, made, rounded } from "./Job.ts";

export const groups = ["roads", "areas", "structures", "bridges", "joints", "observations"] as const;

export function named(id: unknown): string {
  if (typeof id !== "string" || !id.trim() || /[\u0000-\u001f]/.test(id) || id.length > 160)
    throw new Error("Give a short, stable id for this part.");
  return id;
}

export function edit(model: Document, args: Args): void {
  const group = groups.find((s) => s === args["section"]);
  if (!group) throw new Error(`Use section ${groups.join(", ")} and a value with its id, or remove with id.`);
  const raw = args["value"];
  const value = typeof raw === "string" ? (JSON.parse(raw) as { id: string }) : (raw as { id: string });
  const remove = args["remove"] === true;
  const id = named(remove ? args["id"] : value?.id);
  const list = (model[group] ??= []) as { id: string }[];
  const before = list.findIndex((o) => o.id === id);
  if (remove) {
    if (before < 0) throw new Error(`No ${group} part named ${id}.`);
    list.splice(before, 1);
  } else if (before < 0) list.push(value);
  else list[before] = value;
}

export function checked(x: unknown, min: number, max: number, label: string) {
  if (typeof x !== "number" || !Number.isFinite(x) || x < min || x > max) throw new Error(`Give ${label} between ${min} and ${max}.`);
  return x;
}

// Start with the dimensions of this road, not a strip of fixed width. The
// length is that of the compiled curve, shared by the paint and profile.
export function lay(model: Document, args: Args) {
  const points = (args["points"] as unknown[])?.map(coord);
  if (!points || points.length < 2) throw new Error("Give points as at least two pairs in the project plane.");
  const id = named(args["id"]),
    lanes = checked(args["lanes"] ?? 2, 1, 12, "lanes"),
    oneway = args["oneway"] === true;
  if (!Number.isInteger(lanes)) throw new Error("Give a whole number of lanes.");
  const surface = args["surface"] ?? "asphalt",
    vehicular = surface === "asphalt" || surface === "concrete";
  const width = checked(args["width"] ?? (vehicular ? lanes * 3.5 + 0.8 : 3.5), 1, 100, "width (metres)");
  const line = points.length === 2 ? points.map((to) => ({ to })) : [{ to: points[0]! }, { through: points.slice(1) }];
  const length = new ReferenceLine(line).length,
    ground = readRoads(model).road.ground.z;
  const height = checked(args["height"] ?? 0, 0, 500, "height over the map");
  const level = checked(args["level"] ?? (height ? 1 : 0), -127, 127, "level");
  const spacing = checked(args["piers"] ?? 0, 0, 500, "pier spacing");
  if (spacing && (spacing < 6 || height < 2 || surface === "tunnel"))
    throw new Error("Piers need at least 6 m spacing and an elevated deck at least 2 m high.");
  const status = {
    status: "assumed",
    why: String(args["why"] ?? "Draft dimensions and regular lane spacing, check against the survey."),
  };
  const lines: PaintedLine[] = [];
  const stripe = (name: string, u: number, style: string) => {
    if (!model.styles[style]) throw new Error(`Define the ${style} style first.`);
    lines.push({
      id: name,
      style,
      u: [
        [0, rounded(u)],
        [length, rounded(u)],
      ],
    });
  };
  if (vehicular && args["paint"] !== false) {
    if (lanes + 1 > most.lines)
      throw new Error("Split this wide roadway into separate carriageways or use paint=false and lay out the lines with set_part.");
    stripe("left", 0.28 - width / 2, oneway ? "yellow" : "edge");
    for (let i = 1; i < lanes; i++) stripe(`lane-${i}`, width * (i / lanes - 0.5), !oneway && i * 2 === lanes ? "double" : "divider");
    stripe("right", width / 2 - 0.28, "edge");
  }
  const road = {
    id,
    level,
    kind: height ? "bridge" : "carriageway",
    surface,
    line,
    ...status,
    profile: args["profile"] ?? [{ v: 0, z: ground + height }],
    sections: [{ v: 0, left: -width / 2, right: width / 2 }],
    lines,
    ...(height && surface !== "tunnel"
      ? { body: { thickness: Math.min(1, height / 2), rounded: !!args["rounded"], rails: ["left", "right"] } }
      : {}),
  };
  edit(model, { section: "roads", value: road });
  // Re-laying the same axis only replaces the supports this command owns.
  model.structures = (model.structures ?? []).filter((p) => !(p.under === id && made(p).generated === "lay"));
  let moved = 0,
    omitted = 0;
  if (spacing) {
    const count = Math.floor(length / spacing),
      read = readRoads(model);
    const clash = roomFor(read.road, buildRoads(read, true).tiles);
    let last = -Infinity;
    for (let i = 0; i < count; i++) {
      const v = length / 2 + (i - (count - 1) / 2) * spacing;
      const pier = {
        id: `${id}-pier-${i + 1}`,
        generated: "lay",
        kind: "pier" as const,
        under: id,
        ...status,
        size: [Math.min(width * 0.28, 2.2), 1.15] as XY,
        from: 16 as const,
        cap: { width: width * 0.74, height: 0.64 },
      };
      const offsets = [0, ...Array.from({ length: Math.floor(spacing * 0.4) }, (_, i) => [i + 1, -i - 1]).flat()];
      const hit = offsets.find((d) => v + d - last >= spacing * 0.52 && !clash({ ...pier, v: v + d }));
      if (hit === undefined) {
        omitted++;
        continue;
      }
      if (hit) moved++;
      last = v + hit;
      edit(model, { section: "structures", value: { ...pier, v: rounded(last) } });
    }
  }
  return `${id}, ${rounded(length)} m. ${moved} pier(s) moved, ${omitted} omitted for clearance. Check its grade and the clear space around the piers with section and render_view.`;
}

export function axes(area: Area) {
  const [o, p] = area.paintAxis ?? [
      [0, 0],
      [0, 1],
    ],
    angle = Math.atan2(p[0] - o[0], p[1] - o[1]);
  const frame = paintFrame(area);
  return { angle, uv: (p: XY) => frame.uv(...p), xy: (p: XY) => frame.place(...p) };
}

export function zebra(width: number, u: number, v: number, turn = 0, depth = 3.05): Mark {
  const free = width - 0.56;
  if (free < 2.1) throw new Error("The landing is too short for three bars.");
  const n = Math.max(3, Math.round(free / 1.18 + 0.5)),
    step = Math.floor((free / (n - 0.5)) * 5000) / 5000;
  return { kind: "crosswalk", size: [(n - 0.5) * step, depth], step, u, v, turn, from: 16 };
}

function breakLines(lines: PaintedLine[], lo: number, hi: number) {
  return lines.flatMap((l) => {
    const first = l.u[0]!,
      last = l.u.at(-1)!;
    if (last[0] <= lo || first[0] >= hi) return [l];
    const at = (v: number): XY => {
      const i = l.u.findIndex((p) => p[0] >= v),
        a = l.u[i - 1]!,
        b = l.u[i]!;
      return [v, a[1] + ((v - a[0]) * (b[1] - a[1])) / (b[0] - a[0])];
    };
    const parts: PaintedLine[] = [];
    if (first[0] + 0.1 < lo) parts.push({ ...l, u: [...l.u.filter((p) => p[0] < lo), at(lo)] });
    if (last[0] - 0.1 > hi)
      parts.push({ ...l, id: parts.length ? `${l.id}-after-${rounded(hi)}` : l.id, u: [at(hi), ...l.u.filter((p) => p[0] > hi)] });
    return parts;
  });
}

export function crossing(model: Document, args: Args) {
  const id = named(args["id"]),
    doc = readRoads(model).road,
    road = doc.roads.find((r) => r.id === id);
  if (!road || road.kind === "tunnel" || road.surface === "tunnel")
    throw new Error("Give the id of a surface road. For a junction use the across guide on an area.");
  const shape = new Shape(road),
    depth = checked(args["depth"] ?? 3.05, 1, 9, "crossing depth");
  const v = checked(args["v"], depth / 2 + 0.05, shape.line.length - depth / 2 - 0.05, "station v");
  let left = -Infinity,
    right = Infinity;
  const stations = [...road.sections.map((s) => s.v).filter((t) => Math.abs(v - t) < depth / 2), v - depth / 2, v, v + depth / 2];
  for (const at of stations) {
    left = Math.max(left, shape.left.at(at));
    right = Math.min(right, shape.right.at(at));
  }
  const marks = [zebra(right - left, (right + left) / 2, v, 0, depth)];
  let lo = v - depth / 2 - 0.5,
    hi = v + depth / 2 + 0.5;
  const stop = args["stop"] ?? "none";
  if (!["none", "both", "forward", "back"].includes(String(stop))) throw new Error("Use stop forward, back, both or none.");
  for (const side of [1, -1]) {
    if (stop !== "both" && stop !== (side === 1 ? "forward" : "back")) continue;
    const t = v - side * (depth / 2 + 1.65);
    if (t < 0.4 || t > shape.line.length - 0.4) throw new Error("There is no room for the stop line.");
    const a = shape.left.at(t),
      b = shape.right.at(t),
      full = args["oneway"] === true;
    marks.push({
      kind: "stop-line",
      u: (a + b) / 2 + (full ? 0 : (side * (b - a)) / 4),
      v: t,
      size: [(b - a) / (full ? 1 : 2) - 0.5, 0.45],
    });
    lo = Math.min(lo, t - 0.45);
    hi = Math.max(hi, t + 0.45);
  }
  if ((road.marks ?? []).some((m) => m.v + m.size[1] / 2 > lo && m.v - m.size[1] / 2 < hi))
    throw new Error("This crossing would run into an existing mark.");
  const result = model.roads.find((r) => r.id === id)!;
  const basis = { status: "assumed", why: "Fitted to the surveyed street width, with space for the crossing." };
  // Keep measured lines and their observation references verbatim if
  // the crossing did not affect them. Only cuts are new estimates.
  result.lines = (road.lines ?? []).flatMap((line, i) => {
    const cuts = breakLines([line], lo, hi);
    const source = result.lines![i]!;
    if (cuts.length === 1 && cuts[0] === line) return [source];
    return cuts.map((part) => ({ ...source, ...basis, id: part.id, u: part.u }));
  });
  result.marks = [...(result.marks ?? []), ...marks.map((m) => ({ ...m, ...basis }))];
  return `${id} at ${v} m, ${Math.round(marks[0]!.size[0] / marks[0]!.step! + 0.5)} whole bars. Review any lines handed on by a joint.`;
}
export function section(road: Road, distance?: unknown) {
  const s = new Shape(road),
    length = s.line.length;
  const at = (v: number) => {
    const a = s.edge("left", v),
      b = s.edge("right", v),
      p = s.at(0, v);
    return {
      v: rounded(v),
      x: rounded(p.x),
      y: rounded(p.y),
      z: rounded(p.z),
      left: rounded(s.left.at(v)),
      right: rounded(s.right.at(v)),
      width: rounded(s.right.at(v) - s.left.at(v)),
      leftZ: rounded(a.z),
      rightZ: rounded(b.z),
      underside: rounded(p.z - (road.body?.thickness ?? 0)),
    };
  };
  if (distance !== undefined) return at(checked(distance, 0, length, "v"));
  const v = [
    ...new Set([
      0,
      ...road.profile.map((p) => p.v),
      ...road.sections.map((p) => p.v),
      length,
      ...Array.from({ length: 9 }, (_, i) => (length * (i + 1)) / 10),
    ]),
  ];
  return v
    .filter((t) => t >= 0 && t <= length)
    .sort((a, b) => a - b)
    .map(at);
}
