// A road's reference line by the distance along it, and the numbers that
// change along it: its height, its edges, a painted line's place.

import type { P2 } from "../generator/Vec.ts";

export type XY = readonly [number, number];
export type LineStep = { to: XY; arc?: number } | { through: readonly XY[] };

/** A place on a line: `h` is the unit vector forwards, and right of it is (h.y, -h.x). */
export interface OnLine extends P2 {
  h: P2;
}

interface Stretch {
  length: number;
  at(s: number): OnLine;
}

const straight = (a: XY, b: XY): Stretch => {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]), h = { x: (b[0] - a[0]) / length, y: (b[1] - a[1]) / length };
  return { length, at: (s) => ({ x: a[0] + h.x * s, y: a[1] + h.y * s, h }) };
};

/** The shorter arc of a radius from one point to another, turning right, or left when the radius is negative. */
function arc(a: XY, b: XY, radius: number): Stretch {
  const chord = Math.hypot(b[0] - a[0], b[1] - a[1]), r = Math.abs(radius), side = Math.sign(radius);
  if (chord > 2 * r) throw new Error(`an arc of radius ${r} m cannot reach ${chord.toFixed(2)} m`);
  const half = Math.asin(chord / 2 / r), along = Math.atan2(b[1] - a[1], b[0] - a[0]), first = along + side * half;
  const cx = a[0] + side * r * Math.sin(first), cy = a[1] - side * r * Math.cos(first);
  return {
    length: 2 * half * r,
    at(s) {
      const now = first - (side * s) / r;
      return { x: cx - side * r * Math.sin(now), y: cy + side * r * Math.cos(now), h: { x: Math.cos(now), y: Math.sin(now) } };
    },
  };
}

/** A smooth curve through measured points, beginning in the direction the line came in when there is one. */
function through(points: readonly XY[], came: P2 | null): Stretch {
  const n = points.length, gap = (i: number) => Math.hypot(points[i + 1]![0] - points[i]![0], points[i + 1]![1] - points[i]![1]);
  const slope = (i: number, k: 0 | 1) => (points[i + 1]![k] - points[i]![k]) / gap(i);
  const tangents = points.map((_, i): XY => {
    if (i === 0) return came ? [came.x, came.y] : [slope(0, 0), slope(0, 1)];
    if (i === n - 1) return [slope(n - 2, 0), slope(n - 2, 1)];
    const a = gap(i - 1), b = gap(i);
    return [(slope(i - 1, 0) * b + slope(i, 0) * a) / (a + b), (slope(i - 1, 1) * b + slope(i, 1) * a) / (a + b)];
  });
  const table: (OnLine & { s: number })[] = [];
  for (let i = 0; i < n - 1; i++) {
    const d = gap(i), steps = Math.max(8, Math.ceil(d / 0.25));
    for (let j = i === 0 ? 0 : 1; j <= steps; j++) {
      const t = j / steps, t2 = t * t, t3 = t2 * t;
      const on = (k: 0 | 1) => (2 * t3 - 3 * t2 + 1) * points[i]![k] + (t3 - 2 * t2 + t) * d * tangents[i]![k] + (3 * t2 - 2 * t3) * points[i + 1]![k] + (t3 - t2) * d * tangents[i + 1]![k];
      const way = (k: 0 | 1) => (6 * t2 - 6 * t) * (points[i]![k] - points[i + 1]![k]) + (3 * t2 - 4 * t + 1) * d * tangents[i]![k] + (3 * t2 - 2 * t) * d * tangents[i + 1]![k];
      const x = on(0), y = on(1), l = Math.hypot(way(0), way(1)), last = table.at(-1);
      table.push({ x, y, h: { x: way(0) / l, y: way(1) / l }, s: last ? last.s + Math.hypot(x - last.x, y - last.y) : 0 });
    }
  }
  return {
    length: table.at(-1)!.s,
    at(s) {
      let lo = 0, hi = table.length - 1;
      while (hi - lo > 1) table[(lo + hi) >> 1]!.s <= s ? (lo = (lo + hi) >> 1) : (hi = (lo + hi) >> 1);
      const a = table[lo]!, b = table[hi]!, t = (s - a.s) / (b.s - a.s), x = a.h.x + (b.h.x - a.h.x) * t, y = a.h.y + (b.h.y - a.h.y) * t, l = Math.hypot(x, y);
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, h: { x: x / l, y: y / l } };
    },
  };
}

/** The degrees between two directions. */
export const between = (a: P2, b: P2) => (Math.abs(Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y)) * 180) / Math.PI;

export class ReferenceLine {
  private readonly stretches: { from: number; of: Stretch }[] = [];
  readonly length: number;
  /** Where one stretch gives way to the next, both ends among them. */
  readonly breaks: number[] = [0];

  constructor(steps: readonly LineStep[]) {
    const first = steps[0];
    if (!first || !("to" in first) || steps.length < 2) throw new Error("a line begins with the point {\"to\": [x, y]} and has one step more at least");
    let now = first.to, v = 0;
    for (const step of steps.slice(1)) {
      const before = this.stretches.at(-1)?.of, came = before?.at(before.length).h ?? null;
      const next = "through" in step ? through([now, ...step.through], came) : step.arc ? arc(now, step.to, step.arc) : straight(now, step.to);
      if (!(next.length > 0.01)) throw new Error(`the line stands still at ${now}`);
      if (came && between(came, next.at(0).h) > 1) throw new Error(`the line breaks by ${between(came, next.at(0).h).toFixed(1)}° at ${now[0].toFixed(2)}, ${now[1].toFixed(2)}: lay an arc or a curve there`);
      this.stretches.push({ from: v, of: next });
      this.breaks.push((v += next.length));
      now = "through" in step ? step.through.at(-1)! : step.to;
    }
    this.length = v;
  }

  /** The line at a distance; before its start and past its end it goes straight on. */
  at(v: number): OnLine {
    const within = Math.min(Math.max(v, 0), this.length), over = v - within;
    const s = this.stretches.findLast((x) => x.from <= within)!, p = s.of.at(within - s.from);
    return { x: p.x + p.h.x * over, y: p.y + p.h.y * over, h: p.h };
  }
}

/** A number along a road, smooth between its points and never beyond them; a point may keep a break. Past the ends it goes on as it was going. */
export class Along {
  private readonly slopes: [number, number][];

  constructor(readonly points: readonly { v: number; is: number; straight?: boolean }[]) {
    if (!points.length) throw new Error("no points along the road");
    if (points.some((p, i) => i > 0 && p.v <= points[i - 1]!.v)) throw new Error("the points along the road are not in order of v");
    const rise = points.slice(1).map((p, i) => (p.is - points[i]!.is) / (p.v - points[i]!.v));
    this.slopes = points.map((p, i): [number, number] => {
      const a = rise[i - 1], b = rise[i];
      if (a === undefined || b === undefined) return [a ?? b ?? 0, b ?? a ?? 0];
      if (p.straight) return [a, b];
      const m = a * b <= 0 ? 0 : (2 * a * b) / (a + b);
      return [m, m];
    });
  }

  at(v: number): number {
    const p = this.points, first = p[0]!, last = p.at(-1)!;
    if (v <= first.v) return first.is + (v - first.v) * this.slopes[0]![1];
    if (v >= last.v) return last.is + (v - last.v) * this.slopes.at(-1)![0];
    const i = p.findLastIndex((q) => q.v <= v), a = p[i]!, b = p[i + 1]!, d = b.v - a.v, t = (v - a.v) / d, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * a.is + (t3 - 2 * t2 + t) * d * this.slopes[i]![1] + (3 * t2 - 2 * t3) * b.is + (t3 - t2) * d * this.slopes[i + 1]![0];
  }
}
