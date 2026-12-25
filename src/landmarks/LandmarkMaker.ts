// The rules of making a landmark of a building: what it is named (its name, its address, the nearest
// named street with a number, "Landmark N") and the parts standing in it that it is made whole with.

import type { OsmBuilding } from "../osm/OsmBuilding.ts";
import type { TileOsm } from "../osm/TileOsm.ts";
import { nextName, type LandmarkEntry } from "./LandmarkFolders.ts";

/** The landmark's name, numbered among the tile's `existing` when the building has neither name nor address. */
export function landmarkName(osm: TileOsm, building: OsmBuilding, existing: readonly LandmarkEntry[]): string {
  const own = building.name ?? building.address;
  if (own !== undefined) return own;
  const number = nextName([...existing]).slice("Landmark ".length);
  const street = osm.nearestStreet(building.centroid);
  return street !== undefined ? `${street} ${number}` : `Landmark ${number}`;
}

/** The building and the parts standing in it that no landmark holds yet (`held`). */
export function withParts(osm: TileOsm, building: OsmBuilding, held: (id: string) => boolean): OsmBuilding[] {
  return [building, ...osm.buildings.filter((p) => p.isPart && !held(p.id) && building.contains(p.middle))];
}
