// Which way a photo looks, from the attitude its phone wrote in it.

/**
 * The picture's right, up and line of sight in east, north, up, from the
 * phone's attitude (CoreMotion's frame of true north: X north, Y west, Z
 * up). The picture is upright: its up is whichever of the phone's sides
 * stood highest, as the photo was turned when it was kept.
 */
export function pictureAxes(attitude: readonly number[]): { right: number[]; up: number[]; forward: number[]; sideways: boolean } | null {
  const [w, x, y, z] = attitude as [number, number, number, number];
  if (![w, x, y, z].every(Number.isFinite) || Math.abs(Math.hypot(w, x, y, z) - 1) > 0.05) return null;
  // The phone's own x (its screen's right), y (its top) and z (out of its screen), each as east, north, up.
  const enu = (north: number, west: number, up: number) => [-west, north, up];
  const px = enu(1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w));
  const py = enu(2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w));
  const pz = enu(2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y));
  const neg = (v: number[]) => v.map((c) => -c);
  const upright = Math.abs(py[2]!) >= Math.abs(px[2]!);
  const up = upright ? (py[2]! >= 0 ? py : neg(py)) : px[2]! >= 0 ? px : neg(px);
  const right = upright ? (py[2]! >= 0 ? px : neg(px)) : px[2]! >= 0 ? neg(py) : py;
  return { right, up, forward: neg(pz), sideways: !upright };
}
