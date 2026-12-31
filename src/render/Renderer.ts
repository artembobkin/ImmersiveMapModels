// What draws the agent's renders of a model (`SoftwareRenderer`), and the
// sky and the night's tint of the engine's preview light.

import { type Mat4 } from "./Camera.ts";
import { type Mesh } from "./ModelMesh.ts";
import type { WindowProfile } from "./WindowProfile.ts";

/** RGBA bytes, row 0 on top. For daylight comparisons only, modelAlpha
 * returns coverage of the actual model in alpha, excluding ground and sky. */
export interface ModelRenderer {
  render(mesh: Mesh, viewProjection: Mat4, width: number, height: number, darkness?: number, profile?: WindowProfile, modelAlpha?: boolean): Promise<Uint8Array>;
}

/** The sky behind the model, by how dark it is. */
export function sky(darkness: number, modelAlpha = false): { r: number; g: number; b: number; a: number } {
  return { r: 0.8 - 0.68 * darkness, g: 0.85 - 0.68 * darkness, b: 0.9 - 0.63 * darkness * darkness, a: modelAlpha ? 0 : 1 };
}

/** What the walls are multiplied by at the darkest, as in the engines' style files. */
export const nightTint = [0.2, 0.21, 0.27];
