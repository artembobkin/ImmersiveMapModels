// Read the exported glTF instance transforms back for the software preview.
// The only rotation in a house is about its vertical axis.
import { Glb, transform } from "../archive/Glb.ts";
import type { Mat4, V3 } from "../render/Camera.ts";
import type { Mesh } from "../render/ModelMesh.ts";
import { SoftwareRenderer, type SurfaceMap } from "../render/SoftwareRenderer.ts";
import { masonryMaps, pixels } from "./Materials.ts";

type RGB = [number, number, number];
const srgb = (v: number) => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;

/** A mip chain shared between materials, in linear normal space. */
function mips({ albedo, normal }: ReturnType<typeof masonryMaps>) {
  const data = new Float32Array(albedo.length);
  for (let i = 0; i < data.length; i++) data[i] = i % 4 === 3 ? albedo[i - 3]! / 255 : normal[i]! / 127.5 - 1;
  const levels = [data];
  for (let n = pixels / 2; n > 0; n >>= 1) {
    const last = levels.at(-1)!, level = new Float32Array(n * n * 4);
    for (let i = 0; i < level.length; i++) {
      const j = i >> 2, a = ((Math.floor(j / n) * 4 * n + (j % n) * 2) * 4) + i % 4;
      level[i] = 0.25 * (last[a]! + last[a + 4]! + last[a + 8 * n]! + last[a + 8 * n + 4]!);
    }
    levels.push(level);
  }
  return levels;
}

function mapping(uv: Float32Array, maps: ReturnType<typeof masonryMaps>, darkness: number): SurfaceMap {
  let chain: Float32Array[] | undefined;
  return {
    uv, backdrop: [0.91 - darkness * 0.83, 0.935 - darkness * 0.82, 0.93 - darkness * 0.75],
    sample(u: number, v: number, span: number, scale: number, colour: RGB, normal: RGB) {
      const levels = chain ??= mips(maps);
      const lod = Math.min(levels.length - 1, Math.max(0, Math.round(Math.log2(span * pixels))));
      const data = levels[lod]!, n = pixels >> lod, mask = n - 1;
      const x = u * n - 0.5, y = v * n - 0.5, l = Math.floor(x), t = Math.floor(y), a = x - l, b = y - t;
      const i = (l & mask) * 4, j = ((l + 1) & mask) * 4, k = (t & mask) * n * 4, m = ((t + 1) & mask) * n * 4;
      const read = (c: number) => (data[k + i + c]! * (1 - a) + data[k + j + c]! * a) * (1 - b)
        + (data[m + i + c]! * (1 - a) + data[m + j + c]! * a) * b;
      const shade = read(3), nx = read(0) * scale, ny = read(1) * scale, nz = read(2);
      colour[0] *= shade;
      colour[1] *= shade;
      colour[2] *= shade;
      const [x0, , z0] = normal;
      normal[0] = nz * x0 + nx * z0;
      normal[1] = -ny;
      normal[2] = nz * z0 - nx * x0;
    },
  };
}

export function decodeStreet(bytes: Uint8Array): { mesh: Mesh; uv: Float32Array } {
  const glb = Glb.open(bytes), materials = glb.array("materials");
  const cache = new Map<number, Float64Array>();
  const values = (id: number) => {
    let data = cache.get(id);
    if (!data) { data = glb.accessor(id).values; cache.set(id, data); }
    return data;
  };
  const parts = glb.primitives().map(({ matrix, primitive, instance }) => ({
    matrix, room: instance?._ROOM, indices: values(primitive.indices as number), attrs: primitive.attributes as Record<string, number>,
    material: materials[primitive.material as number]!, lamp: (primitive.extras as { lamp?: number } | undefined)?.lamp,
  }));
  const size = parts.reduce((sum, p) => sum + p.indices.length, 0) * 3;
  const positions = new Float32Array(size), normals = new Float32Array(size), colours = new Float32Array(size), uv = new Float32Array(size);
  const painted = parts.some(({ attrs }) => attrs._WINDOW !== undefined);
  const lights = painted ? new Float32Array(size) : undefined, windows = painted ? new Uint32Array(size / 3) : undefined;
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  let out = 0;
  for (const { matrix, indices, attrs, material, lamp, room } of parts) {
    const attribute = (name: string) => values(attrs[name]!);
    const p = attribute("POSITION"), n = attribute("NORMAL"), tint = attribute("COLOR_0");
    const tex = attrs.TEXCOORD_0 === undefined ? null : attribute("TEXCOORD_0");
    const grid = attrs._GRID === undefined ? null : attribute("_GRID");
    const panes = attrs._WINDOW === undefined ? null : attribute("_WINDOW");
    const scale = (material.normalTexture as { scale: number } | undefined)?.scale;
    const width = Math.hypot(matrix[0]!, matrix[2]!);
    const cos = matrix[0]! / width, sin = matrix[2]! / width;
    for (const index of indices) {
      const q = transform(matrix, p[index * 3]!, p[index * 3 + 1]!, p[index * 3 + 2]!);
      normals[out] = cos * n[index * 3]! - sin * n[index * 3 + 2]!;
      normals[out + 1] = n[index * 3 + 1]!;
      normals[out + 2] = sin * n[index * 3]! + cos * n[index * 3 + 2]!;
      for (let k = 0; k < 3; k++) {
        const value = q[k]!;
        lo[k] = Math.min(lo[k]!, value);
        hi[k] = Math.max(hi[k]!, value);
        positions[out + k] = value;
        colours[out + k] = srgb(tint[index * 4 + k]!);
      }
      if (tex && scale) {
        uv[out] = tex[2 * index]!;
        uv[out + 1] = tex[2 * index + 1]!;
        uv[out + 2] = scale;
      }
      if ((room || grid) && panes && lights && windows) {
        lights[out] = room ? room[0]! : grid![2 * index]!;
        lights[out + 1] = room ? room[1]! : grid![2 * index + 1]!;
        lights[out + 2] = lamp ?? -1;
        const byte = (k: number) => Math.round(panes[index * 4 + k]! * 255);
        windows[out / 3] = byte(0) | (byte(1) << 8) | (byte(2) << 16) | (byte(3) << 24);
      }
      out += 3;
    }
  }
  return { mesh: { positions, normals, colours, lo, hi, lights, windows }, uv };
}

// Orthographic framing in the coordinates of the actual visible geometry.
export function camera(mesh: Mesh, aspect: number, yaw: number, pitch: number): Mat4 {
  const a = yaw * Math.PI / 180, b = pitch * Math.PI / 180;
  const right = [Math.cos(a), 0, -Math.sin(a)];
  const up = [-Math.sin(a) * Math.sin(b), Math.cos(b), -Math.cos(a) * Math.sin(b)];
  const away = [-Math.sin(a) * Math.cos(b), -Math.sin(b), -Math.cos(a) * Math.cos(b)];
  const bounds = (axis: number[]) => {
    let min = Infinity, max = -Infinity;
    const p = mesh.positions;
    for (let i = 0; i < p.length; i += 3) {
      const d = axis[0]! * p[i]! + axis[1]! * p[i + 1]! + axis[2]! * p[i + 2]!;
      min = Math.min(min, d);
      max = Math.max(max, d);
    }
    return { centre: (min + max) / 2, half: (max - min) / 2 };
  };
  const x = bounds(right), y = bounds(up), z = bounds(away);
  const sy = 1 / (1.18 * Math.max(y.half, x.half / aspect)), sx = sy / aspect, sz = 0.48 / Math.max(50, z.half * 2.4);
  const m = new Float32Array(16);
  for (let k = 0; k < 3; k++) m.set([right[k]! * sx, up[k]! * sy, away[k]! * sz, 0], k * 4);
  m.set([-x.centre * sx, -y.centre * sy, 0.5 - z.centre * sz, 1], 12);
  return m;
}

export function preview(bytes: Uint8Array, maps: ReturnType<typeof masonryMaps>, darkness = 0) {
  const { mesh, uv } = decodeStreet(bytes);
  const renderer = new SoftwareRenderer(mapping(uv, maps, darkness));
  return (width: number, height: number, yaw: number, pitch: number) =>
    renderer.render(mesh, camera(mesh, width / height, yaw, pitch), width, height, darkness);
}
