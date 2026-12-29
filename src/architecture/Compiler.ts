import { modelZooms } from "../archive/ModelZooms.ts";
import { budget } from "../modelling/Budget.ts";
import type { V3 } from "../render/Camera.ts";
import { facade, type Detail } from "./Facade.ts";
import { escape, roof, tankZ } from "./Fixtures.ts";
import { floorBase, type House } from "./Layout.ts";
import { felt, palette, tint, type Paint } from "./Materials.ts";
import { Forms, Frame, Geometry } from "./Mesh.ts";
import { paintedHouse } from "./Painted.ts";

// The procedural layer has its own overview below the landmark archive.
export const nycZooms = [12, ...modelZooms] as const;
export type NycZoom = (typeof nycZooms)[number];

interface Quality { street: Detail; secondary: Detail; fixtures: Detail; arc: number }
interface Corner { x: number; z: number; nx: number; nz: number }

/** A tangent quarter circle at each free end. Party walls meet exactly. */
function perimeter(h: House, front: number, radius: number, arc: number, over = 0): Corner[] {
  const points: Corner[] = [];
  for (let i = 0; i < 4; i++) {
    const right = i < 2, shared = right ? h.right : h.left, sign = right ? 1 : -1;
    const x = sign * (h.width / 2 + (shared ? Math.min(0, over) : over)), z = i === 0 || i === 3 ? front + over : -h.depth - over;
    if (!arc || shared) {
      points.push({ x, z, nx: 0, nz: 0 });
      continue;
    }
    const r = radius + over;
    for (let k = 0; k <= arc; k++) {
      const t = (i + k / arc) * (Math.PI / 2), nx = Math.sin(t), nz = Math.cos(t);
      points.push({ x: x + r * (nx - sign), z: z + r * (nz - (i === 0 || i === 3 ? 1 : -1)), nx, nz });
    }
  }
  return points;
}
const at = (p: Corner, y: number): V3 => [p.x, y, p.z];
const normal = (p: Corner): V3 => [p.nx, 0, p.nz];
function band(f: Frame, ring: Corner[], base: number, top: number, p: Paint) {
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const smooth = a.nx * b.nx + a.nz * b.nz > 0.01;
    f.face(p, [at(a, base), at(b, base), at(b, top), at(a, top)], smooth ? [normal(a), normal(b), normal(b), normal(a)] : undefined);
  });
}

function shell(f: Frame, h: House, first: number, last: number, front: number, q: Quality, compact: boolean, eaves: number) {
  const { width, depth, left, right, style, seed } = h;
  const { wall } = palette(h), r = q.arc ? 0.32 : 0;
  const base = floorBase(h, first), top = floorBase(h, last), half = width / 2, side = depth + front;
  const a = -half + (left ? 0 : r), b = half - (right ? 0 : r);
  facade(f.wall(0, front), h, width, a, b, first, last, "street", q.street, seed, compact);
  facade(f.wall(0, -depth, 2), h, width, -b, -a, first, last, "rear", q.secondary, seed + 1);
  for (const sign of [-1, 1]) {
    const shared = sign === -1 ? left : right;
    const frame = f.wall(half * sign, front - side / 2, sign === 1 ? 1 : 3);
    if (style.sides === "windows" && !shared) {
      facade(frame, h, side, -side / 2 + r, side / 2 - r, first, last, "side", q.secondary, seed + sign * 2);
    } else {
      const end = side / 2 - (shared ? 0 : r);
      // At a party line the cornice has no lateral overhang. Its end
      // replaces the top strip of masonry, even above a shorter neighbour.
      frame.panel(wall, -end, end, base, shared ? Math.min(top, eaves) : top);
    }
  }
  const ring = perimeter(h, front, r, q.arc);
  // The four straight sides have openings. Only fill the intervening arcs.
  let u = b;
  for (let i = 0; i < ring.length - 1; i++) {
    const p = ring[i]!, n = ring[i + 1]!;
    const length = Math.hypot(n.x - p.x, n.z - p.z);
    if (length < 1) {
      f.face(wall, [at(p, base), at(n, base), at(n, top), at(p, top)], [normal(p), normal(n), normal(n), normal(p)], u);
    }
    u += length;
  }
  // Only the setback has a deck here. The top cornice carries the roof.
  if (last < h.floors) f.face(felt, ring.map((p) => at(p, top)));
  if (!first) f.face(felt, ring.map((p) => at(p, 0)).reverse());
}

const setback = 1.8;

/** One to three instances of the same closed block for a coarse shadow.
 * A stepped house keeps its silhouette. Its railings never enter this pass. */
export function shadowOf(h: House, zoom: NycZoom, forms: Forms): Geometry {
  const geometry = new Geometry(forms), f = new Frame(geometry);
  const shoulder = h.height - h.step * h.storey;
  f.block(felt, 0, shoulder / 2, -h.depth / 2, h.width, shoulder, h.depth);
  if (h.step) f.block(felt, 0, (shoulder + h.height) / 2, -(h.depth + setback) / 2, h.width, h.height - shoulder, h.depth - setback);
  if (zoom > 12 && h.style.roof.includes("tank"))
    f.block(felt, -h.width / 2 + 2.04, h.height + 2.62, tankZ(h), 2.86, 5.24, 2.86);
  return geometry;
}
function draw(h: House, q: Quality, forms: Forms, compact = false): Geometry {
  const g = new Geometry(forms), f = new Frame(g);
  const { height, width, step, floors, groundHeight, style } = h;
  const { trim, crown } = palette(h);
  const front = step ? -setback : 0;
  const detailed = q.street >= 2, plain = style.cornice === "plain";
  const joint = height - 0.14;
  const eaves = compact ? height : !detailed ? height - 0.205 : plain ? joint : joint - 0.14;
  shell(f, h, 0, floors - step, 0, q, compact, eaves);
  if (step) {
    shell(f, h, floors - step, floors, front, q, compact, eaves);
    const shoulder = floorBase(h, floors - step);
    f.block(crown, 0, shoulder + 0.16, 0, width, 0.32, 0.25);
  }
  if (compact) {
    const d = h.depth + front;
    f.block(crown, 0, height + 0.15, front - d / 2, width, 0.3, d);
    if (style.roof.includes("tank")) f.block(felt, -width / 2 + 2.04, height + 2.76, tankZ(h), 2.9, 5, 2.9);
    return g;
  }
  // Abutting courses share an elevation and a single horizontal face.
  const course = (p: Paint, base: number, top: number, over: number, deck?: Paint) => {
    const ring = perimeter(h, front, 0.32, q.arc, over);
    band(f, ring, base, top, p);
    f.face(p, ring.map((c) => at(c, base)).reverse());
    if (deck) f.face(deck, ring.map((c) => at(c, top)));
  };
  const cap = plain ? 0.15 : 0.33;
  if (detailed) {
    const outer = perimeter(h, front, 0.32, q.arc, 0.06), inner = perimeter(h, front, 0.32, q.arc, -0.19);
    band(f, outer, height, height + 0.38, crown);
    band(f, [...inner].reverse().map((p) => ({ ...p, nx: -p.nx, nz: -p.nz })), height, height + 0.38, crown);
    outer.forEach((p, i) => {
      const j = (i + 1) % outer.length;
      f.face(tint(crown, 1.24), [p, outer[j]!, inner[j]!, inner[i]!].map((c) => at(c, height + 0.38)));
    });
    course(crown, joint, height, cap, felt);
    if (!plain) {
      course(tint(crown, 1.32), eaves, joint, cap * 0.61);
      f.block(trim, 0, height - 0.39, front + 0.045, width - 0.54, 0.12, 0.09, true);
    }
    if (style.cornice === "brackets") {
      const n = h.bays * 2;
      for (let i = 0; i <= n; i++) {
        f.block(crown, (width - 0.88) * (i / n - 0.5), height - 0.37, front + 0.14, 0.21, 0.29, 0.28, true);
      }
    }
  } else {
    course(crown, eaves, height + 0.255, cap, crown);
    f.block(felt, 0, height + 0.26, (front - h.depth) / 2, width - 0.46, 0.028, front + h.depth - 0.46);
  }
  if (q.street === 3) f.moulding(trim, 0, groundHeight - 0.05, 0, width - 0.35, 0.22, 0.26);
  else f.block(trim, 0, groundHeight - 0.05, 0.1, width - 0.35, 0.22, 0.2, true);
  escape(f, h, q.fixtures);
  roof(f, h, q.fixtures, detailed);
  return g;
}

// Lose secondary trim first. Never change a storey, bay, footprint or use an
// exception to the ordinary-building budget to get an ornate facade through.
const grades: Quality[] = [
  { street: 3, secondary: 2, fixtures: 3, arc: 5 },
  { street: 3, secondary: 1, fixtures: 2, arc: 4 },
  { street: 3, secondary: 0, fixtures: 2, arc: 4 },
  { street: 2, secondary: 1, fixtures: 1, arc: 2 },
  { street: 1, secondary: 1, fixtures: 1, arc: 2 },
  { street: 1, secondary: 0, fixtures: 1, arc: 1 },
  { street: 0, secondary: 0, fixtures: 0, arc: 0 },
];
export function compile(h: House, zoom: NycZoom, forms = new Forms()): Geometry {
  if (zoom === 12 || zoom === 13) return paintedHouse(h, zoom, setback, forms);
  for (let i = zoom === 16 ? 0 : zoom === 15 ? 3 : 6; i < grades.length; i++) {
    const geo = draw(h, grades[i]!, forms);
    if (geo.count <= budget[zoom]) return geo;
  }
  const light = draw(h, grades.at(-1)!, forms, true);
  if (light.count > budget[zoom]) throw new Error(`${h.id}: facade exceeds ${budget[zoom]} triangles at zoom ${zoom}.`);
  return light;
}
