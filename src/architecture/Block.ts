// The survey works in a tangent plane with east and north in metres. The
// shortest distance to a street alone is ambiguous on a corner, so score
// each of the four possible frontages against the direction of the street.
import { TileProjection, type Point } from "../osm/TileProjection.ts";
import { tileAt } from "../map/TileGrid.ts";
import type { Place, Project, Site } from "./Project.ts";

export interface Footprint {
  osm: string;
  ring: Point[];
  protected: boolean;
  height?: number;
  part: boolean;
  simple: boolean;
}
export interface Segment { name: string; a: Point; b: Point; major: boolean }
export interface Survey {
  at: Place;
  buildings: Footprint[];
  roads: Segment[];
  shops: Point[];
}
const sub = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y });
const add = (p: Point, v: Point, t: number) => ({ x: p.x + v.x * t, y: p.y + v.y * t });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const right = (p: Point) => ({ x: p.y, y: -p.x });
const length = (a: Point) => Math.hypot(a.x, a.y);
const distance = (a: Point, b: Point) => length(sub(a, b));
const unit = (a: Point) => ({ x: a.x / length(a), y: a.y / length(a) });
const decimal = (v: number, n: number) => Number(v.toFixed(n));
const span = (points: Point[], axis: Point) => {
  const d = points.map((p) => dot(p, axis));
  const low = Math.min(...d), high = Math.max(...d);
  return { low, high, size: high - low, centre: (low + high) / 2 };
};

function rectangle(ring: Point[]) {
  let area = 0, minimum = Infinity, direction: Point | undefined;
  for (const [i, a] of ring.entries()) {
    const b = ring[(i + 1) % ring.length]!, edge = sub(b, a);
    area += a.x * b.y - b.x * a.y;
    if (length(edge) < 2) continue;
    const u = unit(edge), size = span(ring, u).size * span(ring, right(u)).size;
    if (size < minimum) { minimum = size; direction = u; }
  }
  // The map's 22 cm grid accounts for small deviations. A courtyard,
  // deep recess or L-shaped wing belongs to a different kind of model.
  return Math.abs(area) / 2 >= 0.957 * minimum ? direction : undefined;
}

function front(ring: Point[], u: Point, roads: Segment[]) {
  let best: { u: Point; out: Point; width: number; depth: number; middle: Point; road: Segment; score: number; clearance: number } | undefined;
  for (let t = 0; t < 4; t++, u = right(u)) {
    const out = right(u), a = span(ring, u), b = span(ring, out);
    const middle = add({ x: u.x * a.centre, y: u.y * a.centre }, out, b.high);
    for (const road of roads) {
      const line = sub(road.b, road.a), n = length(line);
      if (n < 1) continue;
      const alignment = Math.abs(dot(line, u)) / n;
      if (alignment < 0.92) continue;
      const along = Math.min(1, Math.max(0, dot(sub(middle, road.a), line) / (n * n)));
      const toRoad = sub(add(road.a, line, along), middle);
      const gap = dot(toRoad, out), lateral = Math.abs(dot(toRoad, u));
      if (gap < 4 || gap > 26 || lateral > Math.min(5, a.size / 2)) continue;
      const score = gap + lateral + (1 - alignment) * 15;
      if (!best || score < best.score) best = { u, out, width: a.size, depth: b.size, middle, road, score, clearance: gap };
    }
  }
  return best;
}

type Front = NonNullable<ReturnType<typeof front>>;
function neighbours(f: Front, nearby: Footprint[]) {
  let left = false, right = false, blocked = false;
  for (const other of nearby) {
    const local = other.ring.map((p) => sub(p, f.middle));
    const x = span(local, f.u), z = span(local, f.out), half = f.width / 2;
    if (x.high < -half - 0.75 || x.low > half + 0.75 || z.high <= -f.depth || z.low >= f.clearance) continue;
    if (z.low < -0.35 && z.high > 0.35 - f.depth) {
      if (x.high <= -half + 0.55) left = true;
      if (x.low >= half - 0.55) right = true;
      // Reject an overlap, including another volume on the same plot.
      if (x.low < half - 0.55 && x.high > -half + 0.55 && z.high > 0.55 - f.depth && z.low < -0.55) blocked = true;
    }
    if (z.low >= -0.55 && x.low < half - 0.5 && x.high > -half + 0.5) blocked = true;
  }
  return { left, right, blocked };
}

// A small stock of finishes. Reuse the same recipe wherever it occurs
// on a block. Box dimensions, neighbour flags and room seeds stay local.
const finishes = [
  { name: "red", wall: 'brick("#a44337")', trim: "#653f34", door: "left", cornice: "brackets", window: "hung" },
  { name: "buff", wall: 'brick("#af7358")', trim: "#dfc8a5", door: "right", cornice: "brackets", window: "hung" },
  { name: "sand", wall: 'smooth("#b79b84")', trim: "#604135", door: "left", cornice: "plain", window: "one-over-one" },
  { name: "slate", wall: 'smooth("#404b5a")', trim: "#2b3442", door: "left", cornice: "steps", window: "hung" },
  { name: "clay", wall: 'brick("#b2533f")', trim: "#603629", door: "right", cornice: "steps", window: "one-over-one" },
  { name: "cream", wall: 'brick("#e5dbd1")', trim: "#463a30", door: "right", cornice: "plain", window: "one-over-one" },
];
function describe(b: Footprint, f: Front, shops: Point[]) {
  // A footprint alone cannot establish fire escapes, roof equipment or
  // a business. Pick a provisional facade by proportion and street access.
  let hash = 2166136261;
  for (const c of b.osm) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  hash = Math.imul(hash ^ hash >>> 16, 0x7feb352d);
  const seed = (hash ^ hash >>> 15) >>> 0;
  const width = decimal(f.width - 0.18, 2), depth = decimal(f.depth - 0.18, 2);
  if (width < 6 || width > 32 || depth < 8 || depth > 32 || (b.height !== undefined && (b.height < 6.1 || b.height > 39))) return;
  const retail = shops.some((p) => {
    const v = sub(p, f.middle), behind = -dot(v, f.out);
    return Math.abs(dot(v, f.u)) < f.width / 2 && behind >= -1.2 && behind < f.depth;
  });
  const narrow = width <= 9.5, height = b.height;
  const garden = narrow && !retail && !f.road.major && f.clearance >= 9 && height !== undefined &&
    ((height >= 8.5 && height <= 9.7) || (height >= 11.1 && height <= 12.8));
  const kind = narrow ? "rowhouse" : width >= 12 && height !== undefined && height >= 16 ? "modern" : "tenement";
  const ground = garden ? 5.48 : retail ? 4.1 : 3.9;
  const floors = height ? Math.min(10, Math.max(2, Math.round((height - ground) / (garden ? 3.45 : 3.15)) + 1)) : 3;
  if (height !== undefined && height < (garden ? 4.8 : retail ? 3.85 : 3.15) + 2.41 * (floors - 1)) return;
  const finish = finishes[seed % finishes.length]!;
  const entry = retail ? "shop" : garden ? "garden" : "lobby";
  const window = narrow ? finish.window : kind === "modern" ? "casement" : "sash";
  const style = kind + "-" + entry + "-" + finish.name;
  const id = b.osm.charAt(0) + b.osm.split("/")[1]!;
  const recipe = `recipe("${style}", "${kind}", { wall: ${finish.wall}, trim: "${finish.trim}", frames: "#302e2d", ` +
    `ground: ${entry}("${finish.door}"), street: facade("${window}"), cornice: "${kind === "modern" ? "plain" : finish.cornice}", ` +
    'escape: "none", roof: flat(), sides: "windows" })';
  const box = `box("${id}", "${style}", { width: ${width}, depth: ${depth}, floors: ${floors} })`;
  return { id, recipe, box };
}

export function planBlock(survey: Survey, name: string, radius: number, limit: number, street?: string) {
  const { at, roads, buildings } = survey;
  const projection = new TileProjection(tileAt(...at)), centre = projection.metres(...at);
  const candidates: { site: Site; id: string; recipe: string; box: string; distance: number }[] = [];
  const counts: Record<string, number> = {};
  const skip = (reason: string) => { counts[reason] = (counts[reason] ?? 0) + 1; };
  const entries = buildings.map((b) => {
    const x = span(b.ring, { x: 1, y: 0 }), y = span(b.ring, { x: 0, y: 1 });
    return { b, p: { x: x.centre, y: y.centre }, reach: Math.hypot(x.size, y.size) / 2 };
  });
  for (const { b, p } of entries) {
    const far = distance(p, centre);
    if (far > radius || b.part) continue;
    if (b.protected) { skip("model"); continue; }
    const axis = b.simple && b.ring.length <= 40 && rectangle(b.ring);
    if (!axis) { skip("outline"); continue; }
    const f = front(b.ring, axis, roads);
    if (!f || (street && f.road.name.toLowerCase() !== street.toLowerCase())) { skip("frontage"); continue; }
    const desc = describe(b, f, survey.shops);
    if (!desc) { skip("size"); continue; }
    const nearby = entries.filter((v) => v.b !== b && distance(v.p, p) <= 55 + v.reach).map((v) => v.b);
    const adjacent = neighbours(f, nearby);
    if (adjacent.blocked) { skip("occupied"); continue; }
    const [lon, lat] = projection.lonLat(add(f.middle, f.out, -0.09));
    const site: Site = { at: [decimal(lat, 8), decimal(lon, 8)], bearing: decimal(Math.atan2(-f.u.y, f.u.x) * 180 / Math.PI, 5),
      osm: b.osm, left: adjacent.left, right: adjacent.right, street: f.road.name, height: b.height };
    candidates.push({ ...desc, site, distance: far });
  }
  candidates.sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));
  if (!candidates.length) throw new Error("No unoccupied rectangular houses with street frontage in this area. " + JSON.stringify(counts));
  const chosen = candidates.slice(0, limit);
  // Stable clockwise-facing view toward the street with the most doors.
  const facing = (b: number) => chosen.reduce((n, h) => n + Number(Math.cos((h.site.bearing - b) * Math.PI / 180) > 0.975), 0);
  const first = chosen.reduce((a, b) => facing(b.site.bearing) > facing(a.site.bearing) ? b : a);
  const recipes = new Set(chosen.map((b) => b.recipe));
  const project: Project = { name, version: 1, at, bearing: first.site.bearing,
    recipe: ["nyc(1)", ...recipes, "", ...chosen.map((b) => b.box), ""].join("\n"),
    sites: Object.fromEntries(chosen.map((b) => [b.id, b.site])) };
  return { project, counts, remaining: candidates.length - chosen.length };
}
