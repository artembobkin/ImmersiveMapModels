import type { Room } from "./Rooms.ts";
import type { House } from "./Layout.ts";

// Colours in sRGB, as in the rest of the generator. The glTF stores linear
// vertex tints, so changing a brick colour does not add another material.
export type Surface = "solid" | "brick" | "stone" | "glass" | "iron" | "painted";
export interface Paint { colour: number; surface: Surface; room?: Room; repeat?: number }
export const paint = (colour: number, surface: Surface = "solid"): Paint => ({ colour, surface });
export const iron = paint(0x394453, "iron"), rail = paint(0x53616a, "iron"), brass = paint(0xe3ad62, "iron");
export const felt = paint(0x767881), zinc = paint(0x87969a, "iron"), wood = paint(0xc18553);
export const awning = { jade: 0x278e7a, tomato: 0xd45542, blue: 0x457eae, honey: 0xe99a39 };
const colours = { clay: 0xcf775a, cherry: 0xb95749, cocoa: 0xad7356, sand: 0xeaba80, cream: 0xf4d6ac, sage: 0x9aac96, slate: 0x8392a3 };
const auto = ["clay", "sand", "cherry", "cocoa", "cream"] as const;
export const cream = paint(0xffebc4);
export function tint(p: Paint, strength: number): Paint {
  const component = (k: number) => Math.min(255, Math.round(((p.colour >> k) & 255) * strength));
  return { ...p, colour: (component(16) << 16) | (component(8) << 8) | component(0) };
}

export function palette(h: House) {
  const rgb = (c: House["style"]["wall"]["tint"]) => typeof c === "number" ? c : colours[c === "auto" ? auto[h.seed % auto.length]! : c];
  const { kind, frames, trim: detail, base } = h.style;
  // The shared sheet has ten courses. Keep the historic texture scale of
  // existing studies and use a smaller brick module for the new facades.
  const finish = ({ surface, tint }: House["style"]["wall"]) => {
    const p = paint(rgb(tint), surface === "smooth" ? "solid" : surface);
    if (surface === "brick" && (kind === "rowhouse" || kind === "modern")) p.repeat = 0.86;
    return p;
  };
  const wall = finish(h.style.wall);
  const trim = detail !== undefined ? paint(rgb(detail)) : kind === "brownstone" ? tint(paint(wall.colour), 1.26) : cream;
  const sash = frames !== undefined ? paint(rgb(frames)) : kind === "loft" ? iron : tint(cream, 0.95);
  const door = frames !== undefined ? sash : paint([0x246865, 0x6e3930, 0x28455f, 0x34594a][h.seed % 4]!);
  const crown = h.style.crown !== undefined ? paint(rgb(h.style.crown)) : detail !== undefined ? trim :
    kind === "brownstone" ? paint(0x694838) : kind === "loft" ? iron : paint(0x365962);
  const ironwork = h.style.ironwork !== undefined ? paint(rgb(h.style.ironwork), "iron") : iron;
  const plinth = base !== undefined ? finish(base) : kind === "modern" && h.style.ground.kind === "shop" ? trim : wall;
  return { wall, trim, sash, door, crown, plinth, ironwork };
}

// A single repeatable pair for the street, for every zoom and every recipe.
// Four headers along, ten courses up. The vertical period must be even to
// wrap the running bond. Upscale it in metres for cut stone.
// Permanent slots of the renderer's shared surface library. Identical
// colour and normal slots select one packed greyscale + normal layer.
export const masonry = {
  brick: { metres: 2.4, relief: 0.68, colourLayer: 0, normalLayer: 0 },
  stone: { metres: 4.8, relief: 0.4, colourLayer: 0, normalLayer: 0 },
};
export function textureSpan(p: Paint) {
  return p.surface === "brick" || p.surface === "stone" ? p.repeat ?? masonry[p.surface].metres : 0;
}
export const textureNames = ["nyc-v1-masonry.png", "nyc-v1-normal.png"] as const;
export const pixels = 256;
export function masonryMaps() {
  const size = pixels * pixels;
  const albedo = new Uint8Array(size * 4), normal = new Uint8Array(size * 4);
  const relief = new Float32Array(size);
  for (let j = 0; j < pixels; j++) for (let i = 0; i < pixels; i++) {
    const y = (j + 0.5) / pixels * 10, row = Math.floor(y);
    const x = (i + 0.5) / pixels * 4 + 0.5 * (row % 2);
    const unit = (Math.floor(x) % 4) + row * 4;
    const value = (Math.imul(unit + 3, 0x9e3779b1) >>> 24) / 255;
    const dx = Math.abs(x % 1 - 0.5) * 2.5 - 1.11, dy = Math.abs(y % 1 - 0.5) - 0.36;
    const edge = Math.hypot(Math.max(0, dx), Math.max(0, dy)) + Math.min(0, Math.max(dx, dy));
    const u = Math.max(0, Math.min(1, (0.125 - edge) / 0.102)), face = u * u * (3 - 2 * u);
    const n = j * pixels + i, tone = Math.round(217 + face * (19 + value * 19));
    albedo.set([tone, tone, tone, 255], n * 4);
    relief[n] = face * (1.5 + value * 0.32);
  }
  const at = (x: number, y: number) => relief[((y + pixels) % pixels) * pixels + ((x + pixels) % pixels)]!;
  for (let y = 0; y < pixels; y++) for (let x = 0; x < pixels; x++) {
    const dx = (at(x - 1, y) - at(x + 1, y)) / 2, dy = (at(x, y - 1) - at(x, y + 1)) / 2;
    const scale = 127.5 / Math.hypot(dx, dy, 1), byte = (v: number) => Math.round(127.5 + v * scale);
    normal.set([byte(dx), byte(dy), byte(1), 255], (y * pixels + x) * 4);
  }
  return { albedo, normal };
}
