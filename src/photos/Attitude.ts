// A camera's pose made a phone's: where it looked, as the attitude the
// modelling reads every photo by (`modelling/Photos.ts`).

type Vec = [number, number, number];

const unit = (v: Vec): Vec => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const crossOf = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * The phone's attitude that would have taken this photo: a quaternion w, x,
 * y, z in CoreMotion's frame (X north, Y west, Z up), the back camera along
 * the phone's -z, held upright for a portrait picture (its y up) and on its
 * side for a landscape one (its x up), as the app's own photos are read
 * (`viewOf`, and `buildingPhotos` in the editor).
 */
export function attitudeOf(look: Vec, portrait: boolean): [number, number, number, number] {
  // East, north, up made north, west, up.
  const f = unit([look[1], -look[0], look[2]]);
  const z: Vec = [-f[0], -f[1], -f[2]];
  const lift = f[2];
  const up = unit([-lift * f[0], -lift * f[1], 1 - lift * f[2]]);
  let x: Vec, y: Vec;
  if (portrait) {
    y = up;
    x = crossOf(y, z);
  } else {
    x = up;
    y = crossOf(z, x);
  }
  // The rotation's columns x, y, z made a quaternion.
  const m = [[x[0], y[0], z[0]], [x[1], y[1], z[1]], [x[2], y[2], z[2]]] as const;
  const trace = m[0][0] + m[1][1] + m[2][2];
  let w: number, qx: number, qy: number, qz: number;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    w = s / 4; qx = (m[2][1] - m[1][2]) / s; qy = (m[0][2] - m[2][0]) / s; qz = (m[1][0] - m[0][1]) / s;
  } else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) {
    const s = Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]) * 2;
    w = (m[2][1] - m[1][2]) / s; qx = s / 4; qy = (m[0][1] + m[1][0]) / s; qz = (m[0][2] + m[2][0]) / s;
  } else if (m[1][1] > m[2][2]) {
    const s = Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]) * 2;
    w = (m[0][2] - m[2][0]) / s; qx = (m[0][1] + m[1][0]) / s; qy = s / 4; qz = (m[1][2] + m[2][1]) / s;
  } else {
    const s = Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]) * 2;
    w = (m[1][0] - m[0][1]) / s; qx = (m[0][2] + m[2][0]) / s; qy = (m[1][2] + m[2][1]) / s; qz = s / 4;
  }
  return [w, qx, qy, qz];
}
