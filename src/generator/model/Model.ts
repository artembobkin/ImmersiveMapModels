// A landmark's model as it is built, TileKit's `LandmarkGenerator.Model`:
// its triangles by colour name (three corners each, X east, Y north, Z up),
// every triangle also in the order it was made with the closed solid it
// belongs to (what the union and `separate` work on), and the faces it is
// built of: a triangle turned to look along a hint, a convex polygon
// fanned, a flat cap of a polygon with holes. The builders of walls,
// masses, roofs, features, shapes and sculptures are functions on it in the
// files beside this one, as the Swift's extensions are.

import { type P2, type V3, cross3, dot3, len3, min3, max3, sub3 } from "../Vec.ts";
import { constrainedDelaunay } from "../geometry/Triangulate.ts";
import { fixed } from "../Format.ts";
import type { Palette } from "../../palette/Palette.ts";

export interface Face {
  a: V3;
  b: V3;
  c: V3;
  colour: string;
  solid: number;
  /** A face of a round form: its corners are lit as one surface with its smooth neighbours (`Smooth.ts`). */
  smooth?: boolean;
}

export class Model {
  /** Triangles by colour name, three corners each. */
  tris = new Map<string, V3[]>();
  /** Whether each triangle of a colour is smooth, as `tris` has them. */
  smoothTris = new Map<string, boolean[]>();
  /** Whether the faces made now are smooth: set by the builder of a round form while it makes it. */
  smooth = false;
  /** How many sides a round solid gets unless told: more for a sculpture drawn larger. */
  roundSegments = 10;
  /** Every triangle in the order it was made, with its colour and solid. */
  faces: Face[] = [];
  /** The solid the faces made now belong to: every builder of a closed body begins one. */
  solid = 0;
  /** How the union went: solids united, solids kept as they were. */
  united = 0;
  keptRaw = 0;
  /** Triangles no outside camera could see, dropped. */
  hidden = 0;

  /** The palette the recipe's colours are checked against, and how much
   * larger an emphasised sculpture is drawn (LANDMARK_EMPHASIS). */
  constructor(readonly palette: Palette, readonly emphasis: number) {}

  begin(): void {
    this.solid += 1;
  }

  get triangles(): number {
    let n = 0;
    for (const list of this.tris.values()) n += list.length;
    return n / 3;
  }

  /** A triangle turned to look along `hint`. */
  tri(a: V3, b: V3, c: V3, hint: V3, colour: string): void {
    const n = cross3(sub3(b, a), sub3(c, a));
    if (!(len3(n) > 1e-9)) return;
    const [p, q, r] = dot3(n, hint) >= 0 ? [a, b, c] : [a, c, b];
    let list = this.tris.get(colour);
    if (!list) {
      list = [];
      this.tris.set(colour, list);
    }
    list.push(p, q, r);
    const flags = this.smoothTris.get(colour);
    if (flags) flags.push(this.smooth);
    else this.smoothTris.set(colour, [this.smooth]);
    this.faces.push(this.smooth ? { a: p, b: q, c: r, colour, solid: this.solid, smooth: true } : { a: p, b: q, c: r, colour, solid: this.solid });
  }

  /** A convex planar polygon, fanned. */
  face(p: readonly V3[], hint: V3, colour: string): void {
    if (p.length < 3) return;
    for (let i = 1; i < p.length - 1; i++) this.tri(p[0]!, p[i]!, p[i + 1]!, hint, colour);
  }

  /** A polygon with holes, flat at `z`, looking up or down. */
  cap(ring: readonly P2[], z: number, up: boolean, colour: string, holes: readonly (readonly P2[])[] = []): void {
    for (const t of constrainedDelaunay(ring, holes)) {
      this.tri({ x: t[0].x, y: t[0].y, z }, { x: t[1].x, y: t[1].y, z }, { x: t[2].x, y: t[2].y, z }, { x: 0, y: 0, z: up ? 1 : -1 }, colour);
    }
  }

  /** The colour names in use, sorted. */
  colours(): string[] {
    return [...this.tris.keys()].filter((k) => (this.tris.get(k)?.length ?? 0) > 0).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  /** The build's summary, as set_recipe says it. */
  get summary(): string {
    let lo: V3 | undefined;
    let hi: V3 | undefined;
    for (const list of this.tris.values()) {
      for (const p of list) {
        lo = lo ? min3(lo, p) : p;
        hi = hi ? max3(hi, p) : p;
      }
    }
    if (!lo || !hi) return "nothing built";
    return (
      `${this.triangles} triangles (${this.united} solids united into one shell` +
      (this.keptRaw > 0 ? `, ${this.keptRaw} kept apart, not closed` : "") +
      (this.hidden > 0 ? `, ${this.hidden} hidden dropped` : "") +
      `), ${fixed(hi.x - lo.x, 0)} × ${fixed(hi.y - lo.y, 0)} m, ${fixed(hi.z, 1)} m high, colours ${this.colours().join(" ")}`
    );
  }
}
