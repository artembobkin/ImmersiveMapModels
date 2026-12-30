// Bake a pale copy of an IMMT tile on the artist's machine. No shader, regional
// colour service or client-side model lookup is needed to draw the result.
import { attributeColumn, colourLayout, modelIDs, readPiece } from "./PieceTile.ts";

const paper = [247, 246, 243];
const mix = (ink: number, white: number, keep: number) => Math.round(white + (ink - white) * keep);

/** A byte column is a stream of signed zigzag deltas, wrapping at 256. Read
 * each original value before writing its delta against the previous result. */
function transform(column: Uint8Array, change: (original: number, index: number) => number) {
  let value = 0, previous = 0;
  for (let i = 0; i < column.length; i++) {
    const code = column[i]!;
    value = (value + ((code >>> 1) ^ -(code & 1))) & 255;
    const next = change(value, i), delta = ((next - previous) << 24) >> 24;
    column[i] = (delta << 1) ^ (delta >> 7);
    previous = next;
  }
}

/** Preserve every byte outside the surface colours and their shade gradient.
 * Window data shares storage with lighting on solid walls. Only nonzero
 * window widths (the low nibble) carry pane colours. */
function lighten(model: Uint8Array, keep: number) {
  const { table, columns, vertices: n, windows } = colourLayout(model);
  for (let i = table; i < columns; i++) model[i] = mix(model[i]!, paper[(i - table) % 3]!, keep);
  const column = (k: number) => model.subarray(columns + n * k, columns + n * (k + 1));
  transform(column(9), value => mix(value, 255, keep));
  if (!windows) return;
  const panes = attributeColumn(model, columns, n, 15);
  for (let c = 0; c < 3; c++) {
    transform(column(16 + c), (value, i) => (panes[i]! & 15) ? mix(value, paper[c]!, keep) : value);
  }
}

/** Selected models only. Unselected neighbours, model IDs, coordinates,
 * window patterns, lights, replacements, shadows and indices stay intact. */
export function tonedTile(input: Uint8Array, ids: ReadonlySet<string>, retention?: number) {
  const bytes = new Uint8Array(input), tile = readPiece(bytes);
  const keep = retention ?? (tile.zoom <= 13 ? 0.13 : tile.zoom === 14 ? 0.17 : tile.zoom === 15 ? 0.23 : 0.3);
  if (!Number.isFinite(keep) || keep < 0 || keep > 1) throw new Error("Colour retention must be between 0 and 1.");
  const matched: string[] = [];
  for (const [i, id] of modelIDs(tile).entries()) {
    if (!ids.has(id)) continue;
    lighten(tile.models[i]!, keep);
    matched.push(id);
  }
  return { bytes, matched, zoom: tile.zoom, x: tile.x, y: tile.y };
}
