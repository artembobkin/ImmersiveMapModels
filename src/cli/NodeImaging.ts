// The pictures under Node: decoded, drawn on and encoded by Skia
// (`@napi-rs/canvas`), behind the tools' own interface (`imaging/Images.ts`).

import { Canvas, createCanvas, ImageData, loadImage, type Image } from "@napi-rs/canvas";
import type { Context2D, Imaging, Picture, Surface } from "../imaging/Images.ts";

class Drawn implements Picture {
  constructor(readonly source: Image | Canvas) {}
  get width() {
    return this.source.width;
  }
  get height() {
    return this.source.height;
  }
}

class CanvasSurface implements Surface {
  readonly canvas: Canvas;
  readonly context: Context2D;

  constructor(readonly width: number, readonly height: number) {
    this.canvas = createCanvas(width, height);
    const c = this.canvas.getContext("2d");
    const own: Record<string, unknown> = {
      drawPicture(p: Picture, dx: number, dy: number, dw: number, dh: number, s?: { x: number; y: number; w: number; h: number }) {
        const from = (p as Drawn).source;
        if (s) c.drawImage(from, s.x, s.y, s.w, s.h, dx, dy, dw, dh);
        else c.drawImage(from, dx, dy, dw, dh);
      },
      pixels: (x: number, y: number, w: number, h: number) => c.getImageData(x, y, w, h).data,
    };
    this.context = new Proxy(c as unknown as Context2D, {
      get(target, key) {
        if (typeof key === "string" && key in own) return own[key];
        const v = Reflect.get(target, key, target) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
      set(target, key, value) {
        return Reflect.set(target, key, value, target);
      },
    });
  }
}

export function nodeImaging(): Imaging {
  return {
    async decode(bytes) {
      try {
        return new Drawn(await loadImage(Buffer.from(bytes)));
      } catch {
        return null;
      }
    },
    async fromPixels(rgba, width, height) {
      const canvas = createCanvas(width, height);
      canvas.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
      return new Drawn(canvas);
    },
    surface: (width, height) => new CanvasSurface(width, height),
    async encode(surface, type, quality = 0.85) {
      const { canvas } = surface as CanvasSurface;
      const bytes = type === "image/png" ? await canvas.encode("png") : await canvas.encode(type === "image/webp" ? "webp" : "jpeg", Math.round(quality * 100));
      return new Uint8Array(bytes);
    },
  };
}
