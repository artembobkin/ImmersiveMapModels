// Pictures of what was built, drawn here: the painting of `painted` is what
// the map's shader has to come to, by the same u and v.

import type { SurfaceObject, Tile } from "./Build.ts";
import type { HatchStyle, LineStyle, Mark } from "./Description.ts";
import { crosswalkStep } from "./Pack.ts";
import { busOnly, wordColumns } from "./Paint.ts";
import { type V3, add3, cross3, dot3, mul3, normalize3, sub3, v3 } from "../generator/Vec.ts";

type RGB = readonly [number, number, number];
const neutral = { asphalt: [78, 80, 84], concrete: [150, 148, 142], boards: [150, 122, 92], "cycle-lane": [84, 128, 96], tunnel: [190, 190, 192], steel: [120, 126, 132], stone: [186, 172, 148], cable: [90, 92, 96], body: [176, 172, 164], rail: [198, 196, 190], pier: [160, 156, 148], ground: [214, 211, 203], white: [240, 240, 236], yellow: [236, 184, 52] } as const satisfies Record<string, RGB>;

// Daytime map materials for the agent's pictures, compensated for the
// diffuse light of a horizontal face. Keep neutral colours for diagnostics.
const daylight: Record<keyof typeof neutral, RGB> = {
  ...neutral, asphalt: [111, 120, 133], concrete: [262, 241, 205],
  boards: [207, 151, 101], "cycle-lane": [73, 156, 127], body: [196, 200, 204],
  rail: [209, 218, 224], pier: [180, 189, 196], steel: [87, 122, 141],
  stone: [225, 201, 168], cable: [76, 110, 128], ground: [268, 266, 259],
  white: [262, 262, 257], yellow: [265, 217, 52],
};

const inRing = (ring: readonly (readonly [number, number])[], v: number, u: number) => {
  let is = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [av, au] = ring[i]!, [bv, bu] = ring[j]!;
    if (au > u !== bu > u && v < ((bv - av) * (u - au)) / (bu - au) + av) is = !is;
  }
  return is;
};

/** Whether a mark covers a point `a` along it and `b` right of its middle. */
function marked(m: Mark, a: number, b: number): boolean {
  const [w, l] = m.size;
  if (Math.abs(a) > l / 2 || Math.abs(b) > w / 2) return false;
  if (m.kind === "stop-line") return true;
  if (m.kind === "text") {
    const second = a > 0, y = (a / l + (second ? -busOnly.clear : 0.5)) / busOnly.height;
    if (y < 0 || y >= 1) return false;
    const columns = wordColumns(busOnly.words[second ? 1 : 0]), column = Math.floor(b * busOnly.columns / w + columns / 2);
    if (column < 0 || column >= columns || column % 6 === 5) return false;
    const rows = busOnly.rows[(second ? busOnly.words[0] : 0) + Math.floor(column / 6)]!;
    return !!(rows[6 - Math.floor(y * 7)]! & (16 >> (column % 6)));
  }
  if (m.kind === "crosswalk") { const step = m.step ?? crosswalkStep; return (b + w / 2) % step < step / 2; }
  const head = (t: number, off: number) => t >= 0 && t <= 1 && Math.abs(off) <= 0.25 * (1 - t);
  // The shaft ends at the turn's own bar, unless the arrow goes on ahead.
  if (Math.abs(b) < 0.08 && (a < 0.08 || m.kind.includes("through"))) return true;
  const turn = m.kind.includes("right") ? 1 : m.kind.includes("left") ? -1 : 0;
  return (m.kind.includes("through") && head((a - l / 4) / (l / 4), b)) || (turn !== 0 && ((Math.abs(a) < 0.08 && b * turn > 0 && b * turn < w / 4) || head((b * turn - w / 4) / (w / 4), a)));
}

/** The paint at a place of a surface, null for bare asphalt. */
export function painted(o: Pick<SurfaceObject, "lines" | "marks" | "hatches">, styles: Record<string, LineStyle>, hatchStyles: Record<string, HatchStyle>, u: number, v: number): "white" | "yellow" | null {
  for (const l of o.lines) {
    if (v < l.v0 || v >= l.v1) continue;
    const s = styles[l.style]!, off = Math.abs(u - (l.u0 + ((l.u1 - l.u0) * (v - l.v0)) / (l.v1 - l.v0))), period = (s.dash ?? 0) + (s.gap ?? 0);
    const across = s.pair ? off >= s.pair / 2 && off <= s.pair / 2 + s.width : off <= s.width / 2;
    if (across && (!period || (((v + l.phase) % period) + period) % period < s.dash!)) return s.colour;
  }
  for (const h of o.hatches) {
    const s = hatchStyles[h.style]!, t = (s.turn * Math.PI) / 180, along = v * Math.sin(t) - u * Math.cos(t), period = s.stripe + s.gap;
    if (inRing(h.ring, v, u) && ((along % period) + period) % period < s.stripe) return s.colour;
  }
  for (const m of o.marks) {
    const t = ((m.turn ?? 0) * Math.PI) / 180, dv = v - m.v, du = u - m.u;
    if (marked(m, dv * Math.cos(t) + du * Math.sin(t), du * Math.cos(t) - dv * Math.sin(t))) return "white";
  }
  return null;
}

export interface View { eye: V3; look: V3; /** Degrees from top to bottom, or metres when `flat`. */ field: number; flat?: boolean; daylight?: boolean; /** Each tile in a tint of its own. */ tiles?: boolean; edges?: boolean }

/** A view of the tiles given, RGBA from the top row: heights are over the map's plane. */
export function view(tiles: readonly Tile[], d: { styles: Record<string, LineStyle>; hatchStyles?: Record<string, HatchStyle> }, at: View, width: number, height: number): Uint8ClampedArray {
  const colours = at.daylight ? daylight : neutral;
  const forward = normalize3(sub3(at.look, at.eye)), right = normalize3(Math.abs(forward.z) > 0.999 ? v3(1, 0, 0) : cross3(forward, v3(0, 0, 1))), up = cross3(right, forward);
  const n = 3, W = width * n, H = height * n, depth = new Float32Array(W * H), rgb = new Uint8Array(W * H * 3), size = at.flat ? H / at.field : H / 2 / Math.tan((at.field * Math.PI) / 360);
  const sun = normalize3(v3(0.35, -0.5, 0.8));
  const project = (p: V3) => { const e = sub3(p, at.eye), z = dot3(e, forward), k = at.flat ? size : size / z; return { x: W / 2 + dot3(e, right) * k, y: H / 2 - dot3(e, up) * k, w: at.flat ? 1 : 1 / z, d: at.flat ? 1 / (1e4 + z) : 1 / z, z }; };
  // Use the actual low-detail shadow meshes for perspective previews. A
  // single mask keeps overlaps at the same opacity. A plan stays unshaded
  // so that lane lines and missing paint are easy to see.
  const shade = at.daylight && !at.flat ? new Uint8Array(W * H) : null;
  const triangle = (ps: readonly V3[], normals: readonly V3[], colour: ((s: number, t: number) => RGB) | null, clipped = false) => {
    const [a, b, c] = ps.map(project) as [ReturnType<typeof project>, ReturnType<typeof project>, ReturnType<typeof project>];
    if (!clipped && Math.min(a.z, b.z, c.z) < 0.2) {
      // A straight roadway can be a single pair of long triangles. Clip
      // them against the eye plane and carry the original paint coordinates
      // through the cut, otherwise the road stops in front of the camera.
      if (Math.max(a.z, b.z, c.z) <= .2) return;
      const vertices = [a, b, c].map((p, k) => ({
        p: ps[k]!, n: normals[k] ?? sun, z: p.z, s: Number(k === 1), t: Number(k === 2),
      }));
      const polygon: typeof vertices = [];
      for (let k = 0; k < 3; k++) {
        const from = vertices[k]!, to = vertices[(k + 1) % 3]!;
        if (from.z >= .2) polygon.push(from);
        if ((from.z >= .2) === (to.z >= .2)) continue;
        const near = Math.min(.20001, Math.max(from.z, to.z));
        const f = (near - from.z) / (to.z - from.z);
        const mix = (p: V3, q: V3) => add3(p, mul3(sub3(q, p), f));
        polygon.push({ p: mix(from.p, to.p), n: mix(from.n, to.n), z: near,
          s: from.s + (to.s - from.s) * f, t: from.t + (to.t - from.t) * f });
      }
      for (let k = 2; k < polygon.length; k++) {
        const l = polygon[0]!, m = polygon[k - 1]!, r = polygon[k]!;
        triangle([l.p, m.p, r.p], [l.n, m.n, r.n], colour ? (s, t) => colour(
          l.s * (1 - s - t) + m.s * s + r.s * t, l.t * (1 - s - t) + m.t * s + r.t * t,
        ) : null, true);
      }
      return;
    }
    const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (!area || (colour && area > 0)) return; // Cast both faces of the open shadow mesh.
    const ground = shade && colour && ps.every(p => p.z < .1);
    const lights = normals.map((n) => 0.45 + 0.6 * Math.max(0, dot3(n, sun)));
    for (let y = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y))); y <= Math.min(H - 1, Math.max(a.y, b.y, c.y)); y++) for (let x = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x))); x <= Math.min(W - 1, Math.max(a.x, b.x, c.x)); x++) {
      const px = x + 0.5, py = y + 0.5, i = ((b.x - px) * (c.y - py) - (b.y - py) * (c.x - px)) / area, j = ((c.x - px) * (a.y - py) - (c.y - py) * (a.x - px)) / area, k = 1 - i - j;
      if (i < 0 || j < 0 || k < 0) continue;
      const near = i * a.d + j * b.d + k * c.d, q = y * W + x;
      if (!colour) { shade![q] = 1; continue; }
      if (near <= depth[q]!) continue;
      depth[q] = near;
      const w = i * a.w + j * b.w + k * c.w, edge = at.edges && Math.min(i * Math.abs(area) / Math.hypot(b.x - c.x, b.y - c.y), j * Math.abs(area) / Math.hypot(c.x - a.x, c.y - a.y), k * Math.abs(area) / Math.hypot(a.x - b.x, a.y - b.y)) < 1.2;
      const light = (i * a.w * lights[0]! + j * b.w * lights[1]! + k * c.w * lights[2]!) / w;
      const shown = edge ? ([40, 120, 255] as const) : colour((j * b.w) / w, (k * c.w) / w);
      const alpha = ground && shade![q];
      for (let m = 0; m < 3; m++) rgb[q * 3 + m] = Math.min(255, shown[m]! * light * (alpha ? .69 + .045 * m : 1));
    }
  };
  if (shade) for (const tile of tiles) for (const {shadow} of tile.objects) {
    if (!shadow) continue;
    const {positions, triangles} = shadow;
    const projected = Array.from({length: positions.length / 3}, (_, i) => {
      const h = Math.max(0, positions[i * 3 + 2]!) / sun.z;
      return v3(positions[i * 3]! - sun.x * h, positions[i * 3 + 1]! - sun.y * h, 0);
    });
    for (let i = 0; i < triangles.length; i += 3)
      triangle([projected[triangles[i]!]!, projected[triangles[i + 1]!]!, projected[triangles[i + 2]!]!], [], null);
  }
  const far = tiles.reduce((n, t) => t.objects.reduce((k, o) => o.positions.reduce((j, x, i) => (i % 3 === 2 ? j : Math.max(j, Math.abs(x))), k), n), 200) * 1.3, plate = [v3(-far, -far, -0.05), v3(far, -far, -0.05), v3(far, far, -0.05), v3(-far, far, -0.05)];
  for (let gx = 0; gx < 40; gx++) for (let gy = 0; gy < 40; gy++) {
    const x = -far + (gx * far) / 20, y = -far + (gy * far) / 20, z = plate[0]!.z, q = [v3(x, y, z), v3(x + far / 20, y, z), v3(x + far / 20, y + far / 20, z), v3(x, y + far / 20, z)];
    for (const t of [[0, 1, 2], [0, 2, 3]]) triangle(t.map((i) => q[i]!), Array(3).fill(v3(0, 0, 1)), () => colours.ground);
  }
  for (const tile of tiles) for (const o of tile.objects) {
    const tint = at.tiles ? ([[1, 0.86, 0.8], [0.8, 0.95, 1.15], [0.85, 1.1, 0.8], [1.1, 0.8, 1.1]] as const)[((tile.x & 1) + 2 * (tile.y & 1))]! : ([1, 1, 1] as const), base = colours[o.material];
    for (let i = 0; i < o.triangles.length; i += 3) {
      const ks = [o.triangles[i]!, o.triangles[i + 1]!, o.triangles[i + 2]!], ps = ks.map((k) => v3(o.positions[k * 3]!, o.positions[k * 3 + 1]!, o.positions[k * 3 + 2]!));
      triangle(ps, ks.map((k) => v3(o.normals[k * 3]!, o.normals[k * 3 + 1]!, o.normals[k * 3 + 2]!)), (s, t) => {
        let c: RGB = base;
        if (o.kind === "deck") {
          const mix = (m: number) => o.uv[ks[0]! * 2 + m]! * (1 - s - t) + o.uv[ks[1]! * 2 + m]! * s + o.uv[ks[2]! * 2 + m]! * t, p = painted(o, d.styles, d.hatchStyles ?? {}, mix(0), mix(1));
          if (p) c = colours[p];
        }
        return [c[0] * tint[0], c[1] * tint[1], c[2] * tint[2]];
      });
    }
  }
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    for (let m = 0; m < 3; m++) {
      let sum = 0;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const q = (y * n + j) * W + x * n + i; sum += depth[q] ? rgb[q * 3 + m]! : [204, 217, 230][m]!; }
      out[(y * width + x) * 4 + m] = sum / n / n;
    }
    out[(y * width + x) * 4 + 3] = 255;
  }
  return out;
}
