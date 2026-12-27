// A starting point for a straight suspension bridge. The result is ordinary
// editable bridge parts. Decks run in either direction, every portal follows
// their actual edges and each hanger ends on its own deck profile.
import type { BridgePart, Opening } from "../../roads/Bridge.ts";
import { readRoads } from "../../roads/Description.ts";
import { Shape } from "../../roads/Shape.ts";
import { checked, edit, named } from "./Author.ts";
import { rounded, type Args, type Document } from "./Job.ts";

export function suspend(model: Document, args: Args) {
  const doc = readRoads(model).road;
  const id = named(args["id"]),
    ids = args["carries"];
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length)
    throw new Error("Name each carried deck once in carries.");
  const existing = doc.bridges?.find((b) => b.id === id);
  if (existing?.parts.some((p) => p.replaces?.length))
    throw new Error("This bridge replaces mapped buildings. Preserve those references with set_part.");
  if (existing && args["replace"] !== true)
    throw new Error("An existing bridge would be replaced. Edit its parts or set replace=true after review.");
  const shapes = ids.map((name) => {
    const r = doc.roads.find((r) => r.id === name);
    if (!r?.body || r.kind === "tunnel" || r.surface === "tunnel") throw new Error("Expected an elevated deck for " + name + ".");
    if (r.line.length !== 2 || r.line.some((p) => !("to" in p) || p.arc) || r.sections.length !== 1)
      throw new Error("Use set_part for curved or tapering decks. This tool fits straight decks of constant width.");
    return new Shape(r);
  });
  const first = shapes[0]!,
    length = first.line.length;
  const { x, y, h } = first.line.at(0),
    end = first.line.at(length);
  const runs = shapes
    .map((shape) => {
      if (shape.road.level !== first.road.level) throw new Error("These decks must share a level.");
      const start = shape.line.at(0),
        finish = shape.line.at(shape.line.length);
      const along = (p: typeof start) => (p.x - x) * h.x + (p.y - y) * h.y;
      const offset = (p: typeof start) => (p.x - x) * h.y - (p.y - y) * h.x;
      const d = along(start) < along(finish) ? 1 : -1;
      if (
        Math.abs(offset(start) - offset(finish)) > 0.02 ||
        Math.abs(Math.min(along(start), along(finish))) > 0.02 ||
        Math.abs(Math.max(along(start), along(finish)) - length) > 0.02
      )
        throw new Error("Align the straight decks to the same two end stations, or use set_part for a custom span.");
      const t = offset(start),
        left = shape.left.at(0),
        right = shape.right.at(0);
      return {
        lo: t + Math.min(d * left, d * right),
        hi: t + Math.max(d * left, d * right),
        shape,
        z: (s: number) => shape.at(0, d === 1 ? s : length - s).z,
        slab: shape.road.body!.thickness,
      };
    })
    .sort((a, b) => a.lo - b.lo);
  const stations = args["towers"];
  if (!Array.isArray(stations) || stations.length !== 2)
    throw new Error("Give the two tower stations along the first deck in metres.");
  const a = checked(stations[0], 22, length - 62, "first tower"),
    b = checked(stations[1], a + 40, length - 22, "second tower");
  const top = checked(args["top"], 16, 500, "tower top above the map"),
    step = checked(args["step"] ?? 26, 12, 90, "suspender spacing");
  const left = runs[0]!,
    right = runs.at(-1)!,
    width = right.hi - left.lo,
    centre = (right.hi + left.lo) / 2;
  if (width < 3 || width > 80) throw new Error("Check the width of the carriageways.");
  const openings: { lo: number; hi: number }[] = [];
  for (const run of runs) {
    const previous = openings.at(-1);
    if (previous && run.lo < previous.hi - 0.01) throw new Error("The bridge decks overlap.");
    if (previous && run.lo - previous.hi < 3.4) previous.hi = run.hi;
    else openings.push({ lo: run.lo, hi: run.hi });
  }
  const parts: BridgePart[] = [];
  const depth = Math.min(10, Math.max(5, width * 0.36)),
    body = width + 8;
  const anchor = top - 3;
  const tower = (s: number, name: string) => {
    const stations = [s - depth * 0.65, s, s + depth * 0.65];
    const foot = Math.min(...runs.flatMap((r) => stations.map((t) => r.z(t) - r.slab))) - 1.3;
    const high = Math.max(...runs.flatMap((r) => stations.map(r.z)));
    if (foot < 2 || top - high < 15)
      throw new Error("Check the deck elevation and tower height. Leave room below the span and over the roadway.");
    const windows: Opening[] = openings.map(({ lo, hi }) => ({
      t: rounded((lo + hi) / 2 - centre),
      width: rounded(hi - lo + 1.35),
      from: foot - 0.1,
      spring: rounded(high + (top - high) * 0.47),
      crown: rounded(top - 5),
      bevel: 0.38,
    }));
    parts.push({
      kind: "tower",
      id: name,
      s,
      t: centre,
      material: "stone",
      openFrom: 14,
      blocks: [
        { from: 0, to: foot * 0.26, size: [body + 4, depth + 4], top: [body + 3, depth + 3], chamfer: 1.7 },
        { from: foot * 0.26, to: foot, size: [body + 2.8, depth + 2.8], top: [body + 0.5, depth + 0.5], chamfer: 1.1 },
        { from: foot, to: top - 1.1, size: [body, depth], top: [body - 1, depth - 1], openings: windows },
        { from: top - 1.1, to: top, size: [body + 0.6, depth + 0.6], chamfer: 0.55 },
        ...[left.lo - 2.15, right.hi + 2.15].map((t) => ({
          from: foot,
          to: top - 1.12,
          t: t - centre,
          size: [3.1, depth + 1.6] as const,
          top: [2.6, depth + 0.5] as const,
          chamfer: 0.4,
          drawn: 15,
        })),
      ],
    });
  };
  tower(a, "first");
  tower(b, "second");
  const between = [0, a, b, length];
  for (const [name, t, run] of [
    ["left", left.lo, left],
    ["right", right.hi, right],
  ] as const) {
    parts.push({ kind: "girder", id: "girder-" + name, from: 0, to: length, t, above: 0.32, size: [1, 1.75] });
    const ends = [
      { s: 0, t, z: run.z(0) + 0.45 },
      { tower: "first", t, z: anchor },
      { tower: "second", t, z: anchor },
      { s: length, t, z: run.z(length) + 0.45 },
    ];
    for (let i = 0; i < 3; i++) {
      const from = ends[i]!,
        to = ends[i + 1]!,
        start = between[i]!,
        finish = between[i + 1]!,
        span = finish - start;
      // Keep the cable clear of a crowned deck, including on the land spans.
      let sag = (anchor - run.z((start + finish) / 2)) * (i === 1 ? 0.75 : 0.16);
      for (let j = 1; j < 80; j++) {
        const f = j / 80;
        const above = from.z + (to.z - from.z) * f - run.z(start + span * f);
        sag = Math.min(sag, (above - 0.4) / (4 * f * (1 - f)));
      }
      if (sag < 0.4) throw new Error("The cable would meet the road. Check the deck profile, tower stations and height.");
      const cable = `cable-${name}-${i + 1}`;
      parts.push({
        id: cable,
        kind: "cable",
        from,
        to,
        sag: rounded(sag),
        thick: 1.55,
        thick15: 2.55,
        thick14: 3.85,
        section: "square",
      });
      const count = Math.max(1, Math.round(span / step));
      if (count < 3) continue;
      const interval = span / count;
      parts.push({
        id: "row-" + cable,
        kind: "hangers",
        of: cable,
        from: start + interval,
        to: finish - interval,
        step: interval,
        thick: 0.78,
        section: "square",
        at15: { every: 2, offset: 0, thick: 1.42 },
        at14: { every: 4, offset: 0, thick: 2.12 },
      });
    }
  }
  const bridge = {
    id,
    carries: ids,
    parts,
    level: first.road.level,
    axis: [
      [x, y],
      [end.x, end.y],
    ],
    status: "assumed",
    why: "Stylised suspension bridge. Check its piers, openings, tower positions, cable anchors and roadway against the references.",
  };
  edit(model, { section: "bridges", value: bridge });
  return `${id}: ${openings.length} opening(s) per tower, ${parts.length} editable parts. Check the towers from both directions, supports underneath and the z14 silhouette.`;
}
