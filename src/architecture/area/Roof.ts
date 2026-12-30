import { contains, centroid, boundaryDistance, type Polygon } from "../../generator/geometry/Planar.ts";
import { type P2 } from "../../generator/Vec.ts";
import { clamp, type Footprint } from "./Plan.ts";
import { mix, type Design } from "./Style.ts";
import { Elevation, type Mesh } from "./Mesh.ts";

export function roofRise(v: Footprint, p: Polygon, d: Design) {
  const shape = v.tags["roof:shape"] ?? (d.kind === "chapel" && v.area < 1500 ? "gabled" : "flat");
  if (p.holes.length || !["gabled", "hipped", "dome", "pyramidal", "cone", "onion", "round", "mansard"].includes(shape)) return 0;
  const middle = centroid(p);
  if (!contains(p, middle)) return 0;
  const raw = Number.parseFloat(v.tags["roof:height"] ?? "");
  return clamp(0, raw || Math.sqrt(v.area) * (d.kind === "chapel" ? 0.27 : 0.16), (v.height - v.min) * 0.72);
}

export function roof(mesh: Mesh, v: Footprint, p: Polygon, rise: number, colour: number, z: number) {
  const top = v.height;
  if (!rise) { mesh.cap(p, top, colour); return; }
  const c = centroid(p), ring = p.outer;
  const h = top - rise, dome = /dome|onion|round/.test(v.tags["roof:shape"] ?? "");
  const gable = (v.tags["roof:shape"] ?? "gabled") === "gabled";
  // Rectangular gables retain the ridge parallel to the long walls.
  if (gable && ring.length === 4) {
    const distances = ring.map((a, i) => Math.hypot(a.x - ring[(i + 1) % 4]!.x, a.y - ring[(i + 1) % 4]!.y));
    const shift = distances[0]! < distances[1]! ? 0 : 1;
    const corners = ring.map((_, i) => ring[(i + shift) % 4]!);
    for (const i of [0, 2]) {
      const [a, b, d, e] = corners.map((_, j) => corners[(i + j) % 4]!) as [P2, P2, P2, P2];
      const x = (a.x + b.x) * 0.5, y = (a.y + b.y) * 0.5;
      const u = (d.x + e.x) * 0.5, w = (d.y + e.y) * 0.5;
      mesh.triangle([a.x, a.y, h], [b.x, b.y, h], [x, y, top], colour);
      mesh.triangle([b.x, b.y, h], [d.x, d.y, h], [x, y, top], colour);
      mesh.triangle([d.x, d.y, h], [u, w, top], [x, y, top], colour);
    }
    return;
  }
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    if (dome && z >= 15) {
      const x = (a.x + c.x) / 2, y = (a.y + c.y) / 2, h1 = h + rise * 0.82;
      const u = (b.x + c.x) / 2, w = (b.y + c.y) / 2;
      mesh.triangle([a.x, a.y, h], [b.x, b.y, h], [u, w, h1], colour);
      mesh.triangle([u, w, h1], [x, y, h1], [a.x, a.y, h], colour);
      mesh.triangle([x, y, h1], [u, w, h1], [c.x, c.y, top], colour);
    } else mesh.triangle([a.x, a.y, h], [b.x, b.y, h], [c.x, c.y, top], colour);
  }
}

// A stair head, plant and an occasional timber tank. Place every corner
// inside the roof and keep the same main silhouette at both near zooms.
export function fixtures(mesh: Mesh, p: Polygon, v: Footprint, d: Design, z: number) {
  if (z < 16 || v.area < 75 || v.height < 8 || d.kind === "chapel" || d.kind === "utility" || v.min > 0) return;
  const c = centroid(p);
  if (!contains(p, c) || boundaryDistance(p, c) < 2) return;
  let axis: Elevation | undefined;
  p.outer.forEach((a, i) => {
    const e = new Elevation(mesh, a, p.outer[(i + 1) % p.outer.length]!);
    if (!axis || axis.width < e.width) axis = e;
  });
  if (!axis) return;
  const a = axis as Elevation, f = new Elevation(mesh, c, { x: c.x + a.dx, y: c.y + a.dy });
  const h = v.height, seed = d.seed;
  const colour = mix(d.wall, 0x756a61, 0.47);
  const silver = mix(d.roof, 0xe6ece9, 0.48);
  function fits(l: number, r: number, b: number, t: number) {
    return [l, r].every(x => [b, t].every(y => contains(p, f.at(x, y))));
  }
  const offset = (seed >>> 9) % 4;
  if (!offset && h < 22) return;
  const x = fits(-4, -1.3, -1.3, 1.3) ? -2.6 - ((seed >>> 14) % 3) * 0.05 : 0;
  const level = h + 1.2 + ((seed >>> 7) % 6) * 0.19;
  f.box(x - 1.26, x + 1.26, -1.25, 1.25, h, level, colour, true);
  if (z === 17) f.box(x - 1.32, x + 1.32, -1.32, 1.32, level, level + 0.14, silver, true);
  if (z === 17 && v.area > 480 && fits(-6.5, 5, 2.5, 5.4)) {
    for (let i = 0; i < 3; i++) {
      const l = -5.8 + i * 3.5;
      f.box(l, l + 2.7, 2.7, 5.1, h, h + 1.3, silver, true);
      f.box(l + 0.26, l + 2.44, 3, 4.8, h + 1.3, h + 1.38, 0x5b6770, true);
    }
  }
  if (offset !== 1 && x && fits(1.1, 4.5, -1.4, 1.4)) {
    if ((seed >>> 3) % 5 === 0 && h > 19 && h < 90 && d.old) {
      const at = f.at(2.8, 0);
      const ring = Array.from({ length: 10 }, (_, i) => {
        const angle = i * Math.PI / 5;
        return { x: at.x + Math.cos(angle) * 1.22, y: at.y + Math.sin(angle) * 1.22 };
      });
      const dark = 0x514c4a;
      f.box(2.01, 3.59, -0.79, 0.79, h, h + 0.97, dark, true);
      ring.forEach((p, i) => {
        const q = ring[(i + 1) % ring.length]!;
        mesh.wall(p, q, h + 0.97, h + 3.86, 0x936745);
        mesh.triangle([p.x, p.y, h + 3.86], [q.x, q.y, h + 3.86], [at.x, at.y, h + 4.58], dark);
      });
    } else {
      f.box(1.1, 3.7, -0.9, 0.9, h, h + 0.97, silver, true);
      if (z === 17) f.box(1.3, 3.5, -0.7, 0.7, h + 0.97, h + 1.04, 0x576268, true);
    }
  }
}
