// The one plane a road is described, built and cut in: Web Mercator about the
// description's origin, scaled to be true to size there.
//
//   x = R cos(lat0) (lon - lon0)      y = R cos(lat0) (M(lat) - M(lat0))
//   M(lat) = asinh(tan(lat)), R = 6378137 m, angles in radians
//
// A tile of the map is a square of this plane, so what is straight here is
// straight in a tile, and the tiles' grid is cut along lines of constant x and
// y with no other formula between. Its metre is the map's own. Against the ground it is off
// by up to a third of a percent (the Earth is no sphere) and by 0.014% more for each kilometre north or south of the
// origin, so a place measured elsewhere comes in by its longitude and latitude, never as metres added.

const R = 6_378_137, rad = Math.PI / 180;
const mercator = (lat: number) => Math.asinh(Math.tan(lat * rad));

export class Plane {
  private readonly scale: number;
  private readonly north: number;

  constructor(readonly lon: number, readonly lat: number) {
    this.scale = R * Math.cos(lat * rad);
    this.north = mercator(lat);
  }

  at(lon: number, lat: number): [number, number] {
    return [this.scale * (lon - this.lon) * rad, this.scale * (mercator(lat) - this.north)];
  }

  place(x: number, y: number): [number, number] {
    return [this.lon + x / this.scale / rad, Math.atan(Math.sinh(y / this.scale + this.north)) / rad];
  }

  /** The side of a tile of a zoom, in metres of the plane. */
  tileSide(zoom: number): number {
    return (2 * Math.PI * this.scale) / 2 ** zoom;
  }

  /** The x of the west edge of the tiles of a column. */
  column(zoom: number, tile: number): number {
    return tile * this.tileSide(zoom) - this.scale * (Math.PI + this.lon * rad);
  }

  /** The y of the north edge of the tiles of a row: rows count southwards. */
  row(zoom: number, tile: number): number {
    return this.scale * (Math.PI - this.north) - tile * this.tileSide(zoom);
  }

  /** Where in the grid a point is: the tile is the whole part of each. */
  grid(zoom: number, x: number, y: number): [number, number] {
    return [(x - this.column(zoom, 0)) / this.tileSide(zoom), (this.row(zoom, 0) - y) / this.tileSide(zoom)];
  }
}
