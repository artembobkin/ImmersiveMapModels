import { createHash } from "node:crypto";
import { type PieceContents, putTogether } from "../../archive/PieceTile.ts";

// The tiles of a district out of its models' pieces.
export const digest = (body: Uint8Array | string) => createHash("sha256").update(body).digest("hex");

function join(arrays: readonly Uint8Array[]) {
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

const keyOf = (p: PieceContents) => [p.zoom, p.x, p.y].join("/");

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
