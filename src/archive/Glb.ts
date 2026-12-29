// A glTF binary opened for reading, the editor's `GLTF.load`: its JSON and
// its binary chunk, an accessor's values (normalised integers scaled to
// 0...1), a node's local transform, and the walk of the default scene's
// mesh primitives with their world transforms. What is read from it is in
// `ModelTriangles` (a landmark's faces) and `IndexedPrimitives` (a built
// tile, for the archive).

/** A column-major 4x4 matrix, as glTF writes one. */
export type Matrix = Float64Array;

type Json = Record<string, unknown>;

export class GlbError extends Error {}

const widths: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const componentSizes: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

export class Glb {
  private constructor(
    readonly json: Json,
    readonly buffers: Uint8Array[],
    readonly name: string,
  ) {}

  /** A .glb's JSON and binary chunk. Buffers by URI are not read: a model of the project embeds its own. */
  static open(bytes: Uint8Array, name = "model.glb"): Glb {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === "glTF";
    if (!magic) throw new GlbError(`${name}: not a glTF binary`);
    let at = 12;
    let json: Json | undefined;
    const chunks: Uint8Array[] = [];
    while (at + 8 <= bytes.length) {
      const size = view.getUint32(at, true);
      const kind = view.getUint32(at + 4, true);
      const body = bytes.subarray(at + 8, Math.min(bytes.length, at + 8 + size));
      if (kind === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body)) as Json;
      else chunks.push(body);
      at += 8 + size;
    }
    if (!json) throw new GlbError(`${name}: no JSON chunk`);
    const declared = (json["buffers"] as Json[] | undefined) ?? [];
    const buffers = declared.map((b) => {
      if (typeof b["uri"] === "string") throw new GlbError(`${name}: a buffer outside the file is not read`);
      return chunks[0] ?? new Uint8Array(0);
    });
    return new Glb(json, buffers, name);
  }

  array(key: string): Json[] {
    const value = this.json[key];
    return Array.isArray(value) ? (value as Json[]) : [];
  }

  /** An accessor's values, `width` per element, normalised integers scaled to 0...1. */
  accessor(index: number): { values: Float64Array; width: number } {
    const a = this.array("accessors")[index];
    if (!a) throw new GlbError(`${this.name}: accessor ${index} does not exist`);
    const width = widths[(a["type"] as string) ?? "SCALAR"] ?? 1;
    const count = (a["count"] as number) ?? 0;
    const out = new Float64Array(count * width);
    const viewIndex = a["bufferView"] as number | undefined;
    if (viewIndex === undefined) return { values: out, width };
    const kind = (a["componentType"] as number) ?? 5126;
    const size = componentSizes[kind] ?? 4;
    const bufferView = this.array("bufferViews")[viewIndex] ?? {};
    const raw = this.buffers[(bufferView["buffer"] as number) ?? 0] ?? new Uint8Array(0);
    const start = ((bufferView["byteOffset"] as number) ?? 0) + ((a["byteOffset"] as number) ?? 0);
    const declaredStride = bufferView["byteStride"] as number | undefined;
    const stride = declaredStride && declaredStride > 0 ? declaredStride : size * width;
    const normalized = (a["normalized"] as boolean) ?? false;
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < width; k++) {
        const at = start + i * stride + k * size;
        let value: number;
        switch (kind) {
          case 5120: value = view.getInt8(at) / (normalized ? 127 : 1); break;
          case 5121: value = view.getUint8(at) / (normalized ? 255 : 1); break;
          case 5122: value = view.getInt16(at, true) / (normalized ? 32767 : 1); break;
          case 5123: value = view.getUint16(at, true) / (normalized ? 65535 : 1); break;
          case 5125: value = view.getUint32(at, true) / (normalized ? 4294967295 : 1); break;
          default: value = view.getFloat32(at, true);
        }
        out[i * width + k] = value;
      }
    }
    return { values: out, width };
  }

  /** The bytes of a buffer view. */
  viewBytes(index: number): Uint8Array {
    const view = this.array("bufferViews")[index];
    if (!view) throw new GlbError(`${this.name}: buffer view ${index} does not exist`);
    const buffer = this.buffers[(view["buffer"] as number) ?? 0] ?? new Uint8Array(0);
    const start = (view["byteOffset"] as number) ?? 0;
    const length = (view["byteLength"] as number) ?? 0;
    if (start < 0 || length < 0 || start + length > buffer.length) throw new GlbError(`${this.name}: buffer view ${index} lies outside its buffer`);
    return buffer.subarray(start, start + length);
  }

  /** Every mesh primitive of the default scene, with its node's world transform. */
  primitives(): { matrix: Matrix; primitive: Json; instance?: Record<string, Float64Array> }[] {
    const nodes = this.array("nodes");
    const meshes = this.array("meshes");
    const out: { matrix: Matrix; primitive: Json; instance?: Record<string, Float64Array> }[] = [];
    const walk = (n: number, parent: Matrix) => {
      const node = nodes[n];
      if (!node) throw new GlbError(`${this.name}: node ${n} does not exist`);
      const m = multiply(parent, local(node));
      const meshIndex = node["mesh"] as number | undefined;
      if (meshIndex !== undefined) {
        const mesh = meshes[meshIndex];
        if (!mesh) throw new GlbError(`${this.name}: mesh ${meshIndex} does not exist`);
        const primitives = (mesh["primitives"] as Json[] | undefined) ?? [];
        const ext = (node.extensions as { EXT_mesh_gpu_instancing?: { attributes: Record<string, number> } } | undefined)?.EXT_mesh_gpu_instancing;
        if (!ext) {
          for (const primitive of primitives) out.push({ matrix: m, primitive });
        } else {
          const attrs = Object.entries(ext.attributes).map(([name, index]) => ({ name, ...this.accessor(index) }));
          const count = attrs.length ? attrs[0]!.values.length / attrs[0]!.width : 0;
          if (!count || attrs.some((a) => a.values.length !== a.width * count))
            throw new GlbError(`${this.name}: inconsistent instance counts`);
          for (let i = 0; i < count; i++) {
            const trs: Json = {}, instance: Record<string, Float64Array> = {};
            for (const { name, values, width } of attrs) {
              if (name === "TRANSLATION" || name === "ROTATION" || name === "SCALE")
                trs[name.toLowerCase()] = values.subarray(i * width, (i + 1) * width);
              else if (name.startsWith("_")) instance[name] = values.subarray(i * width, (i + 1) * width);
            }
            const matrix = multiply(m, local(trs));
            for (const primitive of primitives) out.push({ matrix, primitive, instance });
          }
        }
      }
      for (const c of (node["children"] as number[] | undefined) ?? []) walk(c, m);
    };
    const scenes = this.array("scenes");
    const roots = scenes.length === 0
      ? nodes.map((_, i) => i)
      : ((scenes[(this.json["scene"] as number) ?? 0]?.["nodes"] as number[] | undefined) ?? []);
    for (const n of roots) walk(n, identity());
    return out;
  }
}

export function identity(): Matrix {
  const m = new Float64Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

/** a × b, column-major. */
export function multiply(a: Matrix, b: Matrix): Matrix {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r]! * b[c * 4 + k]!;
      out[c * 4 + r] = s;
    }
  }
  return out;
}

/** A node's transform: its matrix, or its translation, rotation and scale. */
function local(node: Json): Matrix {
  const matrix = node["matrix"] as number[] | undefined;
  if (matrix && matrix.length === 16) return Float64Array.from(matrix);
  const t = (node["translation"] as number[] | undefined) ?? [0, 0, 0];
  const r = (node["rotation"] as number[] | undefined) ?? [0, 0, 0, 1];
  const s = (node["scale"] as number[] | undefined) ?? [1, 1, 1];
  const [x, y, z, w] = [r[0]!, r[1]!, r[2]!, r[3]!];
  const rows = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
  const m = identity();
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) m[j * 4 + i] = rows[i]![j]! * s[j]!;
    m[12 + i] = t[i]!;
  }
  return m;
}

/** The point p (x, y, z, 1) through m. */
export function transform(m: Matrix, x: number, y: number, z: number): [number, number, number] {
  return [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
  ];
}

/** The determinant of m's upper 3x3. */
export function determinant(m: Matrix): number {
  return (
    m[0]! * (m[5]! * m[10]! - m[9]! * m[6]!) -
    m[4]! * (m[1]! * m[10]! - m[9]! * m[2]!) +
    m[8]! * (m[1]! * m[6]! - m[5]! * m[2]!)
  );
}
