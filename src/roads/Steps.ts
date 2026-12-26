// The whole steps a road tile counts places in: its side is 49,152 of them
// with 8,192 more beyond each edge, so that a pier or a rail may stand over
// the edge, and an edge itself falls on a step of both tiles beside it.
// Heights are whole centimetres over the map's plane.

import type { Plane } from "./Plane.ts";

export const sideSteps = 49_152, beyondSteps = 8_192;

export function steps(plane: Plane, tile: { zoom: number; x: number; y: number }, p: readonly [x: number, y: number, height: number]): [number, number, number] {
  const [x, y] = plane.grid(tile.zoom, p[0], p[1]), of = (k: number) => {
    const s = Math.round(k * sideSteps) + beyondSteps;
    if (s < 0 || s > 65_535) throw new Error("a place too far beyond its tile");
    return s;
  };
  return [of(x - tile.x), of(y - tile.y), Math.round(p[2] * 100)];
}
