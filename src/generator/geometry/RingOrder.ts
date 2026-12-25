// The order of a result's ring as GEOS gives it, so the generator's walks
// over a ring (a corner removal from index 0, a plinth's corner reach from
// its first vertex) come out as the editor's: a buffer's shell clockwise
// from its first vertex's join, an overlay's clockwise from where the
// subject's own vertices resume (both seen on SwiftTopology's answers).

import { type P2, signedArea } from "../Vec.ts";
import { scale } from "./Planar.ts";

/** A ring clockwise, as GEOS gives a shell, its first vertex kept first. */
export function clockwise(ring: readonly P2[]): P2[] {
  return signedArea(ring) <= 0 ? [...ring] : [ring[0]!, ...ring.slice(1).reverse()];
}

/** A ring turned to start at its vertex nearest to `p`. */
export function startNear(ring: P2[], p: P2): P2[] {
  let best = 0;
  let bestD = Infinity;
  ring.forEach((q, i) => {
    const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
    if (d < bestD) {
      best = i;
      bestD = d;
    }
  });
  return [...ring.slice(best), ...ring.slice(0, best)];
}

/** An overlay's ring in GEOS's order (as OverlayNG gives it, seen on
 * SwiftTopology): clockwise, starting where the subject's own vertices
 * resume, the last (counter-clockwise) of the run holding the subject's
 * lowest-numbered vertex that is left. */
export function overlayOrder(ring: readonly P2[], subject: readonly P2[] | undefined): P2[] {
  const cw = clockwise(ring);
  if (!subject) return cw;
  // A subject vertex is one within a few grid units (the opening moves them by one or two).
  const tol = 4 / scale;
  const of = cw.map((q) => {
    const i = subject.findIndex((s) => Math.abs(s.x - q.x) <= tol && Math.abs(s.y - q.y) <= tol);
    return i >= 0 ? i : undefined;
  });
  let lowest = -1;
  for (let i = 0; i < cw.length; i++) if (of[i] !== undefined && (lowest < 0 || of[i]! < of[lowest]!)) lowest = i;
  if (lowest < 0) return cw;
  // Back along the clockwise ring while the subject's vertices go on: the run's first in clockwise order.
  let s = lowest;
  for (let k = 0; k < cw.length; k++) {
    const prev = (s + cw.length - 1) % cw.length;
    if (of[prev] === undefined || prev === lowest) break;
    s = prev;
  }
  return [...cw.slice(s), ...cw.slice(0, s)];
}

