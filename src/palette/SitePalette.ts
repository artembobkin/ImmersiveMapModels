// The palette a building is modelled with: its place's, asked of the site and kept in the building's folder, so
// that its colours stay the same from its first part to the last. `start` asks for it anew.

import { readJSON, writeJSON, type Files } from "../project/Files.ts";
import { Palette } from "./Palette.ts";

/** Asks the site for the palette of a place. */
export type PaletteAt = (lat: number, lon: number) => Promise<unknown>;

const path = "palette.json";

/** The place's palette asked anew and kept. Where the site does not answer, the one kept before stays. */
export async function freshPalette(files: Files, ask: PaletteAt, lat: number, lon: number): Promise<Palette> {
  try {
    const given = await ask(lat, lon), palette = Palette.from(given);
    await writeJSON(files, path, given);
    return palette;
  } catch (e) {
    const kept = await readJSON<unknown>(files, path);
    if (kept) return Palette.from(kept);
    throw e;
  }
}

/** The palette kept, asked for when the building was begun before there was one. */
export async function keptPalette(files: Files, ask: PaletteAt, lat: number, lon: number): Promise<Palette> {
  const kept = await readJSON<unknown>(files, path);
  return kept ? Palette.from(kept) : freshPalette(files, ask, lat, lon);
}
