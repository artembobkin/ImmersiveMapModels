// Independent, CPU-side proof of the paint in decoded road tiles. A mark
// is a collection of convex polygons in UV. Clip each to the actual deck
// triangles, then map back to metres. None of these faces go into IMRD.
import earcut from "earcut";
import { type SurfaceObject, type Tile, offsetAt } from "./Build.ts";
import type { XY } from "./Curves.ts";
import type { HatchStyle, LineStyle, Mark, MarkKind } from "./Description.ts";
import { crosswalkStep } from "./Pack.ts";

type Colour = LineStyle["colour"];
type Kind = "solid" | "dash" | "hatch" | MarkKind;
type Ring = XY[];
type Styles = { styles: Record<string, LineStyle>; hatchStyles: Record<string, HatchStyle> };
interface Patch {
  kind: Kind;
  colour: Colour;
  ring: Ring;
}
export interface PaintFace {
  kind: Kind;
  colour: Colour;
  /** Packed xyz triples, metres. */ points: number[];
}
export interface PaintDeck {
  road: string;
  fragment: number;
  level: number;
  material: SurfaceObject["material"];
  positions: number[];
  triangles: number[];
  faces: PaintFace[];
}

const rad = Math.PI / 180;
const turn = (a: XY, b: XY, c: XY) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const rectangle = (u: number, v: number, x: number, y: number): Ring => [
  [u, v],
  [x, v],
  [x, y],
  [u, y],
];

function clip(ring: Ring, distance: (p: XY) => number): Ring {
  if (ring.length < 3) return [];
  const out: Ring = [];
  let a = ring.at(-1)!,
    d = distance(a);
  for (const b of ring) {
    const e = distance(b);
    if (d < 0 !== e < 0) {
      const t = d / (d - e);
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
    }
    if (e >= 0) out.push(b);
    a = b;
    d = e;
  }
  return out;
}

// Remove coincident and collinear vertices at exact cuts. Always return
// the same winding so a single nonzero fill can draw adjacent faces.
function clean(ring: Ring): Ring {
  const points = ring.filter(([x, y], i) => {
    const last = ring[(i + ring.length - 1) % ring.length]!;
    return Math.abs(last[0] - x) + Math.abs(last[1] - y) > 1e-8;
  });
  const n = points.length;
  const p = points.filter((b, i) => Math.abs(turn(points[(i + n - 1) % n]!, b, points[(i + 1) % n]!)) > 1e-10);
  if (p.length < 3) return [];
  return turn(p[0]!, p[1]!, p[2]!) < 0 ? p.reverse() : p;
}

function convexParts(ring: Ring): Ring[] {
  const n = ring.length;
  const bends = ring.map((a, i) => turn(a, ring[(i + 1) % n]!, ring[(i + 2) % n]!));
  if (bends.every((x) => x >= 0) || bends.every((x) => x <= 0)) return [ring];
  // A stripe can enter a concave hatch more than once.
  const indices = earcut(ring.flat()),
    parts: Ring[] = [];
  for (let i = 0; i < indices.length; i += 3) parts.push(indices.slice(i, i + 3).map((k) => ring[k]!));
  return parts;
}

function intervals(lo: number, hi: number, on: number, period: number, phase: number, emit: (a: number, b: number) => void) {
  if (lo >= hi) return;
  if (period === 0 && on === 0) {
    emit(lo, hi);
    return;
  }
  if (!(on > 0 && on <= period) || !Number.isFinite(period) || !Number.isFinite(phase) || (hi - lo) / period > 1e6)
    throw new Error("Invalid road paint pattern");
  const start = Math.floor((lo + phase) / period),
    last = Math.floor((hi + phase) / period);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(last)) throw new Error("Invalid road paint phase");
  for (let i = start; i <= last; i++) {
    const v = i * period - phase,
      a = Math.max(v, lo),
      b = Math.min(v + on, hi);
    if (b - a > 1e-7) emit(a, b);
  }
}

/** IMRD text 0 is BUS ONLY, one word after the other along the road. The
 * pictures of `Preview.ts` are painted by the same numbers. */
export const busOnly = {
  /** The letters' seven rows, the top one first. Each number encodes a row of five, leftmost bit first. */
  rows: [
    [30, 17, 17, 30, 17, 17, 30],
    [17, 17, 17, 17, 17, 17, 14],
    [15, 16, 16, 14, 1, 1, 30],
    [14, 17, 17, 17, 17, 17, 14],
    [17, 25, 25, 21, 19, 19, 17],
    [16, 16, 16, 16, 16, 16, 31],
    [17, 17, 10, 4, 4, 4, 4],
  ],
  /** The letters of each word. A letter takes six columns, the last of them clear. */
  words: [3, 4],
  /** The columns across the whole mark: those of the longer word. */
  columns: 23,
  /** The share of the mark's length a word takes, and the clear share from the mark's middle to the second word. */
  height: 0.45,
  clear: 0.05,
} as const;
/** The columns a word of so many letters takes: nothing is clear after its last one. */
export const wordColumns = (letters: number) => letters * 6 - 1;

function figure(m: Mark, emit: (p: Ring) => void) {
  const [w, h] = m.size,
    a = w / 2,
    b = h / 2;
  if (m.kind === "crosswalk") {
    const step = m.step ?? crosswalkStep;
    intervals(0, w, step / 2, step, 0, (l, r) => emit(rectangle(l - a, -b, r - a, b)));
  } else if (m.kind === "stop-line") emit(rectangle(-a, -b, a, b));
  else if (m.kind === "text") {
    const dx = w / busOnly.columns,
      dy = (h * busOnly.height) / 7,
      [first, second] = busOnly.words;
    busOnly.rows.forEach((rows, i) =>
      rows.forEach((bits, j) => {
        const x0 = (i < first ? i * 6 - wordColumns(first) / 2 : (i - first) * 6 - wordColumns(second) / 2) * dx,
          y = (i < first ? -b : busOnly.clear * h) + (6 - j) * dy;
        for (let col = 0; col < 5; col++) if (bits & (16 >> col)) emit(rectangle(x0 + col * dx, y, x0 + (col + 1) * dx, y + dy));
      }),
    );
  } else {
    const forward = m.kind.includes("through"),
      half = Math.min(a, 0.08);
    emit(rectangle(-half, -b, half, forward ? b : Math.min(0.08, b)));
    if (forward)
      emit(
        clip(
          clip(
            [
              [-0.25, b / 2],
              [0.25, b / 2],
              [0, b],
            ],
            (p) => p[0] + a,
          ),
          (p) => a - p[0],
        ),
      );
    const side = m.kind.includes("left") ? -1 : m.kind.includes("right") ? 1 : 0;
    if (side) {
      const l = Math.min(b, 0.08);
      emit(rectangle(0, -l, (side * a) / 2, l));
      emit(
        clip(
          clip(
            [
              [(side * a) / 2, -0.25],
              [(side * a) / 2, 0.25],
              [side * a, 0],
            ],
            (p) => p[1] + b,
          ),
          (p) => b - p[1],
        ),
      );
    }
  }
}

/** Shape of each paint record before clipping to the surface. Coordinates
 * are (u,v), whereas a hatch in the editable description is listed (v,u). */
export function outlines(
  o: Pick<SurfaceObject, "lines" | "marks" | "hatches">,
  { styles, hatchStyles }: Styles,
  lo = -Infinity,
  hi = Infinity,
): Patch[] {
  const out: Patch[] = [];
  const add = (kind: Kind, colour: Colour, ring: Ring) => {
    const p = clean(ring);
    if (p.length) out.push({ kind, colour, ring: p });
  };
  for (const l of o.lines) {
    const s = styles[l.style]!,
      w = s.width,
      gap = s.pair ?? 0;
    const offsets = gap ? [-gap / 2 - w, gap / 2] : [-w / 2];
    const u = (v: number) => offsetAt(l, v);
    intervals(Math.max(lo, l.v0), Math.min(hi, l.v1), s.dash ?? 0, (s.dash ?? 0) + (s.gap ?? 0), l.phase, (a, b) => {
      for (const x of offsets)
        add(s.dash ? "dash" : "solid", s.colour, [
          [u(a) + x, a],
          [u(a) + x + w, a],
          [u(b) + x + w, b],
          [u(b) + x, b],
        ]);
    });
  }
  for (const h of o.hatches) {
    const s = hatchStyles[h.style]!,
      t = s.turn * rad,
      x = -Math.cos(t),
      y = Math.sin(t);
    const along = ([u, v]: XY) => u * x + v * y;
    for (const part of convexParts(h.ring.map(([v, u]) => [u, v]))) {
      const d = part.map(along);
      intervals(Math.min(...d), Math.max(...d), s.stripe, s.stripe + s.gap, 0, (a, b) => {
        add(
          "hatch",
          s.colour,
          clip(
            clip(part, (p) => along(p) - a),
            (p) => b - along(p),
          ),
        );
      });
    }
  }
  for (const m of o.marks) {
    const t = (m.turn ?? 0) * rad,
      c = Math.cos(t),
      s = Math.sin(t);
    figure(m, (ring) =>
      add(
        m.kind,
        "white",
        ring.map(([x, y]) => [m.u + c * x + s * y, m.v - s * x + c * y]),
      ),
    );
  }
  return out;
}

function bounds(ring: Ring) {
  let x = Infinity,
    y = Infinity,
    r = -Infinity,
    t = -Infinity;
  for (const [u, v] of ring) {
    x = Math.min(x, u);
    y = Math.min(y, v);
    r = Math.max(r, u);
    t = Math.max(t, v);
  }
  return { x, y, r, t };
}

/** A reference decal mesh, without a height bias or antialiasing. No
 * assumption of an affine mapping across road sections or tile cuts. */
export function paintFaces(o: SurfaceObject, styles: Styles): PaintFace[] {
  if (!(o.lines.length || o.marks.length || o.hatches.length)) return [];
  const uv: XY[] = Array.from({ length: o.uv.length / 2 }, (_, i) => [o.uv[2 * i]!, o.uv[2 * i + 1]!]);
  const { y, t } = bounds(uv);
  const patches = outlines(o, styles, y, t).map((p) => ({ ...p, ...bounds(p.ring) }));
  const faces: PaintFace[] = [];
  for (let j = 0; j < o.triangles.length; j += 3) {
    const i = o.triangles[j]!,
      k = o.triangles[j + 1]!,
      l = o.triangles[j + 2]!;
    const a = uv[i]!,
      b = uv[k]!,
      c = uv[l]!,
      det = turn(a, b, c);
    if (Math.abs(det) < 1e-12) continue;
    const sign = Math.sign(det),
      box = bounds([a, b, c]);
    for (const p of patches) {
      if (p.x >= box.r || p.y >= box.t || p.r <= box.x || p.t <= box.y) continue;
      const ring = clean(
        clip(
          clip(
            clip(p.ring, (q) => sign * turn(a, b, q)),
            (q) => sign * turn(b, c, q),
          ),
          (q) => sign * turn(c, a, q),
        ),
      );
      if (!ring.length) continue;
      const points: number[] = [];
      for (const q of ring) {
        const wa = turn(b, c, q) / det,
          wb = turn(c, a, q) / det,
          wc = 1 - wa - wb;
        for (let d = 0; d < 3; d++) points.push(wa * o.positions[3 * i + d]! + wb * o.positions[3 * k + d]! + wc * o.positions[3 * l + d]!);
      }
      faces.push({ kind: p.kind, colour: p.colour, points });
    }
  }
  return faces;
}

export function paintTile(data: Styles & { tile: Tile }) {
  const { zoom, x, y, objects } = data.tile,
    decks: PaintDeck[] = [];
  let triangles = 0,
    paintTriangles = 0;
  const byKind: Partial<Record<Kind, number>> = {};
  for (const o of objects) {
    triangles += o.triangles.length / 3;
    if (o.kind !== "deck") continue;
    const { road, fragment, material, level, positions, triangles: indices } = o;
    const faces = paintFaces(o, data);
    for (const f of faces) {
      const n = f.points.length / 3 - 2;
      byKind[f.kind] = (byKind[f.kind] ?? 0) + n;
      paintTriangles += n;
    }
    decks.push({ road, fragment, material, level, positions, triangles: indices, faces });
  }
  return { zoom, x, y, decks, triangles, paintTriangles, byKind };
}
