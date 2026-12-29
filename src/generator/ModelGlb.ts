// A landmark's model.glb as the editor writes it (`Model.write`, GLTF's
// `writeModel`), byte for byte for the same triangles: one primitive a
// colour in the colours' sorted order, its material named by the colour with
// the palette's colour as its base colour factor (no texture), positions
// +Y up and -Z north with flat normals, no indices, the JSON written as
// Swift's GLTF writer writes it. And a reader of such a GLB, its triangles
// by material name, so a model made in the editor opens here.
//
// A model's signs with pictures follow its colours: a primitive a sign, a quad with TEXCOORD_0 whose
// material, named "sign:" and the picture's name, samples the picture embedded as an opaque PNG. A
// model without them is written as before, byte for byte. The colours' reader leaves them out
// (`isSignMaterial`). No model made since 2026-12-24 has any: the writing stays for the tests of
// reading the ones made before.

import { gradientOf, type Gradient } from "../render/Gradient.ts";
import { accentsOf, type Accent } from "../render/Accents.ts";
import { uplightsOf, type Uplight } from "../render/Uplight.ts";
import { roomsOf, type Room } from "../render/Rooms.ts";
import { drawnOf, type DrawnWall } from "../render/DrawnWalls.ts";
import { cornerNormals } from "./Smooth.ts";
import type { Palette } from "../palette/Palette.ts";
import { rgb } from "../palette/Palette.ts";
import { fixed, foundationString, swiftDouble } from "./Format.ts";
import type { V3 } from "./Vec.ts";

type Json = { obj: [string, Json][] } | { arr: Json[] } | { int: number } | { num: number } | { str: string };

function text(j: Json): string {
  if ("obj" in j) return "{" + j.obj.map(([k, v]) => `${foundationString(k)}:${text(v)}`).join(",") + "}";
  if ("arr" in j) return "[" + j.arr.map(text).join(",") + "]";
  if ("int" in j) return String(j.int);
  if ("num" in j) {
    const d = j.num;
    return d === Math.round(d) && Math.abs(d) < 1e15 ? fixed(d, 1) : swiftDouble(d);
  }
  return foundationString(j.str);
}

const int = (v: number): Json => ({ int: v });
const num = (v: number): Json => ({ num: v });
const str = (v: string): Json => ({ str: v });
const obj = (...pairs: [string, Json][]): Json => ({ obj: pairs });
const arr = (items: Json[]): Json => ({ arr: items });

class Blob {
  chunks: Uint8Array[] = [];
  length = 0;
  views: Json[] = [];
  accessors: Json[] = [];

  add(bytes: Uint8Array, target?: number): number {
    const view: [string, Json][] = [["buffer", int(0)], ["byteOffset", int(this.length)], ["byteLength", int(bytes.length)]];
    if (target !== undefined) view.push(["target", int(target)]);
    this.chunks.push(bytes);
    this.length += bytes.length;
    const pad = (4 - (bytes.length % 4)) % 4;
    if (pad) {
      this.chunks.push(new Uint8Array(pad));
      this.length += pad;
    }
    this.views.push(obj(...view));
    return this.views.length - 1;
  }

  indices(values: Uint32Array): number {
    this.accessors.push(obj(
      ["bufferView", int(this.add(new Uint8Array(values.buffer, values.byteOffset, values.byteLength), 34963))],
      ["componentType", int(5125)], ["count", int(values.length)], ["type", str("SCALAR")],
    ));
    return this.accessors.length - 1;
  }

  attribute(values: Float32Array, width: number, bounds = false): number {
    const count = values.length / width;
    const acc: [string, Json][] = [
      ["bufferView", int(this.add(new Uint8Array(values.buffer, values.byteOffset, values.byteLength), 34962))],
      ["componentType", int(5126)], ["count", int(count)], ["type", str(width === 2 ? "VEC2" : "VEC3")],
    ];
    if (bounds) {
      // Of no vertices, a bounds of zeros: infinities are no JSON.
      const lo = new Array<number>(width).fill(count === 0 ? 0 : Infinity);
      const hi = new Array<number>(width).fill(count === 0 ? 0 : -Infinity);
      for (let i = 0; i < count; i++) {
        for (let k = 0; k < width; k++) {
          lo[k] = Math.min(lo[k]!, values[i * width + k]!);
          hi[k] = Math.max(hi[k]!, values[i * width + k]!);
        }
      }
      acc.push(["min", arr(lo.map(num))], ["max", arr(hi.map(num))]);
    }
    this.accessors.push(obj(...acc));
    return this.accessors.length - 1;
  }

  data(): Uint8Array {
    const out = new Uint8Array(this.length);
    let o = 0;
    for (const c of this.chunks) {
      out.set(c, o);
      o += c.length;
    }
    return out;
  }
}

function u32(v: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v, true);
  return b;
}

/** The prefix of a sign's material name: the picture's name follows it. */
export const signMaterialPrefix = "sign:";

/** Whether a material is a sign's picture, not a colour. */
export function isSignMaterial(name: string | undefined): boolean {
  return name !== undefined && name.startsWith(signMaterialPrefix);
}

/** A sign's picture on its board: the quad's corners (bottom left, bottom right, top right, top left as one faces it; X east, Y north, Z up) and the picture, an opaque PNG. */
export interface GlbSign {
  name: string;
  corners: readonly [V3, V3, V3, V3];
  png: Uint8Array;
}

/** The GLB of a model's triangles by colour (X east, Y north, Z up), and its signs' pictures. `smooth` says which triangles of a colour are smooth: their corners' normals are their surface's (`Smooth.ts`). `rooms` say what is behind its glass (`Rooms.ts`), in the scene's extras, where its `gradient` is too. */
export function writeModelGlb(tris: ReadonlyMap<string, readonly V3[]>, name: string, palette: Palette, signs: readonly GlbSign[] = [], smooth?: ReadonlyMap<string, readonly boolean[]>, rooms: readonly Room[] = [], gradient?: Gradient, drawn: readonly DrawnWall[] = [], accents: readonly Accent[] = [], uplights: readonly Uplight[] = []): Uint8Array {
  const rounded = smooth && [...smooth.values()].some((flags) => flags.includes(true)) ? cornerNormals(tris, smooth) : undefined;
  const blob = new Blob();
  const materials: Json[] = [];
  const prims: Json[] = [];
  const colours = [...tris.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const c of colours) {
    const list = tris.get(c)!;
    if (list.length === 0) continue;
    const pos = new Float32Array(list.length * 3);
    const nor = new Float32Array(list.length * 3);
    for (let t = 0; t + 2 < list.length; t += 3) {
      const a = list[t]!, b = list[t + 1]!, cc = list[t + 2]!;
      const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
      const vx = cc.x - a.x, vy = cc.y - a.y, vz = cc.z - a.z;
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.max(Math.sqrt(nx * nx + ny * ny + nz * nz), 1e-12);
      nx /= l;
      ny /= l;
      nz /= l;
      for (let k = 0; k < 3; k++) {
        const p = list[t + k]!;
        const o = (t + k) * 3;
        pos[o] = p.x;
        pos[o + 1] = p.z;
        pos[o + 2] = -p.y;
        const n = rounded?.get(c)?.[t + k];
        nor[o] = n ? n.x : nx;
        nor[o + 1] = n ? n.z : nz;
        nor[o + 2] = n ? -n.y : -ny;
      }
    }
    const attrs: [string, Json][] = [["POSITION", int(blob.attribute(pos, 3, true))], ["NORMAL", int(blob.attribute(nor, 3))]];
    const [r, g, b] = rgb(palette.hex(c) ?? "#FF00FF");
    const pbr: [string, Json][] = [["baseColorFactor", arr([r / 255, g / 255, b / 255, 1].map(num))], ["metallicFactor", num(0)], ["roughnessFactor", num(1)]];
    materials.push(obj(["name", str(c)], ["pbrMetallicRoughness", obj(...pbr)]));
    prims.push(obj(["attributes", obj(...attrs)], ["material", int(materials.length - 1)]));
  }
  const textures: Json[] = [], images: Json[] = [];
  for (const sign of signs) {
    const [a, b, c] = sign.corners;
    // Its face's normal, out of the board towards whoever reads it.
    const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.max(Math.hypot(nx, ny, nz), 1e-12);
    [nx, ny, nz] = [nx / l, ny / l, nz / l];
    const pos = new Float32Array(12), nor = new Float32Array(12);
    sign.corners.forEach((p, i) => {
      pos.set([p.x, p.z, -p.y], i * 3);
      nor.set([nx, nz, -ny], i * 3);
    });
    // V down, as glTF has it: the picture's top row on the board's top edge.
    const uv = Float32Array.of(0, 1, 1, 1, 1, 0, 0, 0);
    const attrs: [string, Json][] = [["POSITION", int(blob.attribute(pos, 3, true))], ["NORMAL", int(blob.attribute(nor, 3))], ["TEXCOORD_0", int(blob.attribute(uv, 2))]];
    const indices = blob.indices(Uint32Array.of(0, 1, 2, 0, 2, 3));
    images.push(obj(["bufferView", int(blob.add(sign.png))], ["mimeType", str("image/png")], ["name", str(sign.name)]));
    textures.push(obj(["sampler", int(0)], ["source", int(images.length - 1)]));
    const pbr: [string, Json][] = [["baseColorTexture", obj(["index", int(textures.length - 1)])], ["metallicFactor", num(0)], ["roughnessFactor", num(1)]];
    materials.push(obj(["name", str(signMaterialPrefix + sign.name)], ["pbrMetallicRoughness", obj(...pbr)]));
    prims.push(obj(["attributes", obj(...attrs)], ["indices", int(indices)], ["material", int(materials.length - 1)]));
  }
  // Only a model with signs has textures: one without is the editor's file, byte for byte.
  const textured: [string, Json][] = images.length === 0 ? [] : [
    ["textures", arr(textures)], ["images", arr(images)],
    ["samplers", arr([obj(["magFilter", int(9729)], ["minFilter", int(9987)], ["wrapS", int(33071)], ["wrapT", int(33071)])])],
  ];
  // Only a model whose rooms, gradient or drawn windows are said has them: one without is the editor's file, byte for byte.
  const extras: [string, Json][] = [];
  if (rooms.length) extras.push(["rooms", arr(rooms.map((r) => obj(["name", str(r.name)], ["light", str(r.light)], ["boxes", arr(r.boxes.map((b) => arr(b.map(num))))])))]);
  if (gradient) extras.push(["gradient", obj(["foot", num(gradient.foot)], ["height", num(gradient.height)])]);
  if (accents.length) extras.push(["accents", arr(accents.map((a) => obj(["colour", str(a.colour)], ["base", num(a.base)], ["top", num(a.top)])))]);
  if (uplights.length) extras.push(["uplights", arr(uplights.map((u) => {
    const fields: [string, Json][] = [["colour", str(u.colour)], ["height", num(u.height)], ["strength", num(u.strength)]];
    if (u.material) fields.push(["material", str(u.material)]);
    return obj(...fields);
  }))]);
  if (drawn.length) extras.push(["drawn", arr(drawn.map((d) => {
    const fields: [string, Json][] = [["box", arr(d.box.map(num))], ["grid", arr(d.grid.map(num))], ["window", int(d.window)], ["wall", str(d.wall)], ["glass", str(d.glass)]];
    if (d.autoMullion !== undefined) fields.push(["autoMullion", num(d.autoMullion)]);
    return obj(...fields);
  }))]);
  const said: [string, Json][] = extras.length ? [["extras", obj(...extras)]] : [];
  const data = blob.data();
  const doc = obj(
    ["asset", obj(["version", str("2.0")], ["generator", str("TilePipeline")])],
    ["scene", int(0)], ["scenes", arr([obj(["nodes", arr([int(0)])], ...said)])],
    ["nodes", arr([obj(["mesh", int(0)], ["name", str(name)])])],
    ["meshes", arr([obj(["name", str(name)], ["primitives", arr(prims)])])],
    ["materials", arr(materials)], ...textured, ["accessors", arr(blob.accessors)], ["bufferViews", arr(blob.views)],
    ["buffers", arr([obj(["byteLength", int(data.length)])])],
  );
  return packGlb(text(doc), data);
}

/** Both the landmark and the street writer supply an aligned binary chunk. */
export function packGlb(document: string, data: Uint8Array): Uint8Array {
  const json = new TextEncoder().encode(document);
  const pad = (4 - (json.length % 4)) % 4;
  const body = new Uint8Array(json.length + pad).fill(0x20);
  body.set(json);
  const parts = [
    new TextEncoder().encode("glTF"), u32(2), u32(12 + 8 + body.length + 8 + data.length),
    u32(body.length), new TextEncoder().encode("JSON"), body,
    u32(data.length), Uint8Array.of(0x42, 0x49, 0x4e, 0x00), data,
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export interface GlbPart {
  /** The material's name: the colour. */
  colour: string;
  /** Three corners a triangle, in the model's axes (X east, Y north, Z up). */
  tris: V3[];
  /** A normal a corner, where the file has them. */
  normals?: V3[];
}

/** A landmark GLB's triangles by material, the editor's or ours, its signs' pictures left out. */
export function readModelGlb(bytes: Uint8Array): { name: string; parts: GlbPart[]; rooms: Room[]; accents: Accent[]; uplights: Uplight[]; drawn: DrawnWall[]; gradient?: Gradient } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error("not a GLB");
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength))) as {
    nodes?: { name?: string }[];
    meshes: { primitives: { attributes: { POSITION: number; NORMAL?: number }; indices?: number; material?: number }[] }[];
    materials?: { name?: string }[];
    accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number }[];
    bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[];
  };
  const binStart = 20 + jsonLength + 8;
  const read = (a: number): number[] => {
    const acc = json.accessors[a]!;
    const bv = json.bufferViews[acc.bufferView]!;
    const base = binStart + (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const out: number[] = [];
    if (acc.componentType === 5126) {
      const stride = bv.byteStride ?? 12;
      for (let i = 0; i < acc.count; i++) for (let k = 0; k < 3; k++) out.push(view.getFloat32(base + i * stride + k * 4, true));
    } else {
      const size = acc.componentType === 5125 ? 4 : acc.componentType === 5123 ? 2 : 1;
      for (let i = 0; i < acc.count; i++) {
        const at = base + i * size;
        out.push(size === 4 ? view.getUint32(at, true) : size === 2 ? view.getUint16(at, true) : view.getUint8(at));
      }
    }
    return out;
  };
  const parts: GlbPart[] = [];
  for (const mesh of json.meshes) {
    for (const prim of mesh.primitives) {
      if (isSignMaterial(json.materials?.[prim.material ?? -1]?.name)) continue;
      const pos = read(prim.attributes.POSITION);
      const idx = prim.indices !== undefined ? read(prim.indices) : [...Array(pos.length / 3).keys()];
      const tris: V3[] = idx.map((i) => ({ x: pos[i * 3]!, y: -pos[i * 3 + 2]!, z: pos[i * 3 + 1]! }));
      const part: GlbPart = { colour: json.materials?.[prim.material ?? -1]?.name ?? "", tris };
      if (prim.attributes.NORMAL !== undefined) {
        const nor = read(prim.attributes.NORMAL);
        if (nor.length === pos.length) part.normals = idx.map((i) => ({ x: nor[i * 3]!, y: -nor[i * 3 + 2]!, z: nor[i * 3 + 1]! }));
      }
      parts.push(part);
    }
  }
  const gradient = gradientOf(json);
  return { name: json.nodes?.[0]?.name ?? "", parts, rooms: roomsOf(json), accents: accentsOf(json), uplights: uplightsOf(json), drawn: drawnOf(json), ...(gradient ? { gradient } : {}) };
}
