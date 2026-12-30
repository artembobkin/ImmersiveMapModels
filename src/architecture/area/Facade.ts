import { windowByte } from "../../render/DrawnWalls.ts";
import { lightCodes } from "../../render/WindowLights.ts";
import { clamp, type Footprint } from "./Plan.ts";
import { Elevation, type GridPaint } from "./Mesh.ts";
import { mix, type Design } from "./Style.ts";

// From the map the platforms, outer rails and diagonal read as a fire
// escape. The small bars and individual treads would be sub-pixel.
function escape(f: Elevation, step: number, count: number, pitch: number) {
  const w = f.width / 2, side = Math.min(1.74, pitch * 0.84, w - 0.64);
  if (side < 0.84) return;
  const l = w - side, r = w + side, colour = 0x343539;
  for (let i = 1; i < count; i++) {
    const h = step * i;
    f.panel(l, r, 0.87, h - 0.16, h + 0.04, colour);
    f.panel(l, r, 0.87, h + 0.82, h + 0.95, colour);
    if (i + 1 < count) f.slash(l + 0.2, r - 0.2, 0.52, h, h + step, 0.22, colour);
  }
  for (const x of [l, r]) f.panel(x - 0.055, x + 0.055, 0.87, step, (count - 1) * step + 0.95, colour);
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
  if (z < 17 || !entrance || cell < 1.27 || w < 3) {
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
  if (narrow) {
    // A stepped stoop with a continuous handrail on either side.
    for (let i = 0; i < 3; i++) f.box(c - door - 0.14, c + door + 0.14, -0.02, (3 - i) * 0.38,
      stoop * i / 3, stoop * (i + 1) / 3, mix(d.trim, 0x452f22, 0.38));
    for (const side of [-1, 1]) {
      const a = c + side * (door + 0.14);
      const rail = new Elevation(f.mesh, f.at(a, 0.08), f.at(a, 1.13));
      rail.slash(0, rail.width, 0, 1.47, 0.85, 0.12, iron);
      rail.panel(0, 0.09, 0, stoop, 1.48, iron);
      rail.panel(rail.width - 0.09, rail.width, 0, 0, 0.88, iron);
    }
  }
  f.panel(c - door - 0.2, c + door + 0.2, 0.11, top + 0.14, top + 0.3, d.trim);
  f.panel(0, w, 0.12, high - 0.2, high, d.edge);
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
  // Only street elevations get relief. Return walls keep their window
  // grid in a single painted panel, independent of the number of floors.
  if (!main) return;
  if (h > 5 && w >= 4.2 && !smooth && z === 17) {
    const depth = entrance && d.old ? 0.42 : 0.25;
    f.box(0, w, -0.04, depth, top - 0.33, top + 0.14, d.edge, false, d.trim);
  } else f.panel(0, w, 0.06, top - 0.26, top + 0.06, d.edge);
  if (z < 17) return;
  if (d.kind === "tenement" && w >= 5.4 && w <= 22 && entrance && n >= 3 && n <= 8 && base < 0.1 && d.seed % 6 !== 0)
    escape(f, storey, n, w / cols);
  if (d.kind === "deco" || d.kind === "loft" || d.kind === "civic" || d.curtain) {
    const amount = d.curtain ? 0.085 : 0.16;
    const stride = Math.max(1, Math.ceil(cols / 12));
    for (let i = stride; i < cols; i += stride) {
      const x = i * w / cols;
      f.panel(x - amount, x + amount, 0.09, floor, top - 0.18, d.curtain ? d.edge : d.trim);
    }
  }
  if (d.kind === "loft" || d.kind === "slab" || smooth && n >= 9) {
    const stride = Math.max(1, Math.ceil(n / 8));
    for (let i = stride; i < n; i += stride) {
      const y = v.min + storey * i;
      if (y - 0.1 > floor) f.panel(0, w, 0.12, y - 0.1, y + 0.1, d.trim);
    }
  }
}
