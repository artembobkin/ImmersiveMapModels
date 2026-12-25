// The public map's broad, soft corners and simplified windows in free modelling.
// Work in each wall's original metres. Rounding a corner must not renumber a
// wall for the agent, move a window, or make a lintel wrap round the corner.

import { Caricature } from "../generator/Caricature.ts";
import { type P2, add2, mul2, sub2 } from "../generator/Vec.ts";
import type { DoorAt } from "../generator/model/Walls.ts";
import type { ModelZoom } from "../archive/ModelZooms.ts";

/** Replace only the convex corners, with a bevel at a distance and a tangent arc up close.
 * Leave room for the end piers, portals and any opening that uses the full allowed width. */
export function softCorners<T extends DoorAt>(ring: readonly P2[], openings: T[], width: number, zoom: ModelZoom): { ring: readonly P2[]; openings: T[] } {
  if (width <= 0 || ring.length < 3) return { ring, openings };
  const n = ring.length;
  const edges = ring.map((p, i) => {
    const d = sub2(ring[(i + 1) % n]!, p);
    const length = Math.hypot(d.x, d.y);
    return { length, unit: mul2(d, 1 / Math.max(length, 1e-9)), end: length / 3, start: length / 3, index: i };
  });
  for (const { edge, door, t } of openings) {
    const e = edges[edge];
    if (!e) continue; // The kit reports the invalid wall.
    const w = door.width ?? 1.6;
    const margin = (door.sill ?? 0) > 0.01 ? 0.3 : Math.max(Caricature.portalWidth, door.portal ?? 0);
    const allow = (e.length - w / 0.6) / 2;
    e.start = Math.min(e.start, t - w / 2 - margin, allow);
    e.end = Math.min(e.end, e.length - t - w / 2 - margin, allow);
  }
  const out: P2[] = [];
  for (let i = 0; i < n; i++) {
    const at = ring[i]!, before = edges[(i + n - 1) % n]!, after = edges[i]!;
    const a = before.unit, b = after.unit;
    const turn = Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);
    const d = Math.min(before.end, after.start, width);
    // Leave shallow bends, points, concavities and tiny details alone.
    if (turn < 25 * Math.PI / 180 || turn > 3 * Math.PI / 4 || d <= 0.05) {
      after.start = 0;
      out.push(at);
    } else {
      after.start = d;
      const segments = zoom === 16 ? 4 : zoom === 15 ? 2 : 1;
      for (let k = 0; k <= segments; k++) {
        const t = k / segments;
        out.push(add2(at, sub2(mul2(b, d * t * t), mul2(a, d * (1 - t) ** 2))));
      }
    }
    after.index = out.length - 1;
  }
  return { ring: out, openings: openings.map((o) => {
    const e = edges[o.edge]!;
    return { ...o, edge: e.index, t: o.t - e.start };
  }) };
}

// Few windows and large ones, up close too. From zoom 14 on a row keeps the same half of its standard
// count, so its windows do not jump as the person comes nearer: they are cut in instead of drawn.
const rowShare = { 13: 3 / 8, 14: 4 / 8, 15: 4 / 8, 16: 4 / 8 };

/** Piers narrower than this disappear between adjacent panes at a distance. */
export const pierGap = { 13: 1.2, 14: 0.75, 15: 0, 16: 0 };

function windowCount(count: number, span: number, width: number, ideal: number, zoom: ModelZoom): number {
  // A short row that already read as one band must not split into two
  // separate panes when thinning the row makes its piers wider.
  if (zoom <= 14 && count <= 4 && span / count - width * Caricature.windowScale <= pierGap[zoom]) return 1;
  if (count <= 3 || span / count >= 8) return count;
  // Apply the zoom fraction before rounding. A longer measured row must
  // not lose a bay just because the count changed from even to odd.
  const close = Math.min(count, Math.max(4, ideal));
  return Math.max(2, Math.round(close * rowShare[zoom]));
}

/** One repeated run between architectural breaks. The count and dimensions
 * are measured on the photo. Space the remaining bays symmetrically and
 * leave literal groups such as a distinctive arcade alone. */
export function windowRow(count: number, from: number, to: number, width: number, height: number, z: number, zoom: ModelZoom, literal: boolean, arched = false) {
  if (!Number.isInteger(count) || count < 1 || count > 1000 || !(to > from && width > 0 && height > 0)) {
    throw new Error("windowRow: give a count from 1 to 1000, from < to (edges of the run), and positive width and height");
  }
  const span = to - from;
  const ideal = Math.max(count * 0.65, span / (Caricature.windowStep * 1.15));
  const bays = literal ? count : windowCount(count, span, width, ideal, zoom);
  const step = span / bays;
  // The original close layout counts pairs around an optional centre bay.
  // If the count stays the same, keep the original cuts too. Moving them
  // can add triangles where the sills and surrounds meet the wall.
  const centre = count % 2;
  const pairs = Math.max(centre ? 1 : 2, Math.round((ideal - centre) / 2));
  const standard = Math.min(count, 2 * pairs + centre);
  if (!literal && bays === standard) {
    width = Math.min(step * 0.66, Math.max(width * Caricature.windowScale, Math.min(step * 0.48, width * 1.65)));
    const h = height * Caricature.windowRise;
    z = Math.max(0.05, z - (h - height) / 2);
    height = h;
  } else if (bays < count) {
    // Widen the panes that stay for those that went, about the same middle. At a distance gently, so that the
    // piers between them stay. Up close nearly to the glass there was, no wider than one and a half of its height,
    // and an arched one narrower than it is tall: a wide one has no room for its arch (`opening`).
    const ratio = count / bays;
    const rise = (Caricature.windowRise - 1) * Math.min(1, ratio - 1);
    const extra = Math.min(height * rise, Math.max(0, 2 * (z - 0.05)));
    const wider = zoom >= 15 ? Math.min((height + extra) * (arched ? 0.85 : 1.5), width * ratio ** 0.75) : width * (bays === 1 ? ratio : Math.sqrt(ratio));
    width = Math.max(width, Math.min(step * 2 / 3, wider));
    height += extra;
    z -= extra / 2;
  }
  return Array.from({ length: bays }, (_, i) => ({ s: from + (i + 0.5) * step, z, width, height }));
}
