// A landmark model's triangles as the build reads them, the editor's
// `GLTF.read`: every triangle-list primitive of the default scene with its
// node's transform applied, turned from glTF's +Y up into the build's +Z up
// ((x, y, z) to (x, -z, y)), wound back under a mirroring transform, each
// with its material's name and base colour (the linear factor as 0...255
// sRGB). A model of the project paints with its materials, one a palette
// colour, so the textures and UVs of a downloaded model are not read.
// Its signs' pictures are no colours: each comes apart, its quad's corners
// and its PNG (`writeModelGlb`), for the tile to carry as a texture.

import { isSignMaterial } from "../generator/ModelGlb.ts";
import { gradientOf, type Gradient } from "../render/Gradient.ts";
import { accentsOf, type Accent } from "../render/Accents.ts";
import { uplightsOf, type Uplight } from "../render/Uplight.ts";
import { roomsOf, type Room } from "../render/Rooms.ts";
import { drawnOf, type DrawnWall } from "../render/DrawnWalls.ts";
import { determinant, Glb, transform } from "./Glb.ts";

export interface ModelTriangles {
  /** Nine numbers a triangle: its corners, +Z up, in metres. */
  corners: Float64Array;
  /** Nine numbers a triangle: its corners' normals, +Z up, the face's own where the file gives none. */
  normals: Float64Array;
  /** Each triangle's material, an index into `materials` (-1 for none). */
  material: Int32Array;
  /** The materials' names (undefined for one without) and base colours. */
  materials: { name: string | undefined; base: [number, number, number] }[];
  /** The signs' pictures. */
  signs: ModelSign[];
  /** What is behind its glass, as its file says (`Rooms.ts`). */
  rooms: Room[];
  /** Its darker foot, when its file says one (`Gradient.ts`). */
  gradient: Gradient | undefined;
  /** The bands whose windows the map draws, when its file says any (`DrawnWalls.ts`). */
  drawn: DrawnWall[];
  accents: Accent[];
  uplights: Uplight[];
}

/** A sign's picture: its quad's four corners (bottom left, bottom right, top right, top left; +Z up, metres), and its opaque PNG. */
export interface ModelSign {
  name: string;
  corners: Float64Array;
  png: Uint8Array;
}

const noMaterial = { name: undefined, base: [200, 200, 200] as [number, number, number] };

function srgb(c: number): number {
  const v = 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
  // Swift's rounding to the nearest, ties to even.
  const r = Math.round(v);
  return Math.abs(v % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

export function readModelTriangles(bytes: Uint8Array, name = "model.glb"): ModelTriangles {
  const glb = Glb.open(bytes, name);
  const materials = glb.array("materials").map((m) => {
    const pbr = (m["pbrMetallicRoughness"] as Record<string, unknown> | undefined) ?? {};
    const factor = (pbr["baseColorFactor"] as number[] | undefined) ?? [1, 1, 1, 1];
    return {
      name: typeof m["name"] === "string" ? (m["name"] as string) : undefined,
      base: [srgb(factor[0]!), srgb(factor[1]!), srgb(factor[2]!)] as [number, number, number],
    };
  });
  const parts: { corners: Float64Array; normals: Float64Array; material: number }[] = [];
  const signs: ModelSign[] = [];
  let total = 0;
  for (const { matrix, primitive } of glb.primitives()) {
    if (((primitive["mode"] as number | undefined) ?? 4) !== 4) continue;
    const attributes = (primitive["attributes"] as Record<string, number> | undefined) ?? {};
    const positionAccessor = attributes["POSITION"];
    if (positionAccessor === undefined) continue;
    const p = glb.accessor(positionAccessor).values;
    const count = p.length / 3;
    const pos = new Float64Array(count * 3);
    for (let i = 0; i < count; i++) {
      const [x, y, z] = transform(matrix, p[3 * i]!, p[3 * i + 1]!, p[3 * i + 2]!);
      pos[3 * i] = x;
      pos[3 * i + 1] = -z;
      pos[3 * i + 2] = y;
    }
    const m0 = primitive["material"] as number | undefined;
    const signName = m0 !== undefined ? materials[m0]?.name : undefined;
    if (isSignMaterial(signName)) {
      const sign = signOf(glb, m0!, signName!, pos);
      if (sign) signs.push(sign);
      continue;
    }
    const indexAccessor = primitive["indices"] as number | undefined;
    const idx: ArrayLike<number> = indexAccessor !== undefined ? glb.accessor(indexAccessor).values : Array.from({ length: count }, (_, i) => i);
    const triangles = Math.floor(idx.length / 3);
    const mirrored = determinant(matrix) < 0;
    const corners = new Float64Array(triangles * 9), normals = new Float64Array(triangles * 9);
    // The file's normals, turned as the places are: by the node's transform, as a direction.
    const given = attributes["NORMAL"] !== undefined ? glb.accessor(attributes["NORMAL"]).values : null;
    const [ox, oy, oz] = transform(matrix, 0, 0, 0);
    for (let t = 0; t < triangles; t++) {
      const order = mirrored ? [2, 1, 0] : [0, 1, 2];
      for (let c = 0; c < 3; c++) {
        const v = idx[t * 3 + order[c]!]!;
        corners[t * 9 + c * 3] = pos[v * 3]!;
        corners[t * 9 + c * 3 + 1] = pos[v * 3 + 1]!;
        corners[t * 9 + c * 3 + 2] = pos[v * 3 + 2]!;
      }
      const k = (i: number) => corners[t * 9 + i]!;
      const face = [(k(4) - k(1)) * (k(8) - k(2)) - (k(5) - k(2)) * (k(7) - k(1)), (k(5) - k(2)) * (k(6) - k(0)) - (k(3) - k(0)) * (k(8) - k(2)), (k(3) - k(0)) * (k(7) - k(1)) - (k(4) - k(1)) * (k(6) - k(0))];
      const fl = Math.hypot(face[0]!, face[1]!, face[2]!) || 1;
      for (let c = 0; c < 3; c++) {
        const v = idx[t * 3 + order[c]!]!;
        let n = [face[0]! / fl, face[1]! / fl, face[2]! / fl];
        if (given && given.length === p.length) {
          const [x, y, z] = transform(matrix, given[v * 3]!, given[v * 3 + 1]!, given[v * 3 + 2]!);
          const turned = [x - ox, -(z - oz), y - oy], l = Math.hypot(turned[0]!, turned[1]!, turned[2]!);
          // A normal that looks away from its face is none: a file's own mistake.
          if (l > 1e-9 && (turned[0]! * n[0]! + turned[1]! * n[1]! + turned[2]! * n[2]!) / l > 0.05) n = turned.map((q) => q / l);
        }
        normals.set(n, t * 9 + c * 3);
      }
    }
    const m = primitive["material"] as number | undefined;
    parts.push({ corners, normals, material: m !== undefined && m < materials.length ? m : -1 });
    total += triangles;
  }
  const corners = new Float64Array(total * 9), normals = new Float64Array(total * 9);
  const material = new Int32Array(total);
  let at = 0;
  for (const part of parts) {
    corners.set(part.corners, at * 9);
    normals.set(part.normals, at * 9);
    material.fill(part.material, at, at + part.corners.length / 9);
    at += part.corners.length / 9;
  }
  return { corners, normals, material, materials, signs, rooms: roomsOf(glb.json), gradient: gradientOf(glb.json), drawn: drawnOf(glb.json), accents: accentsOf(glb.json), uplights: uplightsOf(glb.json) };
}

/** A sign's primitive as its quad and its picture, undefined when it is not one as `writeModelGlb` writes it. */
function signOf(glb: Glb, material: number, name: string, corners: Float64Array): ModelSign | undefined {
  if (corners.length !== 12) return undefined;
  const pbr = (glb.array("materials")[material]?.["pbrMetallicRoughness"] as Record<string, unknown> | undefined) ?? {};
  const texture = (pbr["baseColorTexture"] as { index?: number } | undefined)?.index;
  const image = texture === undefined ? undefined : (glb.array("textures")[texture]?.["source"] as number | undefined);
  const view = image === undefined ? undefined : (glb.array("images")[image]?.["bufferView"] as number | undefined);
  if (view === undefined) return undefined;
  return { name: name.slice("sign:".length), corners, png: glb.viewBytes(view).slice() };
}

/** A triangle's material, the default one for a triangle without. */
export function materialOf(model: ModelTriangles, triangle: number): { name: string | undefined; base: [number, number, number] } {
  const m = model.material[triangle]!;
  return m >= 0 ? model.materials[m]! : noMaterial;
}
