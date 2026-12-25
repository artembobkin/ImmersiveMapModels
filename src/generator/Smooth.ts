// The normals of a model's corners. A face made smooth, a dome's, a column's, a sculpted form's,
// shares its corners' normals with the smooth faces round each corner that turn from it less than the
// crease, so the light runs over the form as over one surface, and an edge sharper than the crease
// stays an edge (a column's top against its side). Every other face is flat: its corners have its own
// normal.

import type { V3 } from "./Vec.ts";

/** Faces turned from each other by more than this, in degrees, keep the edge between them. */
export const creaseDegrees = 50;

const key = (p: V3) => `${Math.round(p.x * 10_000)},${Math.round(p.y * 10_000)},${Math.round(p.z * 10_000)}`;

/**
 * A normal a corner, by colour as the triangles are: `smooth` says of each triangle of a colour whether it is smooth.
 * A colour with no word, or with fewer than its triangles, is flat.
 */
export function cornerNormals(tris: ReadonlyMap<string, readonly V3[]>, smooth: ReadonlyMap<string, readonly boolean[]> = new Map()): Map<string, V3[]> {
  const cos = Math.cos((creaseDegrees * Math.PI) / 180);
  // Each triangle's unit normal, and the smooth ones by the places of their corners, each with its angle there: a
  // corner's normal is then the same however its faces are cut into triangles.
  const faces = new Map<string, V3[]>();
  const round = new Map<string, { n: V3; angle: number }[]>();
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
      for (let k = 0; k < 3; k++) {
        const p = list[t + k]!, q = list[t + ((k + 1) % 3)]!, r = list[t + ((k + 2) % 3)]!;
        const [ax, ay, az, bx, by, bz] = [q.x - p.x, q.y - p.y, q.z - p.z, r.x - p.x, r.y - p.y, r.z - p.z];
        const angle = Math.atan2(Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx), ax * bx + ay * by + az * bz);
        const at = key(p), there = round.get(at);
        if (there) there.push({ n: face, angle });
        else round.set(at, [{ n: face, angle }]);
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
      const isSmooth = flags !== undefined && flags.length * 3 === list.length && flags[t / 3] === true;
      for (let k = 0; k < 3; k++) {
        if (!isSmooth) {
          normals.push(face);
          continue;
        }
        // The faces round the corner within the crease of this one, each by its angle there.
        let x = 0, y = 0, z = 0;
        for (const f of round.get(key(list[t + k]!))!) {
          if (f.n.x * face.x + f.n.y * face.y + f.n.z * face.z < cos) continue;
          x += f.n.x * f.angle;
          y += f.n.y * f.angle;
          z += f.n.z * f.angle;
        }
        const l = Math.sqrt(x * x + y * y + z * z);
        normals.push(l > 1e-12 ? { x: x / l, y: y / l, z: z / l } : face);
      }
    }
    out.set(colour, normals);
  }
  return out;
}
