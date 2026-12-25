// The solids united into one shell, TileKit's `SolidUnion` and the model's
// `unite` and `separate`: every closed solid welded into a mesh with a face
// id a planar face of one colour, all of them made Manifolds and united at
// once (`BatchBoolean` Add, then `Simplify(0.002)`), with Manifold's own
// WebAssembly build (manifold-3d), the original of the Swift port, the
// union's triangles coloured by the face they came from. A solid Manifold
// will not take stays as it was, apart. When the union fails outright, the
// faces on one plane are at least pushed apart.

import Module from "manifold-3d";
import type { ManifoldToplevel } from "manifold-3d";
import { type V3, cross3, dot3, len3, max3, min3, sub3, add3, mul3, div3 } from "../Vec.ts";
import { fixed } from "../Format.ts";
import type { Model } from "./Model.ts";

let loading: Promise<ManifoldToplevel> | undefined;
/** How the module finds its .wasm, as the runtime needs: the page's from the URL Vite gives it (`ManifoldWeb.ts`), the server's compiled into its bundle. */
let options: Record<string, unknown> = {};

/** The module's options, set by the runtime before the first load. */
export function manifoldOptions(given: Record<string, unknown>): void {
  options = given;
}

/** Manifold's WebAssembly module, loaded once. */
export function loadManifold(): Promise<ManifoldToplevel> {
  loading ??= (async () => {
    const wasm = await (Module as (o: Record<string, unknown>) => Promise<ManifoldToplevel>)(options);
    wasm.setup();
    return wasm;
  })();
  return loading;
}

export interface SolidMesh {
  verts: Float32Array;
  tris: Uint32Array;
  faceIDs: Uint32Array;
}

/** The union of closed, outward-wound meshes with a face id a triangle;
 * `statuses` an input each, 0 when Manifold took it. Undefined when the
 * union itself failed or came out empty. */
function uniteSolids(wasm: ManifoldToplevel, meshes: readonly SolidMesh[]): { result: SolidMesh | undefined; statuses: number[] } {
  const statuses = meshes.map(() => 0);
  if (meshes.length === 0) return { result: undefined, statuses };
  const { Manifold, Mesh } = wasm;
  const parts: InstanceType<typeof Manifold>[] = [];
  meshes.forEach((mesh, k) => {
    try {
      const solid = new Manifold(new Mesh({ numProp: 3, vertProperties: mesh.verts, triVerts: mesh.tris, faceID: mesh.faceIDs }));
      const status = solid.status();
      statuses[k] = status === "NoError" ? 0 : 2;
      if (status === "NoError") parts.push(solid);
      else solid.delete();
    } catch {
      statuses[k] = 2;
    }
  });
  let result: SolidMesh | undefined;
  if (parts.length > 0) {
    const union = Manifold.union(parts);
    const simple = union.simplify(0.002);
    if (simple.status() === "NoError") {
      const g = simple.getMesh();
      const stride = g.numProp;
      const verts = new Float32Array(g.numVert * 3);
      for (let v = 0; v < g.numVert; v++) for (let k = 0; k < 3; k++) verts[v * 3 + k] = g.vertProperties[v * stride + k]!;
      const ids = new Uint32Array(g.numTri);
      for (let t = 0; t < g.numTri; t++) ids[t] = t < g.faceID.length ? g.faceID[t]! : 0xffffffff;
      if (g.numTri > 0) result = { verts, tris: Uint32Array.from(g.triVerts), faceIDs: ids };
    }
    simple.delete();
    union.delete();
  }
  for (const p of parts) p.delete();
  return { result, statuses };
}

/** Swift's `rounded()` of a double: half away from zero. */
const round = (x: number) => (x < 0 ? -Math.round(-x) : Math.round(x));

/** The model's solids united into one shell, false when the union failed outright. */
export function unite(m: Model, wasm: ManifoldToplevel): boolean {
  const bySolid = new Map<number, number[]>();
  m.faces.forEach((f, i) => {
    const list = bySolid.get(f.solid);
    if (list) list.push(i);
    else bySolid.set(f.solid, [i]);
  });
  const ids = [...bySolid.keys()].sort((a, b) => a - b);
  // A face id a planar face of one colour in one solid, so the
  // simplification can merge the triangles of a face again.
  const groupOf = new Map<string, number>();
  const groupColour: string[] = [];
  const groupSmooth: boolean[] = [];
  const group = (i: number): number => {
    const f = m.faces[i]!;
    let n = cross3(sub3(f.b, f.a), sub3(f.c, f.a));
    n = div3(n, Math.max(len3(n), 1e-12));
    const key = `${f.solid}|${f.colour}${f.smooth ? "~" : ""}|${fixed(n.x, 3)},${fixed(n.y, 3)},${fixed(n.z, 3)}|${fixed(dot3(n, f.a), 3)}`;
    const g = groupOf.get(key);
    if (g !== undefined) return g;
    groupOf.set(key, groupColour.length);
    groupSmooth.push(f.smooth === true);
    groupColour.push(f.colour);
    return groupColour.length - 1;
  };
  const meshes: SolidMesh[] = [];
  for (const id of ids) {
    const index = new Map<string, number>();
    const verts: number[] = [];
    const tris: number[] = [];
    const faceIDs: number[] = [];
    const vertex = (p: V3): number => {
      const kx = round(p.x * 10_000), ky = round(p.y * 10_000), kz = round(p.z * 10_000);
      const key = `${kx},${ky},${kz}`;
      const k = index.get(key);
      if (k !== undefined) return k;
      const n = verts.length / 3;
      index.set(key, n);
      verts.push(kx / 10_000, ky / 10_000, kz / 10_000);
      return n;
    };
    for (const i of bySolid.get(id)!) {
      const f = m.faces[i]!;
      const a = vertex(f.a), b = vertex(f.b), c = vertex(f.c);
      if (a === b || b === c || a === c) continue;
      tris.push(a, b, c);
      faceIDs.push(group(i));
    }
    meshes.push({ verts: Float32Array.from(verts), tris: Uint32Array.from(tris), faceIDs: Uint32Array.from(faceIDs) });
  }
  const { result, statuses } = uniteSolids(wasm, meshes);
  if (!result) return false;
  const out = new Map<string, V3[]>();
  const smooth = new Map<string, boolean[]>();
  const push = (colour: string, isSmooth: boolean, ...pts: V3[]) => {
    const list = out.get(colour);
    if (list) list.push(...pts);
    else out.set(colour, [...pts]);
    const flags = smooth.get(colour);
    if (flags) flags.push(isSmooth);
    else smooth.set(colour, [isSmooth]);
  };
  const v = (i: number): V3 => ({ x: result.verts[i * 3]!, y: result.verts[i * 3 + 1]!, z: result.verts[i * 3 + 2]! });
  for (let t = 0; t < result.faceIDs.length; t++) {
    const id = result.faceIDs[t]!;
    if (!(id < groupColour.length)) continue;
    const a = v(result.tris[3 * t]!), b = v(result.tris[3 * t + 1]!), c = v(result.tris[3 * t + 2]!);
    const n = cross3(sub3(b, a), sub3(c, a));
    // Downward faces on the ground go: nothing sees them.
    if (n.z < 0 && Math.max(a.z, b.z, c.z) < 0.005) continue;
    push(groupColour[id]!, groupSmooth[id]!, a, b, c);
  }
  // The solids not taken, as they were.
  ids.forEach((id, k) => {
    if (statuses[k] === 0) return;
    for (const i of bySolid.get(id)!) {
      const f = m.faces[i]!;
      push(f.colour, f.smooth === true, f.a, f.b, f.c);
    }
  });
  m.tris = out;
  m.smoothTris = smooth;
  m.united = statuses.filter((s) => s === 0).length;
  m.keptRaw = statuses.length - m.united;
  return true;
}

/** Two faces on one plane, one over the other, fight for the pixels: the
 * one made later (the detail, not the wall) moves 2 cm out along its normal. */
export function separate(m: Model): void {
  interface PlaneFace { i: number; d: number; lo: V3; hi: V3 }
  const planes = new Map<string, PlaneFace[]>();
  m.faces.forEach((f, i) => {
    let n = cross3(sub3(f.b, f.a), sub3(f.c, f.a));
    const len = len3(n);
    if (!(len > 1e-9)) return;
    n = div3(n, len);
    let plane = n;
    if (plane.z < -1e-6 || (Math.abs(plane.z) <= 1e-6 && (plane.y < -1e-6 || (Math.abs(plane.y) <= 1e-6 && plane.x < 0)))) plane = mul3(plane, -1);
    const key = `${fixed(plane.x, 2)},${fixed(plane.y, 2)},${fixed(plane.z, 2)}`;
    const entry = { i, d: dot3(plane, f.a), lo: min3(min3(f.a, f.b), f.c), hi: max3(max3(f.a, f.b), f.c) };
    const list = planes.get(key);
    if (list) list.push(entry);
    else planes.set(key, [entry]);
  });
  const moved = new Set<number>();
  for (const group of planes.values()) {
    if (group.length <= 1) continue;
    const sorted = [...group].sort((a, b) => a.d - b.d);
    for (let k = 0; k < sorted.length; k++) {
      const f = sorted[k]!;
      if (moved.has(f.i)) continue;
      let j = k + 1;
      while (j < sorted.length && sorted[j]!.d - f.d < 0.02) {
        const g = sorted[j]!;
        j += 1;
        if (moved.has(g.i) || f.i === g.i) continue;
        if (!(f.lo.x < g.hi.x + 0.01 && g.lo.x < f.hi.x + 0.01 && f.lo.y < g.hi.y + 0.01 && g.lo.y < f.hi.y + 0.01 && f.lo.z < g.hi.z + 0.01 && g.lo.z < f.hi.z + 0.01)) continue;
        const later = Math.max(f.i, g.i);
        const t = m.faces[later]!;
        let nn = cross3(sub3(t.b, t.a), sub3(t.c, t.a));
        nn = div3(nn, Math.max(len3(nn), 1e-9));
        const push = mul3(nn, 0.02);
        m.faces[later] = { ...t, a: add3(t.a, push), b: add3(t.b, push), c: add3(t.c, push) };
        moved.add(later);
      }
    }
  }
  if (moved.size === 0) return;
  const tris = new Map<string, V3[]>(), smooth = new Map<string, boolean[]>();
  for (const f of m.faces) {
    const list = tris.get(f.colour);
    if (list) list.push(f.a, f.b, f.c);
    else tris.set(f.colour, [f.a, f.b, f.c]);
    const flags = smooth.get(f.colour);
    if (flags) flags.push(f.smooth === true);
    else smooth.set(f.colour, [f.smooth === true]);
  }
  m.tris = tris;
  m.smoothTris = smooth;
}
