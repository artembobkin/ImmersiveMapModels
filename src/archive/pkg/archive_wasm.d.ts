/* tslint:disable */
/* eslint-disable */

/**
 * The piece of the archive tile `zoom/x/y`: the model's faces, three corners
 * a triangle, its metres about its origin (X east, Y north, Z up), with a
 * place in `table` (red, green and blue of each colour), a shade and a light
 * a corner, and for a wall whose windows the map draws where the corner
 * stands counted in windows (`walls`, two a corner, in 256ths of a window's
 * cell), the window (`windows`, 0 for a face with none) and its glass
 * (`glass`, red, green and blue a corner). `shadow` is the coarse mesh that
 * casts the shadow of an object that is no building, three numbers a corner
 * in the same metres, empty for a building's model. `replaces` are the buildings it stands in for, "way/123", in the
 * map tiles of `replaced_zoom`.
 */
export function bakeFaces(zoom: number, x: number, y: number, id: string, latitude: number, longitude: number, replaced_zoom: number, replaces: string[], positions: Float32Array | number[], normals: Float32Array | number[], colours: Uint8Array | number[], shades: Uint8Array | number[], lights: Uint8Array | number[], walls: Uint16Array | number[], windows: Uint8Array | number[], glass: Uint8Array | number[], table: Uint8Array | number[], shadow: Float32Array | number[]): Uint8Array;

/**
 * A tile as JSON, read by the engine's own decoder.
 */
export function describeTile(bytes: Uint8Array | number[]): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly bakeFaces: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number, p: number, q: number, r: number, s: number, t: number, u: number, v: number, w: number, x: number, y: number, z: number, a1: number, b1: number, c1: number, d1: number) => [number, number, number, number];
    readonly describeTile: (a: number, b: number) => [number, number, number, number];
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_table_alloc: () => number;
    readonly __externref_drop_slice: (a: number, b: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
