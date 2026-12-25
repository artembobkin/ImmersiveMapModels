// Whether a building's tags are a monument's.

import type { Tags } from "../osm/OsmBuilding.ts";

export const BuildingNote = {
  /** A statue, a memorial with a figure (not a plaque), a sculpture, an obelisk. */
  isMonument(tags: Tags): boolean {
    if (tags["historic"] === "monument" || tags["man_made"] === "obelisk") return true;
    if (tags["historic"] === "memorial") {
      return !["plaque", "blue_plaque", "stolperstein", "stone", "plate", "bench", "tree"].includes(tags["memorial"] ?? "");
    }
    if (tags["tourism"] === "artwork") {
      return ["statue", "sculpture", "bust", "installation", "monument", "stone"].includes(tags["artwork_type"] ?? "");
    }
    return false;
  },
};
