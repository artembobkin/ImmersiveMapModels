// The sculptures, TileKit's `Model+Sculptures`: what a statue is built of
// (a figure, a horse, a quadriga, a rider, an obelisk, a cross, a crescent,
// a flame, a star) from round solids, so each reads as what it is from
// across the square.

import { type P2, type V3, add2, add3, mul2, mul3, sub2, sub3 } from "../Vec.ts";
import { ccw } from "../Plan.ts";
import type { Model } from "./Model.ts";
import { prism } from "./Walls.ts";
import { loft } from "./Roofs.ts";
import { ball, box, ring, sweep, torus, tube } from "./Round.ts";

const v3 = (p: P2, z: number): V3 => ({ x: p.x, y: p.y, z });

/** A sculpture of a shape, `h` tall, facing `u`, standing at `c` on `z`. */
export function sculpture(m: Model, shape: string, c: P2, u: P2, v: P2, z: number, h: number, w: number, colour: string): void {
  switch (shape) {
    case "horse":
      horse(m, c, u, v, z, h, colour);
      break;
    case "quadriga": {
      const hh = h * 0.72;
      const step = Math.max(w, hh * 1.4) / 4;
      for (let k = 0; k < 4; k++) horse(m, add2(add2(c, mul2(u, h * 0.25)), mul2(v, (k - 1.5) * step)), u, v, z, hh, colour, k % 2 === 0 ? 1 : -1);
      chariot(m, sub2(c, mul2(u, h * 0.7)), u, v, z, h * 0.6, colour);
      figure(m, sub2(c, mul2(u, h * 0.74)), u, v, z + h * 0.06 + h * 0.6 * 0.12, h * 0.6, colour);
      break;
    }
    case "equestrian": {
      const hh = h * 0.72;
      const fh = h * 0.45;
      horse(m, c, u, v, z, hh, colour, 1);
      figure(m, add2(c, mul2(u, hh * 0.05)), u, v, z + hh * 0.72 - fh * 0.5, fh, colour, true);
      break;
    }
    case "obelisk": {
      const a = mul2(u, w / 2);
      const b = mul2(v, w / 2);
      loft(m, ccw([sub2(sub2(c, a), b), sub2(add2(c, a), b), add2(add2(c, a), b), add2(sub2(c, a), b)]), c, z, [[1, 0], [0.62, h * 0.86], [0, h]], colour);
      break;
    }
    case "cross": {
      // A post and a bar, their ends flared, and the ball at its foot.
      const t = Math.max(0.08, h * 0.08);
      const bar = z + h * 0.68;
      box(m, c, u, v, t, t, z, z + h, colour);
      box(m, c, u, v, t, h * 0.6, bar, bar + t, colour);
      box(m, c, u, v, t * 1.8, t * 1.8, z + h - t * 1.5, z + h, colour);
      for (const side of [-1, 1]) box(m, add2(c, mul2(v, side * (h * 0.3 - t * 0.75))), u, v, t * 1.8, t * 1.5, bar - t * 0.4, bar + t * 1.4, colour);
      ball(m, { x: c.x, y: c.y, z: z + t * 1.2 }, t * 1.4, colour);
      break;
    }
    case "crescent": {
      // A crescent with a star in it, open at the top, on a pole from its foot.
      const big = h / 2;
      const thick = Math.max(0.06, big * 0.22);
      const post = Math.max(0.06, h * 0.04);
      const zc = z + h * 0.15 + big;
      const centre: V3 = { x: c.x, y: c.y, z: zc };
      const U: V3 = { x: u.x, y: u.y, z: 0 };
      const V: V3 = { x: v.x, y: v.y, z: 0 };
      const W: V3 = { x: 0, y: 0, z: 1 };
      tube(m, { x: c.x, y: c.y, z }, { x: c.x, y: c.y, z: zc - big * 0.5 }, post, post, colour, 8);
      const n = 20;
      const from = (50.0 * Math.PI) / 180;
      const to = (310.0 * Math.PI) / 180;
      const rings: V3[][] = [];
      for (let k = 0; k <= n; k++) {
        const s = k / n;
        const phi = from + (to - from) * s;
        const radial = add3(mul3(V, Math.sin(phi)), mul3(W, Math.cos(phi)));
        const r = Math.max(0.02, thick * Math.sin(Math.PI * s));
        rings.push(ring(add3(centre, mul3(radial, big)), U, radial, r, r, 8));
      }
      sweep(m, rings, colour);
      star(m, c, u, v, zc, big * 0.42, colour);
      break;
    }
    case "flame": {
      // A gilded flame: a teardrop lofted from a round foot to a point.
      const r = Math.min(w, h * 0.6) / 2;
      const foot: P2[] = [];
      for (let k = 0; k < 12; k++) {
        const t = (2 * Math.PI * k) / 12;
        foot.push(add2(c, { x: r * Math.cos(t), y: r * Math.sin(t) }));
      }
      loft(m, foot, c, z, [[0.55, 0], [1, h * 0.3], [0.72, h * 0.62], [0.3, h * 0.85], [0, h]], colour);
      break;
    }
    case "star": {
      // On a pole from its foot to its middle: a star is mounted, never hanging.
      const t = Math.max(0.06, h * 0.04);
      tube(m, { x: c.x, y: c.y, z }, { x: c.x, y: c.y, z: z + h / 2 }, t, t, colour, 8);
      star(m, c, u, v, z + h / 2, h / 2, colour);
      break;
    }
    default:
      figure(m, c, u, v, z, h, colour);
  }
}

/** A standing person `h` tall facing `u`: legs, hips, a torso widening to
 * the shoulders, arms (one raised forward), a neck and a head. Riding, the
 * legs hang down the sides of the mount. */
export function figure(m: Model, c: P2, u: P2, v: P2, z: number, h: number, colour: string, riding = false): void {
  const U: V3 = { x: u.x, y: u.y, z: 0 };
  const V: V3 = { x: v.x, y: v.y, z: 0 };
  const W: V3 = { x: 0, y: 0, z: 1 };
  const p = (a: number, b: number, d: number): V3 => add3(add3(add3(v3(c, z), mul3(U, a * h)), mul3(V, b * h)), mul3(W, d * h));
  for (const side of [-1, 1]) {
    if (riding) {
      tube(m, p(0, side * 0.08, 0.5), p(0.1, side * 0.2, 0.3), h * 0.065, h * 0.045, colour);
      ball(m, p(0.1, side * 0.2, 0.3), h * 0.05, colour);
      tube(m, p(0.1, side * 0.2, 0.3), p(0.02, side * 0.22, 0.05), h * 0.045, h * 0.035, colour);
    } else {
      tube(m, p(0, side * 0.07, 0.5), p(0.02, side * 0.08, 0.05), h * 0.07, h * 0.045, colour);
      tube(m, p(-0.03, side * 0.08, 0.03), p(0.12, side * 0.08, 0.03), h * 0.035, h * 0.03, colour);
    }
  }
  ball(m, p(0, 0, 0.5), h * 0.1, colour);
  sweep(m, [ring(p(0, 0, 0.48), V, U, h * 0.12, h * 0.09, 10), ring(p(0, 0, 0.66), V, U, h * 0.15, h * 0.1, 10),
    ring(p(0, 0, 0.8), V, U, h * 0.17, h * 0.1, 10)], colour);
  for (const side of [-1, 1]) ball(m, p(0, side * 0.17, 0.78), h * 0.06, colour);
  // The right arm raised forward (the reins), the left down and out.
  tube(m, p(0, -0.17, 0.78), p(0.22, -0.2, 0.88), h * 0.05, h * 0.04, colour);
  ball(m, p(0.22, -0.2, 0.88), h * 0.045, colour);
  tube(m, p(0, 0.17, 0.78), p(0.05, 0.25, 0.5), h * 0.05, h * 0.04, colour);
  ball(m, p(0.05, 0.25, 0.5), h * 0.045, colour);
  tube(m, p(0, 0, 0.8), p(0, 0, 0.89), h * 0.05, h * 0.045, colour);
  ball(m, p(0, 0, 0.92), h * 0.08, colour);
}

/** A horse `h` tall to the top of its head, facing `u`: a barrel body, an
 * arched neck, the head with its ears, four jointed legs (`raised`: the left
 * or right foreleg lifted, 1 or -1, 0 standing) and a tail. */
export function horse(m: Model, c: P2, u: P2, v: P2, z: number, h: number, colour: string, raised = 0): void {
  const U: V3 = { x: u.x, y: u.y, z: 0 };
  const V: V3 = { x: v.x, y: v.y, z: 0 };
  const W: V3 = { x: 0, y: 0, z: 1 };
  const p = (a: number, b: number, d: number): V3 => add3(add3(add3(v3(c, z), mul3(U, a * h)), mul3(V, b * h)), mul3(W, d * h));
  // The body: sections from the chest to the rump.
  const sections = [[0.5, 0.63, 0.06, 0.07], [0.4, 0.62, 0.14, 0.17], [0.1, 0.6, 0.15, 0.19],
    [-0.2, 0.6, 0.15, 0.19], [-0.42, 0.63, 0.12, 0.16], [-0.5, 0.66, 0.05, 0.06]] as const;
  sweep(m, sections.map((s) => ring(p(s[0], 0, s[1]), V, W, s[2] * h, s[3] * h, 12)), colour);
  // The neck, arched up and forward, and the head.
  sweep(m, [ring(p(0.3, 0, 0.68), V, U, h * 0.1, h * 0.12, 10), ring(p(0.45, 0, 0.83), V, U, h * 0.085, h * 0.11, 10),
    ring(p(0.58, 0, 0.93), V, U, h * 0.07, h * 0.08, 10)], colour);
  ball(m, p(0.58, 0, 0.93), h * 0.075, colour);
  tube(m, p(0.58, 0, 0.93), p(0.8, 0, 0.8), h * 0.07, h * 0.045, colour);
  for (const side of [-1, 1]) tube(m, p(0.55, side * 0.035, 0.96), p(0.56, side * 0.05, 1.03), h * 0.022, 0, colour, 6);
  // The legs: shoulder or hip, a jointed upper and lower leg, a hoof.
  for (const [a, front] of [[0.33, true], [-0.3, false]] as const) {
    for (const side of [-1, 1]) {
      const b = side * 0.09;
      const lift = front && side === raised;
      const knee = lift ? p(a + 0.12, b, 0.36) : p(a, b, 0.28);
      const hoof = lift ? p(a + 0.04, b, 0.2) : p(a + (front ? 0.02 : -0.02), b, 0.02);
      tube(m, p(a, b, 0.52), knee, h * 0.06, h * 0.042, colour);
      ball(m, knee, h * 0.045, colour);
      tube(m, knee, hoof, h * 0.04, h * 0.035, colour);
      tube(m, add3(hoof, mul3(W, h * 0.02)), sub3(hoof, mul3(W, h * 0.02)), h * 0.045, h * 0.045, colour, 8);
    }
  }
  // The tail.
  tube(m, p(-0.5, 0, 0.66), p(-0.64, 0, 0.3), h * 0.05, h * 0.02, colour, 8);
}

/** A chariot `h` tall at its rim, facing `u`: a floor, a curved front, an axle and two spoked wheels. */
export function chariot(m: Model, c: P2, u: P2, v: P2, z: number, h: number, colour: string): void {
  const U: V3 = { x: u.x, y: u.y, z: 0 };
  const W: V3 = { x: 0, y: 0, z: 1 };
  const V: V3 = { x: v.x, y: v.y, z: 0 };
  const p = (a: number, b: number, d: number): V3 => add3(add3(add3(v3(c, z), mul3(U, a * h)), mul3(V, b * h)), mul3(W, d * h));
  box(m, c, u, v, h * 0.9, h * 0.9, z + h * 0.12, z + h * 0.2, colour);
  // The front: an arc of a ring in plan, a wall from the floor to the rim.
  const r = h * 0.45;
  const t = h * 0.08;
  const n = 12;
  const outer: P2[] = [];
  const inner: P2[] = [];
  for (let k = 0; k <= n; k++) {
    const a = -1.9 + (3.8 * k) / n;
    outer.push(add2(add2(c, mul2(u, r * Math.cos(a))), mul2(v, r * Math.sin(a))));
    inner.push(add2(add2(c, mul2(u, (r - t) * Math.cos(a))), mul2(v, (r - t) * Math.sin(a))));
  }
  prism(m, ccw([...outer, ...inner.reverse()]), z + h * 0.12, z + h, colour);
  // The axle and the wheels.
  tube(m, p(-0.15, -0.62, 0.4), p(-0.15, 0.62, 0.4), h * 0.04, h * 0.04, colour, 8);
  for (const side of [-1, 1]) {
    const hub = p(-0.15, side * 0.58, 0.4);
    torus(m, hub, U, W, h * 0.4, h * 0.04, colour);
    ball(m, hub, h * 0.07, colour);
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      tube(m, hub, add3(hub, mul3(add3(mul3(U, Math.cos(a)), mul3(W, Math.sin(a))), h * 0.38)), h * 0.02, h * 0.02, colour, 6);
    }
  }
}

/** A faceted five-pointed star standing upright, its face toward `u`, `r`
 * to a point, centred at `zc`: a ridge along each ray from a raised middle
 * to its tip, front and back alike, twenty facets in one closed solid. */
export function star(m: Model, c: P2, u: P2, v: P2, zc: number, r: number, colour: string): void {
  m.begin();
  const t = Math.max(0.08, r * 0.28);
  const pts: [P2, number][] = [];
  for (let k = 0; k < 10; k++) {
    const rr = k % 2 === 0 ? r : r * 0.4;
    const a = Math.PI / 2 + (k * Math.PI) / 5;
    pts.push([add2(c, mul2(v, rr * Math.cos(a))), zc + rr * Math.sin(a)]);
  }
  const at = (q: [P2, number], depth: number): V3 => {
    const s = add2(q[0], mul2(u, depth));
    return { x: s.x, y: s.y, z: q[1] };
  };
  for (const side of [1, -1]) {
    const apex = at([c, zc], side * t);
    for (let k = 0; k < 10; k++) {
      const e0 = pts[k]!;
      const e1 = pts[(k + 1) % 10]!;
      const mid0 = sub2(mul2(add2(e0[0], e1[0]), 0.5), c);
      const mid1 = (e0[1] + e1[1]) / 2 - zc;
      const hint: V3 = { x: u.x * side + mid0.x * 0.3, y: u.y * side + mid0.y * 0.3, z: mid1 * 0.3 };
      m.tri(apex, at(e0, 0), at(e1, 0), hint, colour);
    }
  }
}
