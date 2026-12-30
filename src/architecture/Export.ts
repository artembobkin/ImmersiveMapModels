import { packGlb } from "../generator/ModelGlb.ts";
import { Forms, type Form, type Part } from "./Mesh.ts";
import { modelledPane } from "./Rooms.ts";
import { compile, mapHouse, type NycZoom } from "./Compiler.ts";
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
export function exportStreet(houses: House[], zoom: NycZoom, forms = new Forms(), mapDetail = false) {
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
  const models = houses.map((house) => mapDetail && zoom !== 12 ?
    mapHouse(house, zoom, forms).geometry : compile(house, zoom, forms));
  const prototypes = new Map<Form, { position: number; normal: number; indices: number; tangent?: number }>();
  const colours = new Map<string, number>(), meshes: object[] = [], children: object[] = [];
  const byPaint = new Map<string, number>(), shapes = new Map<string, number>();
  const roots = houses.map((h, i) => {
    // Standard glTF materials need a separate binding for each UV layout.
    // Their meshes all reference the same position/normal/index accessors.
    // In the map and the standalone viewer these values are instance data.
    const groups = new Map<number, Part[]>();
    for (const part of models[i]!.parts) {
      const { form, surface, dark, light, uv, windows } = part;
      if (!surfaces.includes(surface)) surfaces.push(surface);
      let data = prototypes.get(form);
      if (!data) {
        data = {
          position: attribute(new Float32Array(form.positions), 3, true),
          normal: attribute(new Float32Array(form.normals), 3),
          indices: attribute(new Uint16Array(form.indices), 1),
        };
        prototypes.set(form, data);
      }
      const vertices = form.positions.length / 3;
      const rgbKey = [vertices, ...dark, ...light].join(",");
      // The room address is instance data. Changing the storey or the
      // house seed must not split otherwise identical panes into new draws.
      const pane = windows[0] === modelledPane;
      const key = [data.position, surface, rgbKey, ...(pane ? [] : uv), ...windows, part.lamp].join("/");
      let mesh = byPaint.get(key);
      if (mesh === undefined) {
        let tint = colours.get(rgbKey);
        if (tint === undefined) {
          const bytes = new Uint8Array(vertices * 4);
          for (let k = 0; k < vertices; k++) bytes.set([...(k < 2 ? dark : light), 255], 4 * k);
          tint = attribute(bytes, 4);
          colours.set(rgbKey, tint);
        }
        const attrs: Record<string, number> = { POSITION: data.position, NORMAL: data.normal, COLOR_0: tint };
        if (surface === "brick" || surface === "stone" || windows[0] !== 0) {
          if (!pane) {
            const tex = form.uv.map((v, j) => uv[j % 2]! + v * uv[2 + j % 2]!);
            attrs[windows[0] ? "_GRID" : "TEXCOORD_0"] = attribute(new Float32Array(tex), 2);
          }
          if (windows[0]) {
            const id = [vertices, ...windows].join(",");
            let shape = shapes.get(id);
            if (shape === undefined) {
              const bytes = new Uint8Array(vertices * 4);
              for (let k = 0; k < vertices; k++) bytes.set(windows, k * 4);
              shape = attribute(bytes, 4);
              shapes.set(id, shape);
            }
            attrs._WINDOW = shape;
          } else {
            if (data.tangent === undefined) {
              const tangents = new Float32Array(vertices * 4);
              for (let k = 0; k < vertices; k++) tangents.set([form.normals[k * 3 + 2]!, 0, -form.normals[k * 3]!, -1], k * 4);
              data.tangent = attribute(tangents, 4);
            }
            attrs.TANGENT = data.tangent;
          }
        }
        mesh = meshes.push({ primitives: [{ attributes: attrs, indices: data.indices, material: surfaces.indexOf(surface),
          extras: part.lamp === 255 ? undefined : { lamp: part.lamp } }] }) - 1;
        byPaint.set(key, mesh);
      }
      if (!groups.has(mesh)) groups.set(mesh, []);
      groups.get(mesh)!.push(part);
    }
    return {
      name: h.id, translation: [h.x, 0, h.site?.south ?? 0],
      rotation: h.site ? [0, -Math.sin(h.site.turn / 2), 0, Math.cos(h.site.turn / 2)] : undefined,
      extras: { recipe: h.recipe, floors: h.floors, bays: h.bays, width: h.width, depth: h.depth },
      children: Array.from(groups, ([mesh, parts]) => {
        const rotation = parts.flatMap(({ cos, sin }) => {
          const half = -Math.atan2(sin, cos) * 0.5;
          return [0, Math.sin(half), 0, Math.cos(half)];
        });
        const attributes: Record<string, number> = {
          TRANSLATION: attribute(Float32Array.from(parts.flatMap((p) => p.origin)), 3, true),
          ROTATION: attribute(Float32Array.from(rotation), 4),
          SCALE: attribute(Float32Array.from(parts.flatMap((p) => p.scale)), 3),
        };
        if (parts[0]!.windows[0] === modelledPane)
          attributes._ROOM = attribute(Float32Array.from(parts.flatMap(({ uv }) => [uv[0], uv[1]])), 2);
        return houses.length + children.push({ mesh, extensions: { EXT_mesh_gpu_instancing: { attributes } } }) - 1;
      }),
    };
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
    nodes: [...roots, ...children], extensionsUsed: ["EXT_mesh_gpu_instancing"], extensionsRequired: ["EXT_mesh_gpu_instancing"],
    meshes, materials: surfaces.map(material),
    images: mapped ? textureNames.map((uri) => ({ uri })) : undefined,
    textures: mapped ? textureNames.map((_, source) => ({ sampler: 0, source })) : undefined,
    samplers: mapped ? [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }] : undefined,
    accessors, bufferViews, buffers: [{ byteLength: length }],
  };
  return { glb: packGlb(JSON.stringify(document), binary), counts: models.map((g) => g.count), models };
}
