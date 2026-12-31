// The map's tiles of zoom 15, which a model's folder is filed by, and the tile
// of any zoom a place lies in: Web Mercator, as the engines have it.

export const tileZoom = 15;

export interface TileKey {
  readonly x: number;
  readonly y: number;
}

const count = 2 ** tileZoom;

/** The tile of `zoom` a place lies in. */
export function tileOf(latitude: number, longitude: number, zoom: number): { x: number; y: number } {
  const side = 2 ** zoom;
  const r = (latitude * Math.PI) / 180;
  return { x: Math.floor(((longitude + 180) / 360) * side), y: Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * side) };
}

/** The tile holding a place. */
export function tileAt(latitude: number, longitude: number): TileKey {
  const x = Math.floor(((longitude + 180) / 360) * count);
  const sin = Math.sin((latitude * Math.PI) / 180);
  const y = Math.floor((0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * count);
  return { x: clamp(x), y: clamp(y) };
}

/** "15/19808/10243", as a project's folders name a tile. */
export function tileName(tile: TileKey): string {
  return `${tileZoom}/${tile.x}/${tile.y}`;
}

function clamp(v: number): number {
  return Math.max(0, Math.min(count - 1, v));
}
