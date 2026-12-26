// A PMTiles archive of version 3 with one directory: enough for the tiles of
// a few thousand places. Its tiles are of no type the format names, and not
// compressed.

const headerBytes = 127, firstFetch = 16_384;

export interface ArchiveTile { zoom: number; x: number; y: number; bytes: Uint8Array }

/** A tile's number: those of every lower zoom, then its place on the zoom's Hilbert curve. */
export function tileNumber(zoom: number, x: number, y: number): number {
  let n = (4 ** zoom - 1) / 3, tx = x, ty = y;
  const side = 2 ** zoom;
  for (let s = side / 2; s >= 1; s /= 2) {
    const rx = Math.floor(tx / s) % 2, ry = Math.floor(ty / s) % 2;
    n += s * s * ((3 * rx) ^ ry);
    if (ry === 0) {
      if (rx === 1) { tx = side - 1 - tx; ty = side - 1 - ty; }
      [tx, ty] = [ty, tx];
    }
  }
  return n;
}

const varint = (out: number[], value: number) => {
  for (; value >= 128; value = Math.floor(value / 128)) out.push((value % 128) | 128);
  out.push(value);
};

/** `bounds` is west, south, east, north. */
export function writeArchive(tiles: readonly ArchiveTile[], bounds: readonly [number, number, number, number], metadata: Record<string, unknown>): Uint8Array {
  if (!tiles.length) throw new Error("no tiles for the archive");
  const list = tiles.map((t) => ({ ...t, id: tileNumber(t.zoom, t.x, t.y) })).sort((a, b) => a.id - b.id), directory: number[] = [];
  if (list.some((t, i) => i > 0 && t.id === list[i - 1]!.id)) throw new Error("one tile is in the archive twice");
  varint(directory, list.length);
  list.forEach((t, i) => varint(directory, t.id - (list[i - 1]?.id ?? 0)));
  list.forEach(() => varint(directory, 1));
  list.forEach((t) => varint(directory, t.bytes.length));
  // Each follows the one before it: 0; the first is at 0, written as one more.
  list.forEach((_, i) => varint(directory, i ? 0 : 1));
  if (headerBytes + directory.length > firstFetch) throw new Error(`${list.length} tiles are more than one directory of the archive holds`);
  const about = new TextEncoder().encode(JSON.stringify(metadata)), data = list.reduce((n, t) => n + t.bytes.length, 0);
  const metadataAt = headerBytes + directory.length, dataAt = metadataAt + about.length, out = new Uint8Array(dataAt + data), view = new DataView(out.buffer);
  out.set(new TextEncoder().encode("PMTiles"));
  out[7] = 3;
  [headerBytes, directory.length, metadataAt, about.length, dataAt, 0, dataAt, data, list.length, list.length, list.length].forEach((n, i) => view.setBigUint64(8 + i * 8, BigInt(n), true));
  const zooms = list.map((t) => t.zoom), low = Math.min(...zooms), high = Math.max(...zooms), [w, s, e, n] = bounds;
  out.set([1, 1, 1, 0, low, high], 96);
  const e7 = (at: number, degrees: number) => view.setInt32(at, Math.round(degrees * 1e7), true);
  [w, s, e, n].forEach((k, i) => e7(102 + i * 4, k));
  out[118] = high;
  e7(119, (w + e) / 2);
  e7(123, (s + n) / 2);
  out.set(directory, headerBytes);
  out.set(about, metadataAt);
  let at = dataAt;
  for (const t of list) { out.set(t.bytes, at); at += t.bytes.length; }
  return out;
}

/** West, south, east, north of an archive, in degrees. */
export function archiveBounds(bytes: Uint8Array): [number, number, number, number] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), at = (i: number) => view.getInt32(102 + i * 4, true) / 1e7;
  return [at(0), at(1), at(2), at(3)];
}

/** The tiles of an archive as `writeArchive` makes them. */
export function readArchive(bytes: Uint8Array): Map<number, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), word = (i: number) => Number(view.getBigUint64(8 + i * 8, true));
  if (new TextDecoder().decode(bytes.subarray(0, 7)) !== "PMTiles" || bytes[7] !== 3) throw new Error("not a PMTiles archive of version 3");
  let p = word(0);
  const next = () => { let n = 0; for (let k = 1; ; k *= 128) { const b = bytes[p++]!; n += (b & 127) * k; if (b < 128) return n; } };
  const list = Array.from({ length: next() }, () => next()), out = new Map<number, Uint8Array>();
  list.forEach((d, i) => (list[i] = d + (list[i - 1] ?? 0)));
  if (list.some(() => next() !== 1)) throw new Error("an archive with leaves or runs");
  const lengths = list.map(() => next());
  let at = 0;
  list.forEach((id, i) => { const o = next(); if (o) at = o - 1; out.set(id, bytes.subarray(word(6) + at, word(6) + at + lengths[i]!)); at += lengths[i]!; });
  return out;
}
