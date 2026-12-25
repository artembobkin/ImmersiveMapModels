// A part of a large picture kept as a cloud-optimized TIFF, read with no
// more of its file than it needs (a photo from the air is some 60 MB): the file's
// head, which lists its tiles at every scale, then the tiles the part lies
// in, each a JPEG whose tables are in the head. Only the one
// kind: classic TIFF, tiled, JPEG.
//
// A range is asked by the `Range: bytes=a-b` header alone, which a browser
// sends to another site with no preflight (theirs answers one without leave).

import type { Imaging, Surface } from "./Images.ts";

interface Level {
  width: number;
  height: number;
  tile: number;
  offsets: number[];
  counts: number[];
  tables: Uint8Array;
}

export interface Cog {
  url: string;
  /** The scales, the whole one first. */
  levels: Level[];
}

/** A TIFF of another kind. */
export class UnreadableTiff extends Error {
  constructor() {
    super("The picture is not a tiled JPEG TIFF of three colours.");
  }
}

/** The head read: the directories and the tiles' lists are in it. */
const head = 1 << 16;

async function range(url: string, from: number, count: number): Promise<Uint8Array> {
  const r = await fetch(url, { headers: { Range: `bytes=${from}-${from + count - 1}` } });
  // A server that answers 200 sends the whole file: it is not read.
  if (r.status !== 206) {
    await r.body?.cancel();
    throw new Error(`The picture's store answered ${r.status}.`);
  }
  return new Uint8Array(await r.arrayBuffer());
}

/** The scales a TIFF's head lists. Throws for one of another kind. */
export function levelsOf(b: Uint8Array): Level[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const le = b[0] === 0x49;
  const u16 = (i: number) => v.getUint16(i, le), u32 = (i: number) => v.getUint32(i, le);
  if (u16(2) !== 42) throw new UnreadableTiff();
  const out: Level[] = [];
  for (let at = u32(4); at !== 0; ) {
    const n = u16(at), tags = new Map<number, { type: number; count: number; at: number }>();
    for (let i = 0; i < n; i++) {
      const e = at + 2 + i * 12, type = u16(e + 2), count = u32(e + 4);
      const size = type === 3 ? 2 : type === 4 ? 4 : 1;
      tags.set(u16(e), { type, count, at: size * count <= 4 ? e + 8 : u32(e + 8) });
    }
    const numbers = (tag: number): number[] => {
      const t = tags.get(tag);
      return t ? Array.from({ length: t.count }, (_, i) => (t.type === 3 ? u16(t.at + i * 2) : u32(t.at + i * 4))) : [];
    };
    const [width, height, compression, colours, tile, tall] = [256, 257, 259, 262, 322, 323].map((t) => numbers(t)[0] ?? 0) as [number, number, number, number, number, number];
    const tables = tags.get(347);
    if (compression !== 7 || colours !== 6 || !tile || tile !== tall) throw new UnreadableTiff();
    // A mask's directory would be another kind (254 is 4): none is kept.
    if (((numbers(254)[0] ?? 0) & 4) === 0) out.push({ width, height, tile, offsets: numbers(324), counts: numbers(325), tables: tables ? b.slice(tables.at, tables.at + tables.count) : new Uint8Array() });
    at = u32(at + 2 + n * 12);
  }
  return out;
}

export async function openCog(url: string): Promise<Cog> {
  return { url, levels: levelsOf(await range(url, 0, head)) };
}

/** A tile's JPEG with the head's tables put in: their own start and end left out. */
export function wholeJpeg(tables: Uint8Array, tile: Uint8Array): Uint8Array {
  if (tables.length < 4) return tile;
  const out = new Uint8Array(tables.length - 2 + tile.length - 2);
  out.set(tables.subarray(0, tables.length - 2));
  out.set(tile.subarray(2), tables.length - 2);
  return out;
}

/** The part of the picture at `box` (pixels of its whole scale), at most `most` pixels along its longer side, never enlarged. */
export async function cogPart(imaging: Imaging, cog: Cog, box: { x: number; y: number; w: number; h: number }, most: number): Promise<Surface> {
  const full = cog.levels[0]!;
  const scale = Math.min(1, most / Math.max(box.w, box.h));
  // The coarsest scale that still holds as many pixels as are drawn.
  const level = cog.levels.filter((l) => l.width / full.width >= scale - 1e-6).at(-1) ?? full;
  const k = level.width / full.width;
  const s = imaging.surface(Math.max(1, Math.round(box.w * scale)), Math.max(1, Math.round(box.h * scale)));
  const across = Math.ceil(level.width / level.tile), down = Math.ceil(level.height / level.tile);
  const x0 = Math.max(0, Math.floor((box.x * k) / level.tile)), x1 = Math.min(across - 1, Math.floor(((box.x + box.w) * k) / level.tile));
  const y0 = Math.max(0, Math.floor((box.y * k) / level.tile)), y1 = Math.min(down - 1, Math.floor(((box.y + box.h) * k) / level.tile));
  const work: Promise<void>[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * across + x;
      work.push((async () => {
        const count = level.counts[i]!;
        if (!count) return;
        const picture = await imaging.decode(wholeJpeg(level.tables, await range(cog.url, level.offsets[i]!, count)));
        if (!picture) throw new Error("A tile of the picture could not be decoded.");
        const d = scale / k;
        s.context.drawPicture(picture, (x * level.tile - box.x * k) * d, (y * level.tile - box.y * k) * d, level.tile * d, level.tile * d);
      })());
    }
  }
  await Promise.all(work);
  return s;
}
