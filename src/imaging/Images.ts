// The pictures the tools read and draw: a photo decoded, a surface drawn
// on with a 2D context, and the surface
// encoded as a JPEG or a PNG. Behind one interface (`Imaging`), so the tools run in the
// tests with a fake that draws nothing.

/** A decoded picture, drawable on a surface. */
export interface Picture {
  readonly width: number;
  readonly height: number;
}

/** What the tools draw with: a part of the canvas 2D context, y down from the top left. */
export interface Context2D {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  font: string;
  textBaseline: CanvasTextBaseline;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  rect(x: number, y: number, w: number, h: number): void;
  stroke(): void;
  fill(rule?: CanvasFillRule): void;
  clip(rule?: CanvasFillRule): void;
  save(): void;
  restore(): void;
  fillText(text: string, x: number, y: number): void;
  /** The picture, or its part (sx, sy, sw, sh), into the rectangle dx, dy, dw, dh. */
  drawPicture(p: Picture, dx: number, dy: number, dw: number, dh: number, source?: { x: number; y: number; w: number; h: number }): void;
  /** RGBA bytes, row by row from the top. */
  pixels(x: number, y: number, w: number, h: number): Uint8ClampedArray;
}

export interface Surface {
  readonly width: number;
  readonly height: number;
  readonly context: Context2D;
}

export type ImageType = "image/jpeg" | "image/png" | "image/webp";

export interface Imaging {
  decode(bytes: Uint8Array): Promise<Picture | null>;
  /** RGBA pixels, row 0 on top, as a picture. */
  fromPixels(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Promise<Picture>;
  surface(width: number, height: number): Surface;
  encode(surface: Surface, type: ImageType, quality?: number): Promise<Uint8Array>;
}

/** A picture fitted within `maxSide`, never enlarged, encoded (`sips -Z`). */
export async function fitted(imaging: Imaging, p: Picture, maxSide: number, type: ImageType = "image/jpeg", quality = 0.85): Promise<Uint8Array> {
  const scale = Math.min(1, maxSide / Math.max(p.width, p.height));
  const w = Math.max(1, Math.round(p.width * scale)), h = Math.max(1, Math.round(p.height * scale));
  const s = imaging.surface(w, h);
  s.context.drawPicture(p, 0, 0, w, h);
  return imaging.encode(s, type, quality);
}
