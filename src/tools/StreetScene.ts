// A building's sides as a camera meets them. A port of the editor's `StreetScene`: the building's
// convex hull cut into its facades (the sides a camera can face, named by the side they face) and its height.

type P2 = { x: number; y: number };

const sub = (a: P2, b: P2): P2 => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: P2, b: P2): P2 => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: P2, k: number): P2 => ({ x: a.x * k, y: a.y * k });
const dot = (a: P2, b: P2) => a.x * b.x + a.y * b.y;
const len = (a: P2) => Math.hypot(a.x, a.y);

/** An angle brought within -180 to 180. */
const wrap = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;
/** A compass bearing of a direction east and north. */
export const bearing = (d: P2) => (((Math.atan2(d.x, d.y) * 180) / Math.PI) % 360 + 360) % 360;

const sides = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
const side = (b: number) => sides[Math.floor(((((b + 22.5) % 360) + 360) % 360) / 45) % 8]!;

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
type LonLatRing = [number, number][];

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

  /** `own` the building's rings in longitude and latitude, `top` its height (15 m when nothing says it). */
  constructor(own: readonly LonLatRing[], top: number | null) {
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
  }

  /** Metres east and north of the centre. */
  metres(lon: number, lat: number): P2 {
    return { x: (lon - this.lon) * this.kx, y: (lat - this.lat) * this.ky };
  }

  /** The longitude and latitude of a point in metres east and north of the centre. */
  lonLat(p: P2): [number, number] {
    return [this.lon + p.x / this.kx, this.lat + p.y / this.ky];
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

/** A likely camera of a photo that says no more than the facade it shows: straight before its middle, as far as it is long, 20 to 80 m. */
export function poseFacing(scene: StreetScene, facade: Facade): { lat: number; lon: number; heading: number } {
  const mid = mul(add(facade.a, facade.b), 0.5), d = Math.max(20, Math.min(80, facade.length));
  const [lon, lat] = scene.lonLat(add(mid, mul(facade.normal, d)));
  return { lat, lon, heading: bearing(mul(facade.normal, -1)) };
}
