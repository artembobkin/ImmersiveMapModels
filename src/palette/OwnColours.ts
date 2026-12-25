// The colours a building has of its own, made by the agent from its photos where the palette has none near. They are
// told from the palette's by their names and go with the model, in its files: the palette itself is the site's.

import { Palette, rgb, type Colour } from "./Palette.ts";

/** The most a building may have: more is a picture painted by hand, not a building of the map. */
export const ownMost = 8;
/** Closer than this two colours are one to the eye on the map (CIE76): the palette's is taken. */
export const sameWithin = 6;
/** A photo's colour is held within these, so that it stands with the map's others: how strong it may be, and how dark and light. */
const strongest = 0.78, darkest = 0.2, lightest = 0.96;

const hexOf = (c: readonly number[]) => "#" + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("").toUpperCase();

/** A colour in CIE Lab, where distances are the eye's. */
function lab(hex: string): [number, number, number] {
  const [r, g, b] = rgb(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), y = f(0.2126 * r + 0.7152 * g + 0.0722 * b), z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
export function distance(a: string, b: string): number {
  const p = lab(a), q = lab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** The palette's colours of a kind, glass or not, the nearest to `hex` first. */
export function nearest(palette: Palette, hex: string, glass: boolean): { name: string; hex: string; far: number }[] {
  const all: Colour[] = [...palette.landmark, ...Palette.glassColours.map((n): Colour => [n, palette.hex(n)!])];
  return all.filter((c) => Palette.isGlass(c[0]) === glass).map(([name, h]) => ({ name, hex: h, far: distance(h, hex) })).sort((a, b) => a.far - b.far);
}

/** The colour with its hue kept, no stronger, darker or lighter than the map's own are. */
export function softened(hex: string): string {
  const c = rgb(hex), high = Math.max(...c), low = Math.min(...c);
  const value = Math.min(lightest, Math.max(darkest, high / 255)) * 255, strength = Math.min(strongest, high ? (high - low) / high : 0);
  if (high === low) return hexOf([value, value, value]);
  return hexOf(c.map((v) => value * (1 - (strength * (high - v)) / (high - low))));
}

/** The middle colour of a picture's pixels, each channel's median: a mullion or a glint in the box does not move it. */
export function medianColour(rgba: ArrayLike<number>): string {
  return hexOf([0, 1, 2].map((k) => {
    const counts = new Uint32Array(256), n = Math.floor(rgba.length / 4);
    for (let i = 0; i < n; i++) counts[rgba[i * 4 + k]!]!++;
    let v = 0;
    for (let seen = counts[0]!; seen * 2 < n; seen += counts[v]!) v++;
    return v;
  }));
}

/** A colour of the building's own, checked: its name in the palette's way and its hex. Throws, in words, for one that is not needed. */
export function ownColour(site: Palette, own: readonly Colour[], given: { name: unknown; colour: unknown; glass: boolean }): Colour {
  const word = typeof given.name === "string" ? given.name.replace(/^lm_(glass_)?(own_)?/, "") : "";
  if (!/^[a-z][a-z0-9_]{1,30}$/.test(word)) throw new Error("add_colour: `name` is a short word in small Latin letters, as copper_panel.");
  if (typeof given.colour !== "string" || !/^#[0-9a-fA-F]{6}$/.test(given.colour)) throw new Error("add_colour: `colour` is #RRGGBB, as photo_colour measures it.");
  const name = `lm_${given.glass ? "glass_" : ""}own_${word}`, hex = softened(given.colour), others = own.filter((c) => c[0] !== name);
  const near = nearest(site.with(others), hex, given.glass)[0];
  if (near && near.far < sameWithin) throw new Error(`Not needed: ${near.name} ${near.hex} is that colour to the eye. Use it.`);
  if (others.length >= ownMost) throw new Error(`The building has ${ownMost} colours of its own already, the most there may be: ${others.map((c) => c[0]).join(", ")}. Give one of them again to change it.`);
  return [name, hex];
}
