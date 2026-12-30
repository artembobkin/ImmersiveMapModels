// A model tile put together from pieces: a piece is a model tile of the engine's
// format (`model-tile`, version 7) holding one landmark at one level of detail, baked when the model
// is accepted (`Pieces.ts`). An archive tile is every piece of its place put together: in the format a
// model is a run of bytes whole in itself, its places in its own box and its colours in its own table,
// so the tile is a header and the models' bytes one after another. No geometry is read or made, so a
// tile is put together in the server's Worker in the time of its bytes, within its memory.
//
// Plain TypeScript, no WebAssembly and no page: the server imports it. The
// layout is the format's reference, the comment on the engine's
// `model_tile::compact`. A tile of the version before is made into one of
// this by `OldTiles.ts`.

/** The zoom of the archive's tiles each piece is for, by the name it is stored under (`ModelZooms.ts`). */
export const pieceZooms = { high: 16, medium: 15, low: 14, z13: 13 } as const;
export type PieceLevel = keyof typeof pieceZooms;
export const pieceLevels: readonly PieceLevel[] = ["high", "medium", "low", "z13"];

/** The most a tile put together may weigh, uncompressed: with its gzipped copy and a piece beside it, what a Worker's 128 MB holds. */
export const tileByteLimit = 72 * 1024 * 1024;

const magic = [0x49, 0x4d, 0x4d, 0x54]; // "IMMT"
export const tileVersion = 7;
const headerBytes = 24;
/** A model's bytes before its id, and where in them its numbers are. */
const modelBytes = 64;
const at = { latitude: 4, minimum: 24, maximum: 36, vertexCount: 48, indexCount: 52, id: 56, colours: 58, replaced: 60 } as const;
const replacedBytes = 12;
const unit = 65_535;

/** A tile read: its place and the bytes of each of its models, views of its own. */
export interface PieceContents {
  zoom: number;
  x: number;
  y: number;
  models: readonly Uint8Array[];
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** The version of the format a tile is of, null for bytes that are no model tile. */
export function versionOf(bytes: Uint8Array): number | null {
  return bytes.length < headerBytes || magic.some((m, i) => bytes[i] !== m) ? null : view(bytes).getUint32(4, true);
}

/** A model tile's bytes read, checked as far as putting it together needs. */
export function readPiece(bytes: Uint8Array): PieceContents {
  const version = versionOf(bytes);
  if (version === null) throw new Error("not a model tile");
  if (version !== tileVersion) throw new Error(`a model tile of version ${version}, and pieces are of ${tileVersion}`);
  const v = view(bytes), models: Uint8Array[] = [];
  let next = headerBytes;
  for (let i = v.getUint32(20, true); i > 0; i--) {
    const length = next + 4 <= bytes.length ? v.getUint32(next, true) : 0;
    if (length < modelBytes || next + length > bytes.length) throw new Error("a model tile cut short");
    models.push(bytes.subarray(next, next + length));
    next += length;
  }
  if (next !== bytes.length) throw new Error("a model tile with bytes after its last model");
  return { zoom: v.getUint32(8, true), x: v.getUint32(12, true), y: v.getUint32(16, true), models };
}

/** The units of tile space along a tile's side. */
export const extent = 4096;

const three = (v: DataView, from: number): [number, number, number] => [v.getFloat32(from, true), v.getFloat32(from + 4, true), v.getFloat32(from + 8, true)];

/** Extend a painted piece's culling box to cover its instanced details.
 * Both vertex streams are delta-coded fractions of this box. Requantize
 * only the axes that grow, preserving the fallback and the shadow in place. */
export function includeModelBounds(bytes: Uint8Array, lo: readonly number[], hi: readonly number[]) {
  const v = view(bytes), { minimum, maximum } = modelBox(bytes);
  const { columns, indices, shadow, end } = layout(bytes);
  if (end !== bytes.length) throw new Error("Invalid model geometry in tile");
  for (let k = 0; k < 3; k++) {
    const a = minimum[k]!, b = maximum[k]!;
    if (lo[k]! >= a && hi[k]! <= b) continue;
    const lowAt = at.minimum + 4 * k, highAt = at.maximum + 4 * k;
    v.setFloat32(lowAt, Math.min(a, lo[k]!), true);
    v.setFloat32(highAt, Math.max(b, hi[k]!), true);
    const start = v.getFloat32(lowAt, true), size = v.getFloat32(highAt, true) - start;
    if (!size) continue;
    const offset = (a - start) * unit / size, scale = (b - a) / size;
    const rebase = (first: number, count: number) => {
      const low = first + 2 * count * k, high = low + count;
      let original = 0, last = 0;
      for (let i = 0; i < count; i++) {
        const coded = bytes[low + i]! | (bytes[high + i]! << 8);
        original = (original + ((coded >> 1) ^ -(coded & 1))) & unit;
        const q = Math.round(offset + original * scale);
        const delta = ((q - last) << 16) >> 16;
        const next = (delta << 1) ^ (delta >> 15);
        bytes[low + i] = next & 255;
        bytes[high + i] = next >> 8;
        last = q;
      }
    };
    rebase(columns, v.getUint32(at.vertexCount, true));
    if (shadow) rebase(indices + v.getUint32(at.indexCount, true) * 2 + 8, shadow.vertices);
  }
}

/** A model's box in tile space. */
export function modelBox(model: Uint8Array): { minimum: [number, number, number]; maximum: [number, number, number] } {
  const v = view(model);
  return { minimum: three(v, at.minimum), maximum: three(v, at.maximum) };
}

/** What a model's vertices and triangles come to. */
export function modelCounts(model: Uint8Array): { vertices: number; triangles: number } {
  const v = view(model);
  return { vertices: v.getUint32(at.vertexCount, true), triangles: v.getUint32(at.indexCount, true) / 3 };
}

/** The bits of the colours' count that are no count: the vertices have the drawn windows' columns, and the model casts its own shadow. */
const windowsFlag = 0x8000, shadowFlag = 0x4000;

/** The sRGB table and delta-coded vertex streams of a compact piece. */
function offsets(model: Uint8Array) {
  const v = view(model), flags = v.getUint16(at.colours, true);
  const table = modelBytes + v.getUint16(at.id, true) + v.getUint32(at.replaced, true) * replacedBytes;
  const columns = table + (flags & ~(windowsFlag | shadowFlag)) * 3;
  return { table, columns, flags, vertices: v.getUint32(at.vertexCount, true), windows: !!(flags & windowsFlag) };
}

/** Where in a model its vertices' columns and its indices begin, what casts its shadow, and where it ends by its own counts. */
function layout(model: Uint8Array): { columns: number; indices: number; shadow: { vertices: number; triangles: number } | null; end: number } {
  const v = view(model), length = v.getUint32(at.indexCount, true);
  const { columns, flags: colours, vertices: count } = offsets(model);
  // The drawn windows' columns are eight more bytes a vertex.
  const indices = columns + count * (colours & windowsFlag ? 19 : 11), after = indices + length * 2;
  if (!(colours & shadowFlag)) return { columns, indices, shadow: null, end: after };
  // The mesh that casts its shadow: its counts, then its positions' columns and its indices'.
  if (after + 8 > model.length) throw new Error("Invalid model shadow in tile");
  const vertices = v.getUint32(after, true), shadowIndices = v.getUint32(after + 4, true);
  if (shadowIndices % 3) throw new Error("Invalid model shadow in tile");
  return { columns, indices, shadow: { vertices, triangles: shadowIndices / 3 }, end: after + 8 + vertices * 6 + shadowIndices * 2 };
}

/** Validate offsets before reading or modifying any colour stream. */
export function colourLayout(model: Uint8Array) {
  if (layout(model).end !== model.length) throw new Error("Invalid model geometry in tile");
  return offsets(model);
}

/** Decode a compact vertex attribute. A two-byte value has its high
 * byte stored one column after the low byte. */
export function attributeColumn(model: Uint8Array, columns: number, count: number, k: number, twice = false) {
  const values = twice ? new Uint16Array(count) : new Uint8Array(count);
  for (let i = 0, x = 0; i < count; i++) {
    const index = columns + k * count + i;
    const word = model[index]! | (twice ? model[index + count]! << 8 : 0);
    x = (x + ((word >> 1) ^ -(word & 1))) & (twice ? 65535 : 255);
    values[i] = x;
  }
  return values;
}

/**
 * What casts a model's shadow: null for a model of a building, whose building's box casts it, and for an object that
 * is no building the coarse mesh it carries for that, of no triangle when its own mesh casts it.
 */
export function modelShadow(model: Uint8Array): { vertices: number; triangles: number } | null {
  return layout(model).shadow;
}

/** The geometry of one model, with its positions decoded in the actual tile's axes.
 * Read only that model, including when checking a joint in an assembled tile. */
export function modelGeometry(p: PieceContents, model = 0) {
  const bytes = p.models[model];
  if (!bytes) throw new Error("Missing model in tile");
  const v = view(bytes), { minimum, maximum } = modelBox(bytes);
  const count = v.getUint32(at.vertexCount, true), length = v.getUint32(at.indexCount, true);
  const { columns, indices, end } = layout(bytes);
  if (!length || length % 3 || end !== bytes.length) throw new Error("Invalid model geometry in tile");
  const positions = new Float64Array(count * 3);
  for (let k = 0; k < 3; k++) {
    const low = columns + count * 2 * k, high = low + count, size = maximum[k]! - minimum[k]!;
    // Each is how far it is from the one before, 0, -1, 1, -2 written as 0, 1, 2, 3.
    for (let i = 0, q = 0; i < count; i++) {
      const coded = bytes[low + i]! | (bytes[high + i]! << 8);
      q = (q + ((coded >> 1) ^ -(coded & 1))) & unit;
      positions[i * 3 + k] = minimum[k]! + (q / unit) * size;
    }
  }
  const triangles = new Uint32Array(length);
  // Each is how far it is under the next vertex not named yet.
  for (let i = 0, next = 0; i < length; i++) {
    const under = bytes[indices + i]! | (bytes[indices + length + i]! << 8);
    if (under > next || (under === 0 && next >= count)) throw new Error("Invalid model vertex in tile");
    triangles[i] = next - under;
    if (under === 0) next++;
  }
  return { positions, triangles };
}

/**
 * A piece as one of the tile over its own, to show a level in a coarser zoom's tile than its own. Tile space counts from
 * a tile's south-west corner, X east and Y north, so a place in it is halved and moved by the quarter it lies in, and a
 * height is halved. The vertices are shares of the model's box, so the boxes alone change.
 */
export function raised(p: PieceContents): PieceContents {
  const move = [(p.x & 1) * (extent / 2), (1 - (p.y & 1)) * (extent / 2), 0];
  const models = p.models.map((model) => {
    const copy = model.slice(), v = view(copy);
    for (const from of [at.minimum, at.maximum]) three(v, from).forEach((n, k) => v.setFloat32(from + k * 4, n / 2 + move[k]!, true));
    return copy;
  });
  return { zoom: p.zoom - 1, x: p.x >> 1, y: p.y >> 1, models };
}

/** The ids of a tile's models, in its order. */
export function modelIDs(p: PieceContents): string[] {
  const decoder = new TextDecoder();
  return p.models.map((model) => decoder.decode(model.subarray(modelBytes, modelBytes + view(model).getUint16(at.id, true))));
}

/** The tile without these models; the tile itself when it has none of them. */
export function without(p: PieceContents, ids: ReadonlySet<string>): PieceContents {
  const names = modelIDs(p), models = p.models.filter((_, m) => !ids.has(names[m]!));
  return models.length === p.models.length ? p : { ...p, models };
}

/** The first bytes of a piece, its header and what says its one model's box: what `pieceHead` reads, in a piece of the version before too. */
export const pieceHeadBytes = 220;

/** The least bytes a piece can have. */
export const pieceBytesAtLeast = headerBytes + modelBytes;

/** A piece's place and its model's size, of its first bytes alone, of either version. */
export function pieceHead(bytes: Uint8Array): { zoom: number; x: number; y: number; size: number } {
  const v = view(bytes), zoom = v.getUint32(8, true);
  // The version before has its models' records in a table: the latitude first, the box from byte 56.
  const old = versionOf(bytes) === 6, model = old ? v.getUint32(56, true) : headerBytes;
  const [latitude, minimum, maximum] = old ? [model, model + 56, model + 68] : [model + at.latitude, model + at.minimum, model + at.maximum];
  const least = three(v, minimum), most = three(v, maximum);
  const metres = (40_075_016.686 * Math.cos((v.getFloat64(latitude, true) * Math.PI) / 180)) / 2 ** zoom / extent;
  // The longest of its sides and its height.
  return { zoom, x: v.getUint32(12, true), y: v.getUint32(16, true), size: Math.max(...most.map((n, k) => n - least[k]!)) * metres };
}

/** What a tile of the pieces will weigh, uncompressed, before it is put together. */
export function tileBytes(pieces: readonly PieceContents[]): number {
  return pieces.reduce((sum, p) => sum + p.models.reduce((s, model) => s + model.length, 0), headerBytes);
}

/** The archive tile `zoom/x/y` of the pieces, its bytes uncompressed; null with no model. Every piece must be of that tile. */
export function putTogether(zoom: number, x: number, y: number, pieces: readonly PieceContents[]): Uint8Array | null {
  const kept = pieces.filter((p) => p.models.length > 0);
  if (kept.length === 0) return null;
  for (const p of kept) {
    if (p.zoom !== zoom || p.x !== x || p.y !== y) throw new Error(`a piece of ${p.zoom}/${p.x}/${p.y} in the tile ${zoom}/${x}/${y}`);
  }
  const size = tileBytes(kept);
  if (size > tileByteLimit) throw new Error(`tile ${zoom}/${x}/${y} would weigh ${Math.round(size / 1e6)} MB, over the ${Math.round(tileByteLimit / 1e6)} MB a tile may: its models are too heavy for one tile`);
  const out = new Uint8Array(size), v = view(out);
  out.set(magic, 0);
  [tileVersion, zoom, x, y, kept.reduce((n, p) => n + p.models.length, 0)].forEach((n, i) => v.setUint32(4 + i * 4, n, true));
  let next = headerBytes;
  for (const model of kept.flatMap((p) => p.models)) {
    out.set(model, next);
    next += model.length;
  }
  return out;
}
