// The renders the agent's tools ask for, the editor's `--landmark-views`
// and `--landmark-look`: a model (or its OSM boxes) from around and above,
// framed as the editor frames it, or from a camera's own place, as RGBA
// pixels; and the page's renderer, on WebGPU, or null without it.

import { lookCamera, viewProjection, type V3 } from "./Camera.ts";
import { gpuDevice } from "./Gpu.ts";
import { GpuRenderer, type ModelRenderer } from "./GpuRenderer.ts";
import type { Mesh } from "./ModelMesh.ts";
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

let made: Promise<ModelRenderer | null> | null = null;

/** The page's renderer, null where there is no WebGPU. */
export function pageRenderer(): Promise<ModelRenderer | null> {
  made ??= gpuDevice().then((d) => (d ? new GpuRenderer(d) : null)).catch(() => null);
  return made;
}
