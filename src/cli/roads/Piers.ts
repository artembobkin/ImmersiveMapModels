// A nominal rhythm may put a column in a lane below. Test a disc
// enclosing its foot, including a small shoulder, against deck triangles.
import { contains, pointSegmentDistance, polygon } from "../../generator/geometry/Planar.ts";
import { p2 } from "../../generator/Vec.ts";
import type { Tile } from "../../roads/Build.ts";
import type { Pier, RoadDescription } from "../../roads/Description.ts";
import { Shape } from "../../roads/Shape.ts";

export function roomFor(doc: RoadDescription, tiles: Tile[]) {
  const shapes = new Map(doc.roads.map((r) => [r.id, new Shape(r)]));
  const decks = tiles
    .filter((t) => t.zoom === 16)
    .flatMap((t) =>
      t.objects.flatMap((o) => {
        if (o.kind !== "deck") return [];
        const x: number[] = [],
          y: number[] = [],
          z: number[] = [];
        for (let i = 0; i < o.positions.length; i += 3) {
          x.push(o.positions[i]!);
          y.push(o.positions[i + 1]!);
          z.push(o.positions[i + 2]!);
        }
        return [
          {
            road: o.road,
            triangles: o.triangles,
            x,
            y,
            z,
            l: Math.min(...x),
            r: Math.max(...x),
            b: Math.min(...y),
            t: Math.max(...y),
          },
        ];
      }),
    );
  return (pier: Pier): string | null => {
    const owner = shapes.get(pier.under);
    if (!owner?.road.body) return pier.under;
    const p = owner.at(pier.u ?? 0, pier.v),
      h = p.z - owner.road.body.thickness;
    const radius = Math.hypot(...pier.size) / 2 + 0.15,
      foot = pier.foot ?? doc.ground.z;
    if (h - foot < (pier.cap?.height ?? 0) + 0.2 || pier.v < pier.size[1] / 2 || pier.v > owner.line.length - pier.size[1] / 2)
      return pier.under;
    for (const d of decks) {
      if (d.road === pier.under || p.x + radius < d.l || p.x - radius > d.r || p.y + radius < d.b || p.y - radius > d.t) continue;
      for (let i = 0; i < d.triangles.length; i += 3) {
        const ids = d.triangles.slice(i, i + 3);
        if (ids.every((j) => d.z[j]! > h) || ids.every((j) => d.z[j]! < foot - 0.04)) continue;
        const pts = ids.map((j) => p2(d.x[j]!, d.y[j]!));
        if (contains(polygon(pts), p) || pts.some((a, k) => pointSegmentDistance(p, a, pts[(k + 1) % 3]!) < radius)) return d.road;
      }
    }
    return null;
  };
}
