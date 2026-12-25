// Plain vectors in the names the Swift generator uses (simd's P2 and V3):
// points in plan in metres east and north, and points in space with Z up.
// Lengths are sqrt of the dot product, as simd_length computes them.

export interface P2 {
  readonly x: number;
  readonly y: number;
}

export interface V3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export const p2 = (x: number, y: number): P2 => ({ x, y });
export const v3 = (x: number, y: number, z: number): V3 => ({ x, y, z });

export const add2 = (a: P2, b: P2): P2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub2 = (a: P2, b: P2): P2 => ({ x: a.x - b.x, y: a.y - b.y });
export const mul2 = (a: P2, k: number): P2 => ({ x: a.x * k, y: a.y * k });
export const div2 = (a: P2, k: number): P2 => ({ x: a.x / k, y: a.y / k });

export const dot2 = (a: P2, b: P2): number => a.x * b.x + a.y * b.y;
export const len2 = (a: P2): number => Math.sqrt(a.x * a.x + a.y * a.y);

export const add3 = (a: V3, b: V3): V3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub3 = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const mul3 = (a: V3, k: number): V3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
export const div3 = (a: V3, k: number): V3 => ({ x: a.x / k, y: a.y / k, z: a.z / k });
export const neg3 = (a: V3): V3 => ({ x: -a.x, y: -a.y, z: -a.z });
export const dot3 = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross3 = (a: V3, b: V3): V3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const len3 = (a: V3): number => Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
export const normalize3 = (a: V3): V3 => div3(a, len3(a));
export const min3 = (a: V3, b: V3): V3 => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), z: Math.min(a.z, b.z) });
export const max3 = (a: V3, b: V3): V3 => ({ x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), z: Math.max(a.z, b.z) });

/** The sum of points divided by their count (simd's reduce of +, then / count). */
export function mean2(points: readonly P2[]): P2 {
  let x = 0;
  let y = 0;
  for (const p of points) {
    x += p.x;
    y += p.y;
  }
  return { x: x / points.length, y: y / points.length };
}

export function mean3(points: readonly V3[]): V3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const p of points) {
    x += p.x;
    y += p.y;
    z += p.z;
  }
  return { x: x / points.length, y: y / points.length, z: z / points.length };
}

/** Twice the signed area of a ring: positive when counter-clockwise. */
export function signedArea(r: readonly P2[]): number {
  if (r.length < 3) return 0;
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!;
    const b = r[(i + 1) % r.length]!;
    s += a.x * b.y - a.y * b.x;
  }
  return s;
}

/** An element of an array the caller knows is there. */
export function at<T>(list: readonly T[], i: number): T {
  return list[i] as T;
}
