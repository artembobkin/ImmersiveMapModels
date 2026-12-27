// A source is kept locally, with the derived guides alongside it. Coordinates
// on disk are in the author's plane. OSM elevation tags establish order only.
import { p2, type P2 } from "../../generator/Vec.ts";
import { difference, intersection, polygon, polygonArea, unaryUnion, type Polygon } from "../../generator/geometry/Planar.ts";
import { tileAt, tileName, type TileKey } from "../../map/TileGrid.ts";
import type { Feature, FeatureCollection } from "../../osm/TileOsm.ts";
import type { XY } from "../../roads/Curves.ts";
import type { DeckSurface, Area } from "../../roads/Description.ts";
import { Plane } from "../../roads/Plane.ts";
import { readJSON, writeJSON } from "../../project/Files.ts";
import type { DiskFiles } from "../Disk.ts";
import { clean, coord, digest, extent, made, position, type Args, type Document, type Job, type Observation } from "./Job.ts";
import { edit, named } from "./Author.ts";

type Tags = Record<string, string>;
type Role = "deck" | "ground" | "tunnel" | "crossing" | "path";
export interface Guide {
  id: string;
  name?: string;
  points: XY[];
  holes?: XY[][];
  area: boolean;
  tags: Tags;
  role: Role;
  width: number;
  lanes: number;
  oneway: boolean;
  surface: DeckSurface;
}
export interface Survey {
  source: Observation;
  origin: XY;
  cells: Job["cells"];
  guides: Guide[];
}
export const guideFile = "survey.json";
const seq = (count: number) => Array.from({ length: count }, (_, i) => i);
const point = (p: XY) => p2(...p);
const pair = (p: P2): XY => [p.x, p.y];
export function outlineOf(points: XY[], holes: XY[][] = []) {
  return polygon(
    points.map(point),
    holes.map((h) => h.map(point)),
  );
}

export function describe(tags: Tags) {
  const kind = tags["area:highway"] || tags.highway || tags.kind || "road";
  const one =
    ["yes", "true", "1", "-1"].includes(tags.oneway ?? "") ||
    tags.junction === "roundabout" ||
    (tags.oneway === undefined && kind === "motorway");
  const path = ["footway", "steps", "path", "pedestrian", "bridleway", "corridor"].includes(kind);
  const cycle = kind === "cycleway" || (kind === "path" && tags.bicycle === "designated");
  const surface: DeckSurface = cycle
    ? "cycle-lane"
    : tags.surface === "wood"
      ? "boards"
      : path || tags.surface === "concrete"
        ? "concrete"
        : "asphalt";
  const on = (tag?: string) => !!tag && !["no", "false", "0"].includes(tag);
  const tunnel = on(tags.tunnel) || +String(tags.layer) < 0 || tags.location === "underground" || tags.indoor === "yes";
  const role: Role = tunnel
    ? "tunnel"
    : on(tags.bridge) || Number(tags.layer) > 0 || tags.location === "overground"
      ? "deck"
      : tags.footway === "crossing" || tags.cycleway === "crossing" || kind === "crossing"
        ? "crossing"
        : path || cycle
          ? "path"
          : "ground";
  const lanes = Number(tags.lanes);
  const n = lanes > 0 && lanes <= 12 && Number.isInteger(lanes) ? lanes : one || path || cycle || kind === "service" ? 1 : 2;
  const declared = /^([\d.]+)\s*(m|ft|')?$/.exec(tags.width ?? "");
  const w = Number(declared?.[1]) * (/ft|'/.test(declared?.[2] ?? "") ? 0.3048 : 1);
  const width = w >= 0.5 && w <= 100 ? w : cycle ? 2.8 : path ? 2 : 3.35 * n + 0.8;
  return { role, width, lanes: n, oneway: one, surface };
}

type Element = {
  id: number;
  type: string;
  tags?: Tags;
  nodes?: number[];
  geometry?: { lat: number; lon: number }[];
  lat: number;
  lon: number;
};
// Both "out geom" and a dump of ways with their constituent nodes are useful.
function features(data: unknown): Feature[] {
  const obj = data as FeatureCollection & { elements?: Element[]; remark?: string };
  if (obj.remark) throw new Error(`Incomplete survey. ${obj.remark.slice(0, 200)}`);
  if (Array.isArray(obj.features)) return obj.features;
  if (!Array.isArray(obj.elements)) throw new Error("Give a GeoJSON FeatureCollection or an OpenStreetMap extract with elements.");
  const nodes = new Map(obj.elements.filter((e) => e.type === "node").map((e) => [e.id, e]));
  return obj.elements.flatMap((e) => {
    if (e.type !== "way" || !(e.tags?.highway || e.tags?.["area:highway"])) return [];
    const points = (e.geometry ?? e.nodes?.map((id) => nodes.get(id)) ?? []).map((p) => {
      if (!p) throw new Error(`Way ${e.id} has a missing node. Ask for out geom.`);
      return [p.lon, p.lat];
    });
    const area = !!e.tags["area:highway"] || e.tags.area === "yes";
    return [
      {
        type: "Feature",
        id: "way/" + e.id,
        properties: e.tags,
        geometry: { type: area ? "Polygon" : "LineString", coordinates: area ? [points] : points },
      },
    ] as Feature[];
  });
}

// A long way may run out of the frame and come back. In particular, do not
// take two points remaining after a filter and join them across the frame.
export function trim(points: XY[], low: XY, high: XY): XY[][] {
  const out: XY[][] = [];
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i - 1]!,
      dx = points[i]![0] - x,
      dy = points[i]![1] - y;
    let lo = 0,
      hi = 1;
    for (const [v, d] of [
      [low[0] - x, dx],
      [x - high[0], -dx],
      [low[1] - y, dy],
      [y - high[1], -dy],
    ] as const) {
      if (d === 0 && v > 0) hi = -1;
      if (d > 0) lo = Math.max(lo, v / d);
      if (d < 0) hi = Math.min(hi, v / d);
    }
    if (hi <= lo || (hi - lo) * Math.hypot(dx, dy) < 0.001) continue;
    const a = clean([x + dx * lo, y + dy * lo]),
      b = clean([x + dx * hi, y + dy * hi]),
      prev = out.at(-1)?.at(-1);
    if (!prev || prev[0] !== a[0] || prev[1] !== a[1]) out.push([a]);
    out.at(-1)!.push(b);
  }
  return out;
}

export function guidesOf(data: unknown, model: Document, job: Job): Guide[] {
  const plane = new Plane(...model.origin),
    box = extent(job, model),
    [l, b] = box[0]!,
    [r, t] = box[2]!;
  const project = (p: unknown) => {
    const [lon, lat] = coord(p);
    return plane.at(...position(lat, lon));
  };
  const open = (points: XY[]) =>
    points.length > 2 && points[0]!.every((x, i) => x === points.at(-1)![i]) ? points.slice(0, -1) : points;
  const guides: Guide[] = [],
    seen = new Set<string>(),
    names = new Set<string>();
  for (const f of features(data)) {
    if (!f.geometry) continue;
    const tags: Tags = Object.fromEntries(
      Object.entries(f.properties ?? {})
        .filter(([, x]) => ["string", "number", "boolean"].includes(typeof x))
        .map(([k, x]) => [k, String(x)]),
    );
    if (
      !(tags.highway || tags["area:highway"] || tags.kind === "road" || tags.roadbed) ||
      ["construction", "proposed", "abandoned", "platform"].includes(tags.highway ?? "")
    )
      continue;
    const info = describe(tags);
    const add = (points: XY[], area = false, holes?: XY[][]) => {
      if (points.length < (area ? 3 : 2)) return;
      const key = JSON.stringify([f.id, points, holes]);
      if (seen.has(key)) return;
      seen.add(key);
      const base = String(f.id ?? tags.id ?? "guide-" + (1 + guides.length));
      let id = base,
        serial = 1;
      while (names.has(id)) id = base + "-" + ++serial;
      names.add(id);
      guides.push({ id, name: tags.name, tags, ...info, area, points, holes });
    };
    const { type, coordinates } = f.geometry;
    if (type === "Polygon" || type === "MultiPolygon") {
      for (const rings of (type === "Polygon" ? [coordinates] : coordinates) as XY[][][]) {
        const [outer, ...holes] = rings.map((ring) => open(ring.map(project)));
        if (!outer || outer.length < 3) continue;
        for (const p of intersection([outlineOf(outer, holes)], [outlineOf(box)]))
          add(
            p.outer.map(pair),
            true,
            p.holes.map((h) => h.map(pair)),
          );
      }
    } else if (type === "LineString" || type === "MultiLineString") {
      for (const part of (type === "LineString" ? [coordinates] : coordinates) as XY[][]) {
        for (const line of trim(part.map(project), [l - 20, b - 20], [r + 20, t + 20]))
          add(tags.oneway === "-1" ? line.reverse() : line);
      }
    }
  }
  return guides;
}

/** The map's data of a tile, as the site gives it to the generator. */
export type MapData = (tile: TileKey) => Promise<FeatureCollection | null>;

// The roads of the work area and a little round it, out of the site's own
// data of the map: the tiles the area lies in. Nothing is asked of another service.
async function mapRoads(job: Job, model: Document, cut: MapData): Promise<string> {
  if (!job.site) throw new Error("A local project has no map to read. Give the roads with survey --file data=FILE.");
  const p = new Plane(...model.origin),
    ring = extent(job, model),
    a = ring[0]!,
    b = ring[2]!;
  const [west, south] = p.place(a[0] - 25, a[1] - 25),
    [east, north] = p.place(b[0] + 25, b[1] + 25);
  const first = tileAt(north, west),
    last = tileAt(south, east),
    features: Feature[] = [];
  for (let x = first.x; x <= last.x; x++)
    for (let y = first.y; y <= last.y; y++) {
      const tile = await cut({ x, y });
      if (!tile) throw new Error(`The map has no data of ${tileName({ x, y })}. Give the roads with survey --file data=FILE.`);
      features.push(...tile.features.filter((f) => f.properties?.["highway"] || f.properties?.["area:highway"]));
    }
  return JSON.stringify({ type: "FeatureCollection", features } satisfies FeatureCollection);
}

export async function survey(files: DiskFiles, job: Job, model: Document, args: Args, cut: MapData) {
  const remote = args["data"] === undefined && args["source"] === "map";
  const raw = remote ? await mapRoads(job, model, cut) : args["data"];
  if (!raw)
    throw new Error('Give --file data=FILE and {"source":"source and date"}, or {"source":"map"} to read the roads the map has here.');
  const data = typeof raw === "string" ? raw : JSON.stringify(raw);
  const sha256 = digest(data);
  const source: Observation = {
    id: "survey-" + sha256.slice(0, 12),
    sha256,
    source: remote ? "The map's data, OpenStreetMap" : named(args["source"]),
    credit: remote ? "© OpenStreetMap contributors, https://www.openstreetmap.org/copyright" : String(args["credit"] ?? ""),
    date: String(args["date"] ?? new Date().toISOString().slice(0, 10)),
  };
  const guides = guidesOf(JSON.parse(data.replace(/^\uFEFF/, "")), model, job);
  if (!guides.length)
    throw new Error(
      "No roads intersect the work area. Check the order of longitude and latitude, and the extract. Give features a highway, area:highway or roadbed property.",
    );
  const result: Survey = { source, origin: model.origin, cells: job.cells, guides };
  await files.write(`sources/${sha256}.json`, data);
  await writeJSON(files, guideFile, result);
  if (model.coverageReview?.survey !== sha256) {
    model.whole = [];
    delete model.coverageReview;
  }
  edit(model, { section: "observations", value: source });
  return `${guides.length} guides in ${files.at(guideFile)}. ${summary(guides)}. Inspect view_survey, trace_ground, then lay_road for raised work. The source stays here.`;
}

export function summary(guides: Guide[]) {
  return (["ground", "deck", "path", "crossing", "tunnel"] as Role[])
    .map((kind) => `${guides.filter((g) => g.role === kind).length} ${kind}`)
    .join(", ");
}
export async function surveyOf(files: DiskFiles, job: Job, model: Document) {
  const survey = await readJSON<Survey>(files, guideFile);
  if (!survey) throw new Error("No guides here. Call survey first.");
  if (JSON.stringify([survey.origin, survey.cells]) !== JSON.stringify([model.origin, job.cells]))
    throw new Error("The work area or its origin has changed. Call survey again.");
  return survey;
}

export function fromGuide(g: Guide, args: Args) {
  if (g.role === "tunnel" || g.role === "crossing" || g.area)
    throw new Error("Use a surface or elevated centreline. Crossings need an across guide. Underground ways are omitted.");
  if (g.role === "deck" && !args["height"]) throw new Error("Check the level and give the height of this deck over the flat map.");
  return { id: g.id, lanes: g.lanes, oneway: g.oneway, width: g.width, surface: g.surface, points: g.points, ...args };
}

// Join every at-grade overlap before triangulating. An axis is only a width
// estimate. With surveyed kerbs available, use those instead of the axes.
function parts(g: Guide): Polygon[] {
  if (g.area) return [outlineOf(g.points, g.holes)];
  const r = g.width / 2,
    out: Polygon[] = [];
  for (let i = 1; i < g.points.length; i++) {
    const [x, y] = g.points[i - 1]!,
      [u, v] = g.points[i]!,
      d = Math.hypot(u - x, v - y);
    if (d < 0.005) continue;
    const a = (r * (v - y)) / d,
      b = (-r * (u - x)) / d;
    out.push(polygon([p2(x + a, y + b), p2(u + a, v + b), p2(u - a, v - b), p2(x - a, y - b)]));
  }
  for (const [x, y] of g.points)
    out.push(polygon(seq(12).map((j) => p2(x + r * Math.cos((Math.PI * j) / 6), y + r * Math.sin((Math.PI * j) / 6)))));
  return out;
}

export function trace(job: Job, model: Document, survey: Survey, args: Args) {
  if (model.areas?.some((a) => made(a).generated === "survey") && args["replace"] !== true)
    throw new Error(
      "This would replace surfaces and their paint. Use replace=true to regenerate the surveyed draft. The previous file is saved in history.",
    );
  const frame = outlineOf(extent(job, model));
  const exclude = new Set((args["exclude"] ?? []) as string[]);
  const generated: Area[] = [];
  let taken: Polygon[] = [];
  for (const surface of ["asphalt", "cycle-lane", "concrete", "boards"] as const) {
    const candidates = survey.guides.filter(
      (g) => !exclude.has(g.id) && (g.role === "ground" || g.role === "path") && g.surface === surface,
    );
    const kerbs = candidates.some((g) => g.area) && args["combine"] !== true;
    const chosen = candidates.filter((g) => !kerbs || g.area);
    if (!chosen.length) continue;
    let pieces = intersection(unaryUnion(chosen.flatMap(parts)), [frame]);
    if (taken.length) pieces = difference(pieces, taken);
    // Each patch of the flat ground has a single material.
    taken.push(...pieces);
    const why = kerbs
      ? "Edges of the source roadbeds on the flat map."
      : "Approximate widths of the surveyed axes. Check the kerbs and junctions against imagery.";
    for (const piece of pieces) {
      if (polygonArea(piece) < 0.01) continue;
      const area = {
        id: `base-${surface}-${1 + generated.length}`,
        generated: "survey",
        surface,
        level: 0,
        z: 0,
        status: kerbs ? "measured" : "assumed",
        why,
        by: [survey.source.id],
        ring: piece.outer.map(pair),
        holes: piece.holes.map((h) => h.map(pair)),
      };
      generated.push(area);
    }
  }
  if (!generated.length) throw new Error("No surface streets in the selected data. Raised guides need their own height and profile.");
  model.areas = [...(model.areas ?? []).filter((a) => made(a).generated !== "survey"), ...generated];
  model.whole = [];
  delete model.coverageReview;
  return `Drafted ${generated.length} joined surface pieces. Review junctions, width estimates, levels and markings before set_coverage. Deck guides still to check: ${
    survey.guides
      .filter((g) => g.role === "deck")
      .map((g) => g.id)
      .join(", ") || "none"
  }.`;
}
