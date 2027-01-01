// The normals of a model's corners. A face made smooth, a dome's, a column's, a sculpted form's,
// shares its corners' normals with the smooth faces round each corner that turn from it less than the
// crease, so the light runs over the form as over one surface, and an edge sharper than the crease
// stays an edge (a column's top against its side). Every other face is flat: its corners have its own
// normal.
//
// A soft face is a smooth one whose corners take the normal of the broadest faces there. A wall stays flat to its
// edge, and a narrow bevel between two walls carries the light from one to the other: an edge that looks round for
// two triangles.

import type { V3 } from "./Vec.ts";

/** How a face is lit: flat, as one surface with its neighbours, or flat with its bevels rounded. */
export type Shade = boolean | "soft";

/** Faces turned from each other by more than this, in degrees, keep the edge between them. */
export const creaseDegrees = 50;

const key = (p: V3) => `${Math.round(p.x * 10_000)},${Math.round(p.y * 10_000)},${Math.round(p.z * 10_000)}`;

const turned = (a: V3, b: V3, cos: number) => a.x * b.x + a.y * b.y + a.z * b.z >= cos;

/**
 * The faces round a corner reached from `face` by turns within the crease, one after another. Where three bevels meet, the
 * small face between them turns from each wall by more than the crease, and taken alone it would show as a facet.
 */
function linked<T extends { n: V3 }>(there: readonly T[], face: V3, cos: number): T[] {
  const found: T[] = [], reached = [face];
  let left = [...there];
  for (let from = reached.pop(); from; from = reached.pop()) {
    const n = from, near = left.filter((f) => turned(f.n, n, cos));
    left = left.filter((f) => !near.includes(f));
    found.push(...near);
    reached.push(...near.map((f) => f.n));
  }
  return found;
}

/**
 * A normal a corner, by colour as the triangles are: `smooth` says of each triangle of a colour whether it is smooth.
 * A colour with no word, or with fewer than its triangles, is flat.
 */
export function cornerNormals(tris: ReadonlyMap<string, readonly V3[]>, smooth: ReadonlyMap<string, readonly Shade[]> = new Map()): Map<string, V3[]> {
  const cos = Math.cos((creaseDegrees * Math.PI) / 180);
  // Each triangle's unit normal, and the smooth ones by the places of their corners, each with its angle there: a
  // corner's normal is then the same however its faces are cut into triangles.
  const faces = new Map<string, V3[]>();
  const round = new Map<string, { n: V3; angle: number; plane: string }[]>();
  // The soft faces' areas by the planes they lie in: a wall cut into many triangles is as broad as it was whole.
  const areas = new Map<string, number>();
  for (const [colour, list] of tris) {
    const flags = smooth.get(colour);
    const own: V3[] = [];
    const isSmooth = flags !== undefined && flags.length * 3 === list.length;
    for (let t = 0; t + 2 < list.length; t += 3) {
      const a = list[t]!, b = list[t + 1]!, c = list[t + 2]!;
      const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
      const n = { x: uy * vz - uz * vy, y: uz * vx - ux * vz, z: ux * vy - uy * vx };
      const l = Math.max(Math.sqrt(n.x * n.x + n.y * n.y + n.z * n.z), 1e-12);
      const face = { x: n.x / l, y: n.y / l, z: n.z / l };
      own.push(face);
      if (!isSmooth || !flags[t / 3]) continue;
      const plane = flags[t / 3] === "soft" ? [face.x, face.y, face.z, face.x * a.x + face.y * a.y + face.z * a.z].map((v, i) => Math.round(v * (i < 3 ? 200 : 20))).join() : "";
      if (plane) areas.set(plane, (areas.get(plane) ?? 0) + l / 2);
      for (let k = 0; k < 3; k++) {
        const p = list[t + k]!, q = list[t + ((k + 1) % 3)]!, r = list[t + ((k + 2) % 3)]!;
        const [ax, ay, az, bx, by, bz] = [q.x - p.x, q.y - p.y, q.z - p.z, r.x - p.x, r.y - p.y, r.z - p.z];
        const angle = Math.atan2(Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx), ax * bx + ay * by + az * bz);
        const at = key(p), there = round.get(at);
        if (there) there.push({ n: face, angle, plane });
        else round.set(at, [{ n: face, angle, plane }]);
      }
    }
    faces.set(colour, own);
  }
  const out = new Map<string, V3[]>();
  for (const [colour, list] of tris) {
    const flags = smooth.get(colour), own = faces.get(colour)!;
    const normals: V3[] = [];
    for (let t = 0; t + 2 < list.length; t += 3) {
      const face = own[t / 3]!;
      const isSmooth = flags !== undefined && flags.length * 3 === list.length && !!flags[t / 3];
      for (let k = 0; k < 3; k++) {
        if (!isSmooth) {
          normals.push(face);
          continue;
        }
        // The faces round the corner within the crease of this one, each by its angle there.
        let x = 0, y = 0, z = 0;
        const there = round.get(key(list[t + k]!))!;
        for (const f of flags[t / 3] === "soft" ? linked(there, face, cos) : there.filter((g) => turned(g.n, face, cos))) {
          // By the area's square: the broad faces alone are heard.
          const weight = f.angle * (f.plane ? areas.get(f.plane)! ** 2 : 1);
          x += f.n.x * weight;
          y += f.n.y * weight;
          z += f.n.z * weight;
        }
        const l = Math.sqrt(x * x + y * y + z * z);
        normals.push(l > 1e-12 ? { x: x / l, y: y / l, z: z / l } : face);
      }
    }
    out.set(colour, normals);
  }
  return out;
}
