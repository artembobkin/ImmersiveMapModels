// A polygon's holes joined into its shell by cuts to shell vertices, one
// ring the ear clipper can triangulate: JTS's PolygonHoleJoiner (with its
// PolygonNoder) as SwiftTopology ports it from GEOS 3.13. The rings are
// replaced by their noded coordinates (a hole touching the shell or another
// hole gets a node there), the holes sorted by their envelopes, each joined
// at its lowest left vertex to the nearest joined vertex left of it that a
// cut reaches without crossing the boundary. The spatial indexes of JTS are
// plain scans here: the same answers for the rings of a building.

import type { P2 } from "../Vec.ts";
import { signedArea } from "../Vec.ts";
import { compareXY, intersectSegments, isInteriorSegment, isInteriorTo } from "./Robust.ts";

const same = (a: P2, b: P2) => a.x === b.x && a.y === b.y;

/** A closed ring (first point again at the end) in the orientation asked. */
function oriented(ring: readonly P2[], clockwise: boolean): P2[] {
  const closed = same(ring[0]!, ring[ring.length - 1]!) ? [...ring] : [...ring, ring[0]!];
  const isCW = signedArea(closed.slice(0, -1)) < 0;
  return isCW === clockwise ? closed : closed.reverse();
}

function envelope(r: readonly P2[]): [number, number, number, number] {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const p of r) {
    a = Math.min(a, p.x);
    b = Math.min(b, p.y);
    c = Math.max(c, p.x);
    d = Math.max(d, p.y);
  }
  return [a, b, c, d];
}

/** The rings noded against each other: a node where one touches another
 * inside a segment, and which holes touch anything. */
function nodeRings(rings: P2[][]): { noded: P2[][]; touching: boolean[] } {
  const nodes: { at: P2; seg: number }[][] = rings.map(() => []);
  const touching = rings.map(() => false);
  for (let r0 = 0; r0 < rings.length; r0++) {
    for (let r1 = 0; r1 < rings.length; r1++) {
      if (r0 === r1) continue;
      const a = rings[r0]!, b = rings[r1]!;
      for (let i = 0; i + 1 < a.length; i++) {
        for (let j = 0; j + 1 < b.length; j++) {
          // Each pair once, as the noder's mutual pass.
          if (r0 > r1) continue;
          const li = intersectSegments(a[i]!, a[i + 1]!, b[j]!, b[j + 1]!);
          if (li.count !== 1) continue;
          if (r0 > 0) touching[r0] = true;
          if (r1 > 0) touching[r1] = true;
          const pt = li.points[0]!;
          if (isInteriorTo(li, a[i]!, a[i + 1]!)) nodes[r0]!.push({ at: pt, seg: same(pt, a[i + 1]!) ? i + 1 : i });
          else if (isInteriorTo(li, b[j]!, b[j + 1]!)) nodes[r1]!.push({ at: pt, seg: same(pt, b[j + 1]!) ? j + 1 : j });
        }
      }
    }
  }
  const noded = rings.map((ring, k) => {
    const out: P2[] = [];
    const push = (p: P2) => {
      const last = out[out.length - 1];
      if (!last || !same(last, p)) out.push(p);
    };
    for (let i = 0; i < ring.length; i++) {
      push(ring[i]!);
      if (i + 1 >= ring.length) break;
      const a = ring[i]!;
      const along = nodes[k]!.filter((n) => n.seg === i).map((n) => n.at);
      along.sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y));
      for (const p of along) push(p);
    }
    return out;
  });
  return { noded, touching };
}

const prev = (i: number, size: number) => (i === 0 ? size - 2 : i - 1);
const next = (i: number, size: number) => (size < 2 || i + 1 > size - 2 ? 0 : i + 1);

/** The one ring of a polygon with its holes joined in (clockwise, closed). */
export function joinHoles(outer: readonly P2[], holes: readonly (readonly P2[])[]): P2[] {
  let shell = oriented(outer, true);
  let holeRings = [...holes]
    .sort((a, b) => {
      const ea = envelope(a), eb = envelope(b);
      for (let k = 0; k < 4; k++) if (ea[k]! !== eb[k]!) return ea[k]! < eb[k]! ? -1 : 1;
      return 0;
    })
    .map((h) => oriented(h, false));
  let touching: boolean[] = [];
  if (holeRings.length > 0) {
    const n = nodeRings([shell, ...holeRings]);
    shell = n.noded[0]!;
    holeRings = n.noded.slice(1);
    touching = n.touching.slice(1);
  }
  let joined = [...shell];
  if (holeRings.length === 0) return joined;
  const boundary: [P2, P2][] = [];
  for (const r of [shell, ...holeRings]) for (let i = 0; i + 1 < r.length; i++) boundary.push([r[i]!, r[i + 1]!]);
  // The joined ring's points, sorted and each once.
  const pts: P2[] = [];
  const lowerBound = (p: P2) => {
    let lo = 0, hi = pts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (compareXY(pts[mid]!, p) < 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const insert = (p: P2) => {
    const i = lowerBound(p);
    if (i < pts.length && compareXY(pts[i]!, p) === 0) return;
    pts.splice(i, 0, p);
  };
  const has = (p: P2) => {
    const i = lowerBound(p);
    return i < pts.length && compareXY(pts[i]!, p) === 0;
  };
  for (const p of joined) insert(p);
  const intersectsBoundary = (p0: P2, p1: P2) =>
    boundary.some(([a, b]) => {
      const li = intersectSegments(p0, p1, a, b);
      if (li.count === 0) return false;
      if (li.count === 2) return true;
      return isInteriorTo(li, p0, p1) || isInteriorTo(li, a, b);
    });
  const findJoinIndex = (joinCoord: P2, holeJoinCoord: P2): number => {
    for (let i = 0; i < joined.length - 1; i++) {
      if (!same(joinCoord, joined[i]!)) continue;
      const node = joined[i]!;
      const s0 = joined[prev(i, joined.length)]!;
      const s1 = joined[next(i, joined.length)]!;
      if (isInteriorSegment(node, s0, s1, holeJoinCoord)) return i;
    }
    throw new Error("Unable to find shell join index with interior join line");
  };
  const addJoinedHole = (joinIndex: number, hole: P2[], holeJoinIndex: number) => {
    const joinPt = joined[joinIndex]!;
    const touch = same(joinPt, hole[holeJoinIndex]!);
    const section: P2[] = [];
    if (!touch) section.push(hole[holeJoinIndex]!);
    const size = hole.length - 1;
    let index = holeJoinIndex;
    for (let k = 0; k < size; k++) {
      index = (index + 1) % size;
      section.push(hole[index]!);
    }
    if (!touch) section.push(joinPt);
    joined = [...joined.slice(0, joinIndex + 1), ...section, ...joined.slice(joinIndex + 1)];
    for (const p of section) insert(p);
  };
  holeRings.forEach((hole, index) => {
    if (touching[index]) {
      const t = hole.findIndex((p) => has(p));
      if (t >= 0) {
        const joinIndex = findJoinIndex(hole[t]!, hole[prev(t, hole.length)]!);
        addJoinedHole(joinIndex, hole, t);
        return;
      }
    }
    if (hole.length <= 1) throw new Error("Unable to find shell join index with interior join line");
    let low = -1;
    for (let i = 0; i < hole.length - 1; i++) if (low < 0 || compareXY(hole[i]!, hole[low]!) < 0) low = i;
    const holeJoin = hole[low]!;
    // The joinable vertex: left of the hole's lowest left vertex, the nearest in order first.
    let it = (() => {
      let lo = 0, hi = pts.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (compareXY(holeJoin, pts[mid]!) < 0) hi = mid;
        else lo = mid + 1;
      }
      return lo;
    })();
    for (;;) {
      if (it >= pts.length) throw new Error("Unable to find joinable vertex");
      if (pts[it]!.x !== holeJoin.x) break;
      it += 1;
    }
    do {
      if (it <= 0) throw new Error("Unable to find joinable vertex");
      it -= 1;
    } while (intersectsBoundary(holeJoin, pts[it]!) && it !== 0);
    const joinIndex = findJoinIndex(pts[it]!, holeJoin);
    addJoinedHole(joinIndex, hole, low);
  });
  return joined;
}
