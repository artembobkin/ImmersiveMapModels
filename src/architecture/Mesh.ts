// Private construction primitives. The recipe never sees coordinates, faces,
// texture axes or triangle counts. The front is +Z, up +Y, as in the GLB.
import type { V3 } from "../render/Camera.ts";
import { masonry, type Paint, type Surface } from "./Materials.ts";

export interface Batch {
  positions: number[];
  normals: number[];
  colours: number[];
  uv: number[];
  windows: number[];
  tangents: number[];
  indices: number[];
}

export class Geometry {
  batches = new Map<Surface, Batch>();
  count = 0;

  batch(surface: Surface): Batch {
    let batch = this.batches.get(surface);
    if (!batch) {
      batch = { positions: [], normals: [], colours: [], uv: [], windows: [], tangents: [], indices: [] };
      this.batches.set(surface, batch);
    }
    return batch;
  }
}

const minus = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: V3): V3 => {
  const n = Math.hypot(...v);
  if (n < 1e-9) throw new Error("Degenerate face in NYC geometry");
  return [v[0] / n, v[1] / n, v[2] / n];
};
const linear = Array.from({ length: 256 }, (_, i) => Math.round(255 * (i < 11 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4)));

export class Frame {
  constructor(readonly geo: Geometry, private x = 0, private z = 0, private cos = 1, private sin = 0) {}

  /** A facade's local X runs to its right, its Z out of the wall. */
  wall(x: number, z: number, turn: 0 | 1 | 2 | 3 = 0): Frame {
    const [a, , b] = this.point([x, 0, z]);
    const [c, , s] = this.rotate(([[1, 0, 0], [0, 0, -1], [-1, 0, 0], [0, 0, 1]] as V3[])[turn]!);
    return new Frame(this.geo, a, b, c, s);
  }

  private rotate([x, y, z]: V3): V3 { return [x * this.cos - z * this.sin, y, x * this.sin + z * this.cos]; }
  private point(p: V3): V3 {
    const [x, y, z] = this.rotate(p);
    return [x + this.x, y, z + this.z];
  }

  /** A convex face in counter-clockwise order. Masonry is confined to the upright building skin. */
  face(paint: Paint, points: V3[], normals?: V3[], startU?: number): void {
    const { colour, surface } = paint;
    const b = this.geo.batch(surface), base = b.positions.length / 3;
    const normal = normals ? null : unit(cross(minus(points[1]!, points[0]!), minus(points[2]!, points[0]!)));
    const tile = surface === "brick" || surface === "stone" ? masonry[surface].metres : 0;
    const red = linear[colour >> 16]!, green = linear[(colour >> 8) & 255]!, blue = linear[colour & 255]!;
    for (const [i, p] of points.entries()) {
      const n = this.rotate(normal ?? normals![i]!);
      b.positions.push(...this.point(p));
      b.normals.push(...n);
      if (surface === "glass") {
        // The sky is lighter towards the top of the pane. This is a vertex
        // tint, so all the glass in the street still shares a material.
        const k = i < 2 ? 0.65 : 1.56;
        b.colours.push(Math.min(255, Math.round(red * k)), Math.min(255, Math.round(green * k)), Math.min(255, Math.round(blue * k)), 255);
      } else b.colours.push(red, green, blue, 255);
      if (tile) {
        const u = startU === undefined ? p[0] : startU + Math.hypot(p[0] - points[0]![0], p[2] - points[0]![2]);
        b.uv.push(u / tile, -p[1] / tile);
        // Texture V grows down. The bitangent is -cross(N,T).
        b.tangents.push(n[2], 0, -n[0], -1);
      }
      if (i > 1) { b.indices.push(base, base + i - 1, base + i); this.geo.count++; }
    }
  }

  panel(p: Paint, x0: number, x1: number, y0: number, y1: number, z = 0): void {
    if (x1 - x0 > 1e-6 && y1 - y0 > 1e-6)
      this.face(p, [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]]);
  }

  /** A sheet of the building skin. Its coordinates count bays and storeys.
   * The same four bytes as a map window describe every opening in it. */
  painted(wall: Paint, x0: number, x1: number, y0: number, y1: number,
    u0: number, u1: number, v0: number, v1: number, shape: number, glass: number): void {
    this.panel({ colour: wall.colour, surface: "painted" }, x0, x1, y0, y1);
    const b = this.geo.batch("painted");
    b.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    for (let i = 0; i < 4; i++) b.windows.push(shape, glass >> 16, (glass >> 8) & 255, glass & 255);
  }

  /** A sill, pier or frame. Suppress the unseen rear quad on attached trim. */
  block(p: Paint, x: number, y: number, z: number, width: number, height: number, depth: number, attached = false): void {
    const l = x - width / 2, r = x + width / 2, a = y - height / 2, b = y + height / 2, f = z + depth / 2, k = z - depth / 2;
    this.panel(p, l, r, a, b, f);
    this.face(p, [[r, a, f], [r, a, k], [r, b, k], [r, b, f]]);
    this.face(p, [[l, a, k], [l, a, f], [l, b, f], [l, b, k]]);
    this.face(p, [[l, b, f], [r, b, f], [r, b, k], [l, b, k]]);
    this.face(p, [[l, a, k], [r, a, k], [r, a, f], [l, a, f]]);
    if (!attached) this.face(p, [[r, a, k], [l, a, k], [l, b, k], [r, b, k]]);
  }

  /** Attached stone or metal trim with a rounded bullnose. The arc normals
   * meet the top and underside tangentially. Both ends have flat cut faces. */
  moulding(p: Paint, x: number, y: number, z: number, width: number, height: number, depth: number) {
    const r = height / 2, l = x - width / 2, b = x + width / 2;
    const profile: V3[] = [[0, y - r, z]], normals: V3[] = [[0, -1, 0]];
    for (let i = 0; i <= 4; i++) {
      const t = (i - 2) * Math.PI / 4, dy = Math.sin(t), dz = Math.cos(t);
      profile.push([0, y + r * dy, z + depth - r + r * dz]);
      normals.push([0, dy, dz]);
    }
    profile.push([0, y + r, z]);
    normals.push([0, 1, 0]);
    const end = (u: number) => profile.map(([, v, w]): V3 => [u, v, w]);
    const left = end(l), right = end(b);
    for (let i = 1; i < profile.length; i++) {
      const a = normals[i - 1]!, c = normals[i]!;
      this.face(p, [left[i - 1]!, right[i - 1]!, right[i]!, left[i]!], [a, a, c, c]);
    }
    this.face(p, left);
    this.face(p, right.reverse());
  }

  /** A square bar between two joints. */
  bar(p: Paint, a: V3, b: V3, size: number): void {
    const dir = unit(minus(b, a));
    const u = unit(cross(dir, Math.abs(dir[2]) > 0.97 ? [1, 0, 0] : [0, 0, 1])), v = cross(dir, u);
    const end = (origin: V3, i: number) => {
      const s = (i % 4 < 2 ? 1 : -1) * size / 2, t = (i % 4 === 1 || i % 4 === 2 ? 1 : -1) * size / 2;
      return origin.map((c, k) => c + s * u[k]! + t * v[k]!) as V3;
    };
    for (let i = 0; i < 4; i++) this.face(p, [end(a, i), end(a, i + 1), end(b, i + 1), end(b, i)]);
  }

  /** A turned solid, with optional taper. */
  drum(p: Paint, x: number, y: number, z: number, r: number, top: number, h: number, count: number): void {
    const circle = (i: number, radius: number, height: number): V3 => {
      const t = 2 * Math.PI * i / count;
      return [x + Math.sin(t) * radius, y + height, z + Math.cos(t) * radius];
    };
    const low = Array.from({ length: count }, (_, i) => circle(i, r, 0));
    const high = low.map((_, i) => circle(i, top, h));
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      this.face(p, [low[i]!, low[j]!, high[j]!, high[i]!]);
    }
    this.face(p, high);
    this.face(p, low.reverse());
  }
}
