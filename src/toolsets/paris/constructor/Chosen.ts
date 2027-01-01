// Which houses are shown from very far, at zooms 12 and 11. There a house is a few pixels and a city has tens of
// thousands, so only some are drawn, larger than they are: the largest house of each square of a grid laid over the
// world. Every house finds out by itself whether it is that one, so models made one by one agree. It is drawn of its
// zoom 13 model, under 50 triangles.

import { enlargedFiles, storeLarger, type FarZoom } from "../../../archive/Larger.ts";
import { signedArea, type P2 } from "../../../generator/Vec.ts";
import type { Finished } from "../../Toolset.ts";

export const farFiles: readonly string[] = Object.values(enlargedFiles);

/** Of each far zoom: a side of its grid's squares in metres, and how many times its size a house is there. */
export const grids: Readonly<Record<FarZoom, { side: number; times: number }>> = { 12: { side: 180, times: 2 }, 11: { side: 360, times: 4 } };
/** The ground a house covers, in square metres: a smaller one is a shed, and a larger one no house. */
const least = 120, most = 4000;

/** A house by its outline, in metres about a centre at longitude and latitude. */
function houseOf(ring: readonly P2[], [lon, lat]: readonly [number, number]): { area: number; square(side: number): string } {
  const middle = (v: readonly number[]) => (Math.min(...v) + Math.max(...v)) / 2;
  const y = lat * 110_574 + middle(ring.map((p) => p.y));
  // As wide as at the middle of its own row of squares, so that all houses of a row count alike.
  const across = (side: number) => 111_320 * Math.cos(((Math.floor(y / side) + 0.5) * side * Math.PI) / 180 / 110_574);
  const east = lon + middle(ring.map((p) => p.x)) / (111_320 * Math.cos((lat * Math.PI) / 180));
  return { area: Math.round(Math.abs(signedArea(ring)) / 2), square: (side) => `${Math.floor(y / side)}/${Math.floor((east * across(side)) / side)}` };
}

/** Whether a house is the one shown of its square: no other there is larger. */
export function isShown(own: readonly P2[], others: readonly (readonly P2[])[], centre: readonly [number, number], side: number): boolean {
  const it = houseOf(own, centre), square = it.square(side);
  if (it.area < least || it.area > most) return false;
  return others.every((ring) => {
    const other = houseOf(ring, centre);
    return other.area <= it.area || other.area > most || other.square(side) !== square;
  });
}

/** Of each far zoom, how many times its size a whole block is there, and of how many squares each way one is shown: a block is large by itself. */
export const blocks: Readonly<Record<FarZoom, { side: number; times: number; each: readonly [number, number] }>> = { 12: { side: 180, times: 1.25, each: [1, 2] }, 11: { side: 180, times: 1.6, each: [2, 2] } };

/** Whether a block is shown: it stands in a square that is, in a pattern over the whole map. */
export function isBlockShown(own: readonly P2[], centre: readonly [number, number], zoom: FarZoom): boolean {
  const { side, each } = blocks[zoom], [row, column] = houseOf(own, centre).square(side).split("/").map(Number) as [number, number];
  return each[0] === 1 ? (row + column) % each[1] === 0 : row % each[0] === 0 && column % each[1] === 0;
}

export async function storeChosen(of: Finished): Promise<void> {
  if (of.block) return storeLarger(of, 13, Object.fromEntries(([12, 11] as const).filter((zoom) => isBlockShown(of.outline, of.centre, zoom)).map((zoom) => [zoom, blocks[zoom].times])));
  const others = (await of.around(grids[11].side + 60)).buildings;
  await storeLarger(of, 13, Object.fromEntries(([12, 11] as const).filter((zoom) => isShown(of.outline, others, of.centre, grids[zoom].side)).map((zoom) => [zoom, grids[zoom].times])));
}
