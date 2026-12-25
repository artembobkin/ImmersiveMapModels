// A polygon's triangles with its edges kept, the Swift's
// `constrainedDelaunay`: JTS's ConstrainedDelaunayTriangulator as
// SwiftTopology ports it from GEOS 3.13, the holes joined into the shell
// (HoleJoiner.ts), the one ring clipped into ears (PolygonEarClipper), the
// triangles linked by their edges and flipped towards Delaunay
// (TriDelaunayImprover, its last triangle left out of each scan as in JTS).
// Every ring edge stays an edge of one triangle, so the caps and walls close
// with their neighbours, as the editor's do. (earcut, tried first, drops
// collinear points and mends crossing holes, which left open edges.)

import type { P2 } from "../Vec.ts";
import { joinHoles } from "./HoleJoiner.ts";
import { angleBetweenOriented, clockwise, compareXY, orientationIndex } from "./Robust.ts";

export type Triangle = [P2, P2, P2];

const same = (a: P2, b: P2) => a.x === b.x && a.y === b.y;

/** A triangle with its neighbours across its edges (edge i from vertex i to i + 1). */
class Tri {
  adj: (Tri | undefined)[] = [undefined, undefined, undefined];
  constructor(public p: [P2, P2, P2]) {}
  index(q: P2): number {
    return same(this.p[0], q) ? 0 : same(this.p[1], q) ? 1 : same(this.p[2], q) ? 2 : -1;
  }
  indexOf(t: Tri): number {
    return this.adj[0] === t ? 0 : this.adj[1] === t ? 1 : this.adj[2] === t ? 2 : -1;
  }
  replace(old: Tri, nu: Tri): void {
    for (let k = 0; k < 3; k++) {
      if (this.adj[k] !== undefined && this.adj[k] === old) {
        this.adj[k] = nu;
        return;
      }
    }
  }
  flip(index: number): void {
    const tri = this.adj[index]!;
    const index1 = tri.indexOf(this);
    const adj0 = this.p[index]!;
    const adj1 = this.p[(index + 1) % 3]!;
    const opp0 = this.p[(index + 2) % 3]!;
    const opp1 = tri.p[(index1 + 2) % 3]!;
    this.p = [opp1, opp0, adj0];
    tri.p = [opp0, opp1, adj1];
    const a0 = this.adj[(index + 2) % 3];
    const a1 = this.adj[(index + 1) % 3];
    const a2 = tri.adj[(index1 + 1) % 3];
    const a3 = tri.adj[(index1 + 2) % 3];
    this.adj = [tri, a0, a2];
    a2?.replace(tri, this);
    tri.adj = [this, a3, a1];
    a1?.replace(this, tri);
  }
}

/** Clips the ears of a clockwise closed ring, as JTS's PolygonEarClipper. */
function clipEars(vertex: readonly P2[]): Tri[] {
  if (vertex.length < 3) return [];
  let size = vertex.length - 1;
  const nextOf = Array.from({ length: size }, (_, i) => i + 1);
  nextOf[size - 1] = 0;
  const removed = new Uint8Array(vertex.length);
  let first = 0;
  const corner = [0, 1, 2];
  const pts = (): P2[] => [vertex[corner[0]!]!, vertex[corner[1]!]!, vertex[corner[2]!]!];
  const isConvex = (c: readonly P2[]) => orientationIndex(c[0]!, c[1]!, c[2]!) === clockwise;
  const isInvalid = (c: readonly P2[]) => same(c[1]!, c[0]!) || same(c[1]!, c[2]!) || same(c[0]!, c[2]!);
  const removeCorner = () => {
    const apex = corner[1]!;
    if (first === apex) first = nextOf[apex]!;
    nextOf[corner[0]!] = nextOf[apex]!;
    removed[apex] = 1;
    nextOf[apex] = -1;
    size -= 1;
    corner[1] = nextOf[corner[0]!]!;
    corner[2] = nextOf[corner[1]!]!;
  };
  const intersects = (a: P2, b: P2, c: P2, p: P2) => {
    const ext = orientationIndex(a, b, c) === 1 ? clockwise : 1;
    if (ext === orientationIndex(a, b, p)) return false;
    if (ext === orientationIndex(b, c, p)) return false;
    if (ext === orientationIndex(c, a, p)) return false;
    return true;
  };
  // The vertices are scanned in order, as the packed R-tree of JTS gives them.
  const findIntersectingVertex = (apex: number, c: readonly P2[]) => {
    const minX = Math.min(c[0]!.x, c[1]!.x, c[2]!.x), maxX = Math.max(c[0]!.x, c[1]!.x, c[2]!.x);
    const minY = Math.min(c[0]!.y, c[1]!.y, c[2]!.y), maxY = Math.max(c[0]!.y, c[1]!.y, c[2]!.y);
    let dupApex = -1;
    for (let v = 0; v < vertex.length; v++) {
      const q = vertex[v]!;
      if (q.x < minX || q.x > maxX || q.y < minY || q.y > maxY) continue;
      if (v === apex || v === vertex.length - 1 || removed[v]) continue;
      if (same(q, c[1]!)) dupApex = v;
      else if (same(q, c[0]!) || same(q, c[2]!)) continue;
      else if (intersects(c[0]!, c[1]!, c[2]!, q)) return v;
    }
    return dupApex;
  };
  const isValidEarScan = (apex: number, c: readonly P2[]) => {
    const cornerAngle = angleBetweenOriented(c[0]!, c[1]!, c[2]!);
    let curr = nextOf[first]!;
    let prevIndex = first;
    for (let k = 0; k < size; k++) {
      const vPrev = vertex[prevIndex]!;
      const v = vertex[curr]!;
      if (curr !== apex && same(v, c[1]!)) {
        const vNext = vertex[nextOf[curr]!]!;
        const aOut = angleBetweenOriented(c[0]!, c[1]!, vNext);
        const aIn = angleBetweenOriented(c[0]!, c[1]!, vPrev);
        if (aOut > 0 && aOut < cornerAngle) return false;
        if (aIn > 0 && aIn < cornerAngle) return false;
        if (aOut === 0 && aIn === cornerAngle) return false;
      }
      prevIndex = curr;
      curr = nextOf[curr]!;
    }
    return true;
  };
  const isValidEar = (apex: number, c: readonly P2[]) => {
    const hit = findIntersectingVertex(apex, c);
    if (hit < 0) return true;
    if (same(vertex[hit]!, c[1]!)) return isValidEarScan(apex, c);
    return false;
  };
  const out: Tri[] = [];
  let scans = 0;
  let c = pts();
  for (;;) {
    if (!isConvex(c)) {
      if (isInvalid(c)) removeCorner();
      scans += 1;
      if (scans > 2 * size) throw new Error("Unable to find a convex corner");
    } else if (isValidEar(corner[1]!, c)) {
      out.push(new Tri([c[0]!, c[1]!, c[2]!]));
      removeCorner();
      scans = 0;
    }
    if (scans > 2 * size) throw new Error("Unable to find a valid ear");
    if (size < 3) return out;
    corner[0] = nextOf[corner[0]!]!;
    corner[1] = nextOf[corner[0]!]!;
    corner[2] = nextOf[corner[1]!]!;
    c = pts();
  }
}

/** Links each triangle to the ones sharing its edges (TriangulationBuilder). */
function link(tris: readonly Tri[]): void {
  const map = new Map<string, Tri>();
  const key = (a: P2, b: P2) => {
    const [p, q] = compareXY(a, b) < 0 ? [b, a] : [a, b];
    return `${p.x},${p.y},${q.x},${q.y}`;
  };
  for (const tri of tris) {
    const [p0, p1, p2] = tri.p;
    const n = [map.get(key(p0, p1)), map.get(key(p1, p2)), map.get(key(p2, p0))];
    tri.adj = [n[0], n[1], n[2]];
    const edges: [P2, P2][] = [[p0, p1], [p1, p2], [p2, p0]];
    edges.forEach(([a, b], k) => {
      const adj = n[k];
      if (!adj) {
        const kk = key(a, b);
        if (!map.has(kk)) map.set(kk, tri);
        return;
      }
      const i = adj.index(b);
      if (i < 0) throw new Error("Tri::setTri - invalid index");
      adj.adj[i] = tri;
    });
  }
}

/** GEOS's in-circle test of `p` against (a, b, c): its two sums compared. */
function inCircle(a: P2, b: P2, c: P2, p: P2): boolean {
  const adx = a.x - p.x, ady = a.y - p.y;
  const bdx = b.x - p.x, bdy = b.y - p.y;
  const cdx = c.x - p.x, cdy = c.y - p.y;
  const alift = adx * adx + ady * ady, blift = bdx * bdx + bdy * bdy, clift = cdx * cdx + cdy * cdy;
  const sumA = clift * (adx * bdy) + (alift * (bdx * cdy) + blift * (cdx * ady));
  const sumB = clift * (bdx * ady) + (alift * (cdx * bdy) + blift * (adx * cdy));
  return sumA > sumB;
}

function improve(tris: readonly Tri[]): void {
  for (let it = 0; it < 200; it++) {
    let count = 0;
    for (let i = 0; i < tris.length - 1; i++) {
      const tri = tris[i]!;
      for (let j = 0; j < 3; j++) {
        const t1 = tri.adj[j];
        if (!t1) continue;
        const index1 = t1.indexOf(tri);
        const adj0 = tri.p[j]!, adj1 = tri.p[(j + 1) % 3]!, opp0 = tri.p[(j + 2) % 3]!;
        const opp1 = t1.p[(index1 + 2) % 3]!;
        if (orientationIndex(opp0, adj0, opp1) !== orientationIndex(opp1, adj1, opp0)) continue;
        // JTS's isInCircle(a, b, c, p) is GEOS's test of (a, c, b, p).
        if (inCircle(adj0, opp0, adj1, opp1) || inCircle(adj1, opp1, adj0, opp0)) {
          tri.flip(j);
          count++;
        }
      }
    }
    if (count === 0) return;
  }
}

/** The triangles of a polygon (its outer ring and holes, open rings); none
 * where the triangulator fails, as GEOS's failure gave an empty result. */
export function constrainedDelaunay(outer: readonly P2[], holes: readonly (readonly P2[])[] = []): Triangle[] {
  if (outer.length < 3) return [];
  try {
    const ring = joinHoles(outer, holes.filter((h) => h.length >= 3));
    const tris = clipEars(ring);
    link(tris);
    improve(tris);
    return tris.map((t) => [t.p[0], t.p[1], t.p[2]]);
  } catch {
    return [];
  }
}
