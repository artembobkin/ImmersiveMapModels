// The photos the agent is shown, the building framed in red where each
// photo's pose puts it and the rest dimmed, not painted over (the agent
// judges the pose by what is around: a frame on another building is a wrong
// pose), a panorama cut round it first. A port of the editor's
// `ContactSheet` and `StreetMarking`.

import type { Imaging, Picture, Surface } from "../../imaging/Images.ts";
import type { Box } from "./StreetView.ts";

export interface Cell {
  picture: Picture | null;
  /** The frame, as fractions of the picture; null for none. */
  box: Box | null;
  /** Whether to cut the picture to the frame first (a panorama). */
  cut: boolean;
  label: string;
}

/** The cut round a panorama's box, as fractions: west, east, top, bottom. */
function cutBounds(box: Box): [number, number, number, number] {
  return [Math.max(0, box.x - 0.03), Math.min(1, box.x + box.w + 0.03), Math.max(0, box.y - 0.04), Math.min(1, box.y + box.h + 0.03)];
}

/** The part of the picture shown (in its pixels) and the frame within it (fractions of that part). */
function shownPart(cell: Cell): { src: { x: number; y: number; w: number; h: number }; box: Box | null } | null {
  const p = cell.picture;
  if (!p) return null;
  const whole = { x: 0, y: 0, w: p.width, h: p.height };
  if (!cell.cut || !cell.box) return { src: whole, box: cell.box };
  const [cx0, cx1, cy0, cy1] = cutBounds(cell.box);
  const src = { x: cx0 * p.width, y: cy0 * p.height, w: (cx1 - cx0) * p.width, h: (cy1 - cy0) * p.height };
  if (src.w <= 50 || src.h <= 50) return { src: whole, box: cell.box };
  const b = cell.box;
  return { src, box: { x: (b.x - cx0) / (cx1 - cx0), y: (b.y - cy0) / (cy1 - cy0), w: b.w / (cx1 - cx0), h: b.h / (cy1 - cy0) } };
}

/** The picture in `at`, its outside the frame dimmed `alpha` deep and the frame stroked in red. */
function drawFramed(s: Surface, cell: Cell, at: { x: number; y: number; w: number; h: number }, alpha: number, line: number): void {
  const part = shownPart(cell);
  if (!part) return;
  const g = s.context;
  const k = Math.min(at.w / part.src.w, at.h / part.src.h), dw = part.src.w * k, dh = part.src.h * k;
  const x = at.x + (at.w - dw) / 2, y = at.y + (at.h - dh) / 2;
  g.drawPicture(cell.picture!, x, y, dw, dh, part.src);
  if (!part.box) return;
  const f = { x: x + part.box.x * dw, y: y + part.box.y * dh, w: part.box.w * dw, h: part.box.h * dh };
  g.save();
  g.beginPath();
  g.rect(x, y, dw, dh);
  g.rect(f.x, f.y, f.w, f.h);
  g.fillStyle = `rgba(0, 0, 0, ${alpha})`;
  g.fill("evenodd");
  g.restore();
  g.strokeStyle = "rgba(255, 26, 26, 0.95)";
  g.lineWidth = line;
  g.strokeRect(f.x - line / 2, f.y - line / 2, f.w + line, f.h + line);
}

/** One picture with its frame, at most `maxSide` across. */
export async function framedOne(imaging: Imaging, cell: Cell, maxSide: number): Promise<Uint8Array | null> {
  const part = shownPart(cell);
  if (!part) return null;
  const k = Math.min(1, maxSide / Math.max(part.src.w, part.src.h));
  const w = Math.round(part.src.w * k), h = Math.round(part.src.h * k);
  const s = imaging.surface(w, h);
  drawFramed(s, cell, { x: 0, y: 0, w, h }, 0.55, Math.max(3, w * 0.004));
  return imaging.encode(s, "image/jpeg", 0.82);
}

/** A grid of pictures with a label each over it. */
export async function contactSheet(imaging: Imaging, cells: readonly Cell[]): Promise<Uint8Array | null> {
  if (cells.every((c) => !c.picture)) return null;
  const columns = cells.length <= 4 ? 2 : cells.length <= 9 ? 3 : 4, rows = Math.ceil(cells.length / columns);
  const cw = 320, ch = 260, pad = 6, labelH = 22;
  const s = imaging.surface(columns * cw, rows * ch);
  const g = s.context;
  g.fillStyle = "#1f1f1f";
  g.fillRect(0, 0, s.width, s.height);
  cells.forEach((cell, k) => {
    const x = (k % columns) * cw, y = Math.floor(k / columns) * ch;
    drawFramed(s, cell, { x: x + pad, y: y + pad + labelH, w: cw - 2 * pad, h: ch - 2 * pad - labelH }, 0.65, 3);
    g.fillStyle = "#ffffff";
    g.font = "bold 15px sans-serif";
    g.textBaseline = "top";
    g.fillText(cell.label, x + pad, y + pad + 2);
  });
  return imaging.encode(s, "image/jpeg", 0.85);
}
