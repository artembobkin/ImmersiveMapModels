// What the tools work with, handed in by the command (`cli/`): the files of
// the building's folder, the imaging and the renders, its photos and the
// map's data round it.

import type { Imaging } from "../imaging/Images.ts";
import type { FeatureCollection } from "../osm/TileOsm.ts";
import type { PhotoStore } from "../photos/PhotoStore.ts";
import type { Files } from "../project/Files.ts";
import type { ModelRenderer } from "../render/GpuRenderer.ts";

export interface Environment {
  files: Files;
  imaging: Imaging;
  /** The GPU renderer, null without one. */
  renderer(): Promise<ModelRenderer>;
  photos: PhotoStore;
  /** The map's data the project was begun with; null when it was given none. */
  map(): Promise<FeatureCollection | null>;
  /** A file the agent names, anywhere on this computer. */
  open(path: string): Promise<Uint8Array>;
}
