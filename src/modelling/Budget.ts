// What a model may weigh, in triangles, at each zoom of the map: the same for every building, and
// never more. A tile a zoom farther out has four times the buildings, each on a quarter of the pixels,
// so the tiles of every zoom weigh alike. What they are held against is 7 MB a tile over the network,
// for a whole city modelled. These are the most a building may have, not what it should: an ordinary
// one needs less. A widely known building, which people are sure to look at closely, has 16,000 at the
// closest zoom, and 300 at zoom 13, where 50 are too few for a silhouette it is known by, a
// lattice tower's legs, platforms and spire: there are a few such buildings in a tile and they weigh next to
// nothing. The person says which building is one (`known_building`).

import type { ModelZoom } from "../archive/ModelZooms.ts";

export const budget: Readonly<Record<ModelZoom, number>> = { 13: 50, 14: 750, 15: 3000, 16: 12_000 };

/** The most of a widely known building, at the closest zoom and at the farthest. Between them it has what every building has. */
export const knownBudget: Readonly<Record<ModelZoom, number>> = { ...budget, 13: 300, 16: 16_000 };

/** The most a model may have at a zoom. */
export const budgetOf = (zoom: ModelZoom, known = false): number => (known ? knownBudget : budget)[zoom];

/** What a model is over at a zoom, in words. Null when it may be on the map. */
export const overweight = (triangles: number, zoom: ModelZoom, known = false): string | null =>
  triangles > budgetOf(zoom, known) ? `${triangles} triangles, over the ${budgetOf(zoom, known)} of zoom ${zoom}` : null;

/** The most vertices a model may have at a zoom: the map's tiles number them in two bytes, and the baker refuses more. */
export const mostVertices = 65_535;

/**
 * Whether a part is taken into the closest model: what it makes is within the most, or lighter than what was there, so
 * that a model made when more was allowed can be brought down a part at a time.
 */
export const partFits = (triangles: number, before: number, known = false): boolean => triangles <= budgetOf(16, known) || triangles < before;
