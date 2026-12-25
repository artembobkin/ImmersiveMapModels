// Lettering, TileKit's `LandmarkGenerator+Letters`, in a bundled bold face
// in place of the Mac's Helvetica Bold: Liberation Sans Bold (SIL Open Font
// Licence, `fonts/LiberationSans-LICENSE.txt`), metrically compatible with
// Arial, so its advances and cap height are within a few per cent of
// Helvetica's. Each letter's outlines read with opentype.js, its curves
// flattened to three (quadratic) or four (cubic) segments as the Swift does,
// the rings simplified and told into outers and holes.

import { readFile } from "node:fs/promises";
import opentype, { type Font } from "opentype.js";
import type { P2 } from "./Vec.ts";
import { ccw } from "./Plan.ts";
import { simplifyLine } from "./geometry/Simplify.ts";
import { contains, polygon, polygonArea } from "./geometry/Planar.ts";
import { signedArea } from "./Vec.ts";

export interface Letter {
  outer: P2[];
  holes: P2[][];
}

export interface Glyph {
  letters: Letter[];
  advance: number;
}

/** The bundled bold face, its file. */
export const fontFile = new URL("./fonts/LiberationSans-Bold.ttf", import.meta.url);

let loading: Promise<Font> | undefined;

/** The bundled bold face, read once. */
export function loadFont(): Promise<Font> {
  loading ??= (async () => {
    const b = await readFile(fontFile);
    const bytes = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    return opentype.parse(bytes);
  })();
  return loading;
}

/** The letters of a text: for each UTF-16 unit its outer rings counter-
 * clockwise with their holes clockwise, in metres with the capitals
 * `height` tall, the letter's foot on y 0 and its left at x 0, and its
 * advance to the next. A space is an advance alone. */
export function glyphs(font: Font, text: string, height: number): Glyph[] {
  const os2 = (font.tables as { os2?: { sCapHeight?: number } }).os2;
  const capHeight = os2?.sCapHeight || font.unitsPerEm * 0.716;
  const scale = height / capHeight;
  const out: Glyph[] = [];
  for (let k = 0; k < text.length; k++) {
    const code = text.charCodeAt(k);
    // A surrogate pair's glyph on its first unit, nothing on its second, as CoreText maps UTF-16.
    let index = 0;
    if (code >= 0xd800 && code < 0xdc00 && k + 1 < text.length) index = font.charToGlyphIndex(String.fromCodePoint(text.codePointAt(k)!));
    else if (!(code >= 0xdc00 && code < 0xe000)) index = font.charToGlyphIndex(String.fromCharCode(code));
    const glyph = font.glyphs.get(index);
    const advance = (glyph.advanceWidth ?? 0) * scale;
    if (index === 0) {
      out.push({ letters: [], advance });
      continue;
    }
    // The path in font units, y up (getPath flips it for a canvas).
    const path = glyph.getPath(0, 0, font.unitsPerEm);
    const rings: P2[][] = [];
    let ring: P2[] = [];
    let last: P2 = { x: 0, y: 0 };
    const pt = (x: number, y: number): P2 => ({ x: x * scale, y: -y * scale });
    const add = (p: P2) => {
      ring.push(p);
      last = p;
    };
    for (const c of path.commands) {
      if (c.type === "M") {
        if (ring.length >= 3) rings.push(ring);
        ring = [];
        add(pt(c.x, c.y));
      } else if (c.type === "L") {
        add(pt(c.x, c.y));
      } else if (c.type === "Q") {
        const cp = pt(c.x1, c.y1);
        const q = pt(c.x, c.y);
        const a = last;
        for (let i = 1; i <= 3; i++) {
          const t = i / 3, u = 1 - t;
          ring.push({ x: a.x * (u * u) + cp.x * (2 * u * t) + q.x * (t * t), y: a.y * (u * u) + cp.y * (2 * u * t) + q.y * (t * t) });
        }
        last = q;
      } else if (c.type === "C") {
        const c1 = pt(c.x1, c.y1);
        const c2 = pt(c.x2, c.y2);
        const q = pt(c.x, c.y);
        const a = last;
        for (let i = 1; i <= 4; i++) {
          const t = i / 4, u = 1 - t;
          const w0 = u * u * u, w1 = 3 * u * u * t, w2 = 3 * u * t * t, w3 = t * t * t;
          ring.push({ x: a.x * w0 + c1.x * w1 + c2.x * w2 + q.x * w3, y: a.y * w0 + c1.y * w1 + c2.y * w2 + q.y * w3 });
        }
        last = q;
      } else if (c.type === "Z") {
        if (ring.length >= 3) rings.push(ring);
        ring = [];
      }
    }
    if (ring.length >= 3) rings.push(ring);
    // Simplified, and told apart: a ring inside an odd number of others is a
    // hole of the smallest ring around it.
    const simple: P2[][] = [];
    for (const r of rings) {
      const s = simplifyLine([...r, r[0]!], height * 0.035, true);
      const open = s.slice(0, -1);
      if (open.length < 3 || !(Math.abs(signedArea(open)) / 2 > height * height * 0.002)) continue;
      simple.push(open);
    }
    const polys = simple.map((r) => polygon(r));
    const holeOf: (number | undefined)[] = simple.map(() => undefined);
    simple.forEach((r, i) => {
      const inside = simple.map((_, j) => j).filter((j) => j !== i && contains(polys[j]!, r[0]!));
      if (inside.length % 2 !== 1) return;
      let parent = inside[0]!;
      for (const j of inside) if (polygonArea(polys[j]!) < polygonArea(polys[parent]!)) parent = j;
      holeOf[i] = parent;
    });
    const letters: Letter[] = [];
    simple.forEach((r, i) => {
      if (holeOf[i] !== undefined) return;
      const holes = simple.filter((_, j) => holeOf[j] === i).map((h) => ccw(h).reverse());
      letters.push({ outer: ccw(r), holes });
    });
    out.push({ letters, advance });
  }
  return out;
}
