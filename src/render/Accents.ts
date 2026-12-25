// Architectural lighting is explicit. Only the specified trim, mast or
// cornice keeps its own palette colour at night, using the existing lamp
// for self-lit surfaces. No extra faces or per-zoom light textures.
export interface Accent {
  colour: string;
  base: number;
  top: number;
}

export function accentsOf(gltf: unknown): Accent[] {
  const items = (gltf as { scenes?: { extras?: { accents?: unknown } }[] } | null)?.scenes?.[0]?.extras?.accents;
  if (!Array.isArray(items)) return [];
  return items.filter((a) => a && typeof a.colour === "string" && Number.isFinite(a.base) && Number.isFinite(a.top) && a.top > a.base);
}

/** Select whole faces only, allowing for the millimetre grid of the model. */
export function isAccent(accents: readonly Accent[], colour: string, a: number, b: number, c: number): boolean {
  return accents.some((s) => s.colour === colour && Math.min(a, b, c) >= s.base - 0.002 && Math.max(a, b, c) <= s.top + 0.002);
}
