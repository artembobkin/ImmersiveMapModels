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

/** An exception to the paper blend. Colours here are packed 0xRRGGBB.
 * Some models also use plain glass strips between their curtain walls. */
export interface FlatGlass {
  colour: number;
  panels: ReadonlySet<number>;
}

function tintGlass(model: Uint8Array, finish: FlatGlass) {
  const { table, columns, vertices: n, windows } = colourLayout(model);
  const column = (k: number) => model.subarray(columns + n * k, columns + n * (k + 1));
  const material = attributeColumn(model, columns, n, 8);
  const shape = windows ? attributeColumn(model, columns, n, 15) : undefined;
  const rgb = [finish.colour >>> 16, (finish.colour >>> 8) & 255, finish.colour & 255];
  const frame = rgb.map(channel => Math.round(channel * 0.84));
  const bars = 1, panel = 2, other = 4;
  const usage = new Uint8Array((columns - table) / 3);
  const curtain = (i: number) => shape?.[i] === 126 || shape?.[i] === 127;
  for (let i = 0; i < n; i++) {
    const slot = material[i]!, at = table + 3 * slot;
    if (slot >= usage.length) throw new Error("Invalid colour index in model tile");
    const colour = (model[at]! << 16) | (model[at + 1]! << 8) | model[at + 2]!;
    const plain = !shape?.[i] && finish.panels.has(colour);
    usage[slot] = usage[slot]! | (curtain(i) ? bars : plain ? panel : other);
  }
  // Never recolour a shared material under unrelated walls or lighting.
  usage.forEach((use, slot) => {
    if (use === bars || use === panel) model.set(use === bars ? frame : rgb, table + slot * 3);
  });
  transform(column(9), (value, i) => curtain(i) || usage[material[i]!] === panel ? 255 : value);
  if (windows) rgb.forEach((channel, c) => {
    transform(column(16 + c), (value, i) => curtain(i) ? channel : value);
  });
}

/** Selected models only. Unselected neighbours, model IDs, coordinates,
 * window patterns, lights, replacements, shadows and indices stay intact. */
export function tonedTile(input: Uint8Array, ids: ReadonlySet<string>, retention?: number, flatGlass?: ReadonlyMap<string, FlatGlass>) {
  const bytes = new Uint8Array(input), tile = readPiece(bytes);
  const keep = retention ?? (tile.zoom <= 13 ? 0.13 : tile.zoom === 14 ? 0.17 : tile.zoom === 15 ? 0.23 : 0.3);
  if (!Number.isFinite(keep) || keep < 0 || keep > 1) throw new Error("Colour retention must be between 0 and 1.");
  const matched: string[] = [];
  for (const [i, id] of modelIDs(tile).entries()) {
    if (!ids.has(id)) continue;
    const finish = flatGlass?.get(id);
    if (finish) tintGlass(tile.models[i]!, finish);
    else lighten(tile.models[i]!, keep);
    matched.push(id);
  }
  return { bytes, matched, zoom: tile.zoom, x: tile.x, y: tile.y };
}
