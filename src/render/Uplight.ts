import { rgb } from "../palette/Palette.ts";
import { mostSteps } from "./DrawnWalls.ts";
import { isWindow } from "./WindowLight.ts";

/** A wash of light on solid walls, in metres above the building's own ground.
 * Store the resolved colour so a GLB can be relit without the original recipe. */
export interface Uplight {
  colour: string;
  height: number;
  strength: number;
  material?: string;
  /** How high over the ground the lamps stand, a terrace's: nothing under them is lit. The ground when left out. */
  base?: number;
  /** Where the light comes from, [east, north] out of the middle: the sides turned to it are lit most, those turned inward hardly. */
  from?: readonly [number, number];
}

/** What a side turned from the light keeps of it, and a face that looks to the building's own middle. */
const aside = 0.32, inward = 0.08;

export function uplightsOf(gltf: unknown): Uplight[] {
  const items = (gltf as { scenes?: { extras?: { uplights?: unknown } }[] } | null)?.scenes?.[0]?.extras?.uplights;
  if (!Array.isArray(items)) return [];
  return items.filter((v) => v && typeof v.colour === "string" && /^#[\da-f]{6}$/i.test(v.colour)
    && Number.isFinite(v.height) && v.height > 0 && Number.isFinite(v.strength) && v.strength >= 0 && v.strength <= 1
    && (v.material === undefined || typeof v.material === "string") && (v.base === undefined || Number.isFinite(v.base))
    && (v.from === undefined || (Array.isArray(v.from) && v.from.length === 2 && v.from.every(Number.isFinite) && Math.hypot(...(v.from as [number, number])) > 0)));
}

// The compact tile reserves a zero width for non-windows. 0 is ordinary
// paint. 0x10 carries the wash in the same eight bytes as a window. Older
// shaders see zero glass coverage because the horizontal coordinate is 0.
export const uplightByte = 0x10;
export const uplightSteps = 64;

/** Turn a rule into the data shared by all three corners. Keep the height
 * coordinate linear above the cutoff too. Clamping at the vertices would
 * stretch a wash all the way up a tall triangle. */
export function uplightFor(rules: readonly Uplight[]) {
  const prepared = new Map<string | undefined, (Uplight & { base: number; to?: readonly [number, number] })[]>();
  for (const rule of rules) {
    const long = rule.from ? Math.hypot(...rule.from) : 0, one = { ...rule, base: rule.base ?? 0, ...(rule.from ? { to: [rule.from[0] / long, rule.from[1] / long] as const } : {}) };
    const same = prepared.get(rule.material);
    if (same) same.push(one);
    else prepared.set(rule.material, [one]);
  }
  return (name: string, corners: ArrayLike<number>, o: number, ground: number) => {
    const mine = prepared.get(name) ?? prepared.get(undefined);
    if (!mine || isWindow(name)) return null;
    const heights = [corners[o + 2]! - ground, corners[o + 5]! - ground, corners[o + 8]! - ground] as const, low = Math.min(...heights), high = Math.max(...heights);
    // Use the actual plane, even when the corner normals were smoothed.
    const ux = corners[o + 3]! - corners[o]!, uy = corners[o + 4]! - corners[o + 1]!, uz = heights[1] - heights[0];
    const vx = corners[o + 6]! - corners[o]!, vy = corners[o + 7]! - corners[o + 1]!, vz = heights[2] - heights[0];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, flat = Math.hypot(nx, ny);
    if (Math.abs(nz) >= 0.6 * Math.hypot(nx, ny, nz)) return null;
    // The lamps that light it most. What is said of a face is the same all over its plane, so that no seam shows in it.
    let best: { rule: (typeof mine)[number]; share: number } | undefined, most = 0;
    for (const rule of mine) {
      if (low >= rule.base + rule.height || high <= rule.base || (rule.base > 0 && low < rule.base - 0.5)) continue;
      const share = !rule.to ? 1 : nx * corners[o]! + ny * corners[o + 1]! <= 0 ? inward : Math.max(aside, (nx * rule.to[0] + ny * rule.to[1]) / flat);
      const light = rule.strength * share * (1 - Math.max(0, low - rule.base) / rule.height) ** 2;
      if (light > most) [best, most] = [{ rule, share }, light];
    }
    if (!best) return null;
    const { rule, share } = best;
    const rows = heights.map((v) => Math.min(mostSteps, Math.round(Math.max(0, v - rule.base) * uplightSteps / rule.height)));
    return { rows, tint: rgb(rule.colour).map((v) => Math.round(v * rule.strength * share)) };
  };
}
