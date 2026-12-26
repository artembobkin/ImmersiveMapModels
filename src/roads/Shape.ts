// A road's exact surface: a place on it by u and v, the place under a point of
// the plane, and its ends. No level of detail is in it, so what is worked out
// here is the same for every zoom and for both sides of a tile's edge.

import { type V3, cross3, normalize3, sub3, v3 } from "../generator/Vec.ts";
import { Along, ReferenceLine, between } from "./Curves.ts";
import { type Area, type PaintedLine, type Road, type RoadDescription, type RoadEnd, RoadRefusal } from "./Description.ts";

/** A vertex of the surface: its place, the normal there, and where on the road it is. */
export interface Vertex { p: V3; n: V3; u: number; v: number }

/** The end of a road's surface: its points left to right, and whether nothing carries on the edge from each to the next. */
export interface EndRow { points: Vertex[]; open: boolean[]; joined: boolean }

export class Shape {
  readonly line: ReferenceLine;
  readonly profile: Along;
  readonly left: Along;
  readonly right: Along;
  readonly tilt: Along;
  readonly start: EndRow;
  readonly end: EndRow;

  constructor(readonly road: Road) {
    this.line = new ReferenceLine(road.line);
    const of = (k: "left" | "right" | "tilt") => new Along(road.sections.map((s) => ({ v: s.v, is: s[k] ?? 0, straight: s.straight })));
    this.profile = new Along(road.profile.map((p) => ({ v: p.v, is: p.z, straight: p.straight })));
    [this.left, this.right, this.tilt] = [of("left"), of("right"), of("tilt")];
    const row = (v: number): EndRow => ({ points: [this.vertex(this.left.at(v), v), this.vertex(this.right.at(v), v)], open: [true], joined: false });
    this.start = row(0);
    this.end = row(this.line.length);
  }

  at(u: number, v: number): V3 {
    const c = this.line.at(v);
    return v3(c.x + c.h.y * u, c.y - c.h.x * u, this.profile.at(v) + this.tilt.at(v) * u);
  }

  vertex(u: number, v: number): Vertex {
    const e = 0.05, along = sub3(this.at(u, v + e), this.at(u, v - e)), across = sub3(this.at(u + e, v), this.at(u - e, v));
    return { p: this.at(u, v), n: normalize3(cross3(across, along)), u, v };
  }

  /** The place on the surface over a point of the plane, from one near it. */
  over(x: number, y: number, near: { v: number }): Vertex {
    let v = near.v;
    for (let i = 0; i < 40; i++) {
      const c = this.line.at(v), step = (x - c.x) * c.h.x + (y - c.y) * c.h.y;
      v += step;
      if (Math.abs(step) < 1e-9) break;
    }
    const c = this.line.at(v), on = this.vertex((x - c.x) * c.h.y - (y - c.y) * c.h.x, v);
    return { ...on, p: v3(x, y, on.p.z) };
  }

  edge(side: "left" | "right", v: number): V3 {
    return this.at(this[side].at(v), v);
  }

  /** Where the surface must have a vertex at every level: its line's joints and the points it was measured at. */
  get breaks(): number[] {
    return [...this.line.breaks, ...this.road.profile.map((p) => p.v), ...this.road.sections.map((s) => s.v)];
  }
}

const near = 0.01;

/** The roads' shapes with their ends put together as the joints say, and each painted line's phase. */
export function shapesOf(d: RoadDescription): { shapes: Map<string, Shape>; phases: Map<string, number> } {
  const problems: string[] = [], shapes = new Map<string, Shape>();
  for (const r of d.roads) {
    try {
      shapes.set(r.id, new Shape(r));
    } catch (e) {
      problems.push(`${r.id}: ${(e as Error).message}`);
    }
  }
  if (problems.length) throw new RoadRefusal(problems);

  const areas = new Map((d.areas ?? []).map((a) => [a.id, a]));
  /** Where along a road's line of constant or changing u the joint cuts it. */
  const passes = new Map<string, { from: string; shift: number }>();
  for (const j of d.joints ?? []) {
    const wrong = (what: string) => problems.push(`joint ${j.id}: ${what}`);
    const endOf = ([id, end]: RoadEnd) => shapes.get(id)?.[end];
    const one = shapes.get(j.one[0]);
    if (!one || (j.many ?? []).some((m) => !shapes.has(m[0]))) { wrong("names a road that is not there"); continue; }
    if ([j.one, ...(j.many ?? [])].some((e) => endOf(e)!.joined)) { wrong("an end in it is joined already"); continue; }
    const row = one[j.one[1]];
    if (j.area !== undefined) {
      const a = areas.get(j.area);
      if (!a) { wrong(`no area "${j.area}"`); continue; }
      const corners = row.points.map((q) => a.ring.findIndex(([x, y], i) => Math.hypot(x - q.p.x, y - q.p.y) <= near && Math.abs(heightOf(a, i) - q.p.z) <= near));
      if (corners.includes(-1)) { wrong(`${j.one[0]}'s ${j.one[1]} has its edges at ${row.points.map((q) => `[${[q.p.x, q.p.y, q.p.z].map((x) => x.toFixed(3)).join(", ")}]`).join(" and ")}, and "${j.area}" has no corners there`); continue; }
      row.points.forEach((q, i) => (q.p = cornerOf(a, corners[i]!)));
      row.open = [false];
      row.joined = true;
      continue;
    }
    const many = j.many ?? [];
    if (!many.length) { wrong('has neither "many" nor "area"'); continue; }
    if (many.some((m) => m[1] === j.one[1])) { wrong("v must go on through it: an end is carried on by starts, and a start by ends"); continue; }
    const v0 = j.one[1] === "end" ? one.line.length : 0, c = one.line.at(v0), right = { x: c.h.y, y: -c.h.x };
    /** Where the joint's cut meets a line drawn on another road. */
    const cut = (s: Shape, v: number, u: (v: number) => number) => {
      for (let i = 0; i < 60; i++) {
        const p = s.at(u(v), v), off = (p.x - c.x) * c.h.x + (p.y - c.y) * c.h.y;
        v -= off;
        if (Math.abs(off) < 1e-9) break;
      }
      return s.vertex(u(v), v);
    };
    const across = (q: Vertex) => (q.p.x - c.x) * right.x + (q.p.y - c.y) * right.y;
    const ends = many.map(([id, end]) => {
      const s = shapes.get(id)!, v = end === "start" ? 0 : s.line.length, turn = between(c.h, s.line.at(v).h), most = many.length === 1 ? 0.5 : 20;
      if (turn > most) wrong(`${id} leaves at ${turn.toFixed(2)}°, more than ${most}°`);
      const l = cut(s, v, (x) => s.left.at(x)), r = cut(s, v, (x) => s.right.at(x));
      return { id, end, s, v, l, r, from: across(l), to: across(r) };
    });
    const l = row.points[0]!, r = row.points[1]!;
    const meets = (what: string, a: number, b: number) => { if (Math.abs(a - b) > near) wrong(`${what} ${(Math.abs(a - b) * 100).toFixed(1)} cm apart`); };
    meets("the left edges are", ends[0]!.from, l.u);
    meets("the right edges are", ends.at(-1)!.to, r.u);
    const points: Vertex[] = [l], open: boolean[] = [];
    ends.forEach((e, i) => {
      const next = ends[i + 1], first = points.at(-1)!;
      let last = r;
      if (next) {
        const gap = next.from - e.to;
        if (gap < -near) wrong(`${e.id} and ${next.id} lie over each other by ${(-gap * 100).toFixed(1)} cm`);
        last = one.vertex(e.to, v0);
      }
      for (const [mine, its] of [[e.l, first], [e.r, last]] as const) {
        meets(`the heights of ${j.one[0]} and ${e.id} are`, mine.p.z, its.p.z);
        mine.p = its.p;
        mine.n = its.n;
      }
      points.push(last);
      open.push(false);
      if (next && next.from - e.to > near) {
        points.push(one.vertex(next.from, v0));
        open.push(true);
      }
      Object.assign(e.s[e.end], { points: [e.l, e.r], open: [false], joined: true });
    });
    Object.assign(row, { points, open, joined: true });

    for (const pass of j.lines ?? []) {
      const at = [pass.from, pass.to].map(([id, name]) => {
        const s = shapes.get(id), of = s?.road.lines?.find((x) => x.id === name), e = ends.find((x) => x.id === id);
        if (!s || !of || (!e && id !== j.one[0])) return null;
        const u = new Along(of.u.map(([v, is]) => ({ v, is })));
        return { of, q: e ? cut(s, e.v, (v) => u.at(v)) : one.vertex(u.at(v0), v0), end: e ? e.end : j.one[1] };
      });
      const [from, to] = at, name = `${pass.from.join("/")} to ${pass.to.join("/")}`;
      if (!from || !to) { wrong(`the line ${name} is not on its roads`); continue; }
      if (from.end !== "end" || to.end !== "start") { wrong(`the line ${name} is passed on against v`); continue; }
      meets(`the line ${name} breaks:`, across(from.q), across(to.q));
      const a = d.styles[from.of.style]!, b = d.styles[to.of.style]!;
      if (a.dash !== b.dash || a.gap !== b.gap) { wrong(`the line ${name} changes its dashes: leave it out of "lines", it begins anew`); continue; }
      passes.set(pass.to.join("/"), { from: pass.from.join("/"), shift: from.q.v - to.q.v });
    }
  }

  const phases = new Map<string, number>(), written = new Map(d.roads.flatMap((r) => (r.lines ?? []).map((l): [string, PaintedLine] => [`${r.id}/${l.id}`, l])));
  const phase = (key: string, seen: readonly string[]): number => {
    const l = written.get(key)!, s = d.styles[l.style]!, period = s.dash === undefined ? 0 : s.dash + s.gap!;
    const known = phases.get(key);
    if (known !== undefined) return known;
    if (seen.includes(key)) { problems.push(`the phase of ${key} goes round in a ring: give one of its lines a "phase"`); return 0; }
    const pass = passes.get(key), is = l.phase ?? (pass ? phase(pass.from, [...seen, key]) + pass.shift : 0);
    const kept = period ? ((is % period) + period) % period : 0;
    phases.set(key, kept);
    return kept;
  };
  for (const key of written.keys()) phase(key, []);
  if (problems.length) throw new RoadRefusal(problems);
  return { shapes, phases };
}

const cornerOf = (a: Area, i: number): V3 => v3(a.ring[i]![0], a.ring[i]![1], heightOf(a, i));
const heightOf = (a: Area, i: number) => (typeof a.z === "number" ? a.z : a.z[i]!);
