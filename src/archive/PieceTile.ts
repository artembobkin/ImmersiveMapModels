// A piece read: a model tile of the engine's format (`model-tile`, version 7)
// holding one model at one zoom, baked when the model is accepted
// (`Pieces.ts`). In the format a model is a run of bytes whole in itself, its
// places in its own box and its colours in its own table, so a map tile of
// many models is their bytes one after another.
//
// The layout is the format's reference, the comment on the engine's
// `model_tile::compact`.

/** The zoom of the map's tiles each piece is for, by the name it is stored under (`ModelZooms.ts`). */
export const pieceZooms = { high: 16, medium: 15, low: 14, z13: 13 } as const;
export type PieceLevel = keyof typeof pieceZooms;
export const pieceLevels: readonly PieceLevel[] = ["high", "medium", "low", "z13"];

const magic = [0x49, 0x4d, 0x4d, 0x54]; // "IMMT"
export const tileVersion = 7;
const headerBytes = 24;
/** A model's bytes before its id, and where in them its numbers are. */
const modelBytes = 64;
const at = { latitude: 4, minimum: 24, maximum: 36, vertexCount: 48, indexCount: 52, id: 56, colours: 58, replaced: 60 } as const;
const replacedBytes = 12;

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

/** A model tile's bytes read, checked to be whole. */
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

/**
 * What casts a model's shadow: null for a model of a building, whose building's box casts it, and for an object that
 * is no building the coarse mesh it carries for that, of no triangle when its own mesh casts it.
 */
export function modelShadow(model: Uint8Array): { vertices: number; triangles: number } | null {
  return layout(model).shadow;
}
