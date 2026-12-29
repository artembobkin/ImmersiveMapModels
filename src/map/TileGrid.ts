// The z15 map tiles, the unit everything is made for: a tile's number from
// a place, its outline and its name. The same Web Mercator
// tiling as the engines and the macOS editor (TileKit's Common).

export const tileZoom = 15;

export interface TileKey {
  readonly x: number;
  readonly y: number;
}

const count = 2 ** tileZoom;

/** The tile of `zoom` a place lies in, as the baker reckons it. */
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

/** A tile's north-west corner as latitude and longitude. */
function corner(x: number, y: number): { latitude: number; longitude: number } {
  const n = Math.PI - (2 * Math.PI * y) / count;
  return { latitude: (180 / Math.PI) * Math.atan(Math.sinh(n)), longitude: (x / count) * 360 - 180 };
}

/** A tile's outline, a closed ring from its north-west corner, clockwise. */
export function tileRing(tile: TileKey): { latitude: number; longitude: number }[] {
  const nw = corner(tile.x, tile.y), se = corner(tile.x + 1, tile.y + 1);
  return [
    nw,
    { latitude: nw.latitude, longitude: se.longitude },
    se,
    { latitude: se.latitude, longitude: nw.longitude },
    nw,
  ];
}

/** "15/19808/10243", as the data folder names a tile. */
export function tileName(tile: TileKey): string {
  return `${tileZoom}/${tile.x}/${tile.y}`;
}

function clamp(v: number): number {
  return Math.max(0, Math.min(count - 1, v));
}
