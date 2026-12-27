// What holds a large bridge up and is seen from afar: towers, cables, arches,
// hangers, stays, trusses, piers. It is described by its measures in the
// bridge's own frame, s along its axis and t to the right of it, and takes the
// height of the deck from the roads it carries, so the two always meet.

import { constrainedDelaunay } from "../generator/geometry/Triangulate.ts";
import { type P2, type V3, cross3, dot3, normalize3, sub3, v3 } from "../generator/Vec.ts";
import type { XY } from "./Curves.ts";
import type { Material } from "./RoadTile.ts";
import type { Shape } from "./Shape.ts";

/** An opening through a block along the bridge. Its top is round, or pointed when it rises by more than half its width. */
export interface Opening { t: number; width: number; from: number; spring: number; crown: number; bevel?: number }
/** A block of a tower, narrowing upwards to `top` when it is given: [across, along]. `drawn` is the zoom it is drawn from. */
export interface Block {
  s?: number; t?: number; size: XY; top?: XY; from: number; to: number; openings?: Opening[]; drawn?: number;
  /** Cut this much off the four vertical corners of a solid block. */
  chamfer?: number;
  /** Arches through the side of a pier, with their centres measured along s from the tower. */
  sideOpenings?: Opening[];
}
export interface Tower { id: string; kind: "tower"; s: number; t?: number; material?: Material; blocks: Block[]; openFrom?: 14 | 15 }
/** Where a cable or an arch ends: at a tower, or at a place along the axis. */
export interface BridgeEnd { tower?: string; s?: number; t: number; z: number }
/** `sag` is how far its middle hangs under the straight way between its ends, and an arch rises by a negative one. */
export interface Cable {
  id: string; kind: "cable"; from: BridgeEnd; to: BridgeEnd; sag: number;
  /** How far its middle stands to the right of the straight way between its ends: cables lean in towards the deck. */
  lean?: number;
  thick: number;
  /** Optional symbol width at 13, which is that of 14 unless told. */
  thick13?: number;
  /** Optional symbol width at 14, for a legible silhouette below a pixel per metre. */
  thick14?: number;
  thick15?: number;
  /** A flat-sided band in place of the usual thin triangular tube. */
  section?: "square";
  material?: Material;
  /** The stretch of s that is drawn, all of it unless told. */
  drawn?: XY;
}
export interface Arch { id: string; kind: "arch"; from: BridgeEnd; to: BridgeEnd; rise: number; size: XY; material?: Material }
/** A sparse subset of full-detail stations. Offset counts skipped stations at the start. */
export interface HangerSpacing { every: number; offset?: number; thick: number }
/** Upright rods, or posts, between a cable or an arch and the deck. */
export interface Hangers {
  id: string; kind: "hangers"; of: string; from: number; to: number; step: number; thick: number;
  section?: "square"; material?: Material;
  /** Keep every nth hanger on the same station when zooming out. Omit all below 16 by default. */
  at14?: HangerSpacing;
  at15?: HangerSpacing;
}
/** Straight cables from one place on a tower to places along the deck. */
export interface Stays { id: string; kind: "stays"; from: BridgeEnd; to: { first: number; last: number; count: number; t?: number }; thick: number }
/** A truss that follows the deck: `below` and `above` it, with a post and a diagonal in each panel. */
export interface Truss { id: string; kind: "truss"; t: number; from: number; to: number; below: number; above: number; panel: number; thick: number }
/** Beams across, over the deck or under it. */
export interface Beams { id: string; kind: "beams"; between: XY; from: number; to: number; step: number; above: number; thick: number }
/** A continuous edge girder, with its top `above` the local road surface. */
export interface Girder { id: string; kind: "girder"; t: number; from: number; to: number; above: number; size: XY; material?: Material }
/** From the ground to the underside of the deck over it: a pier, or an abutment when it is as long as it is wide. */
export interface BridgePier { id: string; kind: "pier"; s: number; t: number; size: XY; foot?: number; material?: Material }
/** `replaces`: the map's buildings this part is, by their OSM names, which are not drawn where it is. */
export type BridgePart = (Tower | Cable | Arch | Hangers | Stays | Truss | Beams | Girder | BridgePier) & { replaces?: string[] };
export const bridgeKinds = ["tower", "cable", "arch", "hangers", "stays", "truss", "beams", "girder", "pier"] as const;
export interface Bridge { id: string; level: number; axis: readonly [XY, XY]; carries: string[]; parts: BridgePart[] }

/** A closed body or a rod of it, whole: it goes into the tile of its middle. */
export interface BridgeMesh { part: string; material: Material; at: P2; positions: V3[]; normals: V3[]; triangles: number[]; shadow?: { positions: V3[]; triangles: number[] } }

/** How far a cable's chords may be from its curve, by zoom, and an opening's top likewise. */
const sagitta: Record<number, number> = { 16: 0.12, 15: 0.3, 14: 1, 13: 3 }, archSteps: Record<number, number> = { 16: 6, 15: 3, 14: 1 };
/** How far a girder's underside may be from the deck it follows, between two of its joints. */
const girderTolerance: Record<number, number> = { 16: 0.045, 15: 0.12, 14: 0.25 };

const scaled = (a: V3, k: number) => v3(a.x * k, a.y * k, a.z * k), plus = (a: V3, b: V3) => v3(a.x + b.x, a.y + b.y, a.z + b.z);

export function bridgeMeshes(b: Bridge, shapes: ReadonlyMap<string, Shape>, zoom: number, ground: number, gridCrossings: (a: P2, b: P2) => number[], problems: string[]): BridgeMesh[] {
  const [a0, a1] = b.axis, length = Math.hypot(a1[0] - a0[0], a1[1] - a0[1]), h = { x: (a1[0] - a0[0]) / length, y: (a1[1] - a0[1]) / length };
  const at = (s: number, t: number, z: number) => v3(a0[0] + h.x * s + h.y * t, a0[1] + h.y * s - h.x * t, z);
  const wrong = (part: string, what: string) => problems.push(`${b.id}/${part}: ${what}`);
  const carried = b.carries.flatMap((id) => { const s = shapes.get(id); if (!s) problems.push(`${b.id}: carries "${id}", which is no road`); return s ? [s] : []; });
  const tables = carried.map((s) => Array.from({ length: Math.max(2, Math.ceil(s.line.length / 5) + 1) }, (_x, i) => i).map((i, _, all) => { const v = (s.line.length * i) / (all.length - 1); return { v, ...s.line.at(v) }; }));
  /** The deck nearest to a place, at its edge when the place is beside it: null where none is within 5 m. */
  const deckAt = (s: number, t: number): { p: V3; under: number } | null => {
    const p = at(s, t, 0);
    let best: { off: number; p: V3; under: number } | null = null;
    carried.forEach((shape, i) => {
      const near = tables[i]!.reduce((m, c) => (Math.hypot(c.x - p.x, c.y - p.y) < Math.hypot(m.x - p.x, m.y - p.y) ? c : m)), on = shape.over(p.x, p.y, near);
      if (on.v < -0.5 || on.v > shape.line.length + 0.5) return;
      const u = Math.min(shape.right.at(on.v), Math.max(shape.left.at(on.v), on.u)), off = Math.abs(u - on.u);
      if (off < 5 && (!best || off < best.off - 1e-6)) { const q = shape.at(u, on.v); best = { off, p: q, under: q.z - (shape.road.body?.thickness ?? 0) }; }
    });
    return best;
  };
  const towers = new Map(b.parts.flatMap((p) => (p.kind === "tower" ? [[p.id, p] as const] : [])));
  const end = (part: string, e: BridgeEnd): { s: number; t: number; z: number } => {
    const tower = e.tower === undefined ? null : towers.get(e.tower);
    if (tower === undefined) wrong(part, `no tower "${e.tower}"`);
    if (tower && !tower.blocks.some((k) => Math.abs(e.t - (tower.t ?? 0) - (k.t ?? 0)) <= k.size[0] / 2 && e.z >= k.from && e.z <= k.to + 1)) wrong(part, `ends at t ${e.t}, z ${e.z}, where the tower "${tower.id}" has no stone`);
    return { s: tower?.s ?? e.s ?? 0, t: e.t, z: e.z };
  };
  /** The curve of a cable or an arch: a parabola over s. */
  const curve = (c: Cable | Arch) => {
    const p = end(c.id, c.from), q = end(c.id, c.to), sag = c.kind === "cable" ? c.sag : -c.rise, lean = c.kind === "cable" ? (c.lean ?? 0) : 0;
    const place = (s: number) => { const k = (s - p.s) / (q.s - p.s); return { t: p.t + (q.t - p.t) * k + 4 * lean * k * (1 - k), z: p.z + (q.z - p.z) * k - 4 * sag * k * (1 - k) }; };
    const low = Math.min(p.s, q.s), high = Math.max(p.s, q.s), drawn = c.kind === "cable" && c.drawn ? c.drawn : [low, high];
    return { place, from: Math.max(low, drawn[0]!), to: Math.min(high, drawn[1]!), bend: (4 * Math.abs(sag)) / (q.s - p.s) ** 2 };
  };
  const curves = new Map(b.parts.flatMap((p) => (p.kind === "cable" || p.kind === "arch" ? [[p.id, curve(p)] as const] : [])));

  /** From afar, at zoom 13, a tower has the blocks and the openings it has at 14: what is left out there is the rods, the girders and the beams. */
  const blocksOf = Math.max(zoom, 14);
  const out: BridgeMesh[] = [];
  /** A rod of three sides, or of four when it has a width and a height: the cheapest body that is seen from everywhere. Its ends are left open.
   * The height of a four-sided one that is `upright` lies along the bridge. */
  const rod = (part: string, material: Material, points: readonly V3[], thick: number | XY, upright = false) => {
    for (let i = 1; i < points.length; i++) {
      const p = points[i - 1]!, q = points[i]!;
      const d = normalize3(sub3(q, p)), m: BridgeMesh = { part, material, at: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, positions: [], normals: [], triangles: [] };
      if (typeof thick === "number") {
        // The same sides at a joint of two chords: they are laid out from the bridge's axis, not from the chord.
        // A transverse beam cannot use a cross-section parallel to its length.
        const steep = Math.abs(d.z) > 0.8, transverse = Math.abs(d.x * h.y - d.y * h.x) > 0.8;
        const side = steep || transverse ? v3(h.x, h.y, 0) : v3(h.y, -h.x, 0), up = steep ? v3(h.y, -h.x, 0) : v3(0, 0, 1);
        const round = [90, 210, 330].map((g) => { const r = (g * Math.PI) / 180; return plus(scaled(side, Math.cos(r)), scaled(up, Math.sin(r))); });
        for (const e of [p, q]) for (const n of round) { m.positions.push(plus(e, scaled(n, thick / 2))); m.normals.push(n); }
        const turned = dot3(cross3(sub3(round[1]!, round[0]!), sub3(round[2]!, round[0]!)), d) > 0;
        for (let k = 0; k < 3; k++) { const j = (k + 1) % 3; m.triangles.push(...(turned ? [k, j, j + 3, k, j + 3, k + 3] : [k, j + 3, j, k, k + 3, j + 3])); }
      } else {
        const side = v3(h.y, -h.x, 0), up = upright ? v3(h.x, h.y, 0) : v3(0, 0, 1);
        const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => plus(scaled(side, (x! * thick[0]) / 2), scaled(up, (z! * thick[1]) / 2)));
        for (let k = 0; k < 4; k++) wall(m, [plus(p, ring[k]!), plus(p, ring[(k + 1) % 4]!), plus(q, ring[(k + 1) % 4]!), plus(q, ring[k]!)], plus(ring[k]!, ring[(k + 1) % 4]!));
      }
      out.push(m);
    }
  };
  /** A cable's or a hanger's thickness as `rod` takes it: one number for three sides, two for a band of four flat ones. */
  const sectionOf = (p: { section?: "square" }, thick: number): number | XY => (p.section === "square" ? [thick, thick] : thick);
  /** A flat face turned to look the way given. */
  const wall = (m: BridgeMesh, corners: V3[], out: V3) => {
    let n = v3(0, 0, 0);
    corners.forEach((p, i) => (n = plus(n, cross3(p, corners[(i + 1) % corners.length]!))));
    if (Math.hypot(n.x, n.y, n.z) < 1e-6) return;
    n = normalize3(n);
    if (dot3(n, out) < 0) { corners = corners.toReversed(); n = scaled(n, -1); }
    const first = m.positions.length;
    m.positions.push(...corners); m.normals.push(...corners.map(() => n));
    for (let i = 2; i < corners.length; i++) m.triangles.push(first, first + i - 1, first + i);
  };
  const stations = (from: number, to: number, step: number) => { const n = Math.max(1, Math.round(Math.abs(to - from) / step)); return Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n); };
  /** A cable's chords: short enough for the zoom, and with a joint wherever the axis goes over a tile's edge, so that tiles of any zoom meet there. */
  const chords = (from: number, to: number, bend: number) => {
    const edges = [...new Set([from, ...gridCrossings(at(from, 0, 0), at(to, 0, 0)).map((k) => from + (to - from) * k), to])].sort((x, y) => x - y), step = bend ? Math.sqrt((4 * sagitta[zoom]!) / bend) : Infinity;
    return edges.slice(1).flatMap((e, i) => { const n = Math.max(1, Math.ceil((e - edges[i]!) / step)); return Array.from({ length: n }, (_, k) => edges[i]! + ((e - edges[i]!) * k) / n); }).concat(to);
  };

  /** An opening's outline from its left foot over its top to its right foot, [t, z]. */
  const outline = (o: Opening, n: number): XY[] => {
    const a = o.width / 2, rise = o.crown - o.spring, r = (a * a + rise * rise) / (2 * a), half: XY[] = [];
    for (let i = 0; i <= n; i++) {
      if (rise > a) { const g = (Math.acos((r - a) / r) * i) / n; half.push([r - a - r * Math.cos(g), r * Math.sin(g)]); }
      else { const g = (Math.PI / 2) * (i / n); half.push([-a * Math.cos(g), rise * Math.sin(g)]); }
    }
    return [[o.t - a, o.from], ...half.map(([x, z]): XY => [o.t + x, o.spring + z]), ...half.slice(0, -1).toReversed().map(([x, z]): XY => [o.t - x, o.spring + z]), [o.t + a, o.from]];
  };
  const blockOf = (m: BridgeMesh, tower: Tower, k: Block, open: boolean, detail: boolean) => {
    const sideOn = !!k.sideOpenings, along = sideOn ? 0 : 1, across = sideOn ? 1 : 0;
    const openings = open ? (k.sideOpenings ?? k.openings ?? []) : [];
    const mid = (sideOn ? k.s : k.t) ?? 0, top = k.top ?? k.size, share = (z: number) => (z - k.from) / (k.to - k.from);
    const station = tower.s + (k.s ?? 0), offset = (tower.t ?? 0) + (k.t ?? 0);
    const normal = sideOn ? v3(-h.y, h.x, 0) : v3(h.x, h.y, 0), right = v3(normal.y, -normal.x, 0);
    const half = (z: number, i: 0 | 1) => (k.size[i] + (top[i] - k.size[i]) * share(z)) / 2;
    const put = (front: 1 | -1, t: number, z: number, inset = 0) => {
      const depth = front * (half(z, along) - inset);
      return sideOn ? at(tower.s + t, offset - depth, z) : at(station + depth, (tower.t ?? 0) + t, z);
    };
    const low = Math.max(k.from, ground), corner = (side: 1 | -1, z: number): XY => [mid + side * half(z, across), z];
    if (detail && k.chamfer) {
      const c = k.chamfer;
      const corners = (z: number) => {
        const w = half(z, 0), l = half(z, 1);
        return ([[-w + c, -l], [w - c, -l], [w, -l + c], [w, l - c], [w - c, l], [-w + c, l], [-w, l - c], [-w, -l + c]] as const)
          .map(([t, s]) => at(station + s, offset + t, z));
      };
      const base = corners(low), head = corners(k.to), center = at(station, offset, low);
      base.forEach((p, i) => {
        const j = (i + 1) % base.length;
        wall(m, [p, base[j]!, head[j]!, head[i]!], sub3(scaled(plus(p, base[j]!), 0.5), center));
      });
      wall(m, head, v3(0, 0, 1));
      if (k.from > ground + 0.1) wall(m, base, v3(0, 0, -1));
      return;
    }
    const profiles = openings.map((o) => {
      const opening = { ...o, from: Math.max(o.from, low) };
      const n = !detail ? archSteps[14]! : sideOn && o.width < 8 ? Math.min(archSteps[zoom]!, zoom === 16 ? 4 : 2) : archSteps[zoom]!;
      const bevel = detail ? o.bevel ?? 0 : 0, inner = outline(opening, n);
      const outer = bevel ? outline({ ...opening, width: o.width + bevel * 2, crown: o.crown + bevel }, n) : inner;
      return { inner, outer, bevel };
    });
    const arches = profiles.map((a) => a.outer), cut = arches.filter((_, i) => openings[i]!.from <= low + 1e-6).sort((x, y) => x[0]![0] - y[0]![0]), holes = arches.filter((a) => !cut.includes(a));
    const ring = [corner(-1, low), ...cut.flat(), corner(1, low), corner(1, k.to), corner(-1, k.to)];
    const flat = constrainedDelaunay(ring.map(([x, y]) => ({ x, y })), holes.map((a) => a.map(([x, y]) => ({ x, y }))));
    for (const front of [1, -1] as const) {
      const facing = scaled(normal, front), index = new Map<string, number>();
      const n = normalize3(cross3(right, sub3(put(front, mid, k.to), put(front, mid, low)))), out = dot3(n, facing) < 0 ? scaled(n, -1) : n;
      const number = (p: P2) => { const key = `${p.x},${p.y}`; let i = index.get(key); if (i === undefined) { index.set(key, (i = m.positions.length)); m.positions.push(put(front, p.x, p.y)); m.normals.push(out); } return i; };
      for (const t of flat) { const [p, q, r] = t.map(number) as [number, number, number], turned = dot3(cross3(sub3(m.positions[q]!, m.positions[p]!), sub3(m.positions[r]!, m.positions[p]!)), out) > 0; m.triangles.push(...(turned ? [p, q, r] : [p, r, q])); }
    }
    for (const side of [1, -1] as const) { const [t0, z0] = corner(side, low), [t1, z1] = corner(side, k.to); wall(m, [put(1, t0, z0), put(-1, t0, z0), put(-1, t1, z1), put(1, t1, z1)], scaled(right, side)); }
    const cap = (z: number, up: 1 | -1) => wall(m, ([[1, -1], [1, 1], [-1, 1], [-1, -1]] as const).map(([f, x]) => put(f, corner(x, z)[0], z)), v3(0, 0, up));
    cap(k.to, 1);
    if (k.from > ground + 0.1 && !cut.length) cap(k.from, -1);
    // The openings' insides look to their own middles.
    for (const { inner: a, outer, bevel } of profiles) {
      const middle: XY = [(a[0]![0] + a.at(-1)![0]) / 2, (a[0]![1] + Math.max(...a.map((p) => p[1]))) / 2];
      const count = holes.includes(outer) ? a.length : a.length - 1;
      for (let i = 0; i < count; i++) {
        const j = (i + 1) % a.length, p = a[i]!, q = a[j]!;
        const to = plus(scaled(right, middle[0] - (p[0] + q[0]) / 2), v3(0, 0, middle[1] - (p[1] + q[1]) / 2));
        wall(m, [put(1, ...p, bevel), put(-1, ...p, bevel), put(-1, ...q, bevel), put(1, ...q, bevel)], to);
        if (bevel) for (const f of [1, -1] as const) {
          wall(m, [put(f, ...p, bevel), put(f, ...q, bevel), put(f, ...outer[j]!), put(f, ...outer[i]!)], to);
        }
      }
    }
  };

  /** The roads go through a block's openings, never through its stone: those the bridge does not carry too. */
  const clear = (part: string, s0: number, t0: number, k: Block) => {
    for (const shape of shapes.values()) {
      const n = Math.ceil(shape.line.length / 2);
      for (let i = 0; i <= n; i++) {
        const v = (shape.line.length * i) / n, ends = [shape.edge("left", v), shape.edge("right", v)].map((e) => ({ s: (e.x - a0[0]) * h.x + (e.y - a0[1]) * h.y - s0, t: (e.x - a0[0]) * h.y - (e.y - a0[1]) * h.x - t0, z: e.z }));
        const [l, r] = ends.map((e) => e.t - (k.t ?? 0)).sort((x, y) => x - y) as [number, number], z = ends[0]!.z, slab = shape.road.body?.thickness ?? 0;
        const along = ends.map((e) => e.s);
        if (Math.min(...along) >= k.size[1] / 2 || Math.max(...along) <= -k.size[1] / 2 || r <= -k.size[0] / 2 || l >= k.size[0] / 2 || z <= k.from + 0.05 || z - slab >= k.to - 0.05) continue;
        if ((k.openings ?? []).some((o) => z >= o.from - 1 && z < o.spring && l + (k.t ?? 0) >= o.t - o.width / 2 - 0.01 && r + (k.t ?? 0) <= o.t + o.width / 2 + 0.01)) continue;
        if (k.sideOpenings?.some((o) => z >= o.from - 1 && z < o.spring && along.every((s) => Math.abs(s + (k.s ?? 0) - o.t) <= o.width / 2 + 0.01))) continue;
        wrong(part, `${shape.road.id} goes through its stone at v ${v.toFixed(0)}, from t ${(l + t0 + (k.t ?? 0)).toFixed(1)} to ${(r + t0 + (k.t ?? 0)).toFixed(1)} at a height of ${z.toFixed(1)}`);
        break;
      }
    }
  };

  // Solid tapered blocks are convex, including the corner cuts. All
  // three vertices must be strictly inside the SAME solid. A recessed
  // panel can hide behind a buttress but never behind a portal. Only
  // combine parts with the exact same tile owner at every zoom.
  const pruneTower = (m: BridgeMesh, owner: Tower) => {
    const solids = [...towers.values()].filter((t) => t.s === owner.s && (t.t ?? 0) === (owner.t ?? 0))
      .flatMap((t) => t.blocks.filter((k) => (k.drawn ?? 14) <= blocksOf && !k.openings && !k.sideOpenings));
    if (!solids.length) return;
    const point = at(owner.s, owner.t ?? 0, 0);
    const inside = m.positions.map((p) => {
      const s = (p.x - point.x) * h.x + (p.y - point.y) * h.y, t = (p.x - point.x) * h.y - (p.y - point.y) * h.x;
      return solids.filter((k) => {
        if (p.z <= k.from + 0.02 || p.z >= k.to - 0.02) return false;
        const f = (p.z - k.from) / (k.to - k.from), top = k.top ?? k.size;
        const ds = ((1 - f) * k.size[1] + f * top[1]) / 2 - Math.abs(s - (k.s ?? 0));
        const dt = ((1 - f) * k.size[0] + f * top[0]) / 2 - Math.abs(t - (k.t ?? 0));
        return ds > 0.02 && dt > 0.02 && ds + dt > (k.chamfer ?? 0) + 0.04;
      });
    });
    const kept: number[] = [];
    for (let i = 0; i < m.triangles.length; i += 3) {
      const a = m.triangles[i]!, b = m.triangles[i + 1]!, c = m.triangles[i + 2]!;
      if (!inside[a]!.some((k) => inside[b]!.includes(k) && inside[c]!.includes(k))) kept.push(a, b, c);
    }
    if (!kept.length || kept.length === m.triangles.length) return;
    const indices = [...new Set(kept)], remap = new Map(indices.map((v, i) => [v, i]));
    m.positions = indices.map((i) => m.positions[i]!);
    m.normals = indices.map((i) => m.normals[i]!);
    m.triangles = kept.map((v) => remap.get(v)!);
  };

  // The shadow has no face normals. Reuse each corner exactly, even
  // where it meets two walls, an arch and the bottom of a cornice.
  const shadowOf = (m: BridgeMesh) => {
    const positions: V3[] = [], index = new Map<string, number>();
    const remap = m.positions.map((p) => {
      const key = `${p.x},${p.y},${p.z}`;
      const old = index.get(key);
      if (old !== undefined) return old;
      const next = positions.length;
      positions.push(p);
      index.set(key, next);
      return next;
    });
    return { positions, triangles: m.triangles.map((i) => remap[i]!) };
  };

  for (const p of b.parts) {
    if (p.kind === "tower") {
      const m: BridgeMesh = { part: p.id, material: p.material ?? "stone", at: at(p.s, p.t ?? 0, 0), positions: [], normals: [], triangles: [] }, coarse: BridgeMesh = { ...m, positions: [], normals: [], triangles: [] };
      for (const k of p.blocks) {
        if ((k.drawn ?? 14) <= blocksOf) blockOf(m, p, k, blocksOf >= (p.openFrom ?? 15), zoom >= 15);
        if ((k.drawn ?? 14) <= 14) blockOf(coarse, p, k, p.openFrom === 14, false);
        if (zoom === 16) clear(p.id, p.s + (k.s ?? 0), p.t ?? 0, k);
      }
      pruneTower(m, p);
      if (coarse.triangles.length) m.shadow = shadowOf(coarse);
      if (m.triangles.length) out.push(m);
    } else if (p.kind === "cable" || p.kind === "arch") {
      const c = curves.get(p.id)!;
      const thick = p.kind === "arch" ? p.size : sectionOf(p, (zoom === 13 ? p.thick13 ?? p.thick14 : zoom === 14 ? p.thick14 : zoom === 15 ? p.thick15 : undefined) ?? p.thick);
      if (c.to > c.from) rod(p.id, p.material ?? (p.kind === "cable" ? "cable" : "steel"), chords(c.from, c.to, c.bend).map((s) => { const q = c.place(s); return at(s, q.t, q.z); }), thick);
    } else if (p.kind === "hangers") {
      const c = curves.get(p.of);
      if (!c) { wrong(p.id, `no cable or arch "${p.of}"`); continue; }
      const coarse = zoom === 14 ? p.at14 : zoom === 15 ? p.at15 : undefined;
      if (zoom < 16 && !coarse) continue;
      const row = stations(p.from, p.to, p.step), thick = sectionOf(p, coarse?.thick ?? p.thick);
      for (let i = coarse?.offset ?? 0; i < row.length; i += coarse?.every ?? 1) {
        const s = row[i]!, q = c.place(s), deck = deckAt(s, q.t);
        if (!deck) { wrong(p.id, `no deck at s ${s.toFixed(1)}`); break; }
        if (Math.abs(q.z - deck.p.z) > 0.5) rod(p.id, p.material ?? "cable", [deck.p, at(s, q.t, q.z)], thick, true);
      }
    } else if (p.kind === "stays") {
      const top = end(p.id, p.from);
      if (zoom < 16) continue;
      for (const s of stations(p.to.first, p.to.last, Math.abs(p.to.last - p.to.first) / Math.max(1, p.to.count - 1))) {
        const deck = deckAt(s, p.to.t ?? top.t);
        if (!deck) { wrong(p.id, `no deck at s ${s.toFixed(1)}`); break; }
        rod(p.id, "cable", [deck.p, at(top.s, top.t, top.z)], p.thick);
      }
    } else if (p.kind === "truss" || p.kind === "beams" || p.kind === "girder") {
      if ((p.kind === "truss" && zoom < 15) || (p.kind === "beams" && zoom < 16) || (p.kind === "girder" && zoom < 14)) continue;
      const height = (s: number, t: number) => { const d = deckAt(s, t); if (!d) wrong(p.id, `no deck at s ${s.toFixed(1)}`); return d?.p.z ?? null; };
      if (p.kind === "beams") {
        for (const s of stations(p.from, p.to, p.step)) { const z = height(s, (p.between[0] + p.between[1]) / 2); if (z === null) break; rod(p.id, "steel", [at(s, p.between[0], z + p.above), at(s, p.between[1], z + p.above)], p.thick); }
        continue;
      }
      // The chords have a joint only where the deck bends, and at the tiles' edges.
      const zAt = (s: number) => height(s, p.t) ?? 0;
      if (p.kind === "girder") {
        // Fit the underside to the deck, keeping a shared ring on every
        // tile cut. Straight runs need no intermediate faces.
        const edges = chords(p.from, p.to, 0), error = girderTolerance[zoom]!;
        const point = (s: number, z: number) => at(s, p.t, z + p.above - p.size[1] / 2);
        const line = [point(p.from, zAt(p.from))];
        const fit = (a: number, lo: number, b: number, hi: number) => {
          if (b - a > 1 && (b - a > 120 || [0.25, 0.5, 0.75].some((f) => Math.abs(zAt(a + (b - a) * f) - (lo + (hi - lo) * f)) > error))) {
            const mid = (a + b) / 2, z = zAt(mid);
            fit(a, lo, mid, z);
            fit(mid, z, b, hi);
          } else line.push(point(b, hi));
        };
        for (let i = 1; i < edges.length; i++) fit(edges[i - 1]!, zAt(edges[i - 1]!), edges[i]!, zAt(edges[i]!));
        rod(p.id, p.material ?? "steel", line, p.size);
        continue;
      }
      const joints = chords(p.from, p.to, 0).flatMap((s, i, all) => { if (!i) return [s]; const before = all[i - 1]!, n = Math.ceil((s - before) / (zoom === 16 ? 30 : 60)); return Array.from({ length: n }, (_, k) => before + ((s - before) * (k + 1)) / n); });
      const row = stations(p.from, p.to, p.panel).map((s) => ({ s, z: height(s, p.t) }));
      if (row.some((r) => r.z === null)) continue;
      for (const up of zoom === 16 ? [p.above, -p.below] : [p.above]) rod(p.id, "steel", joints.map((s) => at(s, p.t, zAt(s) + up)), p.thick);
      if (zoom === 16) row.slice(1).forEach((r, i) => { const l = row[i]!; rod(p.id, "steel", [at(l.s, p.t, l.z! - p.below), at(r.s, p.t, r.z! + p.above)], p.thick * 0.7); rod(p.id, "steel", [at(r.s, p.t, r.z! - p.below), at(r.s, p.t, r.z! + p.above)], p.thick * 0.7); });
    } else {
      const foot = p.foot ?? ground, [w, l] = [p.size[0] / 2, p.size[1] / 2], decks = [1, -1].map((f) => [-w, 0, w].map((t) => deckAt(p.s + f * l, p.t + t)).filter((k) => k !== null).sort((x, y) => x.under - y.under)[0] ?? deckAt(p.s, p.t));
      if (decks.some((k) => !k || k.under - foot < 0.1)) { wrong(p.id, decks.includes(null) ? "no deck over it" : "the deck over it is on the ground"); continue; }
      // Its top leans as the deck over it does, under the lowest of them.
      const [far, near] = decks.map((k) => k!.under) as [number, number], m: BridgeMesh = { part: p.id, material: p.material ?? "stone", at: at(p.s, p.t, 0), positions: [], normals: [], triangles: [] };
      const put = (f: number, side: number, z: number) => at(p.s + f * l, p.t + side * w, z), top = (f: number) => (f > 0 ? far : near);
      for (const f of [1, -1]) wall(m, [put(f, -1, foot), put(f, 1, foot), put(f, 1, top(f)), put(f, -1, top(f))], v3(h.x * f, h.y * f, 0));
      for (const side of [1, -1]) wall(m, [put(-1, side, foot), put(1, side, foot), put(1, side, far), put(-1, side, near)], v3(h.y * side, -h.x * side, 0));
      wall(m, [put(1, -1, far), put(1, 1, far), put(-1, 1, near), put(-1, -1, near)], v3(0, 0, 1));
      if (zoom === 16) clear(p.id, p.s, p.t, { size: p.size, from: foot, to: Math.min(far, near) });
      m.shadow = shadowOf(m);
      out.push(m);
    }
  }
  return out;
}
