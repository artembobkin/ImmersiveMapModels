// IMSI v1. This is also the standalone viewer's vertex and instance buffer.
// There is one index range per form, irrespective of house or material.
import type { V3 } from "../render/Camera.ts";
import { masonry } from "./Materials.ts";
import { rotate, type Form, type Geometry, type Part, type Quad } from "./Mesh.ts";

export interface Owner {
  id: string;
  geometry: Geometry;
  caster?: Geometry;
  origin: V3; // east, north, up
  units: number;
  cos: number;
  sin: number;
  height: number;
}

export const srgb = Array.from({ length: 256 }, (_, v) => Math.round(255 * (v / 255 <= 0.0031308 ?
  v / 255 * 12.92 : 1.055 * (v / 255) ** (1 / 2.4) - 0.055)));

export function material(part: Part): Quad {
  if (part.surface === "brick" || part.surface === "stone") {
    const map = masonry[part.surface];
    return [0x20, map.colourLayer, map.normalLayer, Math.round(map.relief * 255)];
  }
  return part.windows;
}

/** All owners of one street must use one Forms library. Owners of the same
 * form are contiguous, so removing a hidden building needs no new buffer. */
export function instances(owners: Owner[]) {
  const forms = new Map<Form, Map<number, Part[]>>();
  const ids = owners.map(({ id }) => new TextEncoder().encode(id));
  let vertices = 0, indices = 0, runs = 0, count = 0;
  function add(geometry: Geometry, owner: number) {
    for (const p of geometry.parts) {
      let group = forms.get(p.form);
      if (!group) {
        forms.set(p.form, group = new Map());
        vertices += p.form.positions.length / 3;
        indices += p.form.indices.length;
      }
      if (!group.has(owner)) { group.set(owner, []); runs++; }
      group.get(owner)!.push(p);
      count++;
    }
  }
  owners.forEach(({ geometry }, owner) => add(geometry, owner));
  const casts = owners.some((h) => h.caster !== undefined);
  // The high bit of a run's owner marks a depth-only range. A block
  // shared with a sill or a pier needs no second index or vertex block.
  owners.forEach(({ caster }, owner) => { if (caster) add(caster, owner + 0x80000000); });
  if (count > 1_000_000) throw new Error("Too many instances for one tile");
  const table = ids.reduce((sum, id) => sum + 4 + ((id.length + 3) & ~3), 32);
  const vertexStart = table + 16 * runs, indexStart = vertexStart + vertices * 24, dataStart = indexStart + indices * 4;
  const bytes = new Uint8Array(dataStart + count * 64), view = new DataView(bytes.buffer);
  const u32 = (at: number, v: number) => view.setUint32(at, v, true);
  const floats = (at: number, ...values: number[]) => values.forEach((v, i) => view.setFloat32(at + 4 * i, v, true));
  bytes.set([73, 77, 83, 73]); // IMSI
  [1, owners.length, runs, vertices, indices, count, casts ? 1 : 0].forEach((v, i) => u32(4 + i * 4, v));
  let cursor = 32;
  for (const id of ids) {
    u32(cursor, id.length);
    bytes.set(id, cursor + 4);
    cursor += 4 + ((id.length + 3) & ~3);
  }
  let base = 0, first = 0, at = dataStart;
  for (const [form, group] of forms) {
    const size = form.positions.length / 3;
    for (let i = 0; i < size; i++) {
      const off = vertexStart + (base + i) * 24;
      floats(off, form.positions[i * 3]!, form.positions[i * 3 + 1]!, form.positions[i * 3 + 2]!);
      for (let a = 0; a < 3; a++) view.setInt8(off + 12 + a, Math.round(127 * form.normals[i * 3 + a]!));
      bytes[off + 15] = i < 2 ? 0 : 127;
      floats(off + 16, form.uv[i * 2]!, form.uv[i * 2 + 1]!);
    }
    form.indices.forEach((idx, i) => u32(indexStart + (first + i) * 4, base + idx));
    for (const [owner, parts] of group) {
      const house = owners[owner & 0x7fffffff]!, { units, origin, height } = house;
      [owner, first, form.indices.length, parts.length].forEach((v, k) => u32(cursor + 4 * k, v));
      cursor += 16;
      for (const p of parts) {
        const [x, y, z] = rotate(house, ...p.origin);
        floats(at, origin[0] + x * units, origin[1] - z * units, origin[2] + y * units, height);
        floats(at + 16, ...p.scale.map((s) => s * units));
        bytes.set(p.dark.map((c) => srgb[c]!), at + 28);
        bytes[at + 31] = p.lamp;
        floats(at + 32, house.cos * p.cos - house.sin * p.sin, house.sin * p.cos + house.cos * p.sin);
        bytes.set(material(p), at + 40);
        bytes.set(p.light.map((c) => srgb[c]!), at + 44);
        // Gloss is used in the local viewer. Map lighting is set by the style.
        bytes[at + 47] = p.surface === "glass" ? 92 : p.surface === "iron" ? 28 : 0;
        floats(at + 48, ...p.uv);
        at += 64;
      }
    }
    base += size;
    first += form.indices.length;
  }
  return { bytes, count, forms: forms.size, vertices, indices };
}
