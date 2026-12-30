import { balconyAt, floorBase, type House } from "./Layout.ts";
import { felt, iron, paint, palette, rail, tint, wood, zinc } from "./Materials.ts";
import type { Frame } from "./Mesh.ts";
import type { Detail } from "./Facade.ts";

/** Shallow projecting terraces with side returns. Stop at the shoulder:
 * the setback above already has its own walkable roof. */
export function balconies(f: Frame, h: House, detail: Detail) {
  if (!h.style.balcony) return;
  const { sash, trim } = palette(h);
  const depth = 1.13;
  for (let row = 1; row < h.floors - h.step; row++) {
    const deck = balconyAt(h, row);
    if (!deck) continue;
    const { x, width } = deck;
    const y = floorBase(h, row);
    f.block(trim, x, y, depth / 2, width, 0.18, depth, true);
    if (!detail) {
      f.panel(sash, x - width / 2, x + width / 2, y + 0.96, y + 1.06, depth);
      continue;
    }
    const n = Math.ceil(width / 3.5);
    for (let i = 0; i < n; i++)
      f.guardrail(sash, x + width * ((i + 0.5) / n - 0.5), y, depth, width / n, detail >= 2);
    for (const sign of [-1, 1]) {
      const end = f.wall(x + sign * width / 2, depth / 2, sign > 0 ? 1 : 3);
      end.guardrail(sash, 0, y, 0, depth);
    }
  }
}

export function escape(f: Frame, h: House, detail: Detail, modular = false) {
  const where = h.style.escape;
  if (where === "none") return;
  const { pitch, bays, groundHeight, floors, storey } = h;
  const { ironwork: iron } = palette(h);
  const staggered = where === "staggered";
  const pair = where === "left" ? 0 : where === "right" ? bays - 2 : Math.floor((bays - 2) / 2);
  const mid = (pair + 1 - bays / 2) * pitch, width = Math.min(2 * pitch - 0.28, pitch + 2.06);
  // Standard flights fit inside the landing. Scaling the run, rise and
  // thickness together gives every storey the same small set of bars.
  const reach = width / 2 - 0.44, depth = 1.2;
  const dx = modular ? Math.floor(reach * 8 / storey) * storey / 8 : reach;
  const scale = modular ? storey / 3.15 : 1;
  for (let i = 0; i < floors - 1; i++) {
    // Shift the landing by one bay each storey. The flight joins the
    // overlapping inside edges, so its centre remains between landings.
    const shift = staggered ? (i % 2 ? 0.5 : -0.5) * pitch : 0;
    const centre = staggered ? (Math.floor((bays - 3) / 2) + 1.5 - bays / 2) * pitch : mid;
    let x = centre + shift;
    const y = groundHeight + storey * i + 0.09;
    f.block(iron, x, y, depth / 2, width, 0.17, depth, true);
    if (modular && detail) {
      f.guardrail(iron, x, y, depth, width, detail >= 2);
      if (detail >= 2) for (const u of [x - width / 2, x + width / 2]) {
        f.block(rail, u, y + 1.01, (depth - 0.09) / 2, 0.08, 0.1, depth - 0.09);
        f.bar(iron, [u, y - 0.53, 0], [u, y - 0.06, 0.97], 0.085);
      }
    } else if (detail) {
      f.block(rail, x, y + 1.01, depth, width, 0.1, 0.1);
      const runs = detail >= 2 ? Math.ceil(width / 0.4) : 3;
      for (let j = 0; j <= runs; j++) {
        f.block(iron, x - width / 2 + width * j / runs, y + 0.54, depth, 0.066, 0.94, 0.066);
      }
      for (const u of [x - width / 2, x + width / 2]) {
        f.block(rail, u, y + 1.01, depth / 2, 0.1, 0.1, depth);
        if (detail >= 2) f.bar(iron, [u, y - 0.53, 0], [u, y - 0.06, 0.97], 0.085);
      }
    }
    if (i >= floors - 2) continue;
    const run = staggered ? -Math.sign(shift) * dx : i % 2 ? dx : -dx;
    x = centre;
    f.bar(iron, [x - run, y, 0.99], [x + run, y + storey, 0.99], 0.18 * scale);
    if (detail >= 1) {
      if (modular) f.flight(rail, x, y, 1.11, 2 * run, storey, 0.8);
      f.bar(rail, [x - run, y + 0.91, 0.99], [x + run, y + storey + 0.91, 0.99], 0.078 * scale);
      if (detail >= 2 && modular) {
        // The shared flight already contains the steps. Only its inner
        // stringer and two balusters are needed at close range.
        f.bar(iron, [x - run, y, 0.32], [x + run, y + storey, 0.32], 0.14 * scale);
        for (const t of [1 / 3, 2 / 3])
          f.block(rail, x + run * (2 * t - 1), y + storey * t + 0.45, 0.99, 0.065, 0.91, 0.065);
      } else if (detail >= 2) {
        f.bar(iron, [x - run, y, 0.3], [x + run, y + storey, 0.3], 0.14);
        const count = 11;
        for (let j = 1; j < count; j++) {
          const tx = x + run * (2 * j / count - 1), ty = y + storey * j / count;
          f.block(iron, tx, ty, 0.645, 2 * dx / count, 0.09, 0.69);
          if (j % 3 === 0) f.block(iron, tx, ty + 0.45, 0.99, 0.07, 0.9, 0.07);
        }
      }
    }
  }
}

// Even on the shallowest roof the tank clears the bulkhead and the front parapet.
export const tankZ = (h: House) => -Math.max(3.8, Math.min(h.depth * 0.59, h.depth - 4.2));

export function roof(f: Frame, h: House, detail: Detail, openDeck: boolean) {
  const { width, depth, height, style } = h;
  const y = height + (openDeck ? 0 : 0.27), rear = -depth + 1.65;
  const wall = tint(paint(palette(h).wall.colour), 0.86);
  if (style.roof.includes("bulkhead")) {
    const x = width / 2 - 1.78;
    f.block(wall, x, y + 0.98, rear, 2.39, 2.06, 1.95);
    if (detail) {
      f.block(felt, x, y + 2.08, rear, 2.65, 0.19, 2.2);
      f.panel(iron, x - 0.42, x + 0.42, y, y + 1.76, rear + 0.99);
      f.block(zinc, x + 0.58, y + 2.41, rear, 0.41, 0.5, 0.51);
    }
  }
  if (style.roof.includes("chimney")) {
    const x = width / 2 - 1.02, z = -depth * 0.48;
    f.block(wall, x, y + 0.66, z, 0.77, 1.4, 1.36);
    if (detail) {
      f.block(felt, x, y + 1.4, z, 0.98, 0.18, 1.56);
      for (const dz of [-0.36, 0.36]) f.drum(iron, x, y + 1.48, z + dz, 0.18, 0.18, 0.34, 6);
    }
  }
  if (!style.roof.includes("tank")) return;
  const x = -width / 2 + 2.04, z = tankZ(h);
  const n = detail >= 2 ? 16 : 9;
  if (detail) {
    for (const a of [-0.85, 0.85]) {
      for (const b of [-0.85, 0.85]) {
        f.block(iron, x + a, y + 0.82, z + b, 0.18, 1.73, 0.18);
        if (detail >= 2) f.bar(rail, [x + a, y, z + b], [x - a, y + 1.6, z + b], 0.09);
      }
    }
  } else f.block(iron, x, y + 0.82, z, 1.82, 1.73, 1.82);
  f.drum(iron, x, y + 1.56, z, 1.54, 1.54, 0.18, n);
  f.drum(wood, x, y + 1.73, z, 1.46, 1.46, 2.74, n);
  if (detail) for (const d of [2.04, 3.11, 4.15]) f.drum(rail, x, y + d, z, 1.5, 1.5, 0.092, n);
  f.drum(rail, x, y + 4.46, z, 1.68, 0.12, 0.83, n);
  if (detail >= 2) {
    for (const u of [x - 0.26, x + 0.26]) f.block(iron, u, y + 2.29, z + 1.56, 0.062, 4.6, 0.062);
    for (let i = 0; i < 11; i++) f.block(rail, x, y + 0.4 + i * 0.38, z + 1.56, 0.52, 0.064, 0.064);
  }
}
