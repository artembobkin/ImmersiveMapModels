// The caricature, TileKit's `LandmarkGenerator.Caricature`: the map is seen
// from afar, and a detail under a metre is lost or turns to noise there, so
// the recipe gives the real sizes and the generator builds every detail at
// least this big, the same on every building. Every constant is the Swift's.

export const Caricature = {
  proud: 0.45,
  corniceDepth: 0.8,
  corniceHeight: 0.9,
  /** A cornice is a profile of three steps up and out: this much of its height and depth each. */
  corniceSteps: [
    { height: 0.3, depth: 0.35 },
    { height: 0.3, depth: 0.7 },
    { height: 0.4, depth: 1.0 },
  ] as const,
  /** Every window's sill and surround. */
  sillDepth: 0.22,
  sillHeight: 0.14,
  surroundWidth: 0.18,
  surroundDepth: 0.08,
  /** Glazing: a band at every storey and mullions, this thick, this proud, this far apart. */
  mullion: 0.22,
  mullionProud: 0.2,
  mullionStep: 2.0,
  glazingStorey: 3.4,
  /** The frame of the glass: a post at every corner, a rail along the top and the bottom. */
  glassPost: 0.4,
  glassRail: 0.3,
  plinthHeight: 0.9,
  /** A plinth is a blind base: taller than this it is a storey. */
  plinthTallest: 3.0,
  bandHeight: 0.4,
  pilasterWidth: 0.8,
  portalWidth: 0.6,
  windowScale: 1.3,
  windowRise: 1.15,
  parapet: 0.7,
  eaves: 0.9,
  fascia: 0.6,
  doorDepth: 0.8,
  chamfer: 0.5,
  windowStep: 4.5,
  windowsAlong: 14.0,
  spireRadius: 1.0,
  spireTip: 0.25,
  spireAspect: 5.0,
  /** A facade's walls keep one direction within this turn, and a wall under `jog` between them is a jog. */
  facadeTurn: (15.0 * Math.PI) / 180,
  jog: 1.2,
  /** A glazed vault's ribs: their thickness and spacing along it. */
  vaultRib: 0.2,
  vaultRibStep: 4.0,
} as const;

/** How deep a window is cut into its wall. */
export const windowDepth = 0.45;

/** The glass and the room that lights it must use the same recess. */
export function openingDepth(door: { sill?: number; depth?: number }): number {
  return (door.sill ?? 0) > 0.01 ? windowDepth : Math.max(door.depth ?? 0.6, Caricature.doorDepth);
}
/** From this area a glazed opening is a shop front and shows the map's glass. */
export const glazedArea = 10.0;

/** What makes the building recognisable, this much larger: LANDMARK_EMPHASIS, 3 unless set, within 1 to 5. */
export function emphasisScale(value: number | undefined): number {
  const v = value !== undefined && Number.isFinite(value) ? value : 3;
  return Math.min(5, Math.max(1, v));
}
