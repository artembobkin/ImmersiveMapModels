// The lights of the windows: which rooms can light up, as which light, and when each light is on. The
// task's viewer draws by this table (`GpuRenderer.ts`) and the pieces for the map are baked by its
// codes (`archive/LitWindows.ts`). The engines have the same table in their style files
// (`scene.modelLighting.lights`), a row a code: a change here is a change there.

import type { WindowProfile } from "./WindowProfile.ts";

export interface WindowLamp {
  /** The darkness it goes on at, and off at; null for one that burns all night. */
  on: number;
  off: number | null;
  /** Null for the surface's own colour, as a sign has. */
  colour: readonly [number, number, number] | null;
  brightness: number;
  /** Its share of the rooms, of a home or an office. */
  share?: number;
}

const warm = [1, 0.78, 0.48] as const, amber = [1, 0.7, 0.38] as const, soft = [1, 0.86, 0.66] as const;
const cool = [0.82, 0.9, 1] as const, neutral = [0.97, 0.95, 0.88] as const;

/** The lights by their code. A home's first six burn all night, 18 rooms of 100, and the other six go out one after another, so the evening has twice as many. */
export const lamps: readonly WindowLamp[] = [
  { on: 0.11, off: null, colour: warm, brightness: 0.54, share: 0.05 },
  { on: 0.22, off: null, colour: amber, brightness: 0.495, share: 0.05 },
  { on: 0.33, off: null, colour: warm, brightness: 0.825, share: 0.04 },
  { on: 0.22, off: null, colour: soft, brightness: 0.69, share: 0.025 },
  { on: 0.11, off: null, colour: warm, brightness: 1, share: 0.01 },
  { on: 0.33, off: null, colour: cool, brightness: 0.675, share: 0.01 },
  { on: 0.11, off: 0.62, colour: warm, brightness: 0.54, share: 0.05 },
  { on: 0.22, off: 0.75, colour: amber, brightness: 0.54, share: 0.05 },
  { on: 0.33, off: 0.88, colour: warm, brightness: 0.825, share: 0.04 },
  { on: 0.22, off: 0.68, colour: soft, brightness: 0.75, share: 0.03 },
  { on: 0.11, off: 0.82, colour: warm, brightness: 1, share: 0.015 },
  { on: 0.33, off: 0.72, colour: cool, brightness: 0.75, share: 0.015 },
  // An office's, the last all night.
  { on: 0.11, off: 0.55, colour: neutral, brightness: 0.93, share: 0.18 },
  { on: 0.22, off: 0.66, colour: neutral, brightness: 0.72, share: 0.15 },
  { on: 0.33, off: 0.8, colour: cool, brightness: 0.78, share: 0.12 },
  { on: 0.11, off: null, colour: neutral, brightness: 0.6, share: 0.05 },
  // A shop's, all of its glass at once, then a sign's.
  { on: 0.24, off: 0.73, colour: [0.925, 0.825, 0.66], brightness: 0.75 },
  { on: 0.11, off: null, colour: null, brightness: 1 },
];

/** The first code of each kind. */
export const lightCodes = { home: 0, stairs: 3, office: 12, shop: 16, sign: 17 } as const;
/** How many of them are glass, the codes before the sign's. */
export const windowCodes = 17;
/** How far from a room's edge its light ends, of the room: along the wall and up it, on a sheet of glass. */
export const roomGap = [0.24, 0.27] as const;

export const isLit = (lamp: WindowLamp, darkness: number): boolean => darkness >= lamp.on && (lamp.off === null || darkness < lamp.off);

/** A room's number, by its address and its wall. The viewer's shader has the same (`roomHash` in `GpuRenderer.ts`). */
export function roomHash(x: number, y: number, wall: number): number {
  let h = (wall ^ Math.imul(Math.floor(x), 0x9e3779b9) ^ Math.imul(Math.floor(y), 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/** The code of a room's light, null for a room never lit. Three rooms of an office's floor go together. `kept` is the share of the lit rooms that stay lit. */
export function roomLight(profile: WindowProfile, x: number, y: number, wall: number, kept = 1): number | null {
  if (profile === "off") return null;
  if (profile === "retail") return lightCodes.shop;
  const h = roomHash(profile === "office" ? x / 3 : x, y, wall);
  if ((Math.imul(h, 0x9e3779b1) >>> 0) / 2 ** 32 >= kept) return null;
  let rank = h / 2 ** 32;
  const [from, to] = profile === "home" ? [lightCodes.home, lightCodes.office] : [lightCodes.office, lightCodes.shop];
  for (let code = from; code < to; code++) if ((rank -= lamps[code]!.share!) < 0) return code;
  return null;
}
