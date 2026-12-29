// Resolve dimensions and neighbours once, before any level of detail is built.
// x runs along the street, y up, z out of the street facade towards the viewer.
import { budget } from "../modelling/Budget.ts";
import type { Lot } from "./Recipe.ts";

export interface House extends Lot {
  x: number;
  /** Front centre and turn in the local view of a surveyed block. */
  site?: { osm: string; at: [number, number]; bearing: number; south: number; turn: number };
  left: boolean;
  right: boolean;
  bays: number;
  pitch: number;
  rearBays: number;
  sideBays: number;
  groundHeight: number;
  storey: number;
  height: number;
  seed: number;
}

export type Opening = House["style"]["street"]["window"] | "door" | "store";
export const floorBase = (h: House, i: number) => i ? h.groundHeight + (i - 1) * h.storey : 0;

/** In metres. Painted grids and modelled openings use the same centre lines. */
export function openingSize(h: House, kind: Opening, pitch: number, row: number, street: boolean) {
  const base = floorBase(h, row), top = floorBase(h, row + 1);
  const ground = street && row === 0, raised = ground && h.style.ground.kind === "stoop";
  const sill = kind === "door" ? raised ? 1.2 : 0 : kind === "store" ? 0.34 : raised ? 1.51 : base + (top - base) * 0.215;
  const head = top - (ground ? 0.64 : 0.56);
  const width = Math.min(pitch - 0.44, kind === "door" ? 1.68 : kind === "store" ? pitch * 0.91 :
    kind === "factory" ? pitch * 0.83 : Math.min(1.85, pitch * 0.63));
  return { width, sill, head, raised, base, top };
}

export function planStreet(lots: Lot[], neighbours?: Record<string, { left: boolean; right: boolean }>): House[] {
  const full = lots.reduce((a, b) => a + b.width + b.gap, 0);
  let x = -full / 2;
  return lots.map((lot, i) => {
    const { id, width, floors, style } = lot;
    const { window, bays: requested } = style.street;
    const target = window === "factory" ? 3.8 : window === "arch" ? 2.65 : 2.48;
    const span = width - 0.72;
    const bays = requested === "auto" ? Math.max(2, Math.round(span / target)) : requested;
    const pitch = span / bays;
    if (pitch < (window === "factory" ? 2.5 : 1.94) || pitch > 5.5)
      throw new Error(`${id}: ${bays} bays of ${window} windows do not fit ${width} m. Use facade("${window}", "auto").`);
    const left = neighbours?.[id]?.left ?? (i > 0 && !lot.gap);
    const right = neighbours?.[id]?.right ?? (i < lots.length - 1 && !lots[i + 1]!.gap);
    // Even the z14 mesh keeps every pane. Reserve 150 triangles for the
    // shell, crown, steps and tank. Adjust secondary pitch at planning time
    // on the very largest buildings, never from one zoom to the next.
    const sides = style.sides === "windows" ? Number(!left) + Number(!right) : 0;
    const available = Math.floor((budget[14] - 150) / (2 * floors)) - bays;
    let rearBays = Math.round(span / 3.1), sideBays = Math.round((lot.depth - 0.72) / 3.1);
    while (rearBays + sideBays * sides > available) {
      if (!sides || rearBays / width > sideBays / lot.depth) rearBays--;
      else sideBays--;
    }
    const storey = style.kind === "loft" ? 3.75 : style.kind === "brownstone" ? 3.45 : 3.15;
    const groundHeight = style.ground.kind === "shop" ? 4.1 : style.ground.kind === "stoop" ? 4.6 : 3.9;
    const height = groundHeight + storey * (floors - 1);
    let seed = 0x811c9dc5;
    for (const c of id) seed = Math.imul(seed ^ c.charCodeAt(0), 0x01000193) >>> 0;
    const middle = x + lot.gap + width / 2;
    x += lot.gap + width;
    return { ...lot, x: middle, left, right, bays, pitch, rearBays, sideBays, groundHeight, storey, height, seed };
  });
}
