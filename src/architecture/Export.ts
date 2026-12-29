import { packGlb } from "../generator/ModelGlb.ts";
import { compile, type NycZoom } from "./Compiler.ts";
import type { House } from "./Layout.ts";
import { masonry, textureNames, type Surface } from "./Materials.ts";

function material(surface: Surface) {
  const mapped = surface === "brick" || surface === "stone";
  return {
    name: surface,
    pbrMetallicRoughness: {
      metallicFactor: surface === "iron" ? 0.24 : 0,
      roughnessFactor: surface === "glass" ? 0.23 : surface === "iron" ? 0.55 : 0.93,
      baseColorTexture: mapped ? { index: 0 } : undefined,
    },
    normalTexture: mapped ? { index: 1, scale: masonry[surface].relief } : undefined,
  };
}

/** One named node per house, one material table per street. The only images
 * in any GLB are relative URIs. Even the normal map is shared across levels. */
export function exportStreet(houses: House[], zoom: NycZoom) {
  const accessors: object[] = [], bufferViews: object[] = [], chunks: Uint8Array[] = [], surfaces: Surface[] = [];
  let length = 0;
  function attribute(data: Float32Array | Uint16Array | Uint8Array, width: number, bounds = false) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const bufferView = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, target: width === 1 ? 34963 : 34962 });
    chunks.push(bytes);
    length += (bytes.length + 3) & ~3;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    if (bounds) data.forEach((c, i) => {
      const k = i % 3;
      min[k] = Math.min(min[k]!, c);
      max[k] = Math.max(max[k]!, c);
    });
    return accessors.push({
      bufferView, type: width === 1 ? "SCALAR" : "VEC" + width, count: data.length / width,
      componentType: data instanceof Float32Array ? 5126 : data instanceof Uint16Array ? 5123 : 5121,
      normalized: data instanceof Uint8Array || undefined, min: bounds ? min : undefined, max: bounds ? max : undefined,
    }) - 1;
  }
  const counts: number[] = [];
  const meshes = houses.map((h) => {
    const geo = compile(h, zoom);
    counts.push(geo.count);
    const primitives = Array.from(geo.batches, ([surface, batch]) => {
      if (!surfaces.includes(surface)) surfaces.push(surface);
      if (batch.positions.length / 3 > 65535) throw new Error(`${h.id}: too many ${surface} vertices`);
      return {
        attributes: {
          POSITION: attribute(new Float32Array(batch.positions), 3, true),
          NORMAL: attribute(new Float32Array(batch.normals), 3),
          COLOR_0: attribute(new Uint8Array(batch.colours), 4),
          TEXCOORD_0: batch.tangents.length ? attribute(new Float32Array(batch.uv), 2) : undefined,
          TANGENT: batch.tangents.length ? attribute(new Float32Array(batch.tangents), 4) : undefined,
          _GRID: batch.windows.length ? attribute(new Float32Array(batch.uv), 2) : undefined,
          _WINDOW: batch.windows.length ? attribute(new Uint8Array(batch.windows), 4) : undefined,
        },
        indices: attribute(new Uint16Array(batch.indices), 1),
        material: surfaces.indexOf(surface),
      };
    });
    return { name: h.id, primitives };
  });
  const binary = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    binary.set(chunk, offset);
    offset += (chunk.length + 3) & ~3;
  }
  const mapped = surfaces.includes("brick") || surfaces.includes("stone");
  const document = {
    asset: { version: "2.0", generator: "ImmersiveMap NYC 1" },
    scene: 0, scenes: [{ nodes: houses.map((_, i) => i), extras: { zoom } }],
    nodes: houses.map((h, mesh) => ({
      name: h.id, mesh, translation: [h.x, 0, 0],
      extras: { recipe: h.recipe, floors: h.floors, bays: h.bays, width: h.width, depth: h.depth },
    })),
    meshes, materials: surfaces.map(material),
    images: mapped ? textureNames.map((uri) => ({ uri })) : undefined,
    textures: mapped ? textureNames.map((_, source) => ({ sampler: 0, source })) : undefined,
    samplers: mapped ? [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }] : undefined,
    accessors, bufferViews, buffers: [{ byteLength: length }],
  };
  return { glb: packGlb(JSON.stringify(document), binary), counts };
}
