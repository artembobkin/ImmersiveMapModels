// The cameras of the agent's renders as plain math, the editor's
// `OrbitCamera`, `LandmarkView.views` and `look`, and the sun of its
// `PreviewLight`. World axes as the GLB's: X east, Y up, -Z north.
// Matrices are column-major with depth 0 to 1, as WebGPU takes them.

export type V3 = [number, number, number];
export type Mat4 = Float32Array;

const rad = Math.PI / 180;
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.sqrt(dot(a, a));
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** A matrix given by its rows, as simd's `float4x4(rows:)`, into column-major order. */
function fromRows(r: number[][]): Mat4 {
  const m = new Float32Array(16);
  for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) m[col * 4 + row] = r[row]![col]!;
  return m;
}

export function multiply(a: Mat4, b: Mat4): Mat4 {
  const m = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + row]! * b[col * 4 + k]!;
      m[col * 4 + row] = s;
    }
  }
  return m;
}

/** A point through a matrix: its clip coordinates. */
export function transform(m: Mat4, p: V3): [number, number, number, number] {
  const [x, y, z] = p;
  return [0, 1, 2, 3].map((r) => m[r]! * x + m[4 + r]! * y + m[8 + r]! * z + m[12 + r]!) as [number, number, number, number];
}

export interface Orbit {
  target: V3;
  distance: number;
  /** Degrees from north, clockwise. */
  yaw: number;
  /** Degrees, down negative. */
  pitch: number;
  /** The vertical field of view in degrees. */
  fov: number;
}

export function forward(yaw: number, pitch: number): V3 {
  const p = pitch * rad, y = yaw * rad;
  return [Math.cos(p) * Math.sin(y), Math.sin(p), -Math.cos(p) * Math.cos(y)];
}

export function eyeOf(c: Orbit): V3 {
  const f = forward(c.yaw, c.pitch);
  return [c.target[0] - f[0] * c.distance, c.target[1] - f[1] * c.distance, c.target[2] - f[2] * c.distance];
}

/** The view and projection in one, `OrbitCamera.viewProjection`: near and far follow the height. */
export function viewProjection(c: Orbit, aspect: number): Mat4 {
  const f = forward(c.yaw, c.pitch), e = eyeOf(c);
  const r = norm(cross(f, [0, 1, 0]));
  const up = cross(r, f);
  const view = fromRows([[r[0], r[1], r[2], -dot(r, e)], [up[0], up[1], up[2], -dot(up, e)], [-f[0], -f[1], -f[2], dot(f, e)], [0, 0, 0, 1]]);
  const near = Math.max(0.1, Math.min(5, Math.max(e[1], 1) * 0.02)), far = Math.max(20000, c.distance * 10);
  const ys = 1 / Math.tan((c.fov / 2) * rad), xs = ys / aspect, zs = far / (near - far);
  const projection = fromRows([[xs, 0, 0, 0], [0, ys, 0, 0], [0, 0, zs, zs * near], [0, 0, -1, 0]]);
  return multiply(projection, view);
}

/** The editor's lens on a landmark alone: a vertical field of 45°. */
export const lens = 45;

/** The views render_views names: where each looks from (a bearing) and its pitch. */
export const shots: readonly [name: string, from: number, pitch: number][] = [
  ["from-south", 180, -12], ["from-east", 90, -12], ["from-north", 0, -12], ["from-west", 270, -12],
  ["from-south-west", 225, -35], ["from-north-east", 45, -35], ["from-above", 0, -89.9],
];

/** A shot's camera over a model of `centre` and `size` (view axes), as `LandmarkView.views` frames it. */
export function shotCamera(centre: V3, size: V3, from: number, pitch: number): Orbit {
  const span = Math.max(size[0], size[1], size[2]) * 1.6 + 20;
  const above = pitch < -80;
  return {
    target: [centre[0], centre[1] * 0.5, centre[2]],
    distance: span * 1.1 * (above ? 1.1 : 0.9),
    // Looking down, a yaw of 0 puts north at the top.
    yaw: above ? 0 : (from + 180) % 360,
    pitch,
    fov: lens,
  };
}

/** A photo's camera: at `eye` (metres east, north, up of the centre), along `heading`, tipped by
 * `pitch` (up positive), `hfov` degrees wide, for a picture of `width` by `height`. */
export function lookCamera(eye: V3, heading: number, pitch: number, hfov: number, width: number, height: number): Orbit {
  const aspect = width / height;
  const fov = (2 * Math.atan(Math.tan((hfov / 2) * rad) / aspect)) / rad;
  const e: V3 = [eye[0], eye[2], -eye[1]];
  const f = forward(heading, pitch);
  return { target: [e[0] + f[0] * 100, e[1] + f[1] * 100, e[2] + f[2] * 100], distance: 100, yaw: heading, pitch, fov };
}

/** The compass bearing the sun comes from (the palette's), and how high. */
export const sunFrom = 225.0;
/** Toward the sun in the views' axes: from the palette's bearing, 45° up. */
export const sun: V3 = (() => {
  const b = sunFrom * rad, h = 45 * rad;
  return [Math.sin(b) * Math.cos(h), Math.sin(h), -Math.cos(b) * Math.cos(h)];
})();
/** How dark a surface is fully in the sun's shadow. */
export const shadowStrength = 0.45;
export const shadowSize = 4096;

/** The sun's look at a scene for its shadow map: orthographic along its rays over a ball of `radius`,
 * `room` times as wide, `PreviewLight.sunMatrix`. */
export function sunMatrix(centre: V3, radius: number, room = 2.2): Mat4 {
  const eye: V3 = [centre[0] + sun[0] * radius * 2, centre[1] + sun[1] * radius * 2, centre[2] + sun[2] * radius * 2];
  const fw: V3 = [-sun[0], -sun[1], -sun[2]];
  const right = norm(cross(fw, [0, 1, 0]));
  const up = cross(right, fw);
  const view = fromRows([[right[0], right[1], right[2], -dot(right, eye)], [up[0], up[1], up[2], -dot(up, eye)],
    [-fw[0], -fw[1], -fw[2], dot(fw, eye)], [0, 0, 0, 1]]);
  const extent = radius * room, near = 0.1, far = radius * 4.5;
  const ortho = fromRows([[1 / extent, 0, 0, 0], [0, 1 / extent, 0, 0], [0, 0, -1 / (far - near), -near / (far - near)], [0, 0, 0, 1]]);
  return multiply(ortho, view);
}

