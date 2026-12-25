// A tile's palette: the one its palette.json names (its place's of the
// world's base, written when the tile was prepared), else the project's
// own config/palette.json.

import { readJSON, type Files } from "../project/Files.ts";
import { Palette } from "./Palette.ts";

export async function tilePalette(files: Files, z: number, x: number, y: number): Promise<Palette> {
  const remembered = await readJSON<{ name?: unknown }>(files, `tiles/${z}/${x}/${y}/palette.json`);
  const read = async (path: string, fallback: string) => {
    const data = await files.read(path);
    return data ? Palette.readFile(new TextDecoder().decode(data), fallback) : undefined;
  };
  if (typeof remembered?.name === "string") {
    const file = await read(`config/palettes/${remembered.name}.json`, remembered.name);
    if (file) return Palette.from(file);
  }
  return Palette.from(await read("config/palette.json", "palette"));
}
