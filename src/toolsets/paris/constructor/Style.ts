// What makes one district's houses other than the next one's: its colours, and what its buildings usually have.
// A toolset of Paris is one of these given to the constructor (`Fabric.ts`).

import type { Roof } from "./Language.ts";
import type { Site } from "./Site.ts";

/** A building nothing is said of, as its district has it. */
export interface Usual {
  /** Its storeys up to the cornice, in words, out of how many it is said or counted to have. */
  storeys: string[];
  roof?: Roof;
  /** Metres up to the cornice, which its storeys are stretched to. */
  height?: number;
  /** Bow windows on each street front. */
  bows?: number;
  wall?: string;
}

export interface Style {
  /** Walls nothing is said of, each as often as it is named. */
  stones: readonly string[];
  modernWalls: readonly string[];
  shops: readonly string[];
  slates: readonly string[];
  /** Whether its houses have bow windows, which the agent may then ask for. */
  bows: boolean;
  /** Houses as toys of themselves: few high storeys with large windows, a plain steep mansard, a plain outline. It is done by
   * proportion and light alone, and takes fewer triangles than a house drawn true. */
  toy?: boolean;
  /** `count` storeys said, or as the map has them. `mansard`: whether the roof may be one, with a storey in it. */
  usual(site: Site, count: number, mansard: boolean): Usual;
}

/** The storeys most houses of Paris go by, `shops` the share with shops under them on a street. */
export function housefront(site: Site, count: number, shops: number): string[] {
  if (count <= 3) return ["base", ...Array<string>(Math.max(0, count - 1)).fill("plain")];
  return [site.onStreet && site.seed(7) < shops ? "shop" : "base", "noble", ...Array<string>(count - 3).fill("plain"), "balcony"];
}

/** A modern block: a glazed ground floor under balconies. */
export const block = (count: number): string[] => ["hall", ...Array<string>(Math.max(1, count - 1)).fill("loggia")];
