import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { readPiece, type PieceContents, putTogether } from "../../archive/PieceTile.ts";
import { levels } from "./Build.ts";

export const digest = (body: Uint8Array | string) => createHash("sha256").update(body).digest("hex");
export const byteBudget = 12 * 1024 * 1024;

export function join(arrays: readonly Uint8Array[]) {
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.byteLength, 0));
  let i = 0;
  for (const data of arrays) { out.set(data, i); i += data.byteLength; }
  return out;
}

export function asTile(models: Uint8Array) {
  const head = [130, 1];
  let n = models.length;
  while (n >= 128) { head.push((n & 127) | 128); n >>>= 7; }
  head.push(n);
  return join([new Uint8Array(head), models]);
}

export const keyOf = (p: PieceContents) => [p.zoom, p.x, p.y].join("/");

export function groupByTile(input: PieceContents[]) {
  const tiles = new Map<string, PieceContents[]>();
  for (const part of input) {
    const key = keyOf(part);
    let group = tiles.get(key);
    if (!group) tiles.set(key, group = []);
    group.push(part);
  }
  return new Map([...tiles].map(([key, parts]) => {
    const { zoom, x, y } = parts[0]!;
    return [key, putTogether(zoom, x, y, parts)!];
  }));
}

// One bounded, independently retryable upload, including a house's complete
// pyramid and replaced OSM identities. Its addresses are in the IMMT headers.
export function packet(name: string, input: PieceContents[]) {
  const cells = groupByTile(input);
  const data = [...cells.values()];
  const header = new TextEncoder().encode(JSON.stringify({ name, firstZoom: levels[0], lengths: data.map(d => d.length) }));
  const title = new Uint8Array(8);
  title.set([73, 77, 78, 65]); // IMNA
  new DataView(title.buffer).setUint32(4, header.length, true);
  const raw = join([title, header, ...data]);
  if (raw.length > 16 * 1024 * 1024) throw new Error("Oversize district fragment");
  const sha = digest(raw), bytes = gzipSync(raw, { level: 5 });
  return { sha, bytes, cells, models: input.length / levels.length };
}

export function unpack(name: string, raw: Uint8Array, firstZoom: number = levels[0]) {
  const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  if (v.getUint32(0, true) !== 0x414e4d49) throw new Error("Invalid IMNA header.");
  let pos = 8 + v.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(raw.subarray(8, pos)));
  if (header.name !== name || (header.firstZoom ?? 13) !== firstZoom || !Array.isArray(header.lengths))
    throw new Error("Unexpected area manifest.");
  const cells = new Map<string, PieceContents>();
  for (const n of header.lengths) {
    if (!Number.isInteger(n) || n < 24 || pos + n > raw.length) throw new Error("Invalid packet length.");
    const piece = readPiece(raw.subarray(pos, pos += n)), key = keyOf(piece);
    if (cells.has(key)) throw new Error("Duplicate district fragment.");
    cells.set(key, piece);
  }
  if (pos !== raw.length) throw new Error("Unexpected bytes after packet.");
  return cells;
}
