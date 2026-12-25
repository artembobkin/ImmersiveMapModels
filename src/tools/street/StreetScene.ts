// A building's street photos judged by geometry. A port of the editor's `StreetScene`: the building's
// convex hull cut into its facades (the sides a camera can face, named by the side they face), its
// height, and the other buildings around it, to see what hides it.
//
// Where it differs: the editor's Geometry (GEOS) shrinks a building by 2 m
// for its core and tests a line against a polygon; here a point is in a
// core when it is inside the polygon and 2 m from every wall, and a path is
// tested at a point a metre along it, near enough for a camera's track.

export type P2 = { x: number; y: number };

export const sub = (a: P2, b: P2): P2 => ({ x: a.x - b.x, y: a.y - b.y });
export const add = (a: P2, b: P2): P2 => ({ x: a.x + b.x, y: a.y + b.y });
export const mul = (a: P2, k: number): P2 => ({ x: a.x * k, y: a.y * k });
export const dot = (a: P2, b: P2) => a.x * b.x + a.y * b.y;
export const len = (a: P2) => Math.hypot(a.x, a.y);

/** An angle brought within -180 to 180. */
export const wrap = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;
/** A compass bearing of a direction east and north. */
export const bearing = (d: P2) => (((Math.atan2(d.x, d.y) * 180) / Math.PI) % 360 + 360) % 360;

export const sides = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
export const side = (b: number) => sides[Math.floor(((((b + 22.5) % 360) + 360) % 360) / 45) % 8]!;

type Bounds = [number, number, number, number];

/** A polygon, its outer ring, with its bounds (west, south, east, north). */
export interface Shape {
  ring: P2[];
  bounds: Bounds;
}

export interface Facade {
  /** Its ends, the chord from the first edge's start to the last's end. */
  a: P2;
  b: P2;
  /** Outward, unit length, of the chord. */
  normal: P2;
  /** Along its edges. */
  length: number;
  side: string;
  /** "the north facade", with its end when two face one way. */
  name: string;
  /** Points along its edges every few metres, each with its edge's outward normal. */
  samples: { p: P2; n: P2 }[];
}

export function shape(ring: P2[]): Shape {
  const xs = ring.map((p) => p.x), ys = ring.map((p) => p.y);
  return { ring, bounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
}

const inBounds = (b: Bounds, p: P2) => b[0] <= p.x && b[2] >= p.x && b[1] <= p.y && b[3] >= p.y;

export function contains(ring: readonly P2[], p: P2): boolean {
  let yes = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) yes = !yes;
  }
  return yes;
}

function distanceToRing(ring: readonly P2[], p: P2): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const d = sub(b, a), l2 = dot(d, d) || 1;
    const t = Math.max(0, Math.min(1, dot(sub(p, a), d) / l2));
    best = Math.min(best, len(sub(p, add(a, mul(d, t)))));
  }
  return best;
}

function crosses(p0: P2, p1: P2, a: P2, b: P2): boolean {
  const o = (p: P2, q: P2, r: P2) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(a, b, p0), d2 = o(a, b, p1), d3 = o(p0, p1, a), d4 = o(p0, p1, b);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Whether a segment meets a polygon: an end inside it, or a wall crossed. */
function segmentMeets(s: Shape, p0: P2, p1: P2): boolean {
  if (contains(s.ring, p0) || contains(s.ring, p1)) return true;
  for (let i = 0; i < s.ring.length; i++) if (crosses(p0, p1, s.ring[i]!, s.ring[(i + 1) % s.ring.length]!)) return true;
  return false;
}

function signedArea(ring: readonly P2[]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** The convex hull, counter-clockwise (Andrew's monotone chain). */
function convexHull(points: readonly P2[]): P2[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const cross = (o: P2, a: P2, b: P2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: P2[] = [], upper: P2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  for (const p of [...pts].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** The rings of a building, each [longitude, latitude] corners, open. */
export type LonLatRing = [number, number][];

export class StreetScene {
  /** Longitude and latitude of the building's centre. */
  readonly lon: number;
  readonly lat: number;
  /** Metres a degree, east and north. */
  readonly kx: number;
  readonly ky: number;
  /** The corners of its convex hull, counter-clockwise, in metres round its centre. */
  readonly corners: P2[];
  readonly facades: Facade[];
  /** How tall it is at most. */
  readonly top: number;
  /** The other buildings round it, to see what hides it. */
  readonly others: Shape[];
  /** Every building, its own too: a track that crosses one did not go there, its GPS strayed. */
  private readonly cores: Shape[];

  /**
   * `own` the building's rings (its parts too), `others` the buildings round it, all in longitude and latitude,
   * `top` its height (15 m when OSM does not say).
   */
  constructor(own: readonly LonLatRing[], others: readonly LonLatRing[], top: number | null) {
    const all = own.flat();
    const lons = all.map((p) => p[0]), lats = all.map((p) => p[1]);
    this.lon = (Math.min(...lons) + Math.max(...lons)) / 2;
    this.lat = (Math.min(...lats) + Math.max(...lats)) / 2;
    this.kx = Math.cos((this.lat * Math.PI) / 180) * 111_320;
    this.ky = 110_574;
    let ring = convexHull(all.map(([lon, lat]) => this.metres(lon, lat)));
    if (signedArea(ring) < 0) ring = ring.reverse();
    this.corners = ring;
    this.facades = facadesOf(ring);
    this.top = top ?? 15;
    const local = (r: LonLatRing) => r.map(([lon, lat]) => this.metres(lon, lat));
    this.others = others.map(local).filter((r) => r.length >= 3 && Math.abs(signedArea(r)) > 20).map(shape);
    this.cores = [...this.others, ...own.map(local).filter((r) => r.length >= 3).map(shape)];
  }

  /** The building's OSM tags . */
  tags: Record<string, string> = {};

  /** Metres east and north of the centre. */
  metres(lon: number, lat: number): P2 {
    return { x: (lon - this.lon) * this.kx, y: (lat - this.lat) * this.ky };
  }

  /** The longitude and latitude of a point in metres east and north of the centre. */
  lonLat(p: P2): [number, number] {
    return [this.lon + p.x / this.kx, this.lat + p.y / this.ky];
  }

  /** Whether a point stands inside the hull. */
  inside(p: P2): boolean {
    const c = this.corners;
    if (c.length < 3) return false;
    for (let k = 0; k < c.length; k++) {
      const a = c[k]!, b = c[(k + 1) % c.length]!;
      if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) < 0) return false;
    }
    return true;
  }

  /** Whether a point stands in a building's core, 2 m in from its walls (a camera on a narrow pavement is let by). */
  inBuilding(p: P2): boolean {
    return this.cores.some((c) => inBounds(c.bounds, p) && contains(c.ring, p) && distanceToRing(c.ring, p) >= 2);
  }

  /** Whether a path crosses a building's core, looked at a metre along it. */
  throughBuilding(path: readonly P2[]): boolean {
    if (path.length < 2) return path[0] ? this.inBuilding(path[0]) : false;
    for (let i = 0; i + 1 < path.length; i++) {
      const a = path[i]!, d = sub(path[i + 1]!, a), n = Math.max(1, Math.ceil(len(d)));
      for (let k = 0; k <= n; k++) if (this.inBuilding(add(a, mul(d, k / n)))) return true;
    }
    return false;
  }

  /** Whether another building stands across a segment. */
  hidden(p0: P2, p1: P2, among: readonly Shape[]): boolean {
    const box: Bounds = [Math.min(p0.x, p1.x), Math.min(p0.y, p1.y), Math.max(p0.x, p1.x), Math.max(p0.y, p1.y)];
    return among.some((o) => o.bounds[0] <= box[2] && o.bounds[2] >= box[0] && o.bounds[1] <= box[3] && o.bounds[3] >= box[1] && segmentMeets(o, p0, p1));
  }

  /** The other buildings but one a camera stands in: a pose that puts it in one (a narrow street, the GPS astray) does not let it hide the building. */
  othersFrom(at: P2): Shape[] {
    return this.others.filter((o) => !(inBounds(o.bounds, at) && contains(o.ring, at)));
  }

  /** How much of a facade some samples are, in words, with the end they are at: "whole", "half (its east end)". */
  part(f: number, flags: readonly boolean[]): string {
    const facade = this.facades[f]!;
    const count = flags.filter(Boolean).length;
    if (count === 0) return "nothing";
    const fraction = count / flags.length;
    const how = fraction > 0.85 ? "whole" : fraction > 0.6 ? "most of it" : fraction > 0.4 ? "half" : fraction > 0.25 ? "a third" : "a little";
    if (fraction > 0.85) return how;
    const mean = flags.reduce((s, on, i) => s + (on ? i : 0), 0) / count, centre = (flags.length - 1) / 2;
    if (Math.abs(mean - centre) <= flags.length * 0.12) return `${how} (its middle)`;
    const d = mean > centre ? sub(facade.b, facade.a) : sub(facade.a, facade.b);
    return `${how} (its ${side(bearing(d))} end)`;
  }

  /** A facade's name as an argument, the editor's facade folder's: "north-facade", "north-facade-east-end". */
  static key(f: Facade): string {
    return f.name.replace(/^the /, "").replace(/,/g, "").trim().replace(/\s+/g, "-");
  }
}

/**
 * The hull's sides as facades: its edges, each short one (under 6 m, or a twelfth of the perimeter: a corner's
 * chamfer, a portico's step) and each running within 15° of a neighbour joined to the neighbour nearest its
 * direction, the shortest first, until only the real sides are left, each named by the side it faces.
 */
function facadesOf(ring: readonly P2[]): Facade[] {
  if (ring.length < 3) return [];
  type Edge = { a: P2; b: P2 };
  const chains: Edge[][] = ring.map((p, i) => [{ a: p, b: ring[(i + 1) % ring.length]! }]);
  const length = (c: Edge[]) => c.reduce((s, e) => s + len(sub(e.b, e.a)), 0);
  const direction = (c: Edge[]) => (Math.atan2(c[c.length - 1]!.b.y - c[0]!.a.y, c[c.length - 1]!.b.x - c[0]!.a.x) * 180) / Math.PI;
  const turn = (k: number, j: number) => Math.abs(wrap(direction(chains[k]!) - direction(chains[j]!)));
  const small = Math.max(6, chains.reduce((s, c) => s + length(c), 0) / 12);
  while (chains.length > 1) {
    const n = chains.length;
    // Two neighbours running one way join first, the straightest pair of them; then the shortest small chain joins the neighbour nearest its direction.
    const straight = [...Array(n).keys()].filter((k) => turn(k, (k + 1) % n) < 15).sort((a, b) => turn(a, (a + 1) % n) - turn(b, (b + 1) % n))[0];
    if (straight !== undefined) {
      const next = (straight + 1) % n;
      chains[straight]!.push(...chains[next]!);
      chains.splice(next, 1);
      continue;
    }
    // A narrow house still has two ends. Once straight runs are joined
    // never collapse a quadrilateral or triangle into two long sides.
    if (n <= 4) break;
    const k = [...Array(n).keys()].filter((i) => length(chains[i]!) < small).sort((a, b) => length(chains[a]!) - length(chains[b]!))[0];
    if (k === undefined) break;
    const next = (k + 1) % n, prev = (k + n - 1) % n;
    if (n === 2 || turn(k, next) <= turn(k, prev)) {
      chains[k]!.push(...chains[next]!);
      chains.splice(next, 1);
    } else {
      chains[prev]!.push(...chains[k]!);
      chains.splice(k, 1);
    }
  }
  const out: Facade[] = [];
  for (const c of chains) {
    const a = c[0]!.a, b = c[c.length - 1]!.b, d = sub(b, a);
    if (len(d) <= 0.1) continue;
    const normal = mul({ x: d.y, y: -d.x }, 1 / len(d));
    const samples: Facade["samples"] = [];
    for (const e of c) {
      const ed = sub(e.b, e.a), el = len(ed);
      if (el <= 0.1) continue;
      const count = Math.max(2, Math.min(40, Math.floor(el / 4)));
      const en = mul({ x: ed.y, y: -ed.x }, 1 / el);
      for (let i = 0; i < count; i++) samples.push({ p: add(e.a, mul(ed, (i + 0.5) / count)), n: en });
    }
    const s = side(bearing(normal));
    out.push({ a, b, normal, length: length(c), side: s, name: `the ${s} facade`, samples });
  }
  // Two facing one way are told apart by their ends.
  return out.map((f) => {
    const alike = out.filter((o) => o.side === f.side);
    if (alike.length < 2) return f;
    const t = { x: f.normal.y, y: -f.normal.x };
    const along = alike.map((o) => dot(mul(add(o.a, o.b), 0.5), t)).sort((p, q) => p - q);
    const mine = dot(mul(add(f.a, f.b), 0.5), t);
    const end = mine <= along[0]! ? side(bearing(mul(t, -1))) : mine >= along[along.length - 1]! ? side(bearing(t)) : "middle";
    return { ...f, name: `the ${f.side} facade, ${end === "middle" ? "the middle" : `${end} end`}` };
  });
}
