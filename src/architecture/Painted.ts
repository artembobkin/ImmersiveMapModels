// Distant New York facades. One continuous panel can carry a whole grid of
// windows. Only a different floor height, wall plane or kind of opening
// needs another panel. The grid belongs to the wall, never floats in front.
import { budget } from "../modelling/Budget.ts";
import type { V3 } from "../render/Camera.ts";
import { room } from "./Rooms.ts";
import { tankZ } from "./Fixtures.ts";
import { floorBase, gardenLevel, groundGrid, openingSize, type House, type Opening } from "./Layout.ts";
import { awning, felt, iron, paint, palette, tint, wood, type Paint } from "./Materials.ts";
import { type Forms, Frame, Geometry } from "./Mesh.ts";

/** Clip at actual wall edges (including rounded returns) without
 * stretching the grid or moving a room to another lighting cell. */
export function paintedGrid(frame: Frame, h: House, span: number, count: number,
  first: number, last: number, kind: Opening, from = -span / 2, to = span / 2, overviewWall?: Paint) {
  if (first >= last) return;
  const cell = (span - 0.72) / count, origin = -span / 2 + 0.36;
  const { sill, head, base, top } = openingSize(h, kind, cell, first, frame.cos === 1);
  const shift = 0.5 - ((sill + head) / 2 - base) / (top - base);
  const { u, v, shape, lamp } = room(h, frame, cell, 0, first, kind);
  const glass = kind === "store" ? 0x355572 : kind === "factory" ? 0x426885 : 0x4e7794;
  const paints = palette(h);
  const ground = !first && frame.cos === 1 && h.style.ground.kind !== "garden";
  frame.painted(overviewWall ?? (ground ? paints.plinth : paints.wall), from, to, base, floorBase(h, last),
    u + (from - origin) / cell, u + (to - origin) / cell, v + shift, v + last - first + shift,
    shape, overviewWall ? 0x96a4b1 : glass, lamp);
}

// At block scale the roof is only a handful of pixels. Blend the wall
// towards the surrounding stone and avoid high-contrast dots on the map.
function distantWall(rgb: number) {
  const channel = (shift: number, stone: number) => Math.round(((rgb >> shift & 255) + stone) / 2) << shift;
  return paint(channel(16, 247) | channel(8, 242) | channel(0, 235));
}

export function paintedHouse(h: House, zoom: 12 | 13 | "overview", setback: number, forms: Forms): Geometry {
  const { width, depth, height, groundHeight, floors, style, step, storey } = h;
  const { bays, pitch, door: index } = groundGrid(h);
  const { wall, door, trim, crown, plinth } = palette(h);
  const overview = zoom === "overview" ? distantWall(wall.colour) : undefined;
  const body = overview ?? paint(wall.colour);
  const g = new Geometry(forms), f = new Frame(g);
  const half = width / 2, upper = floors - step, shoulder = height - step * storey, front = step ? -setback : 0;

  // Preserve the side of the entrance even for a two-bay shop. Give the
  // door its own patch of masonry so it cannot have a window behind it.
  const left = index === 0;
  const x = (index + 0.5 - bays / 2) * pitch;
  const a = left ? -half : x - pitch / 2, b = index === bays - 1 ? half : x + pitch / 2;
  const shop = style.ground.kind === "shop";
  // The most complex distant silhouette has only one spare panel for
  // the entrance. Use a continuous ground band at this scale.
  const band = overview && step && !h.left && !h.right && style.sides === "windows" && style.ground.door === "center";
  if (band) {
    paintedGrid(f, h, width, bays, 0, 1, style.street.window, -half, half, overview);
  } else if (overview) {
    paintedGrid(f, h, width, bays, 0, 1, "door", a, b, overview);
  } else {
    const entry = openingSize(h, "door", pitch, 0, true), w = entry.width / 2;
    f.panel(style.ground.kind === "garden" ? body : paint(plinth.colour), a, b, 0, groundHeight);
    f.panel(door, x - w, x + w, entry.sill, entry.head, 0.024);
    if (entry.raised) f.panel(trim, x - w - 0.12, x + w + 0.12, 0, entry.sill, 0.024);
    const entrance = room(h, f, pitch, index, 0, "door");
    f.panel({ ...paint(0x416688, "glass"), room: entrance }, x - w * 0.72, x + w * 0.72,
      entry.sill + 0.9, entry.head - 0.62, 0.042);
  }
  if (!band) for (const [start, end] of [[-half, a], [b, half]] as const) {
    if (end <= start) continue;
    paintedGrid(f, h, width, bays, 0, 1, shop ? "store" : style.street.window, start, end, overview);
  }
  if (zoom === 13) {
    if (style.ground.kind === "garden") f.panel(paint(plinth.colour), left ? b : -half, left ? half : a, 0, gardenLevel, 0.024);
    else if (style.kind !== "modern" || shop) f.panel(trim, -half, half, groundHeight - 0.2, groundHeight, 0.024);
    f.panel(crown, -half, half, height - 0.32, height, front + 0.024);
  }
  if (!overview && style.ground.awning !== "none") {
    const a = -half + 0.42 + (left ? pitch : 0), b = half - 0.42 - (left ? 0 : pitch);
    f.panel(paint(awning[style.ground.awning]), a, b, 2.78, 3.57, 0.052);
  }
  paintedGrid(f, h, width, h.bays, 1, upper, style.street.window, -half, half, overview);
  if (step) paintedGrid(f.wall(0, front), h, width, h.bays, upper, floors, style.street.window, -half, half, overview);

  function other(frame: Frame, span: number, count: number, first: number, last: number, glazed: boolean) {
    if (!glazed) frame.panel(body, -span / 2, span / 2, floorBase(h, first), floorBase(h, last));
    else {
      if (!first) paintedGrid(frame, h, span, count, 0, 1, "sash", -span / 2, span / 2, overview);
      paintedGrid(frame, h, span, count, first || 1, last, "sash", -span / 2, span / 2, overview);
    }
  }
  other(f.wall(0, -depth, 2), width, h.rearBays, 0, floors, true);
  for (const sign of [-1, 1]) {
    const glazed = style.sides === "windows" && !(sign < 0 ? h.left : h.right);
    const side = (z: number) => f.wall(sign * half, (z - depth) / 2, sign < 0 ? 3 : 1);
    other(side(0), depth, h.sideBays, 0, upper, glazed);
    if (step) other(side(front), depth + front, h.sideBays, upper, floors, glazed);
  }
  const deck = (y: number, near: number, far: number): V3[] =>
    [[-half, y, near], [half, y, near], [half, y, far], [-half, y, far]];
  const roof = overview ? paint(0xd4d2cd) : felt;
  if (!overview) f.face(felt, deck(0, 0, -depth).reverse());
  if (step) f.face(roof, deck(shoulder, 0, front));
  f.face(roof, deck(height, front, -depth));

  // A low-sided tank stands on the deck. Omit its hidden bottom. A stepped
  // building needs the extra faces for its upper storeys instead.
  if (zoom === 13 && style.roof.includes("tank")) {
    const n = step ? 4 : 6, z = tankZ(h);
    const ring = (y: number): V3[] => Array.from({ length: n }, (_, i) => {
      const angle = (i + 0.5) * 2 * Math.PI / n;
      return [-half + 2.04 + 1.54 * Math.sin(angle), y, z + 1.54 * Math.cos(angle)];
    });
    const cone = g.count + 3 * n <= budget[13], peak: V3 = [-half + 2.04, height + 5.29, z];
    const low = ring(height), high = ring(height + (cone ? 4.46 : 5.1));
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      f.face(tint(wood, 0.9), [low[i]!, low[j]!, high[j]!, high[i]!]);
      if (cone) f.face(iron, [high[i]!, high[j]!, peak]);
    }
    if (!cone) f.face(iron, high);
  }
  if (g.count > budget[13]) throw new Error(`${h.id}: painted house exceeds ${budget[13]} triangles at zoom ${zoom}.`);
  return g;
}
