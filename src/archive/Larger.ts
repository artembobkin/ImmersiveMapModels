// A model drawn larger than it is at zooms 12 and 11, where a building is a few pixels: a piece for each beside the
// other zooms', in a file of its own. Which models are, and how many times their size, is for a toolset to say.

import type { Palette } from "../palette/Palette.ts";
import type { Files } from "../project/Files.ts";
import { bakeFaces, loadArchiveWasm } from "./ArchiveWasm.ts";
import { modelFile, type ModelZoom } from "./ModelZooms.ts";
import { pieceFaces, pieceInputs, tileOf } from "./Pieces.ts";

export const farZooms = [12, 11] as const;
export type FarZoom = (typeof farZooms)[number];

export const enlargedFiles: Readonly<Record<FarZoom, string>> = { 12: "pieces/z12.tile", 11: "pieces/z11.tile" };

/** The zoom of the map's tiles that a building's id is told by. */
const replacedZoom = 15;

/** The far zooms' pieces written out of the model of zoom `from`, and those no longer wanted taken away. */
export async function storeLarger({ files, folder, palette, models }: { files: Files; folder: string; palette: Palette; models: ReadonlyMap<ModelZoom, Uint8Array> }, from: 13 | 14, times: Partial<Record<FarZoom, number>>): Promise<void> {
  const glb = models.get(from);
  if (!glb) throw new Error(`The model has no zoom ${from} to enlarge.`);
  const { source, meshes: _, ...options } = await pieceInputs(files, folder, new Map([[from, glb]]));
  const m = farZooms.some((zoom) => times[zoom]) ? pieceFaces(source, glb, palette, modelFile(from), { ...options, zoom: from }) : null;
  await loadArchiveWasm();
  for (const zoom of farZooms) {
    const by = times[zoom];
    if (!m || !by) {
      await files.remove(`${folder}${enlargedFiles[zoom]}`);
      continue;
    }
    const tile = tileOf(source.latitude, source.longitude, zoom);
    await files.write(`${folder}${enlargedFiles[zoom]}`, bakeFaces(zoom, tile.x, tile.y, source.id, source.latitude, source.longitude, replacedZoom, [...new Set(source.replaces)],
      m.positions.map((v) => v * by), m.normals, m.colours, m.shades, m.lights, m.walls, m.windows, m.glass, m.table, new Float32Array()), "application/octet-stream");
  }
}
