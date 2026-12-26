// A piece of a surface, seen from above as a polygon, divided by a line of the
// tiles' grid. The points on the cut are worked out once and given to both
// sides. The polygon runs counter-clockwise and says of each edge what it is.

import type { P2 } from "../generator/Vec.ts";
import type { Vertex } from "./Shape.ts";

/** `side`: the road's own edge; `row`: where its next piece goes on; `open`: an end nothing carries on; `cut`: a tile's edge. */
export type Edge = "left" | "right" | "row" | "open" | "cut";
export interface Corner { q: Vertex; edge: Edge }
export type Piece = Corner[];

const eps = 1e-6;

export function inside(piece: readonly Corner[], p: P2): boolean {
  let is = false;
  for (let i = 0, j = piece.length - 1; i < piece.length; j = i++) {
    const a = piece[i]!.q.p, b = piece[j]!.q.p;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) is = !is;
  }
  return is;
}

/** A point of a straight edge, the same whichever way the edge is given. */
function between(a: Vertex, b: Vertex, axis: "x" | "y", at: number): Vertex {
  if (a.p.x > b.p.x || (a.p.x === b.p.x && a.p.y > b.p.y)) return between(b, a, axis, at);
  const t = (at - a.p[axis]) / (b.p[axis] - a.p[axis]), mix = (x: number, y: number) => x + (y - x) * t;
  const n = { x: mix(a.n.x, b.n.x), y: mix(a.n.y, b.n.y), z: mix(a.n.z, b.n.z) }, l = Math.hypot(n.x, n.y, n.z);
  return { p: { x: mix(a.p.x, b.p.x), y: mix(a.p.y, b.p.y), z: mix(a.p.z, b.p.z), [axis]: at }, n: { x: n.x / l, y: n.y / l, z: n.z / l }, u: mix(a.u, b.u), v: mix(a.v, b.v) };
}

/** The two sides of a piece about the line where `axis` is `at`. `along` gives the points between two on the cut, in order. */
export function divide(piece: Piece, axis: "x" | "y", at: number, along: (a: Vertex, b: Vertex) => Vertex[]): [under: Piece[], over: Piece[]] {
  const off = (q: Vertex) => (Math.abs(q.p[axis] - at) < eps ? 0 : Math.sign(q.p[axis] - at));
  const ring: Piece = [];
  piece.forEach((c, i) => {
    const next = piece[(i + 1) % piece.length]!;
    ring.push(c);
    if (off(c.q) * off(next.q) < 0) ring.push({ q: between(c.q, next.q, axis, at), edge: c.edge });
  });
  if (ring.every((c) => off(c.q) <= 0)) return [[piece], []];
  if (ring.every((c) => off(c.q) >= 0)) return [[], [piece]];
  type Way = Corner & { to: Vertex };
  const ways: [Way[], Way[]] = [[], []];
  const other = axis === "x" ? "y" : "x";
  ring.forEach((c, i) => {
    const to = ring[(i + 1) % ring.length]!.q, side = off(c.q) || off(to);
    // An edge along the cut is of the side the piece is on: left of it.
    const of = side || (axis === "x" ? -Math.sign(to.p.y - c.q.p.y) : Math.sign(to.p.x - c.q.p.x));
    ways[of < 0 ? 0 : 1].push({ ...c, to });
  });
  const on = ring.filter((c) => off(c.q) === 0).map((c) => c.q).sort((a, b) => a.p[other] - b.p[other]);
  const edges = ring.flatMap((c, i) => { const to = ring[(i + 1) % ring.length]!.q; return off(c.q) === 0 && off(to) === 0 ? [[c.q, to]] : []; });
  for (let i = 0; i + 1 < on.length; i++) {
    const a = on[i]!, b = on[i + 1]!, middle = { x: (a.p.x + b.p.x) / 2, y: (a.p.y + b.p.y) / 2 };
    if (b.p[other] - a.p[other] < eps || edges.some((e) => e.includes(a) && e.includes(b)) || !inside(ring, middle)) continue;
    const run = [a, ...along(a, b), b];
    for (let k = 0; k + 1 < run.length; k++) {
      const up: Way = { q: run[k]!, edge: "cut", to: run[k + 1]! }, down: Way = { q: run[k + 1]!, edge: "cut", to: run[k]! };
      // Upwards along x = at the piece on the left is the one under it; along y = at it is the one over.
      ways[axis === "x" ? 0 : 1].push(up);
      ways[axis === "x" ? 1 : 0].push(down);
    }
  }
  return ways.map((side) => {
    const pieces: Piece[] = [], left = new Set(side);
    for (const first of side) {
      if (!left.delete(first)) continue;
      const loop: Way[] = [first];
      for (let now = first; now.to !== first.q; ) {
        const next = [...left].find((w) => w.q === now.to);
        if (!next) throw new Error("a cut that does not close");
        left.delete(next);
        loop.push((now = next));
      }
      if (loop.length > 2) pieces.push(loop.map(({ q, edge }) => ({ q, edge })));
    }
    return pieces;
  }) as [Piece[], Piece[]];
}
