import type { XY } from "../../roads/Curves.ts";

const cell = (x: number) => Math.floor(x / 12);
export class Grid<T extends { points: XY[] }> {
  private data = new Map<string, T[]>();
  add(item: T) {
    const xs = item.points.map((p) => p[0]),
      ys = item.points.map((p) => p[1]);
    for (let i = cell(Math.min(...xs)); i <= cell(Math.max(...xs)); i++)
      for (let j = cell(Math.min(...ys)); j <= cell(Math.max(...ys)); j++) {
        const key = i + "," + j;
        const found = this.data.get(key);
        if (found) found.push(item);
        else this.data.set(key, [item]);
      }
  }
  near([x, y]: XY, d: number) {
    const found = new Set<T>();
    for (let i = cell(x - d); i <= cell(x + d); i++)
      for (let j = cell(y - d); j <= cell(y + d); j++) for (const f of this.data.get(i + "," + j) ?? []) found.add(f);
    return found;
  }
}

export function inTriangle(p: XY, points: XY[], margin = 0) {
  let positive = false,
    negative = false;
  for (let i = 0; i < 3; i++) {
    const [x, y] = points[i]!,
      b = points[(i + 1) % 3]!,
      dx = b[0] - x,
      dy = b[1] - y;
    const value = dx * (p[1] - y) - dy * (p[0] - x);
    const tolerance = margin ? margin * Math.hypot(dx, dy) : 1e-8;
    if (value > tolerance) positive = true;
    if (value < -tolerance) negative = true;
  }
  return !(positive && negative);
}
