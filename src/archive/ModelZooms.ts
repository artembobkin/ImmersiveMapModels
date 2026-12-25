// The zooms a model is made for: a model a zoom, 13, 14, 15 and 16, each made by the agent for it and
// lying in that zoom's tiles alone. A tile holds what its own zoom shows and nothing is looked for in
// another zoom's tiles, by the engines or here: a zoom a model has nothing for shows the building's
// plain box.
//
// How finely the kit draws at a zoom goes by the building's size, so that a
// tower and a house beside it look as detailed as each other. It is also
// what a zoom shows of the models made before, which have three levels of
// detail: they stay on the map as they were until they are modelled again.
// Those with a zoom 14 model had it copied into zoom 13's tiles once
//, straight into the tables and not through `shownOf`.

import { pieceLevels, pieceZooms, type PieceLevel } from "./PieceTile.ts";

/** The zooms a model is made for, the coarsest first. */
export const modelZooms = [13, 14, 15, 16] as const;
export type ModelZoom = (typeof modelZooms)[number];

/** The name a zoom's model is stored under, as the library has named the files since there were three of them. */
export const storedAs: Readonly<Record<ModelZoom, PieceLevel>> = { 13: "z13", 14: "low", 15: "medium", 16: "high" };

/** A zoom's model in a landmark's folder. */
export const modelFile = (zoom: ModelZoom): string => (zoom === 16 ? "model.glb" : `levels/${storedAs[zoom]}.glb`);

/** From this size, in metres, a building is drawn at zoom 14 as a smaller one is at 15, and from twice it at 15 as one is at 16. */
export const largeFrom = 150;

/** How finely a building is drawn at a zoom, `size` being the longest of its sides and its height, in metres: 1 the silhouette, 2 the facades, 3 everything. */
export function drawnAt(zoom: number, size: number): 1 | 2 | 3 {
  if (zoom >= 16) return 3;
  if (zoom === 15) return size >= 2 * largeFrom ? 3 : 2;
  return zoom === 14 && size >= largeFrom ? 2 : 1;
}

/**
 * How finely the kit draws a building at a zoom: as `drawnAt`, but everything at the closest zoom
 * alone. At 15 a model has a quarter of the triangles of 16, which a tower drawn alike at both could
 * not keep to.
 */
export function kitLevel(zoom: ModelZoom, size: number): 1 | 2 | 3 {
  return zoom === 16 ? 3 : (Math.min(2, drawnAt(zoom, size)) as 1 | 2);
}

/** A piece of a landmark: what it is stored as, the tile it lies in at its own zoom. */
export interface PiecePlace { level: PieceLevel; x: number; y: number }
export interface ShownPlace extends PiecePlace { zoom: number }

/**
 * What each zoom of the archive shows of a landmark with these pieces, and in which tile. A model made a zoom at a time,
 * which one for zoom 13 tells, is shown at each zoom by its own piece. One made before that is shown by its size, a
 * level it has not giving way to a coarser one, and not at zoom 13.
 */
export function shownOf(pieces: readonly PiecePlace[], size: number): ShownPlace[] {
  if (pieces.some((p) => p.level === "z13")) return pieces.map((p) => ({ zoom: pieceZooms[p.level], level: p.level, x: p.x, y: p.y }));
  const shown: ShownPlace[] = [], before = { 1: "low", 2: "medium", 3: "high" } as const;
  for (const zoom of [16, 15, 14]) {
    const finest = pieceLevels.indexOf(before[drawnAt(zoom, size)]);
    const piece = pieceLevels.slice(finest).map((level) => pieces.find((p) => p.level === level)).find((p) => p && pieceZooms[p.level] >= zoom);
    if (piece) shown.push({ zoom, level: piece.level, x: piece.x >> (pieceZooms[piece.level] - zoom), y: piece.y >> (pieceZooms[piece.level] - zoom) });
  }
  return shown;
}
