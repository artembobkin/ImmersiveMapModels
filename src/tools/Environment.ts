// What the tools work with, handed in by the command (`cli/`): the files of
// the building's folder, the imaging and the renders, its photos and the
// map's data round it.

import type { Imaging } from "../imaging/Images.ts";
import type { TileKey } from "../map/TileGrid.ts";
import type { FeatureCollection } from "../osm/TileOsm.ts";
import type { PhotoStore } from "../photos/PhotoStore.ts";
import type { Files } from "../project/Files.ts";
import type { ModelRenderer } from "../render/GpuRenderer.ts";
import type { FoundReferences } from "./FoundStore.ts";

export interface Environment {
  files: Files;
  imaging: Imaging;
  /** The GPU renderer, null without one. */
  renderer(): Promise<ModelRenderer>;
  photos: PhotoStore;
  /** A tile's OSM cut as the site gives it. */
  tileCut(tile: TileKey): Promise<FeatureCollection | null>;
  /** The palette of a place as the site gives it. */
  paletteAt(lat: number, lon: number): Promise<unknown>;
  /** What was decided of the photos found before. */
  foundReferences: FoundReferences;
}
