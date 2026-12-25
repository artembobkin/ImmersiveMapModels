// The palettes of the whole world, ready before any tile is chosen, and which one a place takes.
//
// `palettes.json` holds them by name: the editor's own five (Common,
// Moscow, Indonesia, New York, San Francisco) and one a region of building
// tradition, each the landmark colours set over the defaults and the
// region's own materials added. `regions.json` says which a place takes:
// the first of its boxes holding it (a city's, or a part of a country's),
// else its country's, else Common. The country comes from `countries.bin`,
// a grid of 0.1 degree cells made of Natural Earth's countries by
// `scripts/palettes/make_countries.py`, so the page needs no server and no
// polygons for it.

import { readFile } from "node:fs/promises";
import type { PaletteFile } from "../Palette.ts";
import codes from "./countries.json";
import palettes from "./palettes.json";
import regions from "./regions.json";

const columns = 3600;
const rows = 1800;
const cell = 0.1;

/** The grid of countries: for a place, the ISO 3166 alpha-2 code of its country, or null at sea. */
export class CountryGrid {
  /** Where each run starts, in cells, and the country's number over it. */
  private readonly starts: Uint32Array;
  private readonly numbers: Uint8Array;

  /** From the bytes of countries.bin: runs of a byte the number and two bytes the length. */
  constructor(bytes: Uint8Array) {
    const count = Math.floor(bytes.length / 3);
    this.starts = new Uint32Array(count);
    this.numbers = new Uint8Array(count);
    let at = 0;
    for (let i = 0; i < count; i++) {
      this.starts[i] = at;
      this.numbers[i] = bytes[i * 3]!;
      at += bytes[i * 3 + 1]! | (bytes[i * 3 + 2]! << 8);
    }
    if (at !== columns * rows) throw new Error(`The country grid holds ${at} cells, not ${columns * rows}`);
  }

  countryAt(latitude: number, longitude: number): string | null {
    const row = Math.min(rows - 1, Math.max(0, Math.floor((90 - latitude) / cell)));
    const column = ((Math.floor((longitude + 180) / cell) % columns) + columns) % columns;
    const index = row * columns + column;
    // The last run starting at or before the cell.
    let low = 0, high = this.starts.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.starts[middle]! <= index) low = middle + 1;
      else high = middle;
    }
    const number = this.numbers[low - 1] ?? 0;
    return number === 0 ? null : ((codes as string[])[number - 1] ?? null);
  }
}

interface Region {
  palette: string;
  box: number[];
  countries?: string[];
}

const table = palettes as Record<string, { about: string; colours: Record<string, string>; extra: string[][] }>;

/** The names of the world's palettes. */
export const worldPaletteNames: readonly string[] = Object.keys(table);

/** The palette of a name, as a palette file, or undefined for a name the base has not. */
export function worldPalette(name: string): PaletteFile | undefined {
  const found = table[name];
  if (!found) return undefined;
  return { name, colours: { ...found.colours }, extra: found.extra.map((c) => [c[0]!, c[1]!] as const) };
}

/** What a palette is for, a line. */
export function worldPaletteAbout(name: string): string {
  return table[name]?.about ?? "";
}

/** The name of the palette a place takes. */
export function worldPaletteAt(latitude: number, longitude: number, grid: CountryGrid): string {
  const country = grid.countryAt(latitude, longitude);
  for (const region of regions.boxes as Region[]) {
    const [west, south, east, north] = region.box as [number, number, number, number];
    if (longitude < west || longitude > east || latitude < south || latitude > north) continue;
    if (region.countries && (country === null || !region.countries.includes(country))) continue;
    return region.palette;
  }
  return (country && (regions.countries as Record<string, string>)[country]) || regions.fallback;
}

let loading: Promise<CountryGrid> | null = null;

/** The grid, read once. */
export function countryGrid(): Promise<CountryGrid> {
  loading ??= readFile(new URL("./countries.bin", import.meta.url)).then((b) => new CountryGrid(new Uint8Array(b)));
  return loading;
}
