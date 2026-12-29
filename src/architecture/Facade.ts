import type { V3 } from "../render/Camera.ts";
import { roomHash } from "../render/WindowLights.ts";
import type { House } from "./Layout.ts";
import { awning, brass, cream, iron, paint, palette, rail, tint, type Paint } from "./Materials.ts";
import type { Frame } from "./Mesh.ts";

/** 0 is a pane on a distant wall, 1 a framed pane, 2 a cut, 3 a dressed reveal. */
export type Detail = 0 | 1 | 2 | 3;
type Opening = "sash" | "arch" | "factory" | "door" | "store";
const glass = [0x416688, 0x54819d, 0x405976, 0x72a3b5, 0x527994, 0x367491].map((c) => paint(c, "glass"));

/** A single cell fills its entire piece of the wall. The arch and its
 * surround use the same divisions, from lower left counter-clockwise. */
function opening(f: Frame, h: House, wall: Paint, a: number, b: number, base: number, top: number,
  sill: number, head: number, width: number, kind: Opening, detail: Detail, pane: Paint) {
  const x = (a + b) / 2, l = x - width / 2, r = x + width / 2;
  const { trim, sash, door } = palette(h);
  const entry = kind === "door", store = kind === "store", factory = kind === "factory";
  const frame = entry ? door : store || factory ? iron : sash;
  const rise = kind === "arch" && detail > 0 ? Math.min(width * 0.31, 0.55) : 0;
  const count = rise ? (detail === 3 ? 8 : 4) : 1;
  const contour = (inset: number, z: number): V3[] => {
    const dx = width / 2 - inset;
    const points: V3[] = [[x - dx, sill + inset, z], [x + dx, sill + inset, z]];
    for (let i = 0; i <= count; i++) {
      const t = Math.PI * i / count;
      points.push([x + Math.cos(t) * dx, head - inset - rise * (1 - Math.sin(t)), z]);
    }
    return points;
  };
  const ring = (outer: V3[], inner: V3[], p: Paint) => {
    for (let k = 0; k < outer.length; k++) {
      const j = (k + 1) % outer.length;
      f.face(p, [outer[k]!, outer[j]!, inner[j]!, inner[k]!]);
    }
  };
  const cut = detail >= 2, z = cut ? -0.205 : 0.022;
  const edge = contour(0, 0);
  if (cut) {
    f.panel(wall, a, l, base, top);
    f.panel(wall, r, b, base, top);
    f.panel(wall, l, r, base, sill);
    for (let i = 2; i < edge.length - 1; i++) {
      const p = edge[i]!, q = edge[i + 1]!;
      f.face(wall, [q, p, [p[0], top, 0], [q[0], top, 0]]);
    }
    const inside = contour(0.055, -0.14);
    ring(edge, inside, tint(trim, 0.79));
    ring(inside, contour(0.135, z), frame);
  } else if (detail) {
    f.face(frame, contour(0, z - 0.012));
  }
  const inset = cut ? 0.135 : detail ? 0.085 : 0;
  f.face(entry ? door : pane, contour(inset, z));
  if (!detail) return;
  const w = width - 2 * inset, bar = 0.078;
  const transom = entry || store ? head - 0.66 : (sill + head - rise * 0.4) / 2;
  if (entry) {
    f.panel(pane, x - w * 0.36, x + w * 0.36, sill + 0.86, transom - 0.08, z + 0.018);
    f.panel(pane, x - w * 0.4, x + w * 0.4, transom + 0.08, head - 0.22, z + 0.018);
    if (detail >= 2) {
      f.block(brass, x + w * 0.4, sill + 1.13, z + 0.07, 0.075, 0.39, 0.09);
      f.panel(tint(door, 1.3), x - w * 0.36, x + w * 0.36, sill + 0.2, sill + 0.68, z + 0.02);
    }
  } else {
    if (detail === 3 && !factory && !store && pane === glass[3]) {
      // A half-drawn linen shade on a few rooms. Keep the arch visible.
      f.panel(tint(cream, 0.87), l + inset, r - inset, head - rise - 0.52, head - rise - inset, z + 0.006);
    }
    if (detail === 3 && store) {
      const c = tint(pane, 1.34);
      for (const offset of [0.24, 0.43]) {
        const u = l + inset + offset, v = Math.min(w * 0.25, 0.45);
        f.face(c, [[u, transom - 1.23, z + 0.008], [u + 0.084, transom - 1.23, z + 0.008],
          [u + v + 0.084, transom - 0.31, z + 0.008], [u + v, transom - 0.31, z + 0.008]]);
      }
    }
    f.panel(frame, l + inset, r - inset, transom - bar / 2, transom + bar / 2, z + 0.01);
    if (factory || store) {
      const n = factory && w > 2 ? 3 : 2;
      for (let i = 1; i < n; i++) {
        const u = l + inset + w * i / n;
        f.panel(frame, u - bar / 2, u + bar / 2, sill + inset, head - inset, z + 0.014);
      }
      if (factory && detail === 3) f.panel(frame, l + inset, r - inset, head - 0.53, head - 0.46, z + 0.01);
    } else if (detail === 3) {
      f.panel(frame, x - 0.03, x + 0.03, transom, head - inset, z + 0.014);
    }
  }
  if (detail === 3 && !store) {
    if (rise) ring(contour(-0.105, 0.04), contour(0, 0), trim);
    else f.moulding(trim, x, head + 0.095, 0, width + 0.28, 0.19, 0.19);
    if (!entry) f.moulding(trim, x, sill - 0.075, 0, width + 0.29, 0.15, 0.24);
  } else if (!entry && !store) {
    f.panel(trim, l - 0.09, r + 0.09, sill - 0.13, sill, 0.036);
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
function stoop(f: Frame, x: number, w: number, trim: Paint, detail: Detail) {
  const stone = tint(trim, 0.91);
  f.block(stone, x, 0.6, 0.55, w, 1.2, 1.1, true);
  const n = detail >= 2 ? 6 : 3;
  for (let i = 0; i < n; i++) {
    const h = 1.2 * (n - i) / (n + 1);
    f.block(trim, x, h / 2, 1.1 + (i + 0.5) * 2 / n, w, h, 2 / n, true);
  }
  if (detail) for (const u of [x - w / 2 + 0.075, x + w / 2 - 0.075]) {
    f.bar(iron, [u, 2.09, 0], [u, 2.09, 1.1], 0.1);
    f.bar(iron, [u, 2.09, 1.1], [u, 1.02, 3], 0.1);
    f.block(iron, u, 1.62, 1.07, 0.12, 0.98, 0.12);
    f.block(iron, u, 0.54, 3, 0.14, 1.07, 0.14);
    if (detail >= 2) f.block(brass, u, 1.11, 3, 0.17, 0.1, 0.17);
  }
}

/** Original centre and span stay fixed, including at stepped upper floors. */
export function facade(f: Frame, h: House, width: number, from: number, to: number,
  first: number, last: number, side: "street" | "rear" | "side", detail: Detail, seed: number) {
  const { style, storey, groundHeight } = h, { trim, wall } = palette(h);
  const street = side === "street", bays = street ? h.bays : side === "rear" ? h.rearBays : h.sideBays;
  const step = (width - 0.72) / bays, origin = -width / 2 + 0.36;
  const door = style.ground.door === "left" ? 0 : bays - 1;
  const start = (i: number) => i ? groundHeight + (i - 1) * storey : 0;
  if (detail < 2) f.panel(wall, from, to, start(first), start(last));
  for (let row = first; row < last; row++) {
    const base = start(row), top = start(row + 1), ground = street && row === 0;
    if (detail >= 2) {
      f.panel(wall, from, origin, base, top);
      f.panel(wall, -origin, to, base, top);
    }
    for (let i = 0; i < bays; i++) {
      const a = origin + i * step, b = a + step, x = (a + b) / 2;
      const pane = glass[roomHash(i, row, seed) % glass.length]!;
      const kind = ground && i === door ? "door" : ground && style.ground.kind === "shop" ? "store" : street ? style.street.window : "sash";
      const raised = ground && style.ground.kind === "stoop";
      const sill = kind === "door" ? raised ? 1.2 : 0 : kind === "store" ? 0.34 : raised ? 1.51 : base + (top - base) * 0.215;
      const head = top - (ground ? 0.64 : 0.56);
      const w = Math.min(step - 0.44, kind === "door" ? 1.68 : kind === "store" ? step * 0.91 :
        kind === "factory" ? step * 0.83 : Math.min(1.85, step * 0.63));
      opening(f, h, wall, a, b, base, top, sill, head, w, kind, detail, pane);
      if (ground && kind !== "door" && detail >= 2) {
        f.block(tint(trim, 0.83), x, 0.14, 0.055, step, 0.28, 0.11, true);
        if (raised) {
          f.panel(iron, x - w * 0.42, x + w * 0.42, 0.34, 1.04, 0.02);
          f.moulding(trim, x, 1.15, 0, step, 0.17, 0.22);
          for (let j = -2; j <= 2; j++) f.panel(rail, x + j * w / 7 - 0.028, x + j * w / 7 + 0.028, 0.34, 1.04, 0.055);
        }
      }
      if (kind === "door" && raised) stoop(f, x, Math.min(2.24, step - 0.12), trim, detail);
      if (kind === "door" && detail >= 2) {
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
