// What a landmark made of a building is named: its name, its address, the nearest named street with a
// number, "Landmark N".

import type { OsmBuilding } from "../osm/OsmBuilding.ts";
import type { TileOsm } from "../osm/TileOsm.ts";
import { nextName, type LandmarkEntry } from "./LandmarkFolders.ts";

/** What a building is called: its own name, else that of the largest named one standing in it, else its address. */
export function calledOf([whole, ...others]: readonly OsmBuilding[]): string | undefined {
  const named = others.filter((b) => b.name !== undefined).sort((a, b) => b.area - a.area)[0];
  return whole?.name ?? named?.name ?? whole?.address;
}

/** The landmark's name, numbered among the tile's `existing` when the building has neither name nor address. */
export function landmarkName(osm: TileOsm, building: OsmBuilding, existing: readonly LandmarkEntry[], group: readonly OsmBuilding[] = [building]): string {
  const own = calledOf(group);
  if (own !== undefined) return own;
  const number = nextName([...existing]).slice("Landmark ".length);
  const street = osm.nearestStreet(building.centroid);
  return street !== undefined ? `${street} ${number}` : `Landmark ${number}`;
}
