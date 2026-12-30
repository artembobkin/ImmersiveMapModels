import type { V3 } from "../render/Camera.ts";
import { roomHash } from "../render/WindowLights.ts";
import { floorBase, gardenLevel, groundGrid, openingSize, type House, type Opening } from "./Layout.ts";
import { awning, brass, cream, iron, paint, palette, rail, tint, type Paint } from "./Materials.ts";
import { paintedGrid } from "./Painted.ts";
import { room } from "./Rooms.ts";
import type { Frame } from "./Mesh.ts";

/** 0 is a pane on a distant wall, 1 a framed pane, 2 a cut, 3 a dressed reveal. */
export type Detail = 0 | 1 | 2 | 3;
const glass = [0x416688, 0x54819d, 0x405976, 0x72a3b5, 0x527994, 0x367491].map((c) => paint(c, "glass"));

/** A single cell fills its entire piece of the wall. The arch and its
 * surround use the same divisions, from lower left counter-clockwise. */
function opening(f: Frame, h: House, wall: Paint, a: number, b: number, base: number, top: number,
  sill: number, head: number, width: number, kind: Opening, detail: Detail, pane: Paint, modular: boolean, close: boolean) {
  const x = (a + b) / 2, l = x - width / 2, r = x + width / 2;
  const { trim, sash, door } = palette(h);
  const entry = kind === "door", store = kind === "store", factory = kind === "factory";
  const modern = h.style.kind === "modern" && f.cos === 1, casement = kind === "casement";
  const frame = entry ? door : (store || factory) && h.style.frames === undefined ? iron : sash;
  const rise = kind === "arch" ? Math.min(width * 0.31, 0.55) : 0;
  const count = rise ? (detail === 3 ? (modular ? 6 : 8) : detail ? 4 : 3) : 1;
  // One reveal profile can span many surveyed opening sizes. Scale the
  // margin in both axes together with its pane. Depth stays in metres.
  const shared = modular && close && detail >= 2;
  const sx = shared ? width / (store || factory ? 2.8 : 1.6) : 1;
  const sy = shared ? (head - sill) / (entry || store ? 3.25 : 2.1) : 1;
  const profile: V3 = [sx, sy, 1];
  const contour = (margin: number, z: number): V3[] => {
    const dx = width / 2 - margin * sx, inset = margin * sy;
    // A proportional arch scales to every opening with one mesh.
    const arch = modular && rise ? (head - sill - 2 * inset) * 0.26 : rise;
    const points: V3[] = [[x - dx, sill + inset, z], [x + dx, sill + inset, z]];
    for (let i = 0; i <= count; i++) {
      const t = Math.PI * i / count;
      points.push([x + Math.cos(t) * dx, head - inset - arch * (1 - Math.sin(t)), z]);
    }
    return points;
  };
  const cut = detail >= 2, z = cut ? -0.205 : 0.022;
  const edge = contour(0, 0);
  if (cut) {
    f.panel(wall, a, l, base, top);
    f.panel(wall, r, b, base, top);
    f.panel(wall, l, r, base, sill);
    // Draw the variable lintel as one panel. The shapes between the
    // crown and the curve now scale to any arch of the same profile.
    const cap = modular && rise ? head : top;
    if (cap < top) f.panel(wall, l, r, cap, top);
    for (let i = 2; i < edge.length - 1; i++) {
      const p = edge[i]!, q = edge[i + 1]!;
      const piece = [q, p];
      if (cap - p[1] > 1e-7) piece.push([p[0], cap, 0]);
      if (cap - q[1] > 1e-7) piece.push([q[0], cap, 0]);
      if (piece.length >= 3) f.face(wall, piece);
    }
    const inside = contour(0.055, -0.14);
    f.surround(tint(trim, 0.79), edge, inside, profile);
    f.surround(frame, inside, contour(0.135, z), profile);
  } else if (detail) {
    f.face(frame, contour(0, z - 0.012));
  }
  const margin = cut ? 0.135 : detail ? 0.085 : 0;
  const inset = margin * sx, vertical = margin * sy;
  f.face(entry ? door : pane, contour(margin, z));
  if (!detail) {
    if (entry) f.panel(pane, x - width * 0.36, x + width * 0.36, sill + 0.9, head - 0.62, z + 0.018);
    return;
  }
  const w = width - 2 * inset, bar = 0.078;
  const transom = entry || store ? head - 0.66 : casement ? sill + (head - sill) * 0.27 : (sill + head - rise * 0.4) / 2;
  if (entry) {
    f.panel(pane, x - w * 0.36, x + w * 0.36, sill + (modern ? 0.19 : 0.86), transom - 0.08, z + 0.018);
    f.panel(pane, x - w * 0.4, x + w * 0.4, transom + 0.08, head - 0.22, z + 0.018);
    if (detail >= 2) {
      f.block(brass, x + w * 0.4, sill + 1.13, z + 0.07, 0.075, 0.39, 0.09);
      if (!modern) f.panel(tint(door, 1.3), x - w * 0.36, x + w * 0.36, sill + 0.2, sill + 0.68, z + 0.02);
    }
  } else if (casement) {
    f.panel(frame, l + inset, r - inset, transom - 0.04, transom + 0.04, z + 0.012);
    f.panel(frame, x - 0.043, x + 0.043, transom + 0.04, head - vertical, z + 0.016);
    if (detail >= 2) f.block(frame, x, sill - 0.04, 0.053, width + 0.08, 0.08, 0.106, true);
    return;
  } else {
    if (detail === 3 && !factory && !store && pane.colour === glass[3]!.colour) {
      // A half-drawn linen shade on a few rooms. Keep the arch visible.
      f.panel(tint(cream, 0.87), l + inset, r - inset, head - rise - 0.52, head - rise - vertical, z + 0.006);
    }
    if (detail === 3 && store) {
      const c = tint(pane, 1.34);
      for (const offset of [0.24, 0.43]) {
        const u = l + inset + offset, v = Math.min(w * 0.25, 0.45);
        f.face(c, [[u, transom - 1.23, z + 0.008], [u + 0.084, transom - 1.23, z + 0.008],
          [u + v + 0.084, transom - 0.31, z + 0.008], [u + v, transom - 0.31, z + 0.008]]);
      }
    }
    if (!close || factory || store) f.panel(frame, l + inset, r - inset, transom - bar / 2, transom + bar / 2, z + 0.01);
    if (factory || store) {
      const n = factory && w > 2 ? 3 : 2;
      for (let i = 1; i < n; i++) {
        const u = l + inset + w * i / n;
        f.panel(frame, u - bar / 2, u + bar / 2, sill + vertical, head - vertical, z + 0.014);
      }
      if (factory && detail === 3) f.panel(frame, l + inset, r - inset, head - 0.53, head - 0.46, z + 0.01);
    } else if ((detail === 3 || close) && kind !== "one-over-one") {
      f.panel(frame, x - 0.03, x + 0.03, transom + (close ? bar / 2 : 0), head - vertical, z + 0.014);
    }
  }
  if (close && !entry && !store && !factory) {
    // A lower sash and its meeting rail sit just in front of the glass.
    // The pane keeps its original room coordinates and night lighting.
    if (kind !== "one-over-one") f.panel(frame, x - 0.029, x + 0.029, sill + vertical, transom - bar / 2, z + 0.014);
    f.block(frame, x, transom, z + 0.046, w, bar, 0.067, true);
  }
  if (modern) return;
  if (detail === 3 && !store) {
    if (rise) f.surround(trim, contour(-0.105, 0.04), contour(0, 0), profile);
    else f.moulding(trim, x, head + 0.095, 0, width + 0.28, 0.19, 0.19, modular ? 2 : 4);
    if (!entry) f.moulding(trim, x, sill - 0.075, 0, width + 0.29, 0.15, 0.24, modular ? 2 : 4);
  } else if (close && !entry && !store) {
    f.block(trim, x, sill - 0.065, 0.10, width + 0.18, 0.13, 0.2, true);
  } else if (!entry && !store) {
    f.panel(trim, l - 0.09, r + 0.09, sill - 0.13, sill + (modular && !cut ? 0.03 : 0), 0.036);
  }
}

function canopy(f: Frame, h: House, detail: Detail) {
  const { door, awning: hue } = h.style.ground;
  if (hue === "none") return;
  const cloth = paint(awning[hue]);
  const from = -h.width / 2 + 0.42 + (door === "left" ? h.pitch : 0);
  const to = h.width / 2 - 0.42 - (door === "right" ? h.pitch : 0);
  const n = detail >= 2 ? Math.floor((to - from) / 0.86) * 2 + 1 : 1;
  for (let i = 0; i < n; i++) {
    const a = from + (to - from) * i / n, b = from + (to - from) * (i + 1) / n;
    const p = i % 2 ? cream : cloth;
    f.face(p, [[a, 2.94, 1.06], [b, 2.94, 1.06], [b, 3.57, 0], [a, 3.57, 0]]);
    if (detail >= 2) {
      const hem: V3[] = [];
      for (let k = 0; k <= 5; k++) {
        const angle = k * Math.PI / 5;
        hem.push([(a + b) / 2 - (b - a) / 2 * Math.cos(angle), 2.81 - 0.127 * Math.sin(angle), 1.06]);
      }
      f.face(p, [...hem, [b, 2.94, 1.06], [a, 2.94, 1.06]]);
    } else f.panel(p, a, b, 2.72, 2.94, 1.06);
  }
  f.face(cloth, [[to, 2.94, 1.06], [to, 2.94, 0], [to, 3.57, 0]]);
  f.face(cloth, [[from, 2.94, 0], [from, 2.94, 1.06], [from, 3.57, 0]]);
}

/** The raised entrance has a landing and twin rails following the stairs. */
function stoop(f: Frame, x: number, w: number, trim: Paint, detail: Detail, landing: number) {
  const stone = tint(trim, 0.91);
  const garden = landing === gardenLevel;
  const run = garden ? 2.46 : 2;
  f.block(stone, x, landing / 2, 0.55, w, landing, 1.1, true);
  const n = detail >= 2 ? garden ? 9 : 6 : 3;
  for (let i = 0; i < n; i++) {
    const h = landing * (n - i) / (n + 1);
    f.block(trim, x, h / 2, 1.1 + (i + 0.5) * run / n, w, h, run / n, true);
  }
  if (detail) for (const u of [x - w / 2 + 0.075, x + w / 2 - 0.075]) {
    const high = landing + 0.89, foot = 1 + run;
    f.bar(iron, [u, high, 0], [u, high, 1.1], 0.1);
    f.bar(iron, [u, high, 1.1], [u, 1.02, foot], 0.1);
    f.block(iron, u, landing + 0.42, 1.07, 0.12, 0.98, 0.12);
    f.block(iron, u, 0.54, foot, 0.14, 1.07, 0.14);
    if (detail >= 2) f.block(brass, u, 1.11, foot, 0.17, 0.1, 0.17);
    if (garden && detail >= 2) for (let i = 1; i < n; i++) {
      const t = i / n;
      f.block(iron, u, high - (high - 1.02) * t - 0.51, 1.1 + (foot - 1.1) * t, 0.048, 1.02, 0.048);
    }
  }
}

// A garden-level entrance is tucked under the raised parlour. Its other
// windows are separate from the parlour glass and have their own lights.
function gardenFront(f: Frame, h: House, from: number, to: number, door: number, detail: Detail) {
  const { plinth, trim, sash } = palette(h);
  const position = h.style.ground.gardenDoor ?? "far";
  const access = position === "none" ? -1 : position === "near" ? (door ? door - 1 : 1) : (door ? 0 : h.bays - 1);
  f.panel(plinth, from, to, 0, gardenLevel);
  f.block(trim, 0, gardenLevel - 0.085, 0.075, to - from, 0.17, 0.15, true);
  for (let i = 0; i < h.bays; i++) {
    if (i === door) continue;
    const x = (i + 0.5 - h.bays / 2) * h.pitch, w = Math.min(1.27, h.pitch * 0.56);
    const entry = i === access, bottom = entry ? 0 : 0.38;
    f.panel(sash, x - w / 2, x + w / 2, bottom, 1.66, 0.022);
    f.panel({ ...glass[2]!, room: room(h, f, h.pitch, i, -1, entry ? "door" : "sash") },
      x - w * 0.4, x + w * 0.4, bottom + (entry ? 0.48 : 0.1), 1.55, 0.035);
    if (detail >= 2) for (let k = -2; k <= 2; k++)
      f.panel(iron, x + k * w * 0.16 - 0.02, x + k * w * 0.16 + 0.02, bottom + 0.06, 1.61, 0.053);
  }
}

/** Original centre and span stay fixed, including at stepped upper floors. */
export function facade(f: Frame, h: House, width: number, from: number, to: number,
  first: number, last: number, side: "street" | "rear" | "side", detail: Detail, seed: number, compact = false, modular = false, close = false) {
  // Split only the storey with its own module or finish. Keep the rear,
  // party walls and upper window axes independent of the ground floor.
  if (side === "street" && !first && h.style.baseBays && h.bays !== h.style.baseBays) {
    const { bays, pitch } = groundGrid(h);
    facade(f, { ...h, bays, pitch }, width, from, to, 0, 1, side, detail, seed, compact, modular, close);
    if (last === 1) return;
    first = 1;
  }
  if (side === "street" && h.style.top && last === h.floors) {
    const style = { ...h.style, wall: h.style.top, top: undefined };
    facade(f, { ...h, style }, width, from, to, last - 1, last, side, detail, seed, compact, modular, close);
    if (--last === first) return;
  }
  const { style } = h, { trim, wall, plinth } = palette(h);
  const street = side === "street", bays = street ? h.bays : side === "rear" ? h.rearBays : h.sideBays;
  const window = street && !(compact && style.street.window === "arch") ? style.street.window : "sash";
  if (modular && !detail) {
    // One grid per floor height replaces an entire wall of separate panes.
    // The main entrance and storefront retain their own geometry.
    if (!street && !first) paintedGrid(f, h, width, bays, 0, 1, window, from, to);
    paintedGrid(f, h, width, bays, first || 1, last, window, from, to);
    if (!street || first) return;
    last = 1;
  }
  const step = (width - 0.72) / bays, origin = -width / 2 + 0.36;
  const { door } = groundGrid(h);
  const garden = street && style.ground.kind === "garden";
  if (garden && !first) gardenFront(f, h, from, to, door, detail);
  if (detail < 2) {
    const distinct = street && !first && (garden || plinth !== wall);
    if (distinct && !garden) f.panel(plinth, from, to, 0, h.groundHeight);
    f.panel(wall, from, to, distinct ? garden ? gardenLevel : h.groundHeight : floorBase(h, first), floorBase(h, last));
  }
  for (let row = first; row < last; row++) {
    const ground = street && row === 0, skin = ground && !garden ? plinth : wall;
    const base = garden && !row ? gardenLevel : floorBase(h, row), top = floorBase(h, row + 1);
    if (detail >= 2) {
      f.panel(skin, from, origin, base, top);
      f.panel(skin, -origin, to, base, top);
    }
    for (let i = 0; i < bays; i++) {
      const a = origin + i * step, b = a + step, x = (a + b) / 2;
      const pane = glass[roomHash(i, row, seed) % glass.length]!;
      const kind = ground && i === door ? "door" : ground && style.ground.kind === "shop" ? "store" : window;
      const { raised, sill, head, width } = openingSize(h, kind, step, row, street, i);
      // Stock reveals in 20 cm sizes keep the original bay centres and
      // fit inside the survey. Flat panes scale without a size catalogue.
      const w = modular && detail >= 2 ? Math.floor(width * 5) / 5 : width;
      const address = room(h, f, step, i, row, ground && (kind === "door" || kind === "store") ? kind : street ? h.style.street.window : "sash");
      opening(f, h, skin, a, b, base, top, sill, head, w, kind, detail, { ...pane, room: address }, modular, close);
      if (ground && kind !== "door" && detail >= 2 && !garden && style.kind !== "modern") {
        f.block(tint(trim, 0.83), x, 0.14, 0.055, step, 0.28, 0.11, true);
        if (raised) {
          f.panel(iron, x - w * 0.42, x + w * 0.42, 0.34, 1.04, 0.02);
          f.moulding(trim, x, 1.15, 0, step, 0.17, 0.22);
          for (let j = -2; j <= 2; j++) f.panel(rail, x + j * w / 7 - 0.028, x + j * w / 7 + 0.028, 0.34, 1.04, 0.055);
        }
      }
      if (kind === "door" && raised) stoop(f, x, Math.min(2.24, step - 0.12), trim, detail, sill);
      if (kind === "door" && detail >= 2 && style.kind !== "modern") {
        for (const u of [x - w / 2 - 0.1, x + w / 2 + 0.1]) f.block(trim, u, (head + sill) / 2, 0.075, 0.18, head - sill, 0.15, true);
        f.moulding(trim, x, head + 0.24, 0, w + 0.55, 0.2, 0.4);
        if (detail === 3) {
          f.block(iron, x, head + 0.075, 0.21, 0.29, 0.1, 0.25);
          f.block(brass, x, head - 0.025, 0.21, 0.23, 0.17, 0.19);
        }
      }
    }
    if (ground && style.ground.kind === "shop") canopy(f, h, detail);
  }
}
