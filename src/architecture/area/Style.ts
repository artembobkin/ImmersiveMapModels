// A short vocabulary for a whole city. Choose one language per building,
// with measured material overrides on setbacks and effective floor counts.
import { windowByte } from "../../render/DrawnWalls.ts";
import { lightCodes } from "../../render/WindowLights.ts";
import type { Level } from "./Build.ts";
import { clamp, type Footprint } from "./Plan.ts";

const walls = {
  brownstone: [0x995e46, 0xb37750, 0x905b44, 0xc18663, 0xae6349, 0x8c4f3c],
  rowhouse: [0xbb624d, 0xab5641, 0xc97e58, 0xa95c49, 0xc39a72, 0xb3694e, 0xca866d],
  tenement: [0xb45943, 0xc87854, 0xc99568, 0x995342, 0xd5ac81, 0xad6454, 0xcb744c, 0xe0b78b, 0xb2715a],
  loft: [0xeadcc4, 0xd3c4ac, 0xbc745f, 0xe7cfaa, 0xc4cac2, 0xc6a58a, 0xddd1bc, 0xd9d1c6],
  prewar: [0xab694e, 0xd0af89, 0xe6c9a4, 0xb68065, 0xcc956a, 0xb06e55, 0xa65e4a, 0xd0a783],
  deco: [0xdac7a5, 0xe3c39f, 0xc8ac87, 0xbb9672, 0xc8b79c, 0xe4cfb1],
  slab: [0xb98161, 0xc69874, 0xccad83, 0xa06752, 0xc2835b, 0xd4be9e, 0xc4664d],
  modern: [0xc5b59b, 0xbfbdb1, 0xe1cfb5, 0xd7d3c9, 0x8e9fa4, 0x949083, 0xc5a68c],
  glass: [0x86acbe, 0x658ba0, 0x9fbec7, 0x6d919f, 0x7995a6, 0x8cb0b4, 0x446679],
  warehouse: [0x966551, 0xbc7350, 0xbbb4a8, 0xb98666, 0xc2a481, 0x985c48],
  civic: [0xd1b99b, 0xd8c299, 0xba805d, 0xbb9177, 0xe2d0ae, 0xb57461],
  chapel: [0xb99d80, 0xc8b797, 0xb47755, 0x8e6555, 0xa17962],
  utility: [0x8d7762, 0x85969a, 0xa67e65, 0xb38160, 0x879797, 0x968b78],
};
export type Kind = keyof typeof walls;
const named: Record<string, number> = {
  beige: 0xd9c39f, white: 0xebe6da, black: 0x343c43, red: 0xb3523c, brown: 0x90604a, darkbrown: 0x654537,
  yellow: 0xe2b86f, tan: 0xc8a886, grey: 0x9a9c96, gray: 0x9a9c96, green: 0x5e897b,
  blue: 0x658da9, silver: 0xb8c3c5, lightgrey: 0xc5c5bc, darkgrey: 0x565a5b, orange: 0xcc7845,
  lightbrown: 0xc39172, pink: 0xd69b87, brick: 0xad5e48, cream: 0xe3d0ab, sandstone: 0xd5b996,
  lightblue: 0x92bdce, darkred: 0x823f33, darkgray: 0x525b5e, lightgray: 0xc7c7be,
};
export function paintOf(text?: string): number | undefined {
  if (!text) return;
  const code = text.toLowerCase().split(";")[0]!.replace(/[ _-]/g, "");
  if (/^#[0-9a-f]{6}$/.test(code)) return parseInt(code.slice(1), 16);
  if (/^#[0-9a-f]{3}$/.test(code)) return parseInt(code.slice(1).replace(/./g, "$&$&"), 16);
  return Object.hasOwn(named, code) ? named[code] : undefined;
}
export function mix(a: number, b: number, t: number) {
  const v = (i: number) => Math.round((a >> i & 255) * (1 - t) + (b >> i & 255) * t) << i;
  return v(16) | v(8) | v(0);
}

// Match the warm low buildings and cool skyline of the day map. Use the
// whole building's height so its setbacks never change the base tone.
export function mapPaint(z: Level, height: number) {
  const base = mix(0xfffdf9, 0xceddea, clamp(0, (height - 10) / 180, 1));
  const tint = { 15: 0.055, 16: 0.095, 17: 0.15 }[z];
  const contrast = { 15: 0.16, 16: 0.28, 17: 0.44 }[z];
  return {
    surface(rgb: number) {
      // A little more contrast on ironwork, cornices and entrance frames.
      const light = ((rgb >> 16) + 2 * (rgb >> 8 & 255) + (rgb & 255)) / 4;
      const accent = clamp(0, (100 - light) / 64, 1);
      return mix(base, rgb, tint * (1 + 1.6 * accent));
    },
    glass: (rgb: number) => mix(base, rgb, contrast),
  };
}
const pick = (v: number[], seed: number) => v[seed % v.length]!;
const officeUse = /^(office|commercial|retail|hotel|industrial|warehouse|supermarket|bank)$/;

function family(v: Footprint, year: number, levels: number): Kind {
  const t = v.tags, use = t.building || "", tax = v.city?.use ?? "";
  const material = t["building:material"];
  const district = v.city?.district?.toLowerCase() ?? "";
  const loft = /soho|tribeca|noho|gansevoort|ladies' mile/.test(district.replace(/-/g, ""));
  if (/^(roof|pavilion|shed|guardhouse|kiosk|ventilation_shaft|garage|garages|service|parking|carport|toilets|greenhouse)$/.test(use) ||
      t.amenity === "shelter" || t.man_made === "chimney" || t["building:part"] === "roof" || v.area < 12 || v.height < 3.1) return "utility";
  if (/^(church|synagogue|chapel|cathedral|religious|mosque)$/.test(use) || t.amenity === "place_of_worship") return "chapel";
  if (material === "glass" || material === "mirror") return "glass";
  if (/^(school|museum|civic|college|university|fire_station|public|library|government|theatre|station|train_station)$/.test(use) ||
      /^(W|Y|M)/.test(tax) || t.amenity === "school") return year > 1985 ? "modern" : "civic";
  if (t["building:architecture"] === "art_deco" || (year >= 1915 && year <= 1945 && levels >= 13)) return "deco";
  if (levels <= 10 && year < 1935 && (loft || (v.area > 180 && /^(O|L|K|F|E)/.test(tax)))) return "loft";
  if (/^(warehouse|industrial|works|construction|transportation)$/.test(use) || (levels <= 3 && (/^(E|F|G)/.test(tax) || v.area > 1200)))
    return "warehouse";
  if (year < 1938) {
    if (levels <= 4 && v.area < 235) return /brownstone|sandstone/.test(material ?? "") ||
      (/chelsea|gramercy|stuyvesant|murray hill/.test(district) && year >= 1845) ? "brownstone" : "rowhouse";
    if (levels <= 7 && v.area < 420) return "tenement";
    return levels > 15 ? "deco" : "prewar";
  }
  if (material === "brick" || /^C/.test(tax) || (levels > 5 && year < 1985 && !officeUse.test(use) && !/^O/.test(tax))) return "slab";
  if (year >= 1946 && (officeUse.test(use) || /^O/.test(tax) || levels > 25) && levels >= 8 &&
      !["concrete", "stone", "brick"].includes(material ?? "")) return "glass";
  return "modern";
}

// Room pitch and opening fraction within each grid cell.
const grids: Record<Kind, [number, number, number]> = {
  brownstone: [2.45, 0.5, 0.64], rowhouse: [2.35, 0.49, 0.62], tenement: [2.18, 0.51, 0.56],
  loft: [2.85, 0.69, 0.72], prewar: [2.48, 0.52, 0.54], deco: [2.04, 0.53, 0.61],
  slab: [2.82, 0.60, 0.46], modern: [2.78, 0.68, 0.64], glass: [2.02, 0.8, 0.77],
  warehouse: [3.3, 0.76, 0.58], civic: [3.08, 0.52, 0.66], chapel: [3.84, 0.41, 0.75], utility: [4, 0, 0],
};

export function design(v: Footprint) {
  const t = v.tags;
  const seed = Math.imul(Number(v.osm.split("/")[1]), 0x9e3779b1) >>> 0;
  const year = Number.parseInt(t.start_date ?? t.construction_date ?? "") || v.city?.year || (v.height > 55 ? 1972 : 1910);
  const nominal = Number(t["building:levels"]) || v.city?.floors || 0;
  const height = v.height - v.min;
  const levels = Math.max(1, Math.round(nominal && height / nominal >= 2.1 && height / nominal < 6.2 ?
    nominal : height / (year < 1945 ? 3.45 : 3.18)));
  const kind = family(v, year, levels);
  const office = officeUse.test(t.building ?? "") || /^O/.test(v.city?.use ?? "") || kind === "glass" || kind === "loft";
  const store = !["utility", "civic", "chapel", "warehouse", "brownstone", "rowhouse"].includes(kind) &&
    (!!t.shop || v.city?.land === 4 || v.city?.land === 5 || /^(C7|K|S|R5)/.test(v.city?.use ?? "") || kind === "loft" || (kind === "tenement" && year < 1900 && seed % 3 !== 1));
  const clay = kind === "tenement" && year < 1890 || kind === "rowhouse" && year < 1915;
  const suggested = clay ? pick([0xac5443, 0xb85c4b, 0x9e5846, 0x994e40, 0xbf7361], seed >>> 4) : pick(walls[kind], seed >>> 3);
  const wall = paintOf(t["building:colour"] ?? t["building:color"]) ?? suggested;
  const curtain = kind === "glass", old = year < 1945 || kind === "tenement";
  const sky = pick([0x618396, 0x748ea5, 0x718fa0, 0x51809f, 0x698d97, 0x799eb1], seed >>> 7);
  const bright = (wall >> 16 & 255) + (wall >> 8 & 255) + (wall & 255) >= 393;
  const panel = bright ? mix(sky, 0x173653, 0.33) : mix(sky, 0xbed4de, 0.29);
  const pane = curtain ? mix(panel, wall, 0.21) : pick([0x39546a, 0x436178, 0x465e70, 0x3d5361, 0x506b7b], seed >>> 8);
  const trim = curtain ? mix(wall, 0xdef3ff, 0.35) : mix(wall, 0xffedcf, kind === "loft" ? 0.48 : 0.57);
  const edge = mix(wall, old ? 0x382f2e : 0x213747, kind === "deco" ? 0.35 : 0.70);
  const rooftop = pick([0xa79c8d, 0x8c8580, 0x85796e, 0xa59482, 0x938879, 0xb4a894, 0xb9af9d, 0x898c8e], seed >>> 9);
  const roof = paintOf(t["roof:colour"] ?? t["roof:color"]) ?? (kind === "chapel" ? pick([0x57857a, 0x6b625d, 0x584d45], seed) :
    mix(wall, rooftop, curtain ? 0.95 : 0.83));
  const [pitch, width, windowHeight] = grids[kind];
  const arch = kind === "chapel" || (kind === "loft" || kind === "tenement" || kind === "civic") && seed % 5 === 0;
  const shape = width ? windowByte(width, windowHeight, arch) : 0;
  const storey = clamp(2.64, height / levels, 5.8);
  return { kind, year, seed, wall, trim, edge, pane, roof, shape, pitch, storey, levels, arch, store, curtain, old,
    lamp: office ? lightCodes.office : lightCodes.home };
}
export type Design = ReturnType<typeof design>;
