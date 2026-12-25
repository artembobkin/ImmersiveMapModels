// A model's faces grouped into panels and the palette's landmark colour of
// each, the editor's `Imported.groups` and `family`: neighbours sharing an
// edge (by position, to the millimetre) whose normals are closer than a
// cosine are one panel, so a low-poly dome is one surface and not a mosaic.
// A face takes its panel's colour when its own material names no colour of
// the palette (a model not generated from a recipe).

import { Palette, rgb } from "../palette/Palette.ts";

/** Glass in the models' atlases: blue and teal greys, all painted lm_glass. */
const glass: [number, number, number][] = [
  [126, 157, 176], [92, 126, 142], [72, 100, 116], [142, 176, 186], [104, 138, 152], [150, 182, 176], [96, 150, 150],
];

/** Millimetres, rounded as Python's round(v, 3) rounds: by the value's digits near a half. */
function mm(v: number): number {
  const s = v * 1000;
  const r = Math.round(s) - (Math.abs(s % 1) === 0.5 && Math.round(s) % 2 !== 0 ? 1 : 0);
  if (Math.abs(Math.abs(s - r) - 0.5) > 1e-6) return r;
  return Math.round(Number(v.toFixed(3)) * 1000);
}

/**
 * A group index per face: faces (corners in `corners`, nine numbers each,
 * normals in `normals`, three each) joined across shared edges whose
 * normals' dot product is above `limit`, and on one plane if asked.
 */
export function groups(corners: Float64Array, normals: Float64Array, limit: number, samePlane = false): Int32Array {
  const count = normals.length / 3;
  const parent = Int32Array.from({ length: count }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  const key = (t: number, c: number) => `${mm(corners[t * 9 + c * 3]!)},${mm(corners[t * 9 + c * 3 + 1]!)},${mm(corners[t * 9 + c * 3 + 2]!)}`;
  const less = (a: number[], b: number[]) => (a[0] !== b[0] ? a[0]! < b[0]! : a[1] !== b[1] ? a[1]! < b[1]! : a[2]! < b[2]!);
  const byEdge = new Map<string, number[]>();
  for (let t = 0; t < count; t++) {
    const keys = [key(t, 0), key(t, 1), key(t, 2)];
    for (let k = 0; k < 3; k++) {
      const a = keys[k]!, b = keys[(k + 1) % 3]!;
      const e = less(b.split(",").map(Number), a.split(",").map(Number)) ? `${b}|${a}` : `${a}|${b}`;
      const list = byEdge.get(e);
      if (list) list.push(t);
      else byEdge.set(e, [t]);
    }
  }
  const dot = (i: number, j: number) => normals[i * 3]! * normals[j * 3]! + normals[i * 3 + 1]! * normals[j * 3 + 1]! + normals[i * 3 + 2]! * normals[j * 3 + 2]!;
  for (const shared of byEdge.values()) {
    const i = shared[0]!;
    for (const j of shared.slice(1)) {
      if (dot(i, j) <= limit) continue;
      if (samePlane) {
        const off = [0, 1, 2].reduce((s, k) => s + (corners[j * 9 + k]! - corners[i * 9 + k]!) * normals[i * 3 + k]!, 0);
        if (Math.abs(off) > 0.02) continue;
      }
      parent[find(j)] = find(i);
    }
  }
  return Int32Array.from({ length: count }, (_, i) => find(i));
}

/** The landmark colour nearest to a model's colour, or glass: weighted for the eye, green most, blue least. */
export function family(palette: Palette, colour: readonly [number, number, number]): string {
  let best = "";
  let bestD = Infinity;
  const choices: [[number, number, number], string][] = [
    // A brown wall is no bronze glass, which would light up at night.
    ...palette.landmark.filter((c) => !Palette.isGlass(c[0])).map((c) => [rgb(c[1]), c[0]] as [[number, number, number], string]),
    ...glass.map((g) => [g, "lm_glass"] as [[number, number, number], string]),
  ];
  for (const [c, name] of choices) {
    const d = 2 * (c[0] - colour[0]) ** 2 + 4 * (c[1] - colour[1]) ** 2 + 3 * (c[2] - colour[2]) ** 2;
    if (d < bestD) {
      best = name;
      bestD = d;
    }
  }
  return best;
}
