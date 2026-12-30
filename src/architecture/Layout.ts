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
export const gardenLevel = 1.86;
export const narrowSash = (kind: Opening) => kind === "hung" || kind === "one-over-one";
function minimumGround(kind: House["style"]["ground"]["kind"]) {
  return kind === "garden" ? 4.8 : kind === "stoop" ? 4 : kind === "shop" ? 3.85 : 3.15;
}

export function groundGrid(h: House) {
  const bays = h.style.baseBays ?? h.bays;
  const door = h.style.ground.door === "center" ? (bays - 1) / 2 : h.style.ground.door === "left" ? 0 : bays - 1;
  return { bays, pitch: (h.width - 0.72) / bays, door };
}

export function balconyAt(h: House, row: number) {
  const b = h.style.balcony;
  if (!b || row + 1 < b.first || row + 1 > (b.last ?? h.floors - h.step)) return;
  const side = b.where === "left" ? -1 : b.where === "right" ? 1 : 0;
  const width = b.where === "center" ? 0.62 * h.width :
    (side ? Math.max(1, Math.floor(h.bays / 2)) : h.bays) * h.pitch - 0.12;
  return { x: side * (h.bays * h.pitch - width - 0.12) / 2, width };
}

/** Split a known roof height between the ground floor and equal upper floors. */
export function fitHeight(h: House, height: number) {
  const kind = h.style.ground.kind, min = minimumGround(kind), max = kind === "garden" ? 5.8 : 5.1;
  const upper = h.floors - 1;
  const target = h.style.kind === "modern" && (kind === "lobby" || kind === "shop") ?
    height / (1 + upper / (kind === "shop" ? 1.25 : 1)) : h.groundHeight;
  const ground = Math.max(min, Math.min(max, height - upper * Math.min(4.45, Math.max(2.65, (height - target) / upper))));
  const storey = (height - ground) / upper;
  if (!Number.isFinite(height) || storey < 2.4 || storey > 4.6) throw new Error("Implausible floor height for " + h.id);
  h.groundHeight = ground;
  h.storey = storey;
  h.height = height;
}

/** In metres. Painted grids and modelled openings use the same centre lines. */
export function openingSize(h: House, kind: Opening, pitch: number, row: number, street: boolean, bay?: number) {
  const base = floorBase(h, row), top = floorBase(h, row + 1);
  const ground = street && row === 0, entry = h.style.ground.kind;
  const landing = !ground ? 0 : entry === "garden" ? gardenLevel : entry === "stoop" ? 1.2 : 0;
  const raised = landing > 0;
  const deck = street && kind === "casement" && bay !== undefined ? balconyAt(h, row) : undefined;
  const access = deck && Math.abs((bay! + 0.5 - h.bays / 2) * pitch - deck.x) < deck.width / 2;
  const sill = kind === "door" ? landing : kind === "store" ? 0.34 : raised ? landing + 0.31 : access ? base + 0.13 :
    base + (top - base) * (kind === "casement" ? 0.105 : 0.215);
  const head = top - (ground ? 0.64 : kind === "casement" ? 0.4 :
    narrowSash(kind) && row === h.floors - 1 && h.style.cornice === "brackets" ? 0.88 : 0.56);
  const width = Math.min(pitch - 0.44, kind === "door" ? 1.68 : kind === "store" ? pitch * 0.91 :
    kind === "casement" ? Math.min(2.75, pitch * 0.71) : narrowSash(kind) ? Math.min(1.38, pitch * 0.56) :
    kind === "factory" ? pitch * 0.83 : Math.min(1.85, pitch * 0.63));
  return { width, sill, head, raised, base, top };
}

export function planStreet(lots: Lot[], neighbours?: Record<string, { left: boolean; right: boolean }>): House[] {
  const full = lots.reduce((a, b) => a + b.width + b.gap, 0);
  let x = -full / 2;
  return lots.map((lot, i) => {
    const { id, width, floors, style } = lot;
    const { window, bays: requested } = style.street;
    const target = window === "factory" ? 3.8 : window === "arch" ? 2.65 : window === "casement" ? 3.05 :
      narrowSash(window) ? 2.1 : 2.48;
    const span = width - 0.72;
    let bays = requested === "auto" ? Math.max(2, Math.round(span / target)) : requested;
    if (style.ground.door === "center" && (style.baseBays ?? bays) % 2 === 0) {
      if (requested !== "auto" || style.baseBays) throw new Error(id + ": a central door needs an odd number of bays.");
      bays += bays === 2 || span / (bays + 1) >= target ? 1 : -1;
    }
    const pitch = span / bays;
    if (style.escape === "staggered" && (bays < 3 || floors < 3))
      throw new Error(id + ": staggered landings need at least three bays and three floors.");
    if (style.baseBays && (span / style.baseBays < 1.44 || span / style.baseBays > 5.5))
      throw new Error(id + ": the ground floor bays do not fit.");
    if (pitch < (window === "factory" ? 2.5 : narrowSash(window) ? 1.44 : 1.94) || pitch > 5.5)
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
    const storey = style.kind === "loft" ? 3.75 : style.kind === "brownstone" || style.kind === "rowhouse" ? 3.45 : 3.15;
    const groundHeight = style.ground.kind === "garden" ? 5.48 : style.ground.kind === "shop" ? 4.1 :
      style.ground.kind === "stoop" ? 4.6 : style.kind === "modern" ? 3.4 : 3.9;
    const height = groundHeight + storey * (floors - 1);
    let seed = 0x811c9dc5;
    for (const c of id) seed = Math.imul(seed ^ c.charCodeAt(0), 0x01000193) >>> 0;
    const middle = x + lot.gap + width / 2;
    x += lot.gap + width;
    const house = { ...lot, x: middle, left, right, bays, pitch, rearBays, sideBays, groundHeight, storey, height, seed };
    if (lot.height !== undefined) fitHeight(house, lot.height);
    return house;
  });
}
