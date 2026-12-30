import { windowByte } from "../../render/DrawnWalls.ts";
import { lightCodes } from "../../render/WindowLights.ts";
import { clamp, type Footprint } from "./Plan.ts";
import { Elevation, type GridPaint } from "./Mesh.ts";
import { mix, type Design } from "./Style.ts";

function escape(f: Elevation, base: number, step: number, count: number, pitch: number, z: number) {
  const w = f.width / 2, side = Math.min(1.74, pitch * 0.84, w - 0.64);
  if (side < 0.84 || count > 8) return;
  const l = w - side, r = w + side, colour = 0x343539;
  for (let i = 1; i < count; i++) {
    const h = base + step * i;
    if (z === 17) f.box(l, r, -0.02, 0.87, h - 0.15, h, colour);
    else f.panel(l, r, 0.6, h - 0.15, h + 0.05, colour);
    f.panel(l, r, 0.87, h + 0.86, h + 0.95, colour);
    for (let j = 0; j <= 6; j++) {
      const x = l + j * (r - l) / 6;
      f.panel(x - 0.03, x + 0.03, 0.88, h, h + 0.90, colour);
    }
    if (i + 1 < count) {
      f.slash(l + 0.2, r - 0.2, 0.52, h, h + step, 0.19, colour);
      if (z === 17) {
        f.slash(l + 0.2, r - 0.2, 0.53, h + 0.8, h + step + 0.8, 0.075, colour);
        for (let j = 1; j < 7; j++) {
          const x = l + 0.2 + j / 7 * (r - l - 0.4), y = h + j / 7 * step;
          f.panel(x, x + 0.05, 0.55, y, y + 0.83, colour);
        }
      }
    }
  }
}

const accents = [0x286461, 0x8b443b, 0x334d63, 0xc58b43, 0x6e4344, 0x394d3f];
const bay = (shape: number, glass: number, lamp: number, cols: number, rows: number, u: number, v: number): GridPaint =>
  ({ shape, glass, lamp, cols: Math.min(238, cols), rows: Math.min(238, rows), u: Math.min(u, 254 - Math.min(238, cols)), v });

function ground(f: Elevation, d: Design, wall: number, cols: number, high: number, z: number, u: number, entrance: boolean) {
  const w = f.width, cell = w / cols;
  const narrow = d.kind === "rowhouse" || d.kind === "brownstone";
  const base = mix(wall, d.trim, d.store ? 0.28 : 0.52);
  const iron = d.curtain ? d.edge : 0x343837;
  const glass = d.store || d.curtain;
  const ink = bay(glass ? windowByte(0.82, 0.7, false) : d.shape, d.pane, glass ? lightCodes.shop : d.lamp, 1, 1, u, 2);
  const slot = d.store || d.curtain || w > 14 ? Math.floor(cols / 2) : d.seed % 2 ? 0 : cols - 1;
  if (!entrance || cell < 1.27 || w < 3) {
    f.panel(0, w, 0, 0, high, base, { ...ink, cols });
    return;
  }
  const x = slot * cell, end = x + cell, c = x + cell / 2;
  f.panel(0, x, 0, 0, high, base, { ...ink, cols: slot });
  f.panel(end, w, 0, 0, high, base, { ...ink, cols: cols - slot - 1, u: u + slot + 1 });
  f.panel(x, end, 0, 0, high, base);
  const door = Math.min(cell * 0.39, glass ? 1.24 : 0.71), stoop = narrow && high > 2.95 ? 0.71 : 0.08;
  const top = Math.min(high - 0.29, stoop + (glass ? 2.85 : 2.32));
  f.panel(c - door - 0.11, c + door + 0.11, 0.045, stoop, top + 0.14, d.edge);
  f.panel(c - door, c + door, 0.077, stoop, top, glass ? iron : accents[d.seed % accents.length]!,
    bay(windowByte(0.74, glass ? 0.84 : 0.59, false), 0x446170, lightCodes.stairs, glass ? 2 : 1, 1, u + slot, 2));
  if (z === 17) {
    if (narrow) {
      for (let i = 0; i < 4; i++) f.box(c - door - 0.14, c + door + 0.14, -0.02, (4 - i) * 0.32, stoop * i / 4,
        stoop * (i + 1) / 4, mix(d.trim, 0x452f22, 0.38));
      for (const side of [-1, 1]) {
        const a = c + side * (door + 0.14);
        f.box(a - 0.05, a + 0.05, 1.17, 1.28, 0, 1.01, iron, true);
        f.box(a - 0.08, a + 0.08, 0.02, 0.15, 0, 1.53, iron, true);
        f.mesh.wall(f.at(a, 0.1), f.at(a, 1.25), 0.93, 1.01, iron);
      }
    }
    f.box(c - door - 0.23, c + door + 0.23, -0.01, 0.29, top + 0.14, top + 0.27, d.trim);
    f.box(0, w, -0.05, 0.16, high - 0.14, high, d.edge);
    if (d.store && high > 3 && d.seed % 4 !== 0) {
      const colour = accents[(d.seed >>> 5) % accents.length]!;
      const span = Math.min(w - 0.32, 12);
      const l = (w - span) / 2, r = w - l;
      const a = f.at(l, 1.1), b = f.at(r, 1.1), q = f.at(r, 0.08), p = f.at(l, 0.08);
      const z0 = high - 0.59, z1 = high - 0.12;
      f.mesh.triangle([a.x, a.y, z0], [b.x, b.y, z0], [q.x, q.y, z1], colour);
      f.mesh.triangle([a.x, a.y, z0], [q.x, q.y, z1], [p.x, p.y, z1], colour);
      f.panel(l, r, 1.1, z0 - 0.17, z0, colour);
    }
  }
}

export function facade(f: Elevation, v: Footprint, d: Design, wall: number, z: number, base: number, top: number,
    street: boolean, entrance: boolean, seed: number) {
  const w = f.width, h = top - v.min;
  const smooth = d.curtain || d.kind === "modern";
  const blank = !d.shape || w < (d.curtain ? 1.05 : 1.54) || h < 2.2 || v.tags["building:part"] === "column" ||
    (v.min > 50 && v.area < 75 && h > 22);
  if (blank) { f.panel(0, w, 0, base, top, wall); return; }
  const chapel = d.kind === "chapel";
  const cols = clamp(1, Math.round(w / d.pitch), 224);
  const n = chapel ? Math.max(1, Math.floor(h / 9)) : clamp(1, Math.round(h / d.storey), 190);
  const u = 3 + ((seed + d.seed) % Math.min(160, 231 - cols));
  const start = 3 + Math.round(v.min / d.storey) % 12;
  const ink = bay(d.shape, d.pane, d.lamp, cols, n, u, start);
  const main = street && z >= 16 && w >= 3 && h > 2.5 && !chapel;
  const storey = h / n;
  const cut = main && base < 0.1 && n >= 1 && storey > 2.35;
  const floor = cut ? v.min + storey : base;
  if (cut) ground(f, d, wall, cols, floor, z, u, entrance);
  if (floor < top - 0.03) {
    const first = (floor - v.min) / storey;
    f.panel(0, w, 0, floor, top, wall, { ...ink, v: ink.v + first, rows: n - first });
  }
  // A few strong divisions stay legible as the individual mullions
  // disappear in the distance. Keep them tied to the floor grid.
  if (z >= 15 && w > 5 && h > 18 && (d.curtain || d.kind === "deco" || d.kind === "modern")) {
    const stripe = d.curtain ? mix(d.edge, 0x192c42, 0.3) : d.trim;
    f.panel(0, w, 0.12, top - Math.min(0.66, h * 0.05), top, stripe);
    if (w > 12 && d.curtain && d.seed % 3 !== 1) {
      const x = Math.min(0.48, w * 0.015);
      f.panel(0, x, 0.09, floor, top, d.edge);
      f.panel(w - x, w, 0.09, floor, top, d.edge);
    }
    if (z >= 16 && n >= 9 && d.seed % 3 !== 0) {
      const every = 6 + ((d.seed >>> 4) % 8);
      for (let i = every; i < n - 2; i += every) {
        const y = v.min + storey * i;
        if (y - 0.46 > floor) f.panel(0, w, 0.11, y - 0.46, y + 0.46, stripe);
      }
    }
  }
  if (!main) return;
  const ornate = z === 17 && entrance && d.old && d.kind !== "deco" && h < 40;
  if (h > 5 && !smooth && w >= 4.2) f.cornice(top, d.edge, ornate);
  else if (smooth) f.panel(0, w, 0.046, top - 0.24, top + 0.08, d.edge);
  if (d.kind === "tenement" && w >= 5.4 && w <= 22 && entrance && n >= 3 && n <= 8 && base < 0.1 && d.seed % 6 !== 0)
    escape(f, 0, storey, n, w / cols, z);
  if (z < 17) return;
  const rhythm = d.kind === "deco" || d.kind === "loft" || d.kind === "civic" || d.curtain;
  if (rhythm) {
    const amount = d.curtain ? 0.047 : d.kind === "loft" ? 0.13 : 0.16;
    const stride = Math.max(1, Math.ceil(cols / 26));
    for (let i = stride; i < cols; i += stride) {
      const x = i * w / cols;
      const rgb = d.curtain ? d.edge : d.trim;
      if (!d.curtain && cols < 18) f.box(x - amount, x + amount, -0.015, 0.14, floor, top - 0.18, rgb);
      else f.panel(x - amount, x + amount, 0.045, floor, top - 0.09, rgb);
    }
  }
  if (n <= 10 && cols <= 12 && !smooth && !chapel) {
    for (let i = 1; i < n; i++) {
      const y = v.min + storey * i;
      if (y + 0.4 <= floor) continue;
      if (d.kind === "loft" || d.kind === "slab") f.panel(0, w, 0.14, y - 0.08, y + 0.09, d.trim);
      else if (entrance && n * cols <= 72) {
        const half = w / cols * 0.316, dy = (1 - (2 + ((ink.shape >> 4) & 7)) / 10) * storey / 2;
        for (let j = 0; j < cols; j++) {
          const x = (j + 0.5) * w / cols;
          f.panel(x - half, x + half, 0.072, y + dy - 0.13, y + dy, d.trim);
          f.panel(x - half, x + half, 0.063, y + storey - dy, y + storey - dy + 0.16, d.trim);
        }
      }
    }
  }
}
