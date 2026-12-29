// Public contract of the portable recipe compiler. Produced by Apps/Models.
export interface SiteBox {
  id: string;
  osm: string;
  latitude: number;
  longitude: number;
  bearing: number;
  width: number;
  depth: number;
  height: number;
  firstZoom: 13 | 14 | 15 | 16;
}
export function houseLimit(z: number): number;
export function describe(project: unknown): { name: string; houses: SiteBox[] };
export function buildCell(module: WebAssembly.Module, projects: unknown[], z: number, x: number, y: number, ids: string[]): {
  models: Uint8Array;
  instances: Uint8Array;
  count: number;
  forms: number;
  vertices: number;
  shadows: number;
  houses: number;
  path: string;
};
