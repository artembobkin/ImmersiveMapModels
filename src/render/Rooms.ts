// What is behind a model's glass, as whoever modelled it said. A room has a name, what it is, and the
// places its glass takes: all of it lights up together or not at all. The rooms are kept in the
// model's own file, in the scene's `extras`, and the agent's previews (`WindowLight.ts`) and the baked
// pieces (`LitWindows.ts`) read them there. Glass no room was said for is divided by its size.

import { lamps, lightCodes, roomHash, roomLight } from "./WindowLights.ts";

/** What a room can be. "room" lights as the building's kind does, "dark" is glass with no light behind it. */
export const roomLights = ["room", "balcony", "stairs", "office", "shop", "dark"] as const;
export type RoomLight = (typeof roomLights)[number];

/** A place of glass: its middle (x east, y north, z up), the turn of its first axis from the east, in radians, and its half sizes along it, across it and up. */
export type GlassBox = readonly [x: number, y: number, z: number, turn: number, along: number, across: number, up: number];

export interface Room {
  name: string;
  light: RoomLight;
  boxes: GlassBox[];
}

/** Finds the room whose glass a triangle is, all of its corners in one of the room's places: the first said, -1 for none. */
export function roomFinder(rooms: readonly Room[]): (corners: readonly (readonly [number, number, number])[]) => number {
  // The turns worked out once: a tower's thousands of rooms are asked for each triangle of its glass.
  const places = rooms.flatMap((room, index) => room.boxes.map(([x, y, z, turn, along, across, up]) => ({ index, x, y, z, c: Math.cos(turn), s: Math.sin(turn), along, across, up })));
  return (corners) => places.find(({ x, y, z, c, s, along, across, up }) => corners.every((p) => {
    const dx = p[0] - x, dy = p[1] - y;
    return Math.abs(p[2] - z) <= up && Math.abs(dx * c + dy * s) <= along && Math.abs(dy * c - dx * s) <= across;
  }))?.index ?? -1;
}

/** A name's number, the same in every zoom's model. */
export function numberOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/**
 * A room's address (`WindowLight.ts`): a place and a wall of its own for one that lights as the building does, the
 * light itself under zero for one that is said (`codeOf`), and no light for a dark one.
 */
export function roomAddress(model: string, room: Room): [number, number, number] {
  const n = numberOf(`${model}|${room.name}`), x = (n & 0x3ff) * 3 + 0.5, y = ((n >>> 10) & 0x3ff) + 0.5, wall = 1 + (n >>> 12);
  if (room.light === "dark") return [0, 0, 0];
  if (room.light === "room") return [x, y, wall];
  let code: number | null = { stairs: lightCodes.stairs, shop: lightCodes.shop, office: roomLight("office", x, y, wall), balcony: roomLight("home", x, y, wall) }[room.light];
  // A balcony has the light of the room behind it, so one of the dim warm ones, on as long as its own would be.
  if (room.light === "balcony" && code !== null) code = (lamps[code]!.off === null ? 0 : 6) + (code % 2);
  return code === null ? [0, 0, 0] : [x, y, signAddress - 1 - code];
}

/** The wall of a sign's address, which keeps its own colour. */
export const signAddress = -1;

/** The light an address says outright, null for one that is a place, a sign's or none. */
export const codeOf = (wall: number): number | null => (wall < signAddress ? signAddress - 1 - wall : null);

/** Whether a light said outright is among those kept at a zoom, as `roomLight` keeps the others. */
export const isKept = (x: number, y: number, kept: number): boolean => (Math.imul(roomHash(x, y, 1), 0x9e3779b1) >>> 0) / 2 ** 32 < kept;

/** The rooms a model's file says, none for a file without them. What is not a room is left out. */
export function roomsOf(gltf: unknown): Room[] {
  const given = (gltf as { scenes?: { extras?: { rooms?: unknown } }[] } | null)?.scenes?.[0]?.extras?.rooms;
  if (!Array.isArray(given)) return [];
  return given.flatMap((r: Partial<Room> | null): Room[] => {
    const boxes = Array.isArray(r?.boxes) ? r.boxes.filter((b) => Array.isArray(b) && b.length === 7 && b.every(Number.isFinite)) : [];
    return typeof r?.name === "string" && roomLights.some((l) => l === r.light) && boxes.length > 0 ? [{ name: r.name, light: r.light!, boxes }] : [];
  });
}
