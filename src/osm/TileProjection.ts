// A z15 tile's own metres: X east and Y north from its Mercator centre, at
// the Mercator scale of the centre's latitude, the way the engine's baker
// places a model. The same numbers as TileKit's `Fetch.describe` and
// `Tile.metres`/`lonLat`, so a landmark's outline written here is where
// the editor would write it.

import type { TileKey } from "../map/TileGrid.ts";

const tileExtent = 4096;
const earthCircumference = 40075016.686;

function latitudeOfRow(row: number, z: number): number {
  return (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / 2 ** z))) * 180) / Math.PI;
}

function longitudeOfColumn(column: number, z: number): number {
  return (column / 2 ** z) * 360 - 180;
}

export interface Point {
  x: number;
  y: number;
}

export class TileProjection {
  readonly z: number;
  readonly unitsPerMetre: number;
  /** The tile's side in metres. */
  readonly size: number;
  readonly centre: { latitude: number; longitude: number };
  readonly bounds: { south: number; west: number; north: number; east: number };

  constructor(readonly tile: TileKey, z = 15) {
    this.z = z;
    const lat = latitudeOfRow(tile.y + 0.5, z), lon = longitudeOfColumn(tile.x + 0.5, z);
    this.centre = { latitude: lat, longitude: lon };
    this.unitsPerMetre = (2 ** z * tileExtent) / (earthCircumference * Math.cos((lat * Math.PI) / 180));
    this.size = tileExtent / this.unitsPerMetre;
    this.bounds = {
      south: latitudeOfRow(tile.y + 1, z), west: longitudeOfColumn(tile.x, z),
      north: latitudeOfRow(tile.y, z), east: longitudeOfColumn(tile.x + 1, z),
    };
  }

  metres(latitude: number, longitude: number): Point {
    const n = 2 ** this.z * tileExtent;
    const mx = ((longitude + 180) / 360) * n - this.tile.x * tileExtent;
    const my = ((1 - Math.asinh(Math.tan((latitude * Math.PI) / 180)) / Math.PI) / 2) * n - this.tile.y * tileExtent;
    return { x: (mx - tileExtent / 2) / this.unitsPerMetre, y: (tileExtent / 2 - my) / this.unitsPerMetre };
  }

  /** [longitude, latitude] of a point in the tile's metres. */
  lonLat(p: Point): [number, number] {
    const n = 2 ** this.z * tileExtent;
    const gx = this.tile.x * tileExtent + tileExtent / 2 + p.x * this.unitsPerMetre;
    const gy = this.tile.y * tileExtent + tileExtent / 2 - p.y * this.unitsPerMetre;
    return [(gx / n) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / n))) * 180) / Math.PI];
  }
}
