// A building built of what was said of it, for one zoom. Walls, cornice, balconies and roof are profiles drawn
// along its outline, so any outline does. Windows are sheets the map draws the panes in, two triangles for
// a whole grid of them, the same at every zoom: a street of such houses is light enough for a phone.

import type { ModelZoom } from "../../../archive/ModelZooms.ts";
import { minimumRotatedRectangle } from "../../../generator/geometry/Hull.ts";
import { constrainedDelaunay } from "../../../generator/geometry/Triangulate.ts";
import { Model } from "../../../generator/model/Model.ts";
import { budgetOf } from "../../../modelling/Budget.ts";
import type { P2, V3 } from "../../../generator/Vec.ts";
import type { Hand } from "../../Toolset.ts";
import { baseTone, flatRoof as flat, iron, pale, pots, zinc } from "./Colours.ts";
import type { Spec, Storey } from "./Language.ts";
import { moved, pointsOf, ringsOf, sound, turn, type Ring, type Wall } from "./Outline.ts";
import type { Site } from "./Site.ts";
import { inOrder, rounded } from "./Yards.ts";

const v3 = (p: P2, z: number): V3 => ({ x: p.x, y: p.y, z });

/** A step of a profile: how far out of a wall, and how high. */
type Step = readonly [out: number, z: number];

/** The building, as fine as the zoom's triangles allow: one with very many corners and balconies is told in fewer. */
export function build(hand: Hand, site: Site, spec: Spec): void {
  const most = budgetOf(hand.zoom);
  for (let coarse = 0; coarse < coarsest; coarse++) {
    const trial = new Model(hand.model.palette, 1);
    let sheets = 0;
    make({ ...hand, model: trial, lit: (_, build) => build(), sheet: () => { sheets += 2; } }, site, spec, coarse);
    if (trial.triangles + sheets <= most) return make(hand, site, spec, coarse);
  }
  make(hand, site, spec, coarsest);
}
/** The steps a building is made plainer by: its outline, then its balconies, then its roof's windows. */
const coarsest = 4;

function make(hand: Hand, site: Site, spec: Spec, coarse: number): void {
  const { zoom, model: m } = hand;
  const far = zoom === 13, near = zoom >= 15, close = zoom === 16;
  const facade = spec.storeys.reduce((s, x) => s + x.high, 0);
  const rings = outlineFor(site, spec, zoom, coarse);
  const all = rings.flat();

  const quad = (a: V3, b: V3, c: V3, d: V3, n: V3, colour: string): void => {
    const same = (p: V3, q: V3) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) < 1e-4;
    const points = [a, b, c, d].filter((p, i, l) => !same(p, l[(i + 3) % 4]!));
    if (points.length >= 3) m.face(points, n, colour);
  };
  /** A profile drawn along the walls that `on` holds for, its steps from the lowest outward. Shut at its ends. */
  const along = (ring: Ring, on: (w: Wall) => boolean, steps: readonly Step[], colour: string | ((i: number) => string)): void => {
    if (!ring.some(on)) return;
    const ends = steps.map(([out]) => moved(ring, (w) => (on(w) ? out : 0)));
    m.begin();
    ring.forEach((w, i) => {
      if (!on(w)) return;
      for (let k = 0; k + 1 < steps.length; k++) {
        const [o0, z0] = steps[k]!, [o1, z1] = steps[k + 1]!, rise = z1 - z0, run = o1 - o0, l = Math.hypot(rise, run);
        const [a, b] = ends[k]![i]!, [d, c] = ends[k + 1]![i]!;
        quad(v3(a, z0), v3(b, z0), v3(c, z1), v3(d, z1), { x: (w.n.x * rise) / l, y: (w.n.y * rise) / l, z: -run / l }, typeof colour === "string" ? colour : colour(k));
      }
      for (const [there, end, sign] of [[i + 1, 1, 1], [i + ring.length - 1, 0, -1]] as const) {
        if (on(ring[there % ring.length]!)) continue;
        const shut = steps.map(([, z], k) => v3(ends[k]![i]![end], z)), colours = typeof colour === "string" ? colour : colour(0);
        if (shut.length >= 3) m.face(shut, { x: w.d.x * sign, y: w.d.y * sign, z: 0 }, colours);
      }
    });
  };
  const street = (w: Wall) => w.side === "street";

  // The windows go by runs of storeys that are alike, fewer and wider from afar, where small ones only flicker.
  const bay = near || spec.toy ? spec.bay : spec.bay * 1.5;
  const runs: { storey: Storey; base: number; count: number }[] = [];
  let z = 0;
  for (const s of spec.storeys) {
    const last = runs[runs.length - 1];
    if (last && last.storey.name === s.name) last.count++;
    else runs.push({ storey: s, base: z, count: 1 });
    z += s.high;
  }
  const entrance = entranceOf();
  /** Close by a toy's windows are set into its walls. From farther the map draws them, two triangles for a whole wall. */
  const deep = close && spec.toy && coarse < 2;

  // The walls: the ground floor of its own material on the street, and the rest in one.
  const ground = spec.storeys[0]!, high = ground.high, tone = baseTone[spec.wall] ?? spec.wall;
  const lower = (w: Wall): string => (ground.wall === "shop" && street(w) ? spec.shop : ground.wall && w.side !== "party" ? tone : spec.wall);
  m.begin();
  for (const w of all) {
    const out = { x: w.n.x, y: w.n.y, z: 0 }, split = close && lower(w) !== spec.wall;
    if (deep && columnsOf(w, bay)) {
      openWall(w, split);
      continue;
    }
    if (split) quad(v3(w.a, 0), v3(w.b, 0), v3(w.b, high), v3(w.a, high), out, lower(w));
    quad(v3(w.a, split ? high : 0), v3(w.b, split ? high : 0), v3(w.b, facade), v3(w.a, facade), out, spec.wall);
  }

  // The roof is of the same solid as the walls under it.
  const top = roofOn();

  const sheets: { w: Wall; i: number; run: (typeof runs)[number]; columns: number }[] = [];
  all.forEach((w, i) => {
    const columns = columnsOf(w, bay);
    if (columns) for (const run of runs) sheets.push({ w, i, run, columns });
  });
  /** At zoom 13 a wall has one grid over all its storeys, on the largest walls as far as the triangles go. */
  if (far) {
    // A toy has two or three storeys, and its ground floor is one of them.
    const over = spec.storeys.length > 1 && !spec.toy, body = over ? spec.storeys.slice(1) : spec.storeys, first = over ? high : 0, mid = body[Math.floor(body.length / 2)]!;
    const step = (facade - first) / body.length, left = Math.max(1, Math.floor((49 - m.faces.length - (spec.corner === "dome" ? 5 : 0)) / 2));
    const walls = all.map((w, i) => ({ w, i, columns: columnsOf(w, bay) })).filter((q) => q.columns).sort((p, q) => q.w.len - p.w.len).slice(0, left);
    for (const { w, i, columns } of walls) sheet(w, i, columns, { ...mid, high: step }, first, body.length);
  } else if (!deep) {
    for (const { w, i, run, columns } of sheets) {
      const s = street(w) ? run.storey : inYard(run.storey);
      sheet(w, i, columns, s, run.base, run.count);
    }
  }
  /** The windows of a run of storeys on a wall, row by row. */
  function panesOf(w: Wall, columns: number, s: Storey, base: number, count: number): { t0: number; t1: number; z0: number; z1: number }[] {
    const edge = Math.min(0.6, w.len * 0.08), step = (w.len - 2 * edge) / columns, wide = Math.min(step * s.wide, s.wide > 0.6 ? 7 : spec.toy ? 3.6 : 1.9);
    return Array.from({ length: columns * count }, (_, k) => {
      const t = edge + step * ((k % columns) + 0.5), foot = base + s.high * Math.floor(k / columns) + s.sill;
      return { t0: t - wide / 2, t1: t + wide / 2, z0: foot, z1: foot + Math.min(s.tall, s.high - s.sill - 0.3) };
    });
  }

  /** A wall with its windows set in: an opening cut, its pale sides, the pane at its back, and on a street a sill. The pane is whole: thin bars over it only flicker. */
  function openWall(w: Wall, split: boolean): void {
    const columns = columnsOf(w, bay), out = { x: w.n.x, y: w.n.y, z: 0 }, glass = `${spec.wall}.glass`;
    const p = (t: number, h: number, o = 0): V3 => ({ x: w.a.x + w.d.x * t + w.n.x * o, y: w.a.y + w.d.y * t + w.n.y * o, z: h });
    const panes = runs.flatMap((run) => panesOf(w, columns, street(w) ? run.storey : inYard(run.storey), run.base, run.count))
      .filter((q) => !(entrance && entrance.w === w && q.z0 < high && q.t0 < entrance.t && q.t1 > entrance.t));
    for (const [z0, z1, colour] of split ? [[0, high, lower(w)], [high, facade, spec.wall]] as const : [[0, facade, spec.wall]] as const) {
      const held = panes.filter((q) => q.z0 > z0 && q.z1 < z1), step = (w.len - 2 * Math.min(0.6, w.len * 0.08)) / columns, edge = Math.min(0.6, w.len * 0.08);
      // The corners themselves, and not sums that come near them, so that walls meet without a crack.
      const at = (q: P2): V3 => (q.x === 0 ? v3(w.a, q.y) : q.x === w.len ? v3(w.b, q.y) : p(q.x, q.y));
      // A few columns at a time: the work grows faster than the windows do.
      for (let k = 0; k < columns; k += 3) {
        const x0 = k === 0 ? 0 : edge + step * k, x1 = k + 3 >= columns ? w.len : edge + step * (k + 3);
        const holes = held.filter((q) => q.t0 > x0 && q.t1 < x1).map((q) => [{ x: q.t0, y: q.z0 }, { x: q.t1, y: q.z0 }, { x: q.t1, y: q.z1 }, { x: q.t0, y: q.z1 }]);
        for (const [a, b, c] of constrainedDelaunay([{ x: x0, y: z0 }, { x: x1, y: z0 }, { x: x1, y: z1 }, { x: x0, y: z1 }], holes)) m.tri(at(a), at(b), at(c), out, colour);
      }
    }
    const back = -0.5;
    for (const { t0, t1, z0, z1 } of panes) {
      m.face([p(t0, z0, back), p(t1, z0, back), p(t1, z1, back), p(t0, z1, back)], out, glass);
      for (const [a, b, along, up] of [[[t0, z0], [t0, z1], 1, 0], [[t1, z0], [t1, z1], -1, 0], [[t0, z0], [t1, z0], 0, 1], [[t0, z1], [t1, z1], 0, -1]] as const) {
        m.face([p(a[0], a[1]), p(b[0], b[1]), p(b[0], b[1], back), p(a[0], a[1], back)], { x: w.d.x * along, y: w.d.y * along, z: up }, spec.trim);
      }
    }
    if (coarse > 0 || !street(w)) return;
    for (const { t0, t1, z0 } of panes) {
      // Its top lies a little over the opening's foot and reaches into it, so that no seam shows between the two.
      const lip = 0.3, foot = z0 - 0.35, top = z0 + 0.06, into = -0.1;
      m.face([p(t0 - 0.25, foot, lip), p(t1 + 0.25, foot, lip), p(t1 + 0.25, top, lip), p(t0 - 0.25, top, lip)], out, spec.trim);
      m.face([p(t0 - 0.25, top, into), p(t1 + 0.25, top, into), p(t1 + 0.25, top, lip), p(t0 - 0.25, top, lip)], { x: 0, y: 0, z: 1 }, spec.trim);
      for (const [t, s] of [[t0 - 0.25, -1], [t1 + 0.25, 1]] as const) m.face([p(t, foot), p(t, foot, lip), p(t, top, lip), p(t, top)], { x: w.d.x * s, y: w.d.y * s, z: 0 }, spec.trim);
    }
  }

  function sheet(w: Wall, i: number, columns: number, s: Storey, base: number, count: number): void {
    const held = panesOf(w, columns, s, base, count);
    const q = { t0: held[0]!.t0, t1: held[held.length - 1]!.t1, z0: held[0]!.z0, z1: held[held.length - 1]!.z1 };
    const wall = !close ? spec.wall : s.wall === "shop" && street(w) ? spec.shop : s.wall ? tone : spec.wall;
    hand.sheet(w.a, w.d, w.n, q, held, wall, `${spec.wall}.glass`, i);
  }

  // What runs along the street fronts: the cornice, and close by a ledge over the ground floor and the balconies.
  if (spec.toy ? close : near) {
    const upper = spec.storeys[spec.storeys.length - 1]!, balconied = spec.storeys.length > 1 && upper.name === "plain" ? (spec.storeys.length === 2 ? high : facade - upper.high) : 0;
    for (const ring of rings) {
      const ledge: Step[] = close ? [[0, high - 0.35], [0.35, high - 0.1], [0.35, high + 0.15], [0, high + 0.15]] : [[0, high - 0.3], [0.35, high + 0.1], [0, high + 0.1]];
      if (close && ground.wall && spec.storeys.length > 1 && balconied !== high) along(ring, street, ledge, spec.trim);
      // A toy has one balcony, a plain dark band under its upper windows, and no bars.
      if (close && spec.toy && balconied) along(ring, street, [[0, balconied - 0.4], [0.8, balconied - 0.1], [0.8, balconied + 1], [0, balconied + 1]], (k) => (k === 0 ? spec.trim : iron));
      let foot = 0;
      for (const s of spec.storeys) {
        if (s.balcony && foot > 0 && (close || s.pale) && (coarse < 2 || s.name === "noble")) along(ring, street, [[0, foot - 0.35], [0.7, foot - 0.05], [0.7, foot + 0.6], [0, foot + 0.6]], (k) => (k === 0 ? spec.trim : s.pale ? pale : iron));
        foot += s.high;
      }
      // A toy's white cornice is for close by alone: farther off it is thinner than a pixel and flickers.
      if (spec.toy) {
        if (close) along(ring, (w) => w.side !== "party", [[0, facade - 1], [0.7, facade - 0.75], [0.7, facade + 0.1], [0, facade + 0.1]], spec.trim);
      } else if (spec.roof !== "flat") along(ring, (w) => w.side !== "party", close ? [[0, facade - 0.7], [0.55, facade - 0.3], [0.55, facade], [0, facade + 0.05]] : [[0, facade - 0.6], [0.55, facade], [0, facade + 0.05]], spec.trim);
    }
  }

  if (spec.bows && close && coarse < 1) bows();
  if (spec.chimneys && close) chimneys(top);
  if (spec.corner === "dome") dome();
  if (close) door();

  /** The roof, and how high it stands over a wall that is shut. */
  function roofOn(): number {
    const later: (() => void)[] = [], done = (z: number) => { for (const make of later) make(); return z; };
    const shut = (w: Wall) => w.side === "party";
    // Steep first, then low: how far in and how far up each slope goes.
    const shapes: Record<Spec["roof"], [number, number][]> = {
      mansard: [[1.3, 3.3], [3.2, 0.9]], double: [[1.3, 3.2], [1.5, 2.4], [2, 0.5]], zinc: [[3, 1.1]], terrace: [[0, 0]], flat: [[0, 0]],
    };
    let slopes = shapes[spec.roof].filter(([, up]) => up > 0);
    if (far) slopes = slopes.slice(0, 1);
    let under = rings.map((r) => moved(r, () => 0)), at = facade, inward = 0;
    const colour = spec.slate;
    if (spec.roof === "terrace" || spec.roof === "flat") {
      const back = spec.roof === "terrace" ? inset([2.6, 1.8, 1.1]) : null;
      if (!back) {
        if (near) for (const r of rings) later.push(() => along(r, () => true, [[0, facade], [0, facade + 0.9], [-0.35, facade + 0.9], [-0.35, facade]], spec.wall));
        cap(under, facade, flat);
        return done(facade + 0.9);
      }
      cap(under, facade, flat);
      rings.forEach((r, k) => r.forEach((w, i) => {
        const [a, b] = back[k]![i]!;
        quad(v3(a, facade), v3(b, facade), v3(b, facade + 2.9), v3(a, facade + 2.9), { x: w.n.x, y: w.n.y, z: 0 }, spec.wall);
        const len = Math.hypot(b.x - a.x, b.y - a.y), here: Wall = { ...w, a, b, len }, columns = columnsOf(here, spec.bay * 1.2);
        if (columns && !far) later.push(() => hand.sheet(a, w.d, w.n, ...(sheetAt(here, columns)), spec.wall, `${spec.wall}.glass`, i + 91));
      }));
      cap(back, facade + 2.9, flat);
      return done(facade + 2.9);
    }
    if (spec.toy) return done(steep());
    for (const [into, up] of slopes) {
      const over = inset([1, 0.75, 0.5, 0.3, 0.15].map((k) => inward + into * k));
      if (!over) break;
      const reached = over.in;
      rings.forEach((r, k) => r.forEach((w, i) => {
        const [a, b] = under[k]![i]!, [d, c] = over[k]![i]!, run = shut(w) ? 0 : (a.x - d.x) * w.n.x + (a.y - d.y) * w.n.y, l = Math.hypot(up, run);
        quad(v3(a, at), v3(b, at), v3(c, at + up), v3(d, at + up), { x: (w.n.x * up) / l, y: (w.n.y * up) / l, z: run / l }, shut(w) ? spec.wall : colour);
        // Where a shut wall runs on in line with an open one, the slope has an end of its own.
        const next = over[k]![(i + 1) % r.length]![0], from = under[k]![(i + 1) % r.length]![0];
        if (Math.hypot(next.x - c.x, next.y - c.y) > 1e-3) quad(v3(b, at), v3(from, at), v3(next, at + up), v3(c, at + up), { x: w.d.x, y: w.d.y, z: 0 }, spec.wall);
      }));
      if (inward === 0 && up > 2.5 && near) later.push(() => dormers(up, reached));
      under = over;
      at += up;
      inward = reached;
    }
    cap(under, at, spec.roof === "zinc" ? colour : zinc);
    return done(at);

    /** A toy's roof, the mansard of Paris said plainly: a steep side going in from behind the cornice, a clear break, and a top
     * that still rises, so that it is no flat lid. It never stands out over the wall: with that it is no house of Paris. It goes
     * down to a yard as it does to the street: the yards are put in order so that it has room (`Yards.ts`). */
    function steep(): number {
      const low = spec.roof === "zinc";
      // How far out of a street's wall and of a yard's, and how high over the cornice. The last two leave a ridge between them.
      const steps = (far ? [[0, 0, 0], low ? [-2, -2, 2.4] : [-2.6, -2.6, 6.4]] : low ? [[0, 0, 0], [-5, -3.5, 2.6]] : [[0, 0, 0], [-1.6, -1.6, 4.8], [-6.2, -4, 7]]) as [number, number, number][];
      const drawn = (out: number, yard: number) => rings.map((r, k) => moved(r, (w) => (shut(w) ? 0 : k > 0 ? yard : out)));
      let before = drawn(0, 0), out = 0, yard = 0, z = facade;
      for (let i = 1; i < steps.length; i++) {
        const [to, yardTo, up] = steps[i]!, top = facade + up;
        const over = [1, 0.7, 0.4, 0.2, 0.1].map((k) => ({ out: out + (to - out) * k, yard: yard + (yardTo - yard) * k })).map((q) => ({ ...q, ends: drawn(q.out, q.yard) })).find((q) => sound(rings, q.ends));
        if (!over) break;
        rings.forEach((r, k) => r.forEach((w, j) => {
          const [a, b] = before[k]![j]!, [d, c] = over.ends[k]![j]!, run = shut(w) ? 0 : (a.x - d.x) * w.n.x + (a.y - d.y) * w.n.y, rise = top - z, l = Math.hypot(rise, run) || 1;
                    quad(v3(a, z), v3(b, z), v3(c, top), v3(d, top), { x: (w.n.x * rise) / l, y: (w.n.y * rise) / l, z: run / l }, shut(w) ? spec.wall : colour);
          // Where a shut wall runs on in line with an open one, the slope has an end of its own.
          const next = over.ends[k]![(j + 1) % r.length]![0], from = before[k]![(j + 1) % r.length]![0];
          if (Math.hypot(next.x - c.x, next.y - c.y) > 1e-3 || Math.hypot(from.x - b.x, from.y - b.y) > 1e-3) quad(v3(b, z), v3(from, z), v3(next, top), v3(c, top), { x: w.d.x, y: w.d.y, z: 0 }, spec.wall);
        }));
        if (i === 1 && !low && near) { const into = out - over.out; later.push(() => dormers(up, into)); }
        before = over.ends;
        out = over.out;
        yard = over.yard;
        z = top;
      }
      cap(before, z, colour);
      return z;
    }

    /** The rings drawn in on their open walls by the first of these that leaves them sound. */
    function inset(tries: readonly number[], yards: "sloping" | "upright" = "sloping"): (([P2, P2][])[] & { in: number }) | null {
      for (const by of tries) {
        if (by <= inward + 0.05) continue;
        const ends = rings.map((r, k) => moved(r, (w) => (shut(w) || (k > 0 && yards === "upright") ? 0 : -by)));
        if (sound(rings, ends)) return Object.assign(ends, { in: by });
      }
      // In a narrow yard no slope has room: there the roof goes straight up, and keeps its slope to the street.
      return yards === "sloping" ? inset(tries, "upright") : null;
    }
  }

  function sheetAt(w: Wall, columns: number): [{ t0: number; t1: number; z0: number; z1: number }, { t0: number; t1: number; z0: number; z1: number }[]] {
    const step = (w.len - 0.8) / columns, held = Array.from({ length: columns }, (_, k) => ({ t0: 0.4 + step * (k + 0.2), t1: 0.4 + step * (k + 0.8), z0: facade + 0.4, z1: facade + 2.4 }));
    return [{ t0: held[0]!.t0, t1: held[columns - 1]!.t1, z0: facade + 0.4, z1: facade + 2.4 }, held];
  }

  function cap(ends: readonly (readonly [P2, P2][])[], at: number, colour: string): void {
    const [outer, ...holes] = ends.map((e) => pointsOf(e));
    m.cap(outer!, at, true, colour, holes);
  }

  /** Windows standing in the steep slope, each over a window of the front, every second one where there are very many. */
  function dormers(up: number, into: number): void {
    const places = all.filter((w) => (spec.toy ? street(w) : w.side !== "party")).flatMap((w) => {
      const columns = columnsOf(w, spec.bay), edge = Math.min(0.6, w.len * 0.08), step = (w.len - 2 * edge) / Math.max(1, columns);
      return Array.from({ length: columns }, (_, k) => ({ w, t: edge + step * (k + 0.5), k }));
    }).filter(({ w, t }) => t > (spec.toy ? 2.6 : 1.5) && t < w.len - (spec.toy ? 2.6 : 1.5));
    const each = Math.ceil(places.length / (zoom === 14 ? [26, 26, 16, 8, 4][coarse]! : 90));
    const slope = into / up, foot = 0.35, tall = Math.min(spec.toy ? 3.6 : 2.1, up - 0.9), half = spec.toy ? 1.3 : 0.72, set = foot * slope - 0.02;
    for (const { w, t, k } of places) {
      if (k % each) continue;
      const p = (s: number, back: number, h: number): V3 => ({ x: w.a.x + w.d.x * (t + s) - w.n.x * back, y: w.a.y + w.d.y * (t + s) - w.n.y * back, z: facade + h });
      const out = { x: w.n.x, y: w.n.y, z: 0 }, head = foot + tall, deep = head * slope;
      m.begin();
      if (close) m.face([p(-half, set, foot), p(half, set, foot), p(half, set, head), p(-half, set, head)], out, spec.trim);
      const g = close ? 0.2 : 0, off = set - (close ? 0.06 : 0);
      m.face([p(-half + g, off, foot + g), p(half - g, off, foot + g), p(half - g, off, head - g), p(-half + g, off, head - g)], out, `${spec.wall}.glass`);
      m.face([p(-half, set, head), p(half, set, head), p(half, deep + 0.35 * slope, head + 0.35), p(-half, deep + 0.35 * slope, head + 0.35)], { x: 0, y: 0, z: 1 }, spec.slate);
      for (const s of [-half, half]) m.face([p(s, set, foot), p(s, set, head), p(s, deep + 0.35 * slope, head + 0.35)], { x: w.d.x * Math.sign(s), y: w.d.y * Math.sign(s), z: 0 }, spec.slate);
    }
  }

  /** Bow windows: bays standing out of the street fronts, from over the ground floor to under the last balcony. */
  function bows(): void {
    const last = spec.storeys[spec.storeys.length - 1]!, foot = high + 0.15, head = last.balcony && spec.storeys.length > 2 ? facade - last.high - 0.3 : facade - 0.75, deep = 0.95;
    if (head - foot < 5) return;
    all.forEach((w, i) => {
      const columns = columnsOf(w, spec.bay);
      if (!street(w) || columns < 2 * spec.bows + 1) return;
      const edge = Math.min(0.6, w.len * 0.08), step = (w.len - 2 * edge) / columns;
      for (let j = 0; j < spec.bows; j++) {
        // Over a whole window of the front, which it hides.
        const t = edge + step * (Math.floor(((j + 0.5) * columns) / spec.bows) + 0.5), half = step / 2 - 0.05, front = half - 0.5;
        const p = (s: number, out: number): P2 => ({ x: w.a.x + w.d.x * (t + s) + w.n.x * out, y: w.a.y + w.d.y * (t + s) + w.n.y * out });
        const plan = [p(-half, 0), p(-front, deep), p(front, deep), p(half, 0)], low = foot + 0.9, mid = p(0, 0);
        m.begin();
        for (let k = 0; k < 3; k++) {
          const a = plan[k]!, b = plan[k + 1]!, len = Math.hypot(b.x - a.x, b.y - a.y), n = { x: (b.y - a.y) / len, y: -(b.x - a.x) / len };
          m.face([v3(a, low), v3(b, low), v3(b, head), v3(a, head)], { ...n, z: 0 }, spec.wall);
          m.face([v3(mid, foot), v3(b, low), v3(a, low)], { x: n.x * 0.7, y: n.y * 0.7, z: -0.7 }, spec.trim);
        }
        m.face(plan.map((q) => v3(q, head)), { x: 0, y: 0, z: 1 }, spec.trim);
        const a = plan[1]!, wall: Wall = { a, b: plan[2]!, len: front * 2, d: w.d, n: w.n, side: "street" };
        for (const run of runs) if (run.base >= high - 0.01 && run.base + run.storey.high * run.count <= head + 0.5) sheet(wall, i * 7 + j + 211, 1, { ...run.storey, wide: 0.82, sill: Math.max(run.storey.sill, run.base < low ? 1.1 : 0), tall: Math.min(run.storey.tall, 2.3) }, run.base, run.count);
      }
    });
  }

  /** The stacks along the walls shared with the neighbours, a row of pots on each. */
  function chimneys(over: number): void {
    const shared = all.filter((w) => w.side === "party" && w.len > 6).sort((p, q) => q.len - p.len).slice(0, spec.toy ? 1 : 4);
    for (const w of shared) for (const share of w.len > 16 && !spec.toy ? [0.3, 0.7] : [0.5]) {
      const long = Math.min(4.2, w.len * 0.3), box = (half: number, back0: number, back1: number, z0: number, z1: number, colour: string) => {
        const p = (s: number, back: number): P2 => ({ x: w.a.x + w.d.x * (w.len * share + s) - w.n.x * back, y: w.a.y + w.d.y * (w.len * share + s) - w.n.y * back });
        const ring = [p(-half, back0), p(half, back0), p(half, back1), p(-half, back1)], out = [w.n, w.d, { x: -w.n.x, y: -w.n.y }, { x: -w.d.x, y: -w.d.y }];
        m.begin();
        ring.forEach((a, i) => m.face([v3(a, z0), v3(ring[(i + 1) % 4]!, z0), v3(ring[(i + 1) % 4]!, z1), v3(a, z1)], { ...out[i]!, z: 0 }, colour));
        m.face(ring.map((q) => v3(q, z1)), { x: 0, y: 0, z: 1 }, colour);
      };
      box(long / 2, 0.02, 0.95, facade + 1, over + 1.3, spec.wall);
      if (close) box(long / 2 - 0.3, 0.25, 0.72, over + 1.3, over + 1.9, pots);
    }
  }

  /** A round turret on the corner most open to the streets, under a dome. */
  function dome(): void {
    const ring = rings[0]!;
    const open = ring.map((w, i) => ({ i, by: Math.min(w.len, 20) + Math.min(ring[(i + ring.length - 1) % ring.length]!.len, 20), ok: street(w) && street(ring[(i + ring.length - 1) % ring.length]!) && turn(ring, i) > 25 }));
    const at = open.filter((q) => q.ok).sort((p, q) => q.by - p.by)[0];
    if (!at) throw new Error("building: corner \"dome\" needs a corner between two streets, and this building has none. Leave it out, or say with `sides` which walls are on a street");
    const w = ring[at.i]!, before = ring[(at.i + ring.length - 1) % ring.length]!, r = 2.9, c = { x: w.a.x - (w.n.x + before.n.x) * 1.1, y: w.a.y - (w.n.y + before.n.y) * 1.1 };
    const n = far ? 5 : 8;
    const steps: [number, number, string][] = far ? [[r, facade, spec.slate], [0, facade + 7.5, spec.slate]]
      : [[0.6, high - 1.3, spec.wall], [r, high, spec.wall], [r, facade + 0.6, spec.wall], [r + 0.4, facade + 0.9, spec.slate], [r * 0.95, facade + 3.2, spec.slate], [r * 0.6, facade + 5.4, spec.slate], [0.3, facade + 6.8, spec.slate], [0, facade + 8.6, spec.slate]];
    m.begin();
    hand.lit("soft", () => {
      for (let k = 0; k + 1 < steps.length; k++) for (let j = 0; j < n; j++) {
        const [r0, z0, colour] = steps[k]!, [r1, z1] = steps[k + 1]!, p = (rad: number, j2: number, h: number): V3 => ({ x: c.x + rad * Math.cos((j2 * 2 * Math.PI) / n), y: c.y + rad * Math.sin((j2 * 2 * Math.PI) / n), z: h });
        const mid = ((j + 0.5) * 2 * Math.PI) / n;
        quad(p(r0, j, z0), p(r0, j + 1, z0), p(r1, j + 1, z1), p(r1, j, z1), { x: Math.cos(mid) * (z1 - z0), y: Math.sin(mid) * (z1 - z0), z: r0 - r1 }, colour);
      }
    });
    if (far) return;
    // Its own windows, on the faces that look out over the corner.
    const open2 = { x: w.n.x + before.n.x, y: w.n.y + before.n.y }, wide = 2 * r * Math.sin(Math.PI / n);
    for (let j = 0; j < n; j++) {
      const mid = ((j + 0.5) * 2 * Math.PI) / n, out = { x: Math.cos(mid), y: Math.sin(mid) };
      if (out.x * open2.x + out.y * open2.y < 0.55 * Math.hypot(open2.x, open2.y)) continue;
      const a = { x: c.x + r * Math.cos((j * 2 * Math.PI) / n), y: c.y + r * Math.sin((j * 2 * Math.PI) / n) }, d = { x: -out.y, y: out.x };
      for (const run of runs.filter((q) => q.base > 0)) sheet({ a, b: a, len: wide, d, n: out, side: "street" }, j + 191, 1, run.storey, run.base, run.count);
    }
  }

  /** Where the carriage door is: in the middle of the longest front, in place of a window. */
  function entranceOf(): { w: Wall; t: number; step: number } | null {
    const w = all.filter((q) => street(q) && q.len > 7).sort((p, q) => q.len - p.len)[0];
    if (!w || spec.storeys[0]!.name === "hall") return null;
    const columns = columnsOf(w, spec.bay), edge = Math.min(0.6, w.len * 0.08), step = (w.len - 2 * edge) / columns;
    return { w, step, t: edge + step * (Math.floor(columns / 2) + 0.5) };
  }

  function door(): void {
    if (!entrance) return;
    const { w, t, step } = entrance, half = spec.toy ? Math.min(2.6, step * 0.3) : Math.min(1.35, step * 0.45), tall = spec.toy ? Math.min(2, (high - 1) / 3.5) : 1;
    const p = (s: number, h: number): V3 => ({ x: w.a.x + w.d.x * (t + s) + w.n.x * 0.08, y: w.a.y + w.d.y * (t + s) + w.n.y * 0.08, z: h });
    const wood = ["lm_soft_green", "lm_wood", "lm_soft_blue"][Math.floor(site.seed(9) * 3)]!;
    m.begin();
    m.face([p(-half, 0), p(half, 0), p(half, 2.7 * tall), p(half * 0.6, 3.3 * tall), p(0, 3.5 * tall), p(-half * 0.6, 3.3 * tall), p(-half, 2.7 * tall)], { x: w.n.x, y: w.n.y, z: 0 }, wood);
  }
}

/** The columns of windows a wall has: none on one shared with a neighbour or too short for any. */
function columnsOf(w: Wall, bay: number): number {
  // A toy's wide bays leave a short wall bare: one window there would be a slit.
  if (w.side === "party" || w.len < (bay > 5.5 ? 4 : 1.9)) return 0;
  return Math.max(1, Math.round((w.len - 0.8) / bay));
}

/** On a yard the same storey is plainer: no shop, no tall windows. */
function inYard(s: Storey): Storey {
  return s.wall === "shop" ? { ...s, wide: 0.44, sill: 1.1, tall: 2.2, wall: "base" } : s;
}

/** The triangles of the plainest roof on these rings. */
function roofCost(rings: readonly Ring[], spec: Spec): number {
  const corners = rings.reduce((s, r) => s + r.length, 0);
  return (spec.roof === "flat" ? 0 : 2 * corners) + corners + 2 * (rings.length - 1) - 2 + (spec.corner === "dome" ? 5 : 0);
}

/** The outline a zoom draws: as the map has it up close, and at zoom 13 as few corners as its 50 triangles hold with windows left over. */
function outlineFor(given: Site, spec: Spec, zoom: ModelZoom, coarse: number): Ring[] {
  const site = spec.toy ? inOrder(given) : given;
  const cut = spec.corner === "cut" ? 3.2 : 0;
  if (zoom > 13) {
    const [tolerance, yard] = ([[zoom === 14 ? 0.45 : 0.2, zoom === 14 ? 20 : 8], [0.9, 40], [1.6, 80], [3, 150], [5, 400]] as const)[coarse]!;
    return ringsOf(site, spec.toy ? Math.max(1.5, tolerance) : tolerance, yard, spec.sides, cut, spec.toy ? (ring) => rounded(ring, 4, coarse > 1 ? 1 : zoom === 14 ? 2 : 3) : undefined);
  }
  for (const [tolerance, yard] of [[0.6, 80], [1, 150], [1.6, 250], [2.5, 400], [4, Infinity], [6, Infinity], [9, Infinity], [14, Infinity]] as const) {
    const rings = ringsOf(site, tolerance, yard, spec.sides, 0);
    if (rings.flat().length * 2 + roofCost(rings, spec) + 8 <= 48) return rings;
  }
  return ringsOf({ ...site, outer: minimumRotatedRectangle(site.outer) }, 1, Infinity, new Map(), 0);
}
