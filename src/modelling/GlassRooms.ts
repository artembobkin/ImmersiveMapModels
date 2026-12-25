// The rooms an agent says are behind the glass it models (`b.room`, and an opening's `room` and
// `light`), kept as the places their glass takes (`render/Rooms.ts`): the model's solids are united
// after the parts have run and their triangles made anew, so a place is what is left to know a room's
// glass by.

import type { P2 } from "../generator/Vec.ts";
import type { Face } from "../generator/model/Model.ts";
import { roomLights, type GlassBox, type Room, type RoomLight } from "../render/Rooms.ts";
import { isWindow } from "../render/WindowLight.ts";

/** How far round its glass a room's place reaches, in metres. */
const slack = 0.06;
/** Of a round or many-sided glass no more places than this are kept, one round it all instead. */
const placesAtMost = 8;

/** What the agent said of some glass: a name for what lights up together, and what it is. */
export interface Said {
  name?: string | undefined;
  light?: RoomLight | undefined;
}

/** What is said of a room, read; null for nothing said. */
export function saidRoom(name: unknown, light: unknown, what: string): Said | null {
  if (name === undefined && light === undefined) return null;
  if (name !== undefined && (typeof name !== "string" || name === "")) throw new Error(`${what}: a room's name is a text, the same for all the glass of one room`);
  if (light !== undefined && !roomLights.some((l) => l === light)) throw new Error(`${what}: light is one of ${roomLights.map((l) => `"${l}"`).join(", ")}`);
  return { name: name as string | undefined, light: light as RoomLight | undefined };
}

export class GlassRooms {
  readonly rooms: Room[] = [];
  /** The rooms whose light was said, not only their name. */
  private readonly told = new Set<string>();

  /** Glass of a room. One with no name is a room of its own, known by its place. */
  add(said: Said, boxes: readonly GlassBox[]): void {
    if (boxes.length === 0) return;
    const name = said.name ?? `at ${boxes[0]!.slice(0, 3).map((v) => Math.round(v)).join(" ")}`;
    const rounded = boxes.map((b) => b.map((v) => Math.round(v * 1000) / 1000) as unknown as GlassBox);
    const there = this.rooms.find((r) => r.name === name);
    if (!there) this.rooms.push({ name, light: said.light ?? "room", boxes: rounded });
    else {
      if (said.light && this.told.has(name) && there.light !== said.light) throw new Error(`the room "${name}" is both "${there.light}" and "${said.light}": all the glass of a room is of one light`);
      if (said.light) there.light = said.light;
      there.boxes.push(...rounded);
    }
    if (said.light) this.told.add(name);
  }

  /** An opening's glass: on a wall from `a` along `d`, out by `o`, set back by `depth` or drawn on it. */
  opening(said: Said, a: P2, d: P2, o: P2, t: number, sill: number, width: number, height: number, depth: number): void {
    const out = (0.1 - depth) / 2;
    this.add(said, [[a.x + d.x * t + o.x * out, a.y + d.y * t + o.y * out, sill + height / 2, Math.atan2(d.y, d.x), width / 2 + slack, (0.1 + depth) / 2 + slack, height / 2 + slack]]);
  }

  /** The upright glass among the faces made: a place for each plane of it. How many triangles of glass there were. */
  faces(said: Said, made: readonly Face[]): number {
    const planes = new Map<string, { turn: number; lo: number[]; hi: number[] }>();
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    let count = 0;
    for (const f of made) {
      if (!isWindow(f.colour)) continue;
      const u = [f.b.x - f.a.x, f.b.y - f.a.y, f.b.z - f.a.z], v = [f.c.x - f.a.x, f.c.y - f.a.y, f.c.z - f.a.z];
      const nx = u[1]! * v[2]! - u[2]! * v[1]!, ny = u[2]! * v[0]! - u[0]! * v[2]!, nz = u[0]! * v[1]! - u[1]! * v[0]!;
      const l = Math.hypot(nx, ny, nz), flat = Math.hypot(nx, ny);
      // A floor or a roof of glass is no window.
      if (!(l > 1e-9) || flat / l < 0.5) continue;
      count++;
      // The plane's first axis runs along it, square to where it looks.
      const turn = Math.atan2(nx, -ny);
      const key = `${Math.round(turn * 50)}/${Math.round((f.a.x * nx + f.a.y * ny) / flat / 0.1)}`;
      const plane = planes.get(key) ?? { turn, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] };
      planes.set(key, plane);
      // Measured by the plane's own turn, which its first face gave.
      const cos = Math.cos(plane.turn), sin = Math.sin(plane.turn);
      for (const p of [f.a, f.b, f.c]) {
        [p.x * cos + p.y * sin, p.y * cos - p.x * sin, p.z].forEach((w, k) => {
          plane.lo[k] = Math.min(plane.lo[k]!, w);
          plane.hi[k] = Math.max(plane.hi[k]!, w);
        });
        [p.x, p.y, p.z].forEach((w, k) => {
          lo[k] = Math.min(lo[k]!, w);
          hi[k] = Math.max(hi[k]!, w);
        });
      }
    }
    const all = planes.size > placesAtMost ? [{ turn: 0, lo, hi }] : [...planes.values()];
    this.add(said, all.map(({ turn, lo: l, hi: h }): GlassBox => {
      const u = (l[0]! + h[0]!) / 2, v = (l[1]! + h[1]!) / 2, c = Math.cos(turn), s = Math.sin(turn);
      return [u * c - v * s, u * s + v * c, (l[2]! + h[2]!) / 2, turn, (h[0]! - l[0]!) / 2 + slack, (h[1]! - l[1]!) / 2 + slack, (h[2]! - l[2]!) / 2 + slack];
    }));
    return count;
  }
}
