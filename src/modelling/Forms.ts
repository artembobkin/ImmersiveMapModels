// The kit's whole meshes: `b.form`, a body drawn as one skin through a few sections, as a modeller
// makes a low-poly one, whose faces are then coloured, pushed in or out and divided into large panels
// of colour lying in the face itself, and `b.lattice`, a tower of bars told by a few thick ones. The
// skin is closed and its faces share their corners, so it unites with every other solid, and a panel
// is a part of the wall and not a plate on it: two triangles and its share of the wall round it,
// however the wall leans.

import { ccw } from "../generator/Plan.ts";
import type { P2, V3 } from "../generator/Vec.ts";
import { constrainedDelaunay } from "../generator/geometry/Triangulate.ts";
import type { Model } from "../generator/model/Model.ts";
import type { ModelZoom } from "../archive/ModelZooms.ts";
import type { GlassBox } from "../render/Rooms.ts";
import { sheetFrom, type WindowAt } from "../render/DrawnWalls.ts";
import { isWindow } from "../render/WindowLight.ts";

type Loose = Record<string, unknown>;

/** What the kit lends: its reading of numbers and colours, and its rooms. */
export interface FormKit {
  m: Model;
  zoom: ModelZoom;
  outline: readonly P2[];
  colour(value: unknown, what: string): string;
  /** One pane of glass as a room of its own. */
  room(box: GlassBox): void;
  /** Windows the map draws on a wall running from `a` along `d`, looking to `o`, in one sheet of two triangles. */
  sheet(a: P2, d: P2, o: P2, extent: WindowAt, windows: readonly WindowAt[], wall: string, glass: string, seed: number): void;
}

/** The most sections, points round, and panels one form may have: more is no low-poly form. */
const most = { sections: 24, points: 48, panels: 1200 };
/** Panels as large as this and more stay apart at a zoom, in metres: closer ones are drawn as fewer and larger. */
const panelFrom: Readonly<Record<ModelZoom, number>> = { 13: 60, 14: 24, 15: 9, 16: 0 };
/** A strip of wall between panels narrower than this is not told at a zoom, and the panels run on over it. */
const gapFrom: Readonly<Record<ModelZoom, number>> = { 13: 8, 14: 2.5, 15: 0, 16: 0 };

const add = (a: V3, b: V3, k = 1): V3 => ({ x: a.x + b.x * k, y: a.y + b.y * k, z: a.z + b.z * k });
const sub = (a: V3, b: V3): V3 => add(a, b, -1);
const cross = (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const length = (a: V3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: V3): V3 => add({ x: 0, y: 0, z: 0 }, a, 1 / Math.max(length(a), 1e-12));

const object = (v: unknown, what: string): Loose => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error(`${what} is an object`);
  return v as Loose;
};
const number = (v: unknown, what: string, otherwise?: number): number => {
  if (v === undefined && otherwise !== undefined) return otherwise;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${what} must be a number`);
  return v;
};
const pair = (v: unknown, what: string, otherwise?: readonly [number, number]): [number, number] => {
  if (v === undefined && otherwise) return [...otherwise];
  if (typeof v === "number") return [number(v, what), v];
  if (!Array.isArray(v) || v.length !== 2) throw new Error(`${what} is a number or [across, up]`);
  return [number(v[0], what), number(v[1], what)];
};
const count = (v: unknown, what: string): number => {
  const n = number(v, what);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${what} is a whole number of 1 and more`);
  return n;
};

/** The sections' rings, each of the same number of points, counter-clockwise from the south-west corner, the lowest first. */
function sectionRings(a: Loose, what: string, outline: readonly P2[]): V3[][] {
  const given = a["sections"];
  if (!Array.isArray(given) || given.length < 2 || given.length > most.sections) throw new Error(`${what}: sections is a list of 2 to ${most.sections}, from the ground up, [{z, size: [across, deep]}, ...]`);
  const list = given.map((s, i) => object(s, `${what}: section ${i}`));
  const cut = list.some((s) => s["chamfer"] !== undefined);
  const own: P2[] | undefined = a["ring"] === undefined ? undefined : Array.isArray(a["ring"]) ? ccw(a["ring"].map((p) => {
    const [x, y] = pair(p, `${what}: ring`);
    return { x, y };
  })) : (() => { throw new Error(`${what}: ring is [[x, y], ...]`); })();
  const turned = number(a["heading"], `${what}: heading`, 0);
  const place = pair(a["at"], `${what}: at`, [0, 0]);
  let before = -Infinity;
  const rings = list.map((s, i) => {
    const at = `${what}: section ${i}`;
    const z = number(s["z"], `${at}: z`);
    if (!(z > before)) throw new Error(`${at}: z must be above the section before it`);
    before = z;
    let points: P2[], origin: P2;
    if (Array.isArray(s["ring"])) {
      points = s["ring"].map((p) => {
        const [x, y] = pair(p, `${at}: ring`);
        return { x, y };
      });
      const area = points.reduce((n, p, k) => n + p.x * points[(k + 1) % points.length]!.y - points[(k + 1) % points.length]!.x * p.y, 0);
      if (area < 0) points.reverse();
      return points.map((p) => ({ ...p, z }));
    }
    if (s["size"] !== undefined || s["radius"] !== undefined) {
      const [w, d] = s["size"] !== undefined ? pair(s["size"], `${at}: size`) : [2 * number(s["radius"], `${at}: radius`), 2 * number(s["radius"], `${at}: radius`)];
      if (w < 0 || d < 0) throw new Error(`${at}: a size is 0 and more`);
      const sides = a["sides"] === undefined ? 4 : count(a["sides"], `${what}: sides`);
      if (sides === 4) {
        const corners: P2[] = [{ x: -w / 2, y: -d / 2 }, { x: w / 2, y: -d / 2 }, { x: w / 2, y: d / 2 }, { x: -w / 2, y: d / 2 }];
        if (!cut) points = corners;
        else {
          const [cx, cy] = pair(s["chamfer"], `${at}: chamfer`, [0, 0]);
          const c = [Math.min(cx, w / 2), Math.min(cy, d / 2)] as const;
          if (c[0] < 0 || c[1] < 0) throw new Error(`${at}: a chamfer is 0 and more`);
          points = [[-w / 2 + c[0], -d / 2], [w / 2 - c[0], -d / 2], [w / 2, -d / 2 + c[1]], [w / 2, d / 2 - c[1]], [w / 2 - c[0], d / 2], [-w / 2 + c[0], d / 2], [-w / 2, d / 2 - c[1]], [-w / 2, -d / 2 + c[1]]]
            .map(([x, y]) => ({ x: x!, y: y! }));
        }
      } else {
        if (sides < 3 || sides > most.points) throw new Error(`${what}: sides is 3 to ${most.points}`);
        points = Array.from({ length: sides }, (_, k) => {
          const angle = -Math.PI / 2 - Math.PI / sides + (2 * Math.PI * k) / sides;
          return { x: (w / 2) * Math.cos(angle), y: (d / 2) * Math.sin(angle) };
        });
      }
      origin = { x: place[0], y: place[1] };
    } else {
      const base = own ?? ccw(outline), k = pair(s["scale"], `${at}: scale`, [1, 1]);
      origin = base.reduce((c, p) => ({ x: c.x + p.x / base.length, y: c.y + p.y / base.length }), { x: 0, y: 0 });
      points = base.map((p) => ({ x: (p.x - origin.x) * k[0], y: (p.y - origin.y) * k[1] }));
    }
    const shift = pair(s["at"], `${at}: at`, [origin.x, origin.y]);
    // A bearing, clockwise from the north, as every heading of the kit's.
    const h = (-(turned + number(s["turn"], `${at}: turn`, 0)) * Math.PI) / 180, cos = Math.cos(h), sin = Math.sin(h);
    return points.map((p) => ({ x: shift[0] + p.x * cos - p.y * sin, y: shift[1] + p.x * sin + p.y * cos, z }));
  });
  const n = rings[0]!.length;
  if (n < 3 || n > most.points || rings.some((r) => r.length !== n)) throw new Error(`${what}: every section has the same number of points, 3 to ${most.points}`);
  return rings;
}

interface Panels {
  rows: number;
  columns: number;
  /** From the face's sides, and from its foot and head. */
  margin: [number, number];
  gap: [number, number];
  depth: number;
  /** The width of the two bars crossed over each panel, 0 for none. */
  cross: number;
  /** All of one colour, so that they may run together. */
  plain: boolean;
  /** What a panel is painted, null for the wall left plain there. */
  paint: (row: number, column: number) => string | null;
}

interface Treatment {
  side: ReadonlySet<number> | null;
  level: ReadonlySet<number> | null;
  colour?: string;
  inset?: number;
  push?: number;
  panels?: Panels | null;
}

function chosen(v: unknown, what: string, below: number): ReadonlySet<number> | null {
  if (v === undefined || v === "all") return null;
  const list = Array.isArray(v) ? v : [v];
  for (const n of list) if (!Number.isInteger(n) || (n as number) < 0 || (n as number) >= below) throw new Error(`${what} is 0 to ${below - 1}, a list of them, or "all"`);
  return new Set(list as number[]);
}

function readPanels(v: unknown, what: string, kit: FormKit): Panels | null {
  if (v === null || v === false) return null;
  const a = object(v, what);
  const rows = count(a["rows"], `${what}: rows`), columns = count(a["columns"], `${what}: columns`);
  if (rows * columns > most.panels) throw new Error(`${what}: ${rows * columns} panels on one face: a few large ones tell it better`);
  const said = a["colour"] ?? "lm_glass";
  const paint = typeof said === "function"
    ? (row: number, column: number) => {
      const c = (said as (row: number, column: number) => unknown)(row, column);
      return c === null || c === undefined ? null : kit.colour(c, `${what}: colour`);
    }
    : (() => {
      const c = kit.colour(said, `${what}: colour`);
      return () => c;
    })();
  const margin = pair(a["margin"], `${what}: margin`, [1, 1]), gap = pair(a["gap"], `${what}: gap`, [0.8, 0.8]);
  if (Math.min(...margin) <= 0) throw new Error(`${what}: a margin is more than 0: the panels lie within their face`);
  if (Math.min(...gap) < 0) throw new Error(`${what}: a gap is 0 and more`);
  const bars = number(a["cross"], `${what}: cross`, 0);
  if (bars !== 0 && bars < 0.5) throw new Error(`${what}: cross is the bars' width, 0.5 m and more`);
  return { rows, columns, margin, gap, depth: number(a["depth"], `${what}: depth`, 0), cross: bars, plain: typeof said !== "function", paint };
}

/** A face of the skin: four corners, the lower two first, and what is between them. */
type Quad = readonly [V3, V3, V3, V3];
const within = ([a, b, c, d]: Quad, u: number, v: number): V3 => {
  const low = add(a, sub(b, a), u), high = add(d, sub(c, d), u);
  return add(low, sub(high, low), v);
};
/** Outward, its lower edge running counter-clockwise round the form. */
const normalOf = ([a, b, c, d]: Quad): V3 => unit(cross(sub(c, a), sub(d, b)));

/** A triangle of the skin, wound as given. One whose corners are on one line is kept: a leaning face that runs to a point has them, and without it the skin is open there. The union takes them away. */
function triangle(m: Model, a: V3, b: V3, c: V3, colour: string): void {
  if (Math.min(length(sub(a, b)), length(sub(b, c)), length(sub(c, a))) < 1e-4) return;
  const n = cross(sub(b, a), sub(c, a));
  if (length(n) > 1e-6) m.tri(a, b, c, n, colour);
  else m.faces.push({ a, b, c, colour, solid: m.solid, ...(m.smooth ? { smooth: true } : {}) });
}
function quad(m: Model, q: Quad, colour: string): void {
  triangle(m, q[0], q[1], q[2], colour);
  triangle(m, q[0], q[2], q[3], colour);
}

/** Whether a face is an upright rectangle, on which the map can draw windows. */
const upright = ([a, b, c, d]: Quad): boolean =>
  Math.hypot(a.x - d.x, a.y - d.y) < 0.03 && Math.hypot(b.x - c.x, b.y - c.y) < 0.03 && Math.abs(a.z - b.z) < 0.03 && Math.abs(c.z - d.z) < 0.03;

/** The panels of a face. From afar windows on an upright face are drawn by the map, every one in its place, so the
 * facade is the same at each zoom. Other panels have their rows and columns made fewer until each is wide enough. */
function drawPanels(kit: FormKit, q: Quad, p: Panels, wall: string): void {
  const { m, zoom } = kit;
  // Measured at the face's middle: a leaning face's panels narrow with it.
  const wide = length(sub(within(q, 1, 0.5), within(q, 0, 0.5))), high = length(sub(within(q, 0.5, 1), within(q, 0.5, 0)));
  const fewer = (n: number, size: number, margin: number) => {
    let k = n;
    while (k > 1 && (size - 2 * margin) / k < panelFrom[zoom]) k = Math.ceil(k / 2);
    return k;
  };
  // Flush glass with only narrow mullions is a curtain wall. Keep its rim, but
  // never put a second, coarser geometric grid over the one drawn by the map.
  const curtain = p.plain && !p.cross && p.depth === 0 && Math.max(...p.gap) <= 0.5 &&
    wide - 2 * p.margin[0] >= sheetFrom.wide && high - 2 * p.margin[1] >= sheetFrom.high && isWindow(p.paint(0, 0)!);
  const together = (gap: number) => curtain || (p.plain && !p.cross && gap < gapFrom[zoom]);
  const columns = together(p.gap[0]) ? 1 : fewer(p.columns, wide, p.margin[0]), rows = together(p.gap[1]) ? 1 : fewer(p.rows, high, p.margin[1]);
  /** Where the panels of an axis begin and end, as parts of the face. */
  const spans = (n: number, size: number, margin: number, gap: number, given: number): [number, number][] => {
    const free = size - 2 * margin, apart = gap === 0 ? 0 : Math.min((gap * given) / n, free / n / 2);
    const each = (free - apart * (n - 1)) / n;
    return Array.from({ length: n }, (_, k) => [(margin + k * (each + apart)) / size, (margin + k * (each + apart) + each) / size]);
  };
  // No room for even one: the plain wall.
  if (wide <= 2 * p.margin[0] + 0.3 || high <= 2 * p.margin[1] + 0.3) return quad(m, q, wall);
  const glass = p.plain ? p.paint(0, 0) : null;
  if (zoom < 16 && !curtain && !p.cross && Math.min(...p.gap) > 0 && glass !== null && isWindow(glass) && upright(q)) {
    const across = spans(p.columns, wide, p.margin[0], p.gap[0], p.columns), up = spans(p.rows, high, p.margin[1], p.gap[1], p.rows);
    const foot = q[0].z, out = normalOf(q), run = unit(sub(q[1], q[0]));
    const windows = up.flatMap(([v0, v1]) => across.map(([u0, u1]) => ({ t0: u0 * wide, t1: u1 * wide, z0: foot + v0 * high, z1: foot + v1 * high })));
    quad(m, q, wall);
    // The skin goes on after it: its next faces are of the same solid.
    const solid = m.solid;
    kit.sheet(q[0], run, out, { t0: windows[0]!.t0, t1: windows.at(-1)!.t1, z0: windows[0]!.z0, z1: windows.at(-1)!.z1 }, windows, wall, glass, Math.round(q[0].x + 3 * q[0].y));
    m.solid = solid;
    return;
  }
  const us = spans(columns, wide, p.margin[0], p.gap[0], p.columns), vs = spans(rows, high, p.margin[1], p.gap[1], p.rows);
  const painted = (row: number, column: number) => p.paint(Math.min(p.rows - 1, Math.floor(((row + 0.5) * p.rows) / rows)), Math.min(p.columns - 1, Math.floor(((column + 0.5) * p.columns) / columns)));
  // Panels with no gap between them are one patch in the wall, so the wall is cut round the patch alone.
  const patches = (spansOf: [number, number][], gap: number) => (gap === 0 && !p.cross ? [spansOf] : spansOf.map((s) => [s]));
  const out = normalOf(q), depth = zoom >= 15 ? p.depth : 0;
  const holes: P2[][] = [];
  patches(vs, p.gap[1]).forEach((patchRows, i) => patches(us, p.gap[0]).forEach((patchColumns, j) => {
    const u = [patchColumns[0]![0], ...patchColumns.map((s) => s[1])], v = [patchRows[0]![0], ...patchRows.map((s) => s[1])];
    const colours = patchRows.map((_, r) => patchColumns.map((_, c) => painted(i + r, j + c)));
    if (colours.every((row) => row.every((c) => c === null))) return;
    if (p.cross) {
      // Two bars over the panel leave four triangles of it to see: the pattern of a lattice, lying in the face.
      const [u0, u1, v0, v1] = [u[0]!, u[1]!, v[0]!, v[1]!], w = (u1 - u0) * wide, h = (v1 - v0) * high, half = (p.cross / 2) * Math.hypot(w, h);
      const [du, dv] = [half / h / wide, half / w / high], [um, vm] = [(u0 + u1) / 2, (v0 + v1) / 2];
      if (um - u0 > 1.3 * du && vm - v0 > 1.3 * dv) {
        for (const hole of [[[u0 + du, v0], [u1 - du, v0], [um, vm - dv]], [[u1, v0 + dv], [u1, v1 - dv], [um + du, vm]], [[u1 - du, v1], [u0 + du, v1], [um, vm + dv]], [[u0, v1 - dv], [u0, v0 + dv], [um - du, vm]]]) {
          holes.push(hole.map(([x, y]) => ({ x: x!, y: y! })));
          const [a, b, c] = hole.map(([x, y]) => within(q, x!, y!)) as [V3, V3, V3];
          triangle(m, a, b, c, colours[0]![0]!);
        }
        return;
      }
    }
    const rim: P2[] = [
      ...u.map((x) => ({ x, y: v[0]! })), ...v.slice(1).map((y) => ({ x: u.at(-1)!, y })),
      ...u.slice(0, -1).reverse().map((x) => ({ x, y: v.at(-1)! })), ...v.slice(1, -1).reverse().map((y) => ({ x: u[0]!, y })),
    ];
    holes.push(rim);
    const at = (x: number, y: number, back: number) => add(within(q, x, y), out, -back);
    if (depth > 0) {
      rim.forEach((a, k) => {
        const b = rim[(k + 1) % rim.length]!;
        quad(m, [at(a.x, a.y, 0), at(b.x, b.y, 0), at(b.x, b.y, depth), at(a.x, a.y, depth)], wall);
      });
    }
    patchRows.forEach((_, r) => patchColumns.forEach((_, c) => {
      const colour = colours[r]![c] ?? wall;
      const pane: Quad = [at(u[c]!, v[r]!, depth), at(u[c + 1]!, v[r]!, depth), at(u[c + 1]!, v[r + 1]!, depth), at(u[c]!, v[r + 1]!, depth)];
      quad(m, pane, colour);
      if (isWindow(colour) && (p.gap[0] > 0 || columns === 1) && (p.gap[1] > 0 || rows === 1)) kit.room(boxOf(pane, out));
    }));
  }));
  const metres = (a: P2) => ({ x: a.x * wide, y: a.y * high });
  const wallOf = constrainedDelaunay([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }].map(metres), holes.map((h) => h.map(metres)));
  if (wallOf.length === 0) throw new Error("form: the panels do not fit their face. Give fewer, or a larger margin");
  for (const t of wallOf) {
    const [a, b, c] = t.map((s) => within(q, s.x / wide, s.y / high)) as [V3, V3, V3];
    // The triangles come turned either way: a skin's face is wound by where it is drawn on it.
    const turn = (t[1].x - t[0].x) * (t[2].y - t[0].y) - (t[2].x - t[0].x) * (t[1].y - t[0].y);
    if (turn > 0) triangle(m, a, b, c, wall);
    else triangle(m, a, c, b, wall);
  }
}

/** The place a pane takes, the way `GlassRooms` keeps one. */
function boxOf(pane: Quad, out: V3): GlassBox {
  const turn = Math.atan2(out.x, -out.y), cos = Math.cos(turn), sin = Math.sin(turn);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of pane) {
    [p.x * cos + p.y * sin, p.y * cos - p.x * sin, p.z].forEach((w, k) => {
      lo[k] = Math.min(lo[k]!, w);
      hi[k] = Math.max(hi[k]!, w);
    });
  }
  const [u, v, z] = [0, 1, 2].map((k) => (lo[k]! + hi[k]!) / 2) as [number, number, number], half = (k: number) => (hi[k]! - lo[k]!) / 2 + 0.06;
  return [u * cos - v * sin, u * sin + v * cos, z, turn, half(0), half(1), half(2)];
}

/** A flat end of a form, the corners that fell together taken once. */
function end(m: Model, ring: readonly V3[], up: boolean, colour: string): void {
  const points = ring.filter((p, i) => length(sub(p, ring[(i + ring.length - 1) % ring.length]!)) > 1e-3);
  if (points.length >= 3) m.cap(points, ring[0]!.z, up, colour);
}

/** A glass curtain wall ends under an opaque roof. A low glass canopy keeps its glass. */
export function capColour(surface: string, height: number, framed = false): string {
  return isWindow(surface) && (framed || height >= sheetFrom.high) ? "lm_roof" : surface;
}

/** `b.form`: one skin through the sections, its faces treated as said. */
export function form(kit: FormKit, given: unknown): void {
  const { m, zoom } = kit;
  const a = object(given, "form");
  const rings = sectionRings(a, "form", kit.outline);
  const body = kit.colour(a["colour"], "form"), height = rings.at(-1)![0]!.z - rings[0]![0]!.z;
  const top = a["top_colour"] === undefined ? capColour(body, height) : kit.colour(a["top_colour"], "form: top_colour");
  if (a["shade"] !== undefined && a["shade"] !== "smooth" && a["shade"] !== "flat") throw new Error('form: shade is "smooth" or "flat"');
  const n = rings[0]!.length, faces = a["faces"] ?? [];
  if (!Array.isArray(faces)) throw new Error("form: faces is a list, [{side, level, colour, inset, push, panels}, ...]");
  const treatments = faces.map((v, i): Treatment => {
    const what = `form: faces[${i}]`, t = object(v, what);
    const inset = t["inset"] === undefined ? undefined : number(t["inset"], `${what}: inset`), push = t["push"] === undefined ? undefined : number(t["push"], `${what}: push`);
    if (inset !== undefined && inset <= 0) throw new Error(`${what}: inset is more than 0`);
    return {
      side: chosen(t["side"], `${what}: side`, n), level: chosen(t["level"], `${what}: level`, rings.length - 1),
      ...(t["colour"] === undefined ? {} : { colour: kit.colour(t["colour"], what) }), ...(inset === undefined ? {} : { inset }), ...(push === undefined ? {} : { push }),
      ...(t["panels"] === undefined ? {} : { panels: readPanels(t["panels"], `${what}: panels`, kit) }),
    };
  });
  const smooth = m.smooth;
  m.smooth = a["shade"] === "smooth";
  m.begin();
  try {
    end(m, rings[0]!, false, body);
    end(m, rings.at(-1)!, true, top);
    for (let level = 0; level + 1 < rings.length; level++) {
      for (let side = 0; side < n; side++) {
        const next = (side + 1) % n;
        const q: Quad = [rings[level]![side]!, rings[level]![next]!, rings[level + 1]![next]!, rings[level + 1]![side]!];
        const all: Treatment = Object.assign({}, ...treatments.filter((t) => (t.side?.has(side) ?? true) && (t.level?.has(level) ?? true)));
        const colour = all.colour ?? body;
        const wide = length(sub(within(q, 1, 0.5), within(q, 0, 0.5))), high = length(sub(within(q, 0.5, 1), within(q, 0.5, 0)));
        const inset = all.inset ?? (all.push ? 0.5 : 0);
        let inner = q;
        // The face drawn in from its edges, and moved out or in with walls of its own round it: not from afar.
        if (inset > 0 && zoom >= 15 && wide > 2 * inset + 0.3 && high > 2 * inset + 0.3) {
          const [u, v] = [inset / wide, inset / high], out = normalOf(q), push = all.push ?? 0;
          const flat = [[u, v], [1 - u, v], [1 - u, 1 - v], [u, 1 - v]].map(([x, y]) => within(q, x!, y!)) as unknown as Quad;
          inner = push ? flat.map((p) => add(p, out, push)) as unknown as Quad : flat;
          for (let k = 0; k < 4; k++) {
            const k1 = (k + 1) % 4;
            quad(m, [q[k]!, q[k1]!, flat[k1]!, flat[k]!], body);
            if (push) quad(m, [flat[k]!, flat[k1]!, inner[k1]!, inner[k]!], colour);
          }
        }
        if (all.panels) drawPanels(kit, inner, all.panels, colour);
        else quad(m, inner, colour);
      }
    }
  } finally {
    m.smooth = smooth;
  }
}

/** A square bar from one point to another, `wide` in the face it lies in and `deep` through it, run on a little at both ends into what it meets. */
function bar(m: Model, p: V3, q: V3, normal: V3, wide: number, deep: number, colour: string): void {
  const along = unit(sub(q, p)), across = unit(cross(normal, along)), out = cross(along, across);
  const corners = (o: V3) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => add(add(o, across, (i! * wide) / 2), out, (j! * deep) / 2));
  const a = corners(p), b = corners(q);
  m.begin();
  quad(m, [a[3]!, a[2]!, a[1]!, a[0]!], colour);
  quad(m, b as unknown as Quad, colour);
  for (let k = 0; k < 4; k++) quad(m, [a[k]!, a[(k + 1) % 4]!, b[(k + 1) % 4]!, b[k]!], colour);
}

/** `b.lattice`: a tower of bars, told by its legs, a ring at each section and a few large crosses between them. */
export function lattice(kit: FormKit, given: unknown): void {
  const { m, zoom } = kit;
  const a = object(given, "lattice");
  const rings = sectionRings(a, "lattice", kit.outline), colour = kit.colour(a["colour"], "lattice"), n = rings[0]!.length;
  const width = number(a["width"], "lattice: width");
  if (!(width >= 0.5)) throw new Error("lattice: width is the bars', 0.5 m and more: a few thick ones in place of hundreds");
  const leg = number(a["leg"], "lattice: leg", width * 1.6), crosses = a["crosses"] === undefined ? 1 : number(a["crosses"], "lattice: crosses");
  if (!Number.isInteger(crosses) || crosses < 0 || crosses > 4) throw new Error("lattice: crosses is 0 to 4 for each level between two sections");
  // From the farthest zoom bars this thin are a flicker: the body they stand in, solid.
  if (zoom === 13) return form(kit, { ...a, faces: [], top_colour: undefined });
  const centres = rings.map((r) => r.reduce((c, p) => add(c, p, 1 / r.length), { x: 0, y: 0, z: 0 }));
  for (let k = 0; k < n; k++) {
    // A leg is one bar bent from section to section, its section level, so that its lengths meet whole.
    m.begin();
    const sections = rings.map((r, i) => {
      const p = r[k]!, half = leg / 2, away = unit({ x: p.x - centres[i]!.x, y: p.y - centres[i]!.y, z: 0 }), side = { x: -away.y, y: away.x, z: 0 };
      return [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([x, y]) => add(add(p, away, x! * half * Math.SQRT2), side, y! * half * Math.SQRT2));
    });
    quad(m, [...sections[0]!].reverse() as unknown as Quad, colour);
    quad(m, sections.at(-1)! as unknown as Quad, colour);
    for (let i = 0; i + 1 < sections.length; i++) {
      for (let j = 0; j < 4; j++) quad(m, [sections[i]![j]!, sections[i]![(j + 1) % 4]!, sections[i + 1]![(j + 1) % 4]!, sections[i + 1]![j]!], colour);
    }
  }
  const up = zoom === 14 ? Math.min(1, crosses) : crosses;
  for (let i = 0; i < rings.length; i++) {
    for (let k = 0; k < n; k++) {
      const p = rings[i]![k]!, q = rings[i]![(k + 1) % n]!;
      const other = rings[i + 1] ?? rings[i - 1]!;
      const face: Quad = i + 1 < rings.length ? [p, q, other[(k + 1) % n]!, other[k]!] : [other[k]!, other[(k + 1) % n]!, q, p];
      const out = normalOf(face);
      if (i > 0 && a["rungs"] !== false && length(sub(q, p)) > leg) bar(m, p, q, out, width, width, colour);
      if (i + 1 >= rings.length) continue;
      for (let c = 0; c < up; c++) {
        const [low, high] = [c / up, (c + 1) / up];
        // The two of a cross are not of one thickness: faces in one plane would leave slivers where they meet.
        bar(m, within(face, 0, low), within(face, 1, high), out, width, width * 0.8, colour);
        bar(m, within(face, 1, low), within(face, 0, high), out, width, width * 0.7, colour);
      }
    }
  }
}
