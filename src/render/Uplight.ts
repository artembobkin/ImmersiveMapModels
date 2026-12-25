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
}

export function uplightsOf(gltf: unknown): Uplight[] {
  const items = (gltf as { scenes?: { extras?: { uplights?: unknown } }[] } | null)?.scenes?.[0]?.extras?.uplights;
  if (!Array.isArray(items)) return [];
  return items.filter((v) => v && typeof v.colour === "string" && /^#[\da-f]{6}$/i.test(v.colour)
    && Number.isFinite(v.height) && v.height > 0 && Number.isFinite(v.strength) && v.strength >= 0 && v.strength <= 1
    && (v.material === undefined || typeof v.material === "string"));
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
  const prepared = new Map(rules.map(({ colour, strength, height, material }) => [
    material, { height, strength, tint: rgb(colour).map((v) => Math.round(v * strength)) },
  ]));
  const fallback = prepared.get(undefined);
  return (name: string, corners: ArrayLike<number>, o: number, ground: number) => {
    const rule = prepared.get(name) ?? fallback;
    if (!rule?.strength || isWindow(name)) return null;
    const z = corners[o + 2]!, b = corners[o + 5]!, c = corners[o + 8]!;
    if (Math.min(z, b, c) - ground >= rule.height || Math.max(z, b, c) <= ground) return null;
    // Use the actual plane, even when the corner normals were smoothed.
    const ux = corners[o + 3]! - corners[o]!, uy = corners[o + 4]! - corners[o + 1]!, uz = b - z;
    const vx = corners[o + 6]! - corners[o]!, vy = corners[o + 7]! - corners[o + 1]!, vz = c - z;
    const nz = ux * vy - uy * vx;
    if (Math.abs(nz) >= 0.6 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, nz)) return null;
    const rows = [z, b, c].map((v) => Math.min(mostSteps, Math.round(Math.max(0, v - ground) * uplightSteps / rule.height)));
    return { rows, tint: rule.tint };
  };
}
