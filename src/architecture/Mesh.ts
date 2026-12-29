// Construction works in metres, +Y up, +Z towards the street. Forms live
// in their own local frames. Only an instance has a colour or an address.
import type { V3 } from "../render/Camera.ts";
import { modelledPane } from "./Rooms.ts";
import { masonry, type Paint, type Surface } from "./Materials.ts";

export interface Form {
  positions: number[];
  normals: number[];
  uv: number[];
  indices: number[];
}

export type Quad = [number, number, number, number];
export interface Part {
  form: Form;
  origin: V3;
  scale: V3;
  cos: number;
  sin: number;
  surface: Surface;
  dark: V3;
  light: V3;
  uv: Quad;
  windows: Quad;
  lamp: number;
}

const minus = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: V3): V3 => {
  const n = Math.hypot(...v);
  if (n < 1e-9) throw new Error("Degenerate face in NYC geometry");
  return [v[0] / n, v[1] / n, v[2] / n];
};
const linear = Array.from({ length: 256 }, (_, i) => Math.round(255 * (i < 11 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4)));
const zero: Quad = [0, 0, 0, 0];

export function rotate({ cos, sin }: { cos: number; sin: number }, x: number, y: number, z: number): V3 {
  return [x * cos - z * sin, y, x * sin + z * cos];
}

export function vertex(part: Part, i: number) {
  const { form: { positions: p, normals: n, uv }, origin, scale, uv: [u, v, du, dv] } = part;
  const position = rotate(part, p[i * 3]! * scale[0], p[i * 3 + 1]! * scale[1], p[i * 3 + 2]! * scale[2]);
  for (let k = 0; k < 3; k++) position[k] = position[k]! + origin[k]!;
  const normal = unit(rotate(part, n[i * 3]! / scale[0], n[i * 3 + 1]! / scale[1], n[i * 3 + 2]! / scale[2]));
  return { position, normal, colour: i < 2 ? part.dark : part.light, u: u + uv[i * 2]! * du, v: v + uv[i * 2 + 1]! * dv };
}

// Within a street even houses compiled at different detail levels can use
// the same form. The cache lives only as long as this street.
export class Forms {
  private library = new Map<string, Form>();

  get(key: string, make: () => Form): Form {
    let form = this.library.get(key);
    if (!form) { form = make(); this.library.set(key, form); }
    return form;
  }
}

interface Batch extends Form { colours: number[]; windows: number[]; tangents: number[] }

export class Geometry {
  parts: Part[] = [];
  count = 0;
  readonly forms: Forms;

  constructor(forms = new Forms()) { this.forms = forms; }

  // An explicit CPU expansion for tools that request individual triangles.
  // The tile writer, the viewer and the GLB writer do not use it.
  get batches(): Map<Surface, Batch> {
    const batches = new Map<Surface, Batch>();
    for (const part of this.parts) {
      const { form, surface } = part;
      let b = batches.get(surface);
      if (!b) {
        b = { positions: [], normals: [], colours: [], uv: [], windows: [], tangents: [], indices: [] };
        batches.set(surface, b);
      }
      const base = b.positions.length / 3;
      for (let i = 0; i < form.positions.length / 3; i++) {
        const { position, normal, colour, u, v } = vertex(part, i);
        b.positions.push(...position);
        b.normals.push(...normal);
        b.colours.push(...colour, 255);
        if (surface === "brick" || surface === "stone") {
          b.uv.push(u, v);
          b.tangents.push(normal[2], 0, -normal[0], -1);
        } else if (surface === "painted") {
          b.uv.push(u, v);
          b.windows.push(...part.windows);
        }
      }
      for (const i of form.indices) b.indices.push(base + i);
    }
    return batches;
  }
}

function empty(): Form { return { positions: [], normals: [], indices: [], uv: [] }; }

function append(form: Form, points: V3[], normals?: V3[]) {
  const normal = normals ? null : unit(cross(minus(points[1]!, points[0]!), minus(points[2]!, points[0]!)));
  const base = form.positions.length / 3;
  for (const [i, p] of points.entries()) {
    form.positions.push(...p);
    form.normals.push(...(normal ?? normals![i]!));
    form.uv.push(p[0], p[1]);
    if (i > 1) form.indices.push(base, base + i - 1, base + i);
  }
}

function rectangle() {
  const form = empty();
  append(form, [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]]);
  return form;
}

function box(attached: boolean) {
  const form = empty();
  append(form, [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]);
  append(form, [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]]);
  append(form, [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]]);
  append(form, [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]]);
  append(form, [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]);
  if (!attached) append(form, [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]]);
  return form;
}

const keyOf = (values: number[]) => values.map((v) => Math.round(v * 1e7)).join(",");

export class Frame {
  constructor(readonly geo: Geometry, private x = 0, private z = 0, readonly cos = 1, readonly sin = 0) {}

  /** A facade's local X runs to its right, its Z out of the wall. */
  wall(x: number, z: number, turn: 0 | 1 | 2 | 3 = 0): Frame {
    const [a, , b] = this.point([x, 0, z]);
    const [c, , s] = rotate(this, ...([[1, 0, 0], [0, 0, -1], [-1, 0, 0], [0, 0, 1]] as V3[])[turn]!);
    return new Frame(this.geo, a, b, c, s);
  }

  private point(p: V3): V3 {
    const [x, y, z] = rotate(this, ...p);
    return [x + this.x, y, z + this.z];
  }

  private add(p: Paint, form: Form, at: V3, scale: V3, uv = zero, windows = zero, lamp = 255) {
    const { colour, surface } = p;
    const rgb: V3 = [linear[colour >> 16]!, linear[(colour >> 8) & 255]!, linear[colour & 255]!];
    const tint = (k: number) => rgb.map((c) => Math.min(255, Math.round(c * k))) as V3;
    const dark = surface === "glass" ? tint(0.65) : rgb, light = surface === "glass" ? tint(1.56) : rgb;
    if (p.room) {
      const room = p.room;
      uv = [room.u + 0.5, room.v + 0.5, 0, 0];
      windows = [modelledPane, room.shape, 0, 0];
      lamp = room.lamp;
    }
    this.geo.parts.push({ form, surface, origin: this.point(at), scale, cos: this.cos, sin: this.sin, dark, light, uv, windows, lamp });
    this.geo.count += form.indices.length / 3;
  }

  /** A generic contour. Factor out translation and scale, including from
   * arches and roof profiles. Keep coupled axes at equal scale where the
   * inverse transpose of a nonuniform scale would change a normal. */
  face(p: Paint, points: V3[], normals?: V3[], startU?: number): void {
    if (points.length === 4) {
      const [a, b, c, d] = points as [V3, V3, V3, V3];
      if (b[1] < c[1] && a[1] === b[1] && c[1] === d[1] && b[0] === c[0] && b[2] === c[2] &&
          d[0] === a[0] && d[2] === a[2] && (!normals || normals.every((v) => v[1] === 0))) {
        // Factor out the heading as well as the size. Straight lengths
        // of cornice are panels. A rounded corner needs just one strip
        // with the normals of its ends, rotated around the whole curve.
        const width = Math.hypot(b[0] - a[0], b[2] - a[2]), height = c[1] - b[1];
        if (width < 1e-8) throw new Error("Degenerate vertical panel");
        const cos = (b[0] - a[0]) / width, sin = (b[2] - a[2]) / width;
        const local = normals?.flatMap(([x, y, z]) => [x * cos + z * sin, y, z * cos - x * sin]);
        const form = local ? this.geo.forms.get("curve:" + keyOf(local), () => ({ ...rectangle(), normals: local }))
          : this.geo.forms.get("panel", rectangle);
        const [x, , z] = this.point(a), [co, , si] = rotate(this, cos, 0, sin);
        const tile = p.surface === "brick" || p.surface === "stone" ? masonry[p.surface].metres : 0;
        new Frame(this.geo, x, z, co, si).add(p, form, [0, a[1], 0], [width, height, width],
          tile ? [(startU ?? a[0]) / tile, -a[1] / tile, width / tile, -height / tile] : zero);
        return;
      }
    }
    const n = normals ?? [unit(cross(minus(points[1]!, points[0]!), minus(points[2]!, points[0]!)))];
    const lo = points[0]!.slice() as V3, hi = lo.slice() as V3;
    for (const q of points) for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k]!, q[k]!);
      hi[k] = Math.max(hi[k]!, q[k]!);
    }
    const scale = minus(hi, lo).map((s) => s < 1e-8 ? 1 : s) as V3;
    for (const d of n) if (d.filter((c) => Math.abs(c) > 1e-8).length > 1) {
      for (let k = 0; k < 3; k++) if (Math.abs(d[k]!) > 1e-8) scale[k] = 1;
    }
    if (startU !== undefined) scale[0] = scale[2] = 1;
    const local = points.map((q) => q.map((v, k) => (v - lo[k]!) / scale[k]!) as V3);
    const key = "face:" + keyOf(local.flat()) + "/" + keyOf(n.flat()) + (startU === undefined ? "" : "/arc");
    const form = this.geo.forms.get(key, () => {
      const f = empty();
      append(f, local, normals);
      // The normal of a slanted face was computed before normalization.
      if (!normals) f.normals = local.flatMap(() => n[0]!);
      if (startU !== undefined) local.forEach(([x, , z], i) => {
        f.uv[i * 2] = Math.hypot(x - local[0]![0], z - local[0]![2]);
      });
      return f;
    });
    const tile = p.surface === "brick" || p.surface === "stone" ? masonry[p.surface].metres : 0;
    this.add(p, form, lo, scale, tile ? [(startU ?? lo[0]) / tile, -lo[1] / tile,
      (startU === undefined ? scale[0] : 1) / tile, -scale[1] / tile] : zero);
  }

  /** One placement of a recessed surround, including all mitred faces
   * of its arch. The frame and reveal may have different paints. */
  surround(p: Paint, outer: V3[], inner: V3[], scale: V3 = [1, 1, 1]): void {
    const origin = outer[0]!;
    const local = (point: V3) => minus(point, origin).map((v, k) => v / scale[k]!) as V3;
    const a = outer.map(local), b = inner.map(local);
    const form = this.geo.forms.get("surround:" + keyOf(a.flat()) + "/" + keyOf(b.flat()), () => {
      const shape = empty();
      for (let i = 0; i < a.length; i++) {
        const j = (i + 1) % a.length;
        append(shape, [a[i]!, a[j]!, b[j]!, b[i]!]);
      }
      return shape;
    });
    this.add(p, form, origin, scale);
  }

  panel(p: Paint, x0: number, x1: number, y0: number, y1: number, z = 0): void {
    if (x1 - x0 <= 1e-6 || y1 - y0 <= 1e-6) return;
    const tile = p.surface === "brick" || p.surface === "stone" ? masonry[p.surface].metres : 0;
    this.add(p, this.geo.forms.get("panel", rectangle), [x0, y0, z], [x1 - x0, y1 - y0, 1],
      tile ? [x0 / tile, -y0 / tile, (x1 - x0) / tile, (y0 - y1) / tile] : zero);
  }

  painted(wall: Paint, x0: number, x1: number, y0: number, y1: number,
    u0: number, u1: number, v0: number, v1: number, shape: number, glass: number, lamp: number): void {
    this.add({ colour: wall.colour, surface: "painted" }, this.geo.forms.get("panel", rectangle),
      [x0, y0, 0], [x1 - x0, y1 - y0, 1], [u0, v0, u1 - u0, v1 - v0],
      [shape, glass >> 16, (glass >> 8) & 255, glass & 255], lamp);
  }

  block(p: Paint, x: number, y: number, z: number, width: number, height: number, depth: number, attached = false): void {
    const form = this.geo.forms.get(attached ? "trim" : "box", () => box(attached));
    this.add(p, form, [x - width / 2, y - height / 2, z - depth / 2], [width, height, depth]);
  }

  /** One extruded profile for every matching rounded edge, of any length. */
  moulding(p: Paint, cx: number, cy: number, cz: number, span: number, h: number, d: number, steps: 2 | 4 = 4) {
    const shape = this.geo.forms.get("round:" + keyOf([d / h, steps]), () => {
      const form = empty(), x = 0, y = 0, z = 0, height = 1, width = 1, depth = d / h;
      const r = height / 2, l = x - width / 2, b = x + width / 2;
      const profile: V3[] = [[0, y - r, z]], normals: V3[] = [[0, -1, 0]];
      for (let i = 0; i <= steps; i++) {
        const t = (i - steps / 2) * Math.PI / steps, dy = Math.sin(t), dz = Math.cos(t);
        profile.push([0, y + r * dy, z + depth - r + r * dz]);
        normals.push([0, dy, dz]);
      }
      profile.push([0, y + r, z]);
      normals.push([0, 1, 0]);
      const end = (u: number) => profile.map(([, v, w]): V3 => [u, v, w]);
      const left = end(l), right = end(b);
      for (let i = 1; i < profile.length; i++) {
        const a = normals[i - 1]!, c = normals[i]!;
        append(form, [left[i - 1]!, right[i - 1]!, right[i]!, left[i]!], [a, a, c, c]);
      }
      append(form, left);
      append(form, right.reverse());
      return form;
    });
    this.add(p, shape, [cx, cy, cz], [span, h, h]);
  }

  /** Different thicknesses at the same aspect and angle share one bar. */
  bar(p: Paint, from: V3, to: V3, thickness: number): void {
    const b = minus(to, from).map((v) => v / thickness) as V3;
    const shape = this.geo.forms.get("bar:" + keyOf(b), () => {
      const form = empty(), a: V3 = [0, 0, 0], size = 1;
      const dir = unit(minus(b, a));
      const u = unit(cross(dir, Math.abs(dir[2]) > 0.97 ? [1, 0, 0] : [0, 0, 1])), v = cross(dir, u);
      const end = (origin: V3, i: number) => {
        const s = (i % 4 < 2 ? 1 : -1) * size / 2, t = (i % 4 === 1 || i % 4 === 2 ? 1 : -1) * size / 2;
        return origin.map((c, k) => c + s * u[k]! + t * v[k]!) as V3;
      };
      for (let i = 0; i < 4; i++) append(form, [end(a, i), end(a, i + 1), end(b, i + 1), end(b, i)]);
      return form;
    });
    this.add(p, shape, from, [thickness, thickness, thickness]);
  }

  /** One shared panel for a landing, independent of the span. */
  guardrail(p: Paint, x: number, y: number, z: number, width: number, close = false) {
    const shape = this.geo.forms.get(close ? "guardrail:close" : "guardrail", () => {
      const form = empty();
      append(form, [[0, 0.96, 0], [1, 0.96, 0], [1, 1.06, 0], [0, 1.06, 0]]);
      const bars = close ? 10 : 4, gauge = close ? 0.014 : 0.02;
      if (close) append(form, [[0, 1.06, 0], [1, 1.06, 0], [1, 1.06, -0.09], [0, 1.06, -0.09]]);
      for (let i = 0; i <= bars; i++) {
        const a = (1 - gauge) * i / bars, b = a + gauge;
        append(form, [[a, 0.08, 0], [b, 0.08, 0], [b, 0.96, 0], [a, 0.96, 0]]);
      }
      return form;
    });
    this.add(p, shape, [x - width / 2, y, z], [width, 1, 1]);
  }

  /** A repeatable flight between two landings. Each tread has just its
   * top and street edge. Turning the whole flight also swaps the edge,
   * so keep the two directions as separate prototypes. */
  flight(p: Paint, x: number, y: number, z: number, run: number, rise: number, depth: number) {
    const right = run > 0;
    const shape = this.geo.forms.get(right ? "flight:right" : "flight:left", () => {
      const form = empty(), n = 9;
      for (let i = 0; i < n; i++) {
        const a = i / n, b = (i + 1) / n, h = (right ? i + 1 : n - i) / (n + 1);
        append(form, [[a, h, 1], [b, h, 1], [b, h, 0], [a, h, 0]]);
        append(form, [[a, h - 0.021, 1], [b, h - 0.021, 1], [b, h, 1], [a, h, 1]]);
      }
      return form;
    });
    this.add(p, shape, [x - Math.abs(run) / 2, y, z - depth], [Math.abs(run), rise, depth]);
  }

  /** A straight cylinder shares one form across heights and radii. */
  drum(p: Paint, cx: number, cy: number, cz: number, radius: number, cap: number, height: number, count: number): void {
    const sy = radius === cap ? height : radius;
    const top = cap / radius, h = height / sy;
    const shape = this.geo.forms.get("drum:" + keyOf([top, h, count]), () => {
      const form = empty(), x = 0, y = 0, z = 0, r = 1;
      const circle = (i: number, radius: number, height: number): V3 => {
        const t = 2 * Math.PI * i / count;
        return [x + Math.sin(t) * radius, y + height, z + Math.cos(t) * radius];
      };
      const low = Array.from({ length: count }, (_, i) => circle(i, r, 0));
      const high = low.map((_, i) => circle(i, top, h));
      for (let i = 0; i < count; i++) {
        const j = (i + 1) % count;
        append(form, [low[i]!, low[j]!, high[j]!, high[i]!]);
      }
      append(form, high);
      append(form, low.reverse());
      return form;
    });
    this.add(p, shape, [cx, cy, cz], [radius, sy, radius]);
  }
}
