// The renders the agent's tools ask for, the editor's `--landmark-views`
// and `--landmark-look`: a model (or its OSM boxes) from around and above,
// framed as the editor frames it, or from a camera's own place, as RGBA
// pixels; and the renderer they are drawn by, the processor's.

import { lookCamera, viewProjection, type V3 } from "./Camera.ts";
import type { ModelRenderer } from "./GpuRenderer.ts";
import type { Mesh } from "./ModelMesh.ts";
import { SoftwareRenderer } from "./SoftwareRenderer.ts";
import type { WindowProfile } from "./WindowProfile.ts";

export interface Rendered {
  pixels: Uint8Array;
  width: number;
  height: number;
}

/** The model as a camera at `eye` (metres east, north, up of the centre) sees it. */
export async function renderLook(renderer: ModelRenderer, mesh: Mesh, eye: V3, heading: number, pitch: number, hfov: number, width: number, height: number, { modelAlpha = false, night }: { modelAlpha?: boolean; night?: WindowProfile } = {}): Promise<Rendered> {
  const camera = lookCamera(eye, heading, pitch, hfov, width, height);
  return { pixels: await renderer.render(mesh, viewProjection(camera, width / height), width, height, night === undefined ? 0 : 1, night, modelAlpha), width, height };
}

let made: ModelRenderer | null = null;

/** The renderer of the tools. A graphics card would be some tenths of a second faster, but not every computer has one, or a driver that holds. */
export async function pageRenderer(): Promise<ModelRenderer> {
  return (made ??= new SoftwareRenderer());
}
