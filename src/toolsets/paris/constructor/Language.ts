// The language of an ordinary building of Paris: what the agent says of one, and what is taken where it says
// nothing. It is said in words, storey by storey from the ground up, and never in solids.

import type { Site } from "./Site.ts";
import type { Style } from "./Style.ts";

/** What each storey is: its height in metres, its windows (the share of a bay they take, their foot and height), and what runs along it. */
export interface Storey {
  name: string;
  high: number;
  wide: number;
  sill: number;
  tall: number;
  /** A balcony: along the whole front, or none. */
  balcony?: boolean;
  /** Its balcony is a pale parapet, and not iron. */
  pale?: boolean;
  /** Its wall is of another material: a shop's front or the base's darker stone. */
  wall?: "shop" | "base";
}

export const storeyWords: Readonly<Record<string, Omit<Storey, "name"> & { told: string }>> = {
  shop: { told: "ground floor of shops: a coloured front with wide panes", high: 4.4, wide: 0.78, sill: 0.5, tall: 2.9, wall: "shop" },
  base: { told: "ground floor of dressed stone, a tone darker, with windows", high: 4.2, wide: 0.44, sill: 1.1, tall: 2.3, wall: "base" },
  hall: { told: "glazed ground floor of a modern building", high: 3.8, wide: 0.9, sill: 0.3, tall: 2.9, wall: "base" },
  mezzanine: { told: "low storey over the ground floor", high: 2.9, wide: 0.44, sill: 0.6, tall: 1.7 },
  noble: { told: "main storey: the tallest windows and a balcony along the front", high: 3.9, wide: 0.46, sill: 0.3, tall: 2.9, balcony: true },
  plain: { told: "storey of tall windows", high: 3.3, wide: 0.44, sill: 0.45, tall: 2.3 },
  balcony: { told: "plain storey with a balcony along the front, as the last one under a Paris cornice has", high: 3.3, wide: 0.44, sill: 0.4, tall: 2.35, balcony: true },
  low: { told: "low storey with small windows, of an old or a back building", high: 2.9, wide: 0.4, sill: 0.8, tall: 1.5 },
  wide: { told: "storey of wide windows, of the 1930s and after", high: 3, wide: 0.7, sill: 0.8, tall: 1.6 },
  loggia: { told: "modern storey of wide windows with a balcony along the front", high: 3, wide: 0.78, sill: 0.3, tall: 2.2, balcony: true, pale: true },
  band: { told: "modern storey whose windows run on as one band", high: 3.1, wide: 0.94, sill: 0.9, tall: 1.6 },
};

export const roofWords = {
  mansard: "steep slate or zinc side with dormers, a low top over it: what most have",
  double: "the same with two storeys in it, the upper without dormers",
  zinc: "low zinc roof behind the cornice, no dormers",
  terrace: "a last storey set back from the front, flat on top: the 1930s and after",
  flat: "flat with a parapet: modern",
} as const;
export type Roof = keyof typeof roofWords;

export const cornerWords = { plain: "as the map has it", cut: "cut across, as at most crossings", dome: "a round turret with a dome on the building's most open corner" } as const;
export type Corner = keyof typeof cornerWords;

const sideWords = ["street", "court", "party"] as const;
export type Side = (typeof sideWords)[number];

/** A building as it is to be built. */
export interface Spec {
  storeys: Storey[];
  roof: Roof;
  corner: Corner;
  /** A window and the wall to the next, in metres. */
  bay: number;
  wall: string;
  /** The ledges, the cornice and the frames. */
  trim: string;
  /** Bow windows on each street front. */
  bows: number;
  shop: string;
  slate: string;
  chimneys: boolean;
  /** Built as a toy of itself (`Style.toy`). */
  toy: boolean;
  /** Sides the map tells wrongly, by the wall's number. */
  sides: ReadonlyMap<number, Side>;
}

/** A toy's storey stands for about three true ones. */
export const toyHigh = 3;

/** What the agent said, each word checked, and the rest as such a building has it. */
export function read(given: Record<string, unknown>, site: Site, colour: (c: unknown, what: string) => string, style: Style): Spec {
  const known = ["storeys", "roof", "corner", "bay", "wall", "shop", "slate", "chimneys", "sides", "height", ...(style.bows ? ["bows"] : [])];
  for (const key of Object.keys(given)) if (!known.includes(key)) throw new Error(`building: there is no \`${key}\`. It takes ${known.join(", ")}`);
  const one = <T extends string>(key: string, words: Readonly<Record<T, string>>, otherwise: T): T => {
    const v = given[key];
    if (v === undefined) return otherwise;
    if (typeof v !== "string" || !(v in words)) throw new Error(`building: ${key} is one of ${Object.keys(words).join(", ")}, got ${JSON.stringify(v)}`);
    return v as T;
  };
  const number = (key: string, least: number, most: number): number | undefined => {
    const v = given[key];
    if (v === undefined) return undefined;
    if (typeof v !== "number" || !(v >= least && v <= most)) throw new Error(`building: ${key} is ${least} to ${most} metres, got ${JSON.stringify(v)}`);
    return v;
  };
  const said = given["storeys"];
  const mansard = given["roof"] === undefined || given["roof"] === "mansard";
  let names: string[], usual = style.usual(site, site.levels, mansard);
  if (typeof said === "string") names = said.trim().split(/\s+/);
  else if (said === undefined || (typeof said === "number" && Number.isInteger(said) && said >= 1 && said <= 40)) {
    if (said !== undefined) usual = style.usual(site, said, mansard);
    names = usual.storeys;
  }
  else throw new Error("building: storeys is how many there are, or their words from the ground up, \"shop noble plain plain balcony\"");
  const storeys = names.flatMap((name): Storey[] => {
    // `plain*3` is three of them.
    const [, word = "", times = "1"] = /^([a-z]+)(?:\*(\d{1,2}))?$/.exec(name) ?? [];
    const storey = storeyWords[word];
    if (!storey) throw new Error(`building: no storey ${JSON.stringify(name)}. The words: ${Object.keys(storeyWords).join(", ")}, and plain*3 for three`);
    return Array.from({ length: Number(times) }, () => ({ name: word, ...storey, ...(style.toy ? { high: storey.high * toyHigh, sill: storey.sill * toyHigh, tall: storey.tall * 2.7, wide: Math.max(storey.wide, 0.52), balcony: false } : {}) }));
  });
  if (!storeys.length || storeys.length > 45) throw new Error("building: 1 to 45 storeys");
  const modern = storeys.some((s) => ["loggia", "band", "wide", "hall"].includes(s.name));
  const roof = one("roof", roofWords, said === undefined || typeof said === "number" ? usual.roof ?? (modern ? "flat" : storeys.length <= 2 || (!site.onStreet && storeys.length <= 4) ? "zinc" : "mansard") : modern ? "flat" : storeys.length <= 2 || (!site.onStreet && storeys.length <= 4) ? "zinc" : "mansard");
  const height = number("height", 3, 200);
  if (height !== undefined) {
    const sum = storeys.reduce((s, x) => s + x.high, 0), by = height / sum;
    if (by < 0.7 || by > 1.4) throw new Error(`building: these storeys are ${sum.toFixed(1)} m high up to the cornice and cannot be ${height}. Say other storeys`);
    for (const s of storeys) { s.high *= by; s.sill *= by; s.tall *= by; }
  }
  if (height === undefined && usual.height !== undefined && typeof said !== "string") {
    const by = usual.height / storeys.reduce((s, x) => s + x.high, 0);
    for (const s of storeys) { s.high *= by; s.sill *= by; s.tall *= by; }
  }
  const sides = new Map<number, Side>();
  for (const [wall, side] of Object.entries((given["sides"] ?? {}) as Record<string, unknown>)) {
    if (!/^\d+$/.test(wall) || Number(wall) >= site.outer.length || !sideWords.includes(side as Side)) throw new Error(`building: sides is {wall's number: ${sideWords.join(" | ")}}, the walls 0 to ${site.outer.length - 1}`);
    sides.set(Number(wall), side as Side);
  }
  const pick = (key: string, from: readonly string[], n: number): string => (given[key] === undefined ? from[Math.floor(site.seed(n) * from.length)]! : colour(given[key], `building: ${key}`));
  const bows = given["bows"];
  if (bows !== undefined && !(typeof bows === "number" && Number.isInteger(bows) && bows >= 0 && bows <= 4)) throw new Error("building: bows is how many bow windows each street front has, 0 to 4");
  const wall = given["wall"] === undefined && usual.wall && !modern ? usual.wall : pick("wall", modern ? style.modernWalls : style.stones, 2);
  return {
    storeys, roof, sides, wall, toy: !!style.toy,
    trim: style.toy ? "lm_soft_white" : wall.endsWith("brick") ? "lm_soft_cream" : wall,
    bows: bows ?? (modern ? 0 : usual.bows ?? 0),
    corner: one("corner", cornerWords, "plain"),
    bay: number("bay", 2, 12) ?? (style.toy ? 6.3 : modern ? 3.9 : 3.5) + 0.3 * site.seed(1),
    shop: pick("shop", style.shops, 3), slate: pick("slate", style.slates, 4),
    chimneys: given["chimneys"] === undefined ? !modern : given["chimneys"] === true,
  };
}

