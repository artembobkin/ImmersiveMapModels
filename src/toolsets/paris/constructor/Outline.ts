// The outline a building is drawn on: its rings, the courtyards' too, as walls with the solid on their left, and
// the same rings drawn in or out by another measure on each wall. A cornice, a balcony and a roof's slope are
// all such a ring over another.

import { isValidRing } from "../../../generator/geometry/Measures.ts";
import { simplifyLine } from "../../../generator/geometry/Simplify.ts";
import { signedArea, type P2 } from "../../../generator/Vec.ts";
import type { Side } from "./Language.ts";
import type { Site } from "./Site.ts";

/** A wall: from a to b, its length, along it, out of it, and what it looks on. */
export interface Wall { a: P2; b: P2; len: number; d: P2; n: P2; side: Side }
/** The walls of a ring, one after another round it. */
export type Ring = Wall[];

const turned = (ring: readonly P2[], left: boolean): P2[] => (signedArea(ring) > 0 === left ? [...ring] : [...ring].reverse());

/** A ring without the corners that say nothing at this tolerance. */
function plain(ring: readonly P2[], tolerance: number): P2[] {
  const closed = simplifyLine([...ring, ring[0]!], tolerance, true), open = closed.slice(0, -1);
  const out = open.filter((p, i) => Math.hypot(p.x - open[(i + 1) % open.length]!.x, p.y - open[(i + 1) % open.length]!.y) > Math.min(0.25, tolerance));
  return out.length >= 3 && isValidRing([...out]) ? out : [...ring];
}

/** The building's rings at a tolerance: the outer one, then its courtyards of `least` square metres and more. `yard` draws a courtyard in a way of its own. */
export function ringsOf(site: Site, tolerance: number, least: number, said: ReadonlyMap<number, Side>, cut = 0, yard: (ring: readonly P2[]) => P2[] = (ring) => plain(ring, tolerance)): Ring[] {
  const rings = [turned(plain(site.outer, tolerance), true), ...site.holes.filter((h) => Math.abs(signedArea(h)) / 2 >= least).map((h) => turned(yard(h), false))];
  const told = (a: P2, b: P2): Side | undefined => {
    if (!said.size) return undefined;
    // The wall of the map this one lies on, by its middle.
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    let best = -1, least = Infinity;
    site.outer.forEach((p, i) => {
      const q = site.outer[(i + 1) % site.outer.length]!, l = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const t = Math.min(1, Math.max(0, ((m.x - p.x) * (q.x - p.x) + (m.y - p.y) * (q.y - p.y)) / l / l));
      const off = Math.hypot(p.x + (q.x - p.x) * t - m.x, p.y + (q.y - p.y) * t - m.y);
      if (off < least) { least = off; best = i; }
    });
    return said.get(best);
  };
  return rings.map((ring, k) => {
    const walls = wallsOf(ring, (a, b) => (k === 0 ? told(a, b) : undefined) ?? site.side(a, b, k > 0));
    return k === 0 && cut > 0 ? cornersCut(walls, cut) : walls;
  });
}

function wallsOf(ring: readonly P2[], side: (a: P2, b: P2) => Side): Ring {
  return ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length]!, len = Math.hypot(b.x - a.x, b.y - a.y), d = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    return { a, b, len, d, n: { x: d.y, y: -d.x }, side: side(a, b) };
  });
}

/** How sharply the ring turns to the left at the foot of wall i, in degrees: over 0 is a corner standing out. */
export function turn(ring: Ring, i: number): number {
  const p = ring[(i + ring.length - 1) % ring.length]!.d, q = ring[i]!.d;
  return (Math.atan2(p.x * q.y - p.y * q.x, p.x * q.x + p.y * q.y) * 180) / Math.PI;
}

/** The corners between two streets cut across. */
function cornersCut(ring: Ring, by: number): Ring {
  const points: { p: P2; side: Side }[] = [];
  ring.forEach((w, i) => {
    const before = ring[(i + ring.length - 1) % ring.length]!, c = Math.min(by, w.len / 3, before.len / 3);
    if (w.side !== "street" || before.side !== "street" || turn(ring, i) < 50 || c < 1) points.push({ p: w.a, side: w.side });
    else points.push({ p: { x: w.a.x - before.d.x * c, y: w.a.y - before.d.y * c }, side: "street" }, { p: { x: w.a.x + w.d.x * c, y: w.a.y + w.d.y * c }, side: w.side });
  });
  let i = 0;
  return wallsOf(points.map((q) => q.p), () => points[i++]!.side);
}

/** Where each wall of a ring begins and ends when it is moved out by its own measure, in when under 0. */
export function moved(ring: Ring, out: (w: Wall) => number): [P2, P2][] {
  const ends = ring.map((w): [P2, P2] => [w.a, w.b]), n = ring.length;
  for (let i = 0; i < n; i++) {
    const p = ring[(i + n - 1) % n]!, q = ring[i]!, op = out(p), oq = out(q), v = q.a;
    const k = p.n.x * q.n.y - p.n.y * q.n.x;
    const own = (w: Wall, o: number): P2 => ({ x: v.x + w.n.x * o, y: v.y + w.n.y * o });
    let at: P2 | null = null;
    // Walls nearly in line meet where they are only when they are moved alike.
    if (Math.abs(k) > 0.3 || (Math.abs(op - oq) < 1e-6 && Math.abs(k) > 1e-3)) at = { x: v.x + (op * q.n.y - oq * p.n.y) / k, y: v.y + (oq * p.n.x - op * q.n.x) / k };
    // A corner as sharp as a needle would run far out.
    if (at && Math.hypot(at.x - v.x, at.y - v.y) > 3 * Math.max(Math.abs(op), Math.abs(oq), 0.01)) at = null;
    ends[(i + n - 1) % n]![1] = at ?? own(p, op);
    ends[i]![0] = at ?? own(q, oq);
  }
  return ends;
}

/** The ring of points the moved walls make. */
export function pointsOf(ends: readonly [P2, P2][]): P2[] {
  return ends.flatMap(([a, b]) => [a, b]).filter((p, i, all) => {
    const q = all[(i + all.length - 1) % all.length]!;
    return Math.hypot(p.x - q.x, p.y - q.y) > 1e-4;
  });
}

/** Whether the rings drawn in are still rings that stand clear of each other, no wall turned about. */
export function sound(rings: readonly Ring[], ends: readonly (readonly [P2, P2][])[]): boolean {
  const points = ends.map(pointsOf);
  return ends.every((e, k) => e.every(([a, b], i) => (b.x - a.x) * rings[k]![i]!.d.x + (b.y - a.y) * rings[k]![i]!.d.y > -1e-6))
    && points.every((r) => r.length >= 3 && isValidRing(r)) && apart(points);
}

function apart(rings: readonly P2[][]): boolean {
  const cross = (a: P2, b: P2, c: P2) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const inside = (p: P2, r: readonly P2[]) => r.reduce((odd, a, i) => {
    const b = r[(i + 1) % r.length]!;
    return (a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x ? !odd : odd;
  }, false);
  for (let i = 0; i < rings.length; i++) {
    for (let j = i + 1; j < rings.length; j++) {
      const r = rings[i]!, s = rings[j]!;
      for (let k = 0; k < r.length; k++) for (let l = 0; l < s.length; l++) {
        const a = r[k]!, b = r[(k + 1) % r.length]!, c = s[l]!, d = s[(l + 1) % s.length]!;
        if (cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0) return false;
      }
      if (i === 0 ? !inside(s[0]!, r) : inside(s[0]!, r) || inside(r[0]!, s)) return false;
    }
  }
  return true;
}
