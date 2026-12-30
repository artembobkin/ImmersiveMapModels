import earcut from "earcut";
import { bakeFaces } from "../../archive/pkg/archive_wasm.js";
import { readPiece } from "../../archive/PieceTile.ts";
import { type P2, p2 } from "../../generator/Vec.ts";
import type { Polygon } from "../../generator/geometry/Planar.ts";
import { tileOf } from "../../map/TileGrid.ts";
import { clamp } from "./Plan.ts";
import { mix } from "./Style.ts";

type XYZ = [number, number, number];
export type GridPaint = { shape: number; glass: number; lamp: number; cols: number; rows: number; u: number; v: number };
const solid: GridPaint = { shape: 0, glass: 0, lamp: 255, cols: 0, rows: 0, u: 0, v: 0 };
const xyz = (p: P2, z: number): XYZ => [p.x, p.y, z];
const step = (value: number) => clamp(0, Math.round(value * 256), 65535);
const components = (rgb: number): XYZ => [rgb >> 16 & 255, rgb >> 8 & 255, rgb & 255];
const light: XYZ = [0, 0, 1], down: XYZ = [0, 0, -1];

/** One compact, fully painted model, with its own selectable identity. */
export class Mesh {
  private pos: number[] = [];
  private nor: number[] = [];
  private colours: number[] = [];
  private lamps: number[] = [];
  private uv: number[] = [];
  private windows: number[] = [];
  private panes: number[] = [];
  private table: number[] = [];
  private palette = new Map<number, number>();
  constructor(readonly centre: P2, readonly scale: number) {}
  get triangles() { return this.colours.length / 3; }

  private vertex(point: XYZ, normal: XYZ, rgb: number, ink = solid, u = 0, v = 0) {
    let index = this.palette.get(rgb);
    if (index === undefined) {
      if (this.palette.size === 256) throw new Error("The building needs more than 256 colours.");
      index = this.palette.size;
      this.palette.set(rgb, index);
      this.table.push(...components(rgb));
    }
    this.pos.push((point[0] - this.centre.x) * this.scale, (point[1] - this.centre.y) * this.scale, point[2]);
    this.nor.push(...normal);
    this.colours.push(index);
    this.lamps.push(ink.lamp);
    this.uv.push(step(u), step(v));
    this.windows.push(ink.shape);
    this.panes.push(...components(ink.glass));
  }

  triangle(a: XYZ, b: XYZ, c: XYZ, rgb: number, normal?: XYZ) {
    if (!normal) {
      const x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2];
      const i = c[0] - a[0], j = c[1] - a[1], k = c[2] - a[2];
      const u = y * k - z * j, v = z * i - x * k, w = x * j - y * i;
      const n = Math.sqrt(u * u + v * v + w * w);
      if (n < 1e-7) return;
      normal = [u / n, v / n, w / n];
    }
    this.vertex(a, normal, rgb);
    this.vertex(b, normal, rgb);
    this.vertex(c, normal, rgb);
  }

  wall(a: P2, b: P2, base: number, top: number, rgb: number, ink = solid) {
    const x = b.x - a.x, y = b.y - a.y, len = Math.hypot(x, y);
    if (len < 0.002 || top - base < 0.002) return;
    const n: XYZ = [y / len, -x / len, 0];
    const { u, v, cols, rows } = ink;
    const q = xyz(a, base), r = xyz(b, top);
    this.vertex(q, n, rgb, ink, u, v);
    this.vertex(xyz(b, base), n, rgb, ink, u + cols, v);
    this.vertex(r, n, rgb, ink, u + cols, v + rows);
    this.vertex(q, n, rgb, ink, u, v);
    this.vertex(r, n, rgb, ink, u + cols, v + rows);
    this.vertex(xyz(a, top), n, rgb, ink, u, v + rows);
  }

  cap(p: Polygon, z: number, rgb: number, bottom = false) {
    const points = p.outer.slice(), holes: number[] = [];
    for (const hole of p.holes) { holes.push(points.length); points.push(...hole); }
    const indices = earcut(points.flatMap(a => [a.x, a.y]), holes, 2);
    for (let i = 0; i < indices.length; i += 3) {
      const a = points[indices[i]!]!, b = points[indices[i + 1]!]!, c = points[indices[i + 2]!]!;
      this.triangle(xyz(a, z), xyz(bottom ? c : b, z), xyz(bottom ? b : c, z), rgb, bottom ? down : light);
    }
  }

  bake(id: string, replaces: string[], latitude: number, longitude: number, z: number) {
    if (!this.triangles) throw new Error("No triangles left in " + id);
    const { x, y } = tileOf(latitude, longitude, z);
    return readPiece(bakeFaces(z, x, y, id, latitude, longitude, 15, replaces, this.pos, this.nor, this.colours,
      new Uint8Array(this.colours.length).fill(255), this.lamps, this.uv, this.windows, this.panes, this.table, []));
  }
}

/** A street elevation. Positive distance is outside, towards the street. */
export class Elevation {
  readonly width: number;
  readonly dx: number;
  readonly dy: number;
  constructor(readonly mesh: Mesh, readonly a: P2, b: P2) {
    this.width = Math.hypot(b.x - a.x, b.y - a.y);
    this.dx = (b.x - a.x) / this.width;
    this.dy = (b.y - a.y) / this.width;
  }
  at(along: number, out: number) {
    return p2(this.a.x + this.dx * along + this.dy * out, this.a.y + this.dy * along - this.dx * out);
  }
  panel(l: number, r: number, d: number, z0: number, z1: number, colour: number, ink?: GridPaint) {
    if (r - l > 0.002) this.mesh.wall(this.at(l, d), this.at(r, d), z0, z1, colour, ink);
  }
  box(l: number, r: number, back: number, front: number, floor: number, top: number, colour: number, closed = false) {
    if (r - l < 0.002 || top - floor < 0.002 || front <= back) return;
    const a = this.at(l, front), b = this.at(r, front), c = this.at(r, back), d = this.at(l, back);
    this.mesh.wall(a, b, floor, top, colour);
    this.mesh.wall(b, c, floor, top, colour);
    this.mesh.wall(d, a, floor, top, colour);
    if (closed) this.mesh.wall(c, d, floor, top, colour);
    this.mesh.triangle(xyz(a, top), xyz(b, top), xyz(c, top), colour, light);
    this.mesh.triangle(xyz(a, top), xyz(c, top), xyz(d, top), colour, light);
    if (floor > 0) {
      this.mesh.triangle(xyz(b, floor), xyz(a, floor), xyz(c, floor), colour, down);
      this.mesh.triangle(xyz(c, floor), xyz(a, floor), xyz(d, floor), colour, down);
    }
  }
  slash(x0: number, x1: number, d: number, z0: number, z1: number, height: number, colour: number) {
    const a = this.at(x0, d), b = this.at(x1, d);
    this.mesh.triangle(xyz(a, z0), xyz(b, z1), xyz(b, z1 + height), colour);
    this.mesh.triangle(xyz(a, z0), xyz(b, z1 + height), xyz(a, z0 + height), colour);
  }
  cornice(z: number, rgb: number, ornate: boolean) {
    const span = this.width;
    this.box(0, span, -0.04, 0.26, z - 0.30, z + 0.11, rgb);
    if (!ornate) return;
    this.box(-0.05, span + 0.05, -0.08, 0.45, z + 0.11, z + 0.24, mix(rgb, 0xffdfae, 0.18));
    const count = Math.min(18, Math.round(span / 0.85));
    for (let i = 0; i < count; i++) {
      const x = (i + 0.5) / count * span;
      this.panel(x - 0.09, x + 0.09, 0.29, z - 0.42, z + 0.11, mix(rgb, 0x281c17, 0.22));
    }
  }
}
