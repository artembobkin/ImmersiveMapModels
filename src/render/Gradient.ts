// A model darker at its foot than at its top, as whoever modelled it asked (`b.gradient`). It is a
// line up the model's height, so a corner takes its shade by where it stands and no face is cut for
// it. The model's own file keeps it in the scene's `extras` beside the rooms. The agent's previews
// (`ModelMesh.ts`) and the baked pieces (`Pieces.ts`) read it there.

export interface Gradient {
  /** What a colour is multiplied by at the ground, 1 for no change. */
  foot: number;
  /** The height, in metres, from which a colour is itself. */
  height: number;
}

/** The darkest a foot may be: less reads as dirt and not as light. */
export const darkestFoot = 0.55;

/** What a corner's colour is multiplied by, `up` metres over the model's ground. */
export const shadeAt = (gradient: Gradient | undefined, up: number): number =>
  gradient ? gradient.foot + (1 - gradient.foot) * Math.max(0, Math.min(1, up / gradient.height)) : 1;

/** The gradient a model's file says, none for a file without one. */
export function gradientOf(gltf: unknown): Gradient | undefined {
  const g = (gltf as { scenes?: { extras?: { gradient?: Partial<Gradient> } }[] } | null)?.scenes?.[0]?.extras?.gradient;
  if (!g || !Number.isFinite(g.foot) || !Number.isFinite(g.height) || !(g.height! > 0)) return undefined;
  return { foot: Math.max(darkestFoot, Math.min(1, g.foot!)), height: g.height! };
}
