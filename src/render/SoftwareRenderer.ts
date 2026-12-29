// The renders without a graphics card: `GpuRenderer`'s two passes done on the
// processor, the same light, shadow, windows and four samples a pixel. It
// needs no driver and nothing to install, so it draws on any computer and
// draws the same picture on each. The shader's functions stand here under
// their own names: a change in one is a change in the other.
//
// The triangles are first told apart, each sample keeping the nearest one,
// and only what is seen is then shaded, once a pixel for each triangle in it.

import { shadowSize, shadowStrength, sun, sunMatrix, type Mat4 } from "./Camera.ts";
import { wallSteps } from "./DrawnWalls.ts";
import { nightTint, sky, type ModelRenderer } from "./GpuRenderer.ts";
import { centreOf, ground, sizeOf, type Mesh } from "./ModelMesh.ts";
import { signAddress } from "./Rooms.ts";
import { uplightByte, uplightSteps } from "./Uplight.ts";
import { lamps, lightCodes, roomGap, roomHash } from "./WindowLights.ts";
import type { WindowProfile } from "./WindowProfile.ts";

type RGB = [number, number, number];
/** A light: its colour, and 1 where it is on. */
type Light = [number, number, number, number];

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const saturate = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const fract = (v: number) => v - Math.floor(v);
const smoothstep = (from: number, to: number, v: number) => {
  const t = saturate((v - from) / (to - from));
  return t * t * (3 - 2 * t);
};

/** The four places a pixel is sampled at, as graphics cards have them. */
const sampleX = [0.375, 0.875, 0.125, 0.625], sampleY = [0.125, 0.375, 0.625, 0.875];
/** Corners stand on this grid of a pixel, so that neighbours share an edge exactly. */
const grid = 256;

/** A corner on the screen: its place in pixels, and its depth. */
type Corner = [x: number, y: number, z: number];

/** The triangle `i` through a matrix, cut by the near plane, as a convex polygon on the screen. */
function onScreen(m: Mat4, positions: Float32Array, i: number, width: number, height: number): Corner[] {
  const clip: [number, number, number, number][] = [];
  for (let c = 0; c < 3; c++) {
    const o = i * 9 + c * 3, x = positions[o]!, y = positions[o + 1]!, z = positions[o + 2]!;
    clip.push([0, 1, 2, 3].map((r) => m[r]! * x + m[4 + r]! * y + m[8 + r]! * z + m[12 + r]!) as [number, number, number, number]);
  }
  const out: Corner[] = [];
  const put = (p: readonly number[]) => out.push([
    Math.round((p[0]! / p[3]! * 0.5 + 0.5) * width * grid) / grid, Math.round((0.5 - p[1]! / p[3]! * 0.5) * height * grid) / grid, p[2]! / p[3]!]);
  for (let c = 0; c < 3; c++) {
    const a = clip[c]!, b = clip[(c + 1) % 3]!;
    if (a[2] >= 0) put(a);
    if (a[2] >= 0 !== b[2] >= 0) {
      const t = a[2] / (a[2] - b[2]);
      put(a.map((v, k) => mix(v, b[k]!, t)));
    }
  }
  return out;
}

/** The sun's depths: how far from it the first surface stands, at each texel. */
function shadowDepths(mesh: Mesh, view: Mat4): Float32Array {
  const size = shadowSize, map = new Float32Array(size * size).fill(1);
  for (let i = 0; i < mesh.positions.length / 9; i++) {
    const p = onScreen(view, mesh.positions, i, size, size);
    for (let k = 1; k + 1 < p.length; k++) {
      const plane = planeOf(p[0]!, p[k]!, p[k + 1]!);
      if (!plane) continue;
      const { x0, y0, z0, zx, zy, edges } = plane;
      const deepest = Math.max(p[0]![2], p[k]![2], p[k + 1]![2]);
      const bias = Math.min(0.01, 2 * 2 ** (Math.floor(Math.log2(Math.max(deepest, 1e-30))) - 23) + 2 * Math.max(Math.abs(zx), Math.abs(zy)));
      const bottom = Math.min(size - 1, Math.ceil(plane.bottom - 0.5));
      for (let y = Math.max(0, Math.ceil(plane.top - 0.5)); y <= bottom; y++) {
        const span = spanOf(edges, y + 0.5);
        const to = Math.min(size - 1, Math.floor(span[1] - 0.5));
        for (let x = Math.max(0, Math.ceil(span[0] - 0.5)); x <= to; x++) {
          const z = z0 + (x + 0.5 - x0) * zx + (y + 0.5 - y0) * zy + bias, at = y * size + x;
          if (z < map[at]!) map[at] = z;
        }
      }
    }
  }
  return map;
}

interface Plane {
  x0: number; y0: number; z0: number;
  /** How the depth grows a pixel to the right and a pixel down. */
  zx: number; zy: number;
  top: number; bottom: number;
  /** Twelve numbers: for each edge a, b, c with a·x + b·y + c not below zero inside. */
  edges: number[];
  /** Whether it turns its face to the viewer. */
  front: boolean;
}

function planeOf(p: Corner, q: Corner, r: Corner): Plane | null {
  const ux = q[0] - p[0], uy = q[1] - p[1], vx = r[0] - p[0], vy = r[1] - p[1];
  const area = ux * vy - uy * vx;
  if (area === 0 || !Number.isFinite(area)) return null;
  const uz = q[2] - p[2], vz = r[2] - p[2], s = Math.sign(area);
  const edges: number[] = [];
  for (const [a, b] of [[p, q], [q, r], [r, p]] as const) {
    const ex = (a[1] - b[1]) * s, ey = (b[0] - a[0]) * s;
    edges.push(ex, ey, -(ex * a[0] + ey * a[1]));
  }
  return {
    x0: p[0], y0: p[1], z0: p[2], zx: (uz * vy - vz * uy) / area, zy: (vz * ux - uz * vx) / area,
    top: Math.min(p[1], q[1], r[1]), bottom: Math.max(p[1], q[1], r[1]), edges,
    // Rows go down the picture, so a face wound counter-clockwise has a negative area here.
    front: area < 0,
  };
}

const span: [number, number] = [0, 0];
/** From where to where a row of the height `y` is inside the edges. The array is the same one each time. */
function spanOf(edges: readonly number[], y: number): readonly [number, number] {
  let from = -Infinity, to = Infinity;
  for (let e = 0; e < 9; e += 3) {
    const a = edges[e]!, rest = edges[e + 1]! * y + edges[e + 2]!;
    if (a > 0) from = Math.max(from, -rest / a);
    else if (a < 0) to = Math.min(to, -rest / a);
    else if (rest < 0) to = -Infinity;
  }
  span[0] = from;
  span[1] = to;
  return span;
}

/** For each sample of the picture the nearest triangle's number from 1, the ground's two first; 0 for the sky. */
function nearest(view: Mat4, floor: Float32Array, model: Float32Array, width: number, height: number): Uint32Array {
  const seen = new Uint32Array(width * height * 4), depth = new Float32Array(width * height * 4).fill(1);
  let id = 0;
  for (const positions of [floor, model]) {
    for (let i = 0; i < positions.length / 9; i++) {
      id++;
      const p = onScreen(view, positions, i, width, height);
      for (let k = 1; k + 1 < p.length; k++) {
        const plane = planeOf(p[0]!, p[k]!, p[k + 1]!);
        if (!plane || (positions === model && !plane.front)) continue;
        const { x0, y0, z0, zx, zy, edges } = plane;
        const top = Math.max(0, Math.floor(plane.top)), bottom = Math.min(height - 1, Math.floor(plane.bottom));
        for (let y = top; y <= bottom; y++) {
          for (let s = 0; s < 4; s++) {
            const sy = y + sampleY[s]!, sx = sampleX[s]!, row = spanOf(edges, sy);
            const to = Math.min(width - 1, Math.floor(row[1] - sx));
            for (let x = Math.max(0, Math.ceil(row[0] - sx)); x <= to; x++) {
              const z = z0 + (x + sx - x0) * zx + (sy - y0) * zy, at = (y * width + x) * 4 + s;
              if (z >= 0 && z < depth[at]!) {
                depth[at] = z;
                seen[at] = id;
              }
            }
          }
        }
      }
    }
  }
  return seen;
}

/** How much of the sun reaches a point: 1 in the open, 0 in shadow. The shader's nine soft samples, a texel apart, are these sixteen texels. */
function sunlit(map: Float32Array, x: number, y: number, z: number, facing: number): number {
  if (x < 0 || x > 1 || y < 0 || y > 1 || z < 0 || z > 1) return 1;
  if (facing <= 0.02) return 0;
  const u = x * shadowSize - 0.5, v = y * shadowSize - 0.5, left = Math.floor(u), top = Math.floor(v);
  const fu = u - left, fv = v - top, last = shadowSize - 1, reference = z - 0.0004;
  let lit = 0;
  for (let j = -1; j <= 2; j++) {
    const row = clamp(top + j, 0, last) * shadowSize, down = j === -1 ? 1 - fv : j === 2 ? fv : 1;
    for (let i = -1; i <= 2; i++) {
      if (reference <= map[row + clamp(left + i, 0, last)]!) lit += down * (i === -1 ? 1 - fu : i === 2 ? fu : 1);
    }
  }
  return lit / 9;
}

const isOn = (code: number, darkness: number) => darkness >= lamps[code]!.on && darkness < (lamps[code]!.off ?? 2);
/** The table's lights as they shine, a sign's white. */
const shine = lamps.map((l) => (l.colour ?? [1, 1, 1]).map((c) => c * l.brightness) as RGB);

const paneHash = (x: number, y: number, shape: number): [number, number] => {
  const h = roomHash(x, y, shape);
  return [(h & 65535) / 65535, (h >>> 16) / 65535];
};
const paneLamp = (code: number, darkness: number): Light => (isOn(code, darkness) ? [...shine[code]!, 1] : [0, 0, 0, 0]);
const curtainPane = (shape: number) => shape === 126 || shape === 127;
const blend = (a: Light, b: Light, t: number): Light => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t), mix(a[3], b[3], t)];

function paneLight(x: number, y: number, shape: number, first: number, darkness: number): Light {
  if (first === 255) return [0, 0, 0, 0];
  const office = first === lightCodes.office, home = first === lightCodes.home, curtain = office && curtainPane(shape);
  let roomX = Math.floor(x), share = home ? 0.385 : 1, count = home ? 12 : 1;
  const roomY = Math.floor(y);
  if (home) {
    // Same staggered groups of rooms as Metal's drawnWindowLight.
    const offset = roomY * 5, bay = roomX + offset + 0.5;
    const section = paneHash(-1 - Math.floor(bay / 12), roomY, shape);
    const run = 2 + Math.min(Math.floor(section[0] * 3), 2);
    roomX = Math.floor(bay / run) * run - offset;
    share *= 0.55 + 0.9 * section[1];
  } else if (office) {
    const storey = paneHash(-7, roomY, shape), run = (curtain ? 2 : 1) + Math.floor(storey[0] * 4 * 0.999);
    roomX = Math.floor((roomX + Math.floor(storey[1] * run)) / run);
    share = 0.5 * (curtain ? 0.45 + 1.1 * storey[1] : 1);
    count = 4;
  }
  const h = paneHash(roomX, roomY, shape);
  if (h[0] >= share) return [0, 0, 0, 0];
  const lamp = paneLamp(first + Math.min(Math.trunc(h[1] * (count + (curtain ? 1 : 0))), count - 1), darkness);
  if (!curtain || lamp[3] === 0) return lamp;
  const tint = paneHash(roomX + 41, roomY + 11, shape), t = smoothstep(0.12, 0.78, tint[0]), power = 0.92 + 0.82 * tint[1];
  const tone = tint[0] > 0.85 ? [1.1, 1, 0.82] : [mix(0.47, 0.99, t), mix(0.85, 1.07, t), mix(1.26, 1.2, t)];
  return [lamp[0] * tone[0]! * power, lamp[1] * tone[1]! * power, lamp[2] * tone[2]! * power, 1];
}

function filteredLight(x: number, y: number, shape: number, first: number, wide: number, high: number, darkness: number): Light {
  let light = paneLight(x, y, shape, first, darkness);
  if (first !== lightCodes.office) return light;
  const localX = fract(x) - 0.5, localY = fract(y) - 0.5, nextX = Math.sign(localX), nextY = Math.sign(localY);
  const overX = saturate(0.5 - (0.5 - Math.abs(localX)) / clamp(wide, 0.0001, 1)), overY = saturate(0.5 - (0.5 - Math.abs(localY)) / clamp(high, 0.0001, 1));
  if (overX > 0) light = blend(light, paneLight(x + nextX, y, shape, first, darkness), overX);
  if (overY > 0) {
    let other = paneLight(x, y + nextY, shape, first, darkness);
    if (overX > 0) other = blend(other, paneLight(x + nextX, y + nextY, shape, first, darkness), overX);
    light = blend(light, other, overY);
  }
  const far = smoothstep(0.7, 2.5, Math.max(wide * 0.32, high));
  if (far > 0) {
    const [a, b, c, night] = [0, 1, 2, 3].map((k) => paneLamp(first + k, darkness)) as [Light, Light, Light, Light];
    const cool = [1, 1.26, 1.48, 1], curtain = curtainPane(shape);
    light = blend(light, a.map((v, k) => {
      const others = v + b[k]! + c[k]!;
      return curtain ? (others + 2 * night[k]!) * 0.1 * cool[k]! : (others + night[k]!) * 0.125;
    }) as Light, far);
  }
  return light;
}

/** The share of glass along one axis of the cells, summed up to `x`. */
const paneArea = (x: number, size: number) => Math.floor(x) * size + clamp(fract(x) - 0.5 * (1 - size), 0, size);

/** What a triangle's corners say of one place on it, and what the picture is drawn with. */
interface Place {
  colour: RGB;
  /** The light on the surface, by which its colour is multiplied, the night's tint in it. */
  shade: RGB;
  x: number; y: number;
  /** How far the cells go in a pixel. */
  wide: number; high: number;
  darkness: number;
  profile: WindowProfile;
}

function drawnWall(pane: number, source: number, p: Place): RGB {
  const { colour: own, shade, x, y, wide, high, darkness, profile } = p;
  const shape = pane & 255, glass: RGB = [((pane >>> 8) & 255) / 255, ((pane >>> 16) & 255) / 255, (pane >>> 24) / 255];
  if (shape === 0x30) {
    const lit = own.map((c, k) => c * shade[k]!) as RGB;
    if (!darkness || profile === "off" || source < 0) return lit;
    const lamp = paneLight(x, y, (pane >>> 8) & 255, source, darkness);
    const glow = [0.004, 0.012, 0.035];
    return lit.map((c, k) => lamp[3] ? lamp[k]! : c + (own[k]! * 0.22 + glow[k]!) * darkness * (1 - nightTint[2]!)) as RGB;
  }
  if (shape === uplightByte) {
    const base = own.map((c, k) => c * shade[k]!) as RGB;
    if (profile === "off") return base;
    const fade = saturate(1 - y * (wallSteps / uplightSteps)), dusk = smoothstep(0.025, 0.7, darkness * (1 - Math.max(...nightTint)));
    return base.map((c, k) => c + (1 - c) * glass[k]! * dusk * fade * fade) as RGB;
  }
  const sizeX = (shape & 15) / 16, sizeY = (2 + ((shape >> 4) & 7)) / 10, px = fract(x), py = fract(y);
  let cover = saturate((paneArea(px + wide * 0.5, sizeX) - paneArea(px - wide * 0.5, sizeX)) / wide)
    * saturate((paneArea(py + high * 0.5, sizeY) - paneArea(py - high * 0.5, sizeY)) / high);
  const widest = Math.max(wide, high);
  if (shape & 128) {
    const radius = Math.min(sizeX, sizeY) * 0.5, arc = Math.hypot(px - 0.5, Math.max(0, py - 0.5 - sizeY * 0.5 + radius));
    cover *= saturate((radius - arc) / widest + 0.5);
  }
  const detail = 1 - smoothstep(0.25, 1, widest);
  const tone = 1 + 0.09 * (paneHash(x, y, shape)[1] * 2 - 1) * detail, head = smoothstep(0.55, 1, (py - 0.5) / sizeY + 0.5);
  const colour = own.map((c, k) => mix(c, glass[k]! * tone * (1 - 0.22 * head * detail), cover) * shade[k]!) as RGB;
  if (darkness === 0) return colour;
  const glow = [0.004, 0.012, 0.035];
  for (let k = 0; k < 3; k++) colour[k]! += (glass[k]! * 0.22 + glow[k]!) * cover * darkness * (1 - nightTint[2]!);
  if (profile === "off") return colour;
  const first = source >= 0 ? source : profile === "retail" ? lightCodes.shop : profile === "office" ? lightCodes.office : lightCodes.home;
  const lamp = filteredLight(x, y, shape, first, wide, high, darkness);
  return colour.map((c, k) => c + (lamp[k]! - c * lamp[3]) * cover) as RGB;
}

/** A surface at night: its own colour, or the light of the room behind it. */
function atNight(source: number, p: Place): RGB {
  const { x, y, darkness, profile } = p, wall = p.colour.map((c, k) => c * p.shade[k]!) as RGB;
  if (source === 0) return wall;
  if (source === signAddress || (source === signAddress - 1 - lightCodes.sign && profile !== "off")) {
    return isOn(lightCodes.sign, darkness) ? p.colour.map((c, k) => c * shine[lightCodes.sign]![k]!) as RGB : wall;
  }
  if (profile === "off") return wall;
  if (source < signAddress) return isOn(signAddress - 1 - source, darkness) ? shine[signAddress - 1 - source]! : wall;
  if (profile === "retail") return isOn(lightCodes.shop, darkness) ? shine[lightCodes.shop]! : wall;
  const office = profile === "office", end = office ? lightCodes.shop : lightCodes.office;
  let rank = (roomHash(office ? x / 3 : x, y, source) >>> 8) / 16777216, code: number = office ? lightCodes.office : lightCodes.home;
  while (code < end && rank >= lamps[code]!.share!) rank -= lamps[code++]!.share!;
  if (code === end || !isOn(code, darkness)) return wall;
  const mask = [[x, p.wide], [y, p.high]].map(([at, width], k) => {
    const pixel = clamp(width!, 0.001, 0.5) * 0.5;
    return smoothstep(roomGap[k]! - pixel, roomGap[k]! + pixel, 0.5 - Math.abs(fract(at!) - 0.5));
  });
  return wall.map((c, k) => mix(c, shine[code]![k]!, mask[0]! * mask[1]!)) as RGB;
}

const groundColour: RGB = [0.86, 0.85, 0.82];

/** Optional surface lookup for the local preview of textured GLBs. UVs have
 * the same three-float stride as positions. A zero third value skips lookup. */
export interface SurfaceMap {
  uv: Float32Array;
  backdrop?: RGB;
  sample(u: number, v: number, span: number, scale: number, colour: RGB, normal: RGB): void;
}

export class SoftwareRenderer implements ModelRenderer {
  constructor(private readonly surface?: SurfaceMap) {}

  /** The last model's shadow: a model is mostly drawn from several sides, and the sun stands still. */
  private shadow: { mesh: Mesh; view: Mat4; map: Float32Array } | null = null;

  async render(mesh: Mesh, viewProjection: Mat4, width: number, height: number, darkness = 0, profile: WindowProfile = "home", modelAlpha = false): Promise<Uint8Array> {
    if (this.shadow?.mesh !== mesh) {
      this.shadow = null;
      const size = sizeOf(mesh), view = sunMatrix(centreOf(mesh), Math.hypot(size[0], size[1], size[2]) / 2 + 2);
      this.shadow = { mesh, view, map: shadowDepths(mesh, view) };
    }
    const { view: s, map } = this.shadow;
    const floor = ground(mesh), seen = nearest(viewProjection, floor, mesh.positions, width, height);
    const skyColour = sky(darkness, modelAlpha), { a } = skyColour;
    const backdrop = this.surface?.backdrop;
    const [r, g, b] = backdrop ?? [skyColour.r, skyColour.g, skyColour.b];
    const tint = nightTint.map((t) => mix(1, t, darkness)), dim = [0.88, 0.92, 1].map((c) => mix(1, c, saturate(shadowStrength * 2)) * (1 - shadowStrength));
    const out = new Uint8Array(width * height * 4);

    // The triangle being shaded: how much of each corner is in a pixel, times a number the three share, as x, y and 1 of the picture give it.
    let set = 0;
    const share = new Float64Array(9), at = new Float64Array(3);
    const setUp = (id: number) => {
      set = id;
      const positions = id <= 2 ? floor : mesh.positions, o = (id <= 2 ? id - 1 : id - 3) * 9;
      const c = [0, 3, 6].map((k) => [0, 1, 3].map((row) => viewProjection[row]! * positions[o + k]! + viewProjection[4 + row]! * positions[o + k + 1]!
        + viewProjection[8 + row]! * positions[o + k + 2]! + viewProjection[12 + row]!));
      const [p, q, t] = c as [number[], number[], number[]];
      const det = p[0]! * (q[1]! * t[2]! - q[2]! * t[1]!) - p[1]! * (q[0]! * t[2]! - q[2]! * t[0]!) + p[2]! * (q[0]! * t[1]! - q[1]! * t[0]!);
      [[q, t], [t, p], [p, q]].forEach(([m, n], k) => {
        const x = (m![1]! * n![2]! - m![2]! * n![1]!) / det, y = (m![2]! * n![0]! - m![0]! * n![2]!) / det, w = (m![0]! * n![1]! - m![1]! * n![0]!) / det;
        share.set([(x * 2) / width, (-y * 2) / height, w - x + y], k * 3);
      });
    };
    const place = (x: number, y: number) => {
      const p = share[0]! * x + share[1]! * y + share[2]!, q = share[3]! * x + share[4]! * y + share[5]!, t = share[6]! * x + share[7]! * y + share[8]!, all = p + q + t;
      at[0] = p / all;
      at[1] = q / all;
      at[2] = t / all;
    };
    const between = (values: Float32Array, o: number) => values[o]! * at[0]! + values[o + 3]! * at[1]! + values[o + 6]! * at[2]!;

    const shaded = (id: number, x: number, y: number): RGB => {
      if (set !== id) setUp(id);
      place(x + 0.5, y + 0.5);
      const isGround = id <= 2, i = isGround ? id - 1 : id - 3, o = i * 9, positions = isGround ? floor : mesh.positions;
      let nx = 0, ny = 1, nz = 0, colour = groundColour;
      const px = between(positions, o), py = between(positions, o + 1), pz = between(positions, o + 2);
      if (!isGround) {
        nx = between(mesh.normals, o);
        ny = between(mesh.normals, o + 1);
        nz = between(mesh.normals, o + 2);
        colour = [between(mesh.colours, o), between(mesh.colours, o + 1), between(mesh.colours, o + 2)];
      }
      if (!isGround && this.surface && this.surface.uv[o + 2]) {
        const { uv } = this.surface, u = between(uv, o), v = between(uv, o + 1);
        place(x + 1.5, y + 0.5);
        const dx = Math.hypot(between(uv, o) - u, between(uv, o + 1) - v);
        place(x + 0.5, y + 1.5);
        const dy = Math.hypot(between(uv, o) - u, between(uv, o + 1) - v);
        place(x + 0.5, y + 0.5);
        const n: RGB = [nx, ny, nz];
        this.surface.sample(u, v, Math.max(dx, dy), uv[o + 2]!, colour, n);
        [nx, ny, nz] = n;
      }
      const ax = px + nx * 0.08, ay = py + ny * 0.08, az = pz + nz * 0.08, l = Math.hypot(nx, ny, nz) || 1;
      const facing = (nx * sun[0] + ny * sun[1] + nz * sun[2]) / l;
      const lit = sunlit(map, (s[0]! * ax + s[4]! * ay + s[8]! * az + s[12]!) * 0.5 + 0.5, 0.5 - (s[1]! * ax + s[5]! * ay + s[9]! * az + s[13]!) * 0.5,
        s[2]! * ax + s[6]! * ay + s[10]! * az + s[14]!, facing);
      if (isGround && backdrop) {
        const s = 1 - lit;
        return [r * (1 - 0.23 * s), g * (1 - 0.19 * s), b * (1 - 0.14 * s)];
      }
      const light = 0.74 + 0.26 * Math.max(facing, 0) + (0.05 * ny) / l;
      const shade: RGB = [0, 0, 0];
      for (let k = 0; k < 3; k++) shade[k] = light * mix(1, dim[k]!, 1 - lit) * tint[k]!;
      const pane = isGround ? 0 : mesh.windows?.[i * 3] ?? 0, source = isGround || !mesh.lights ? 0 : Math.trunc(mesh.lights[o + 2]!);
      if (pane === 0 && (darkness === 0 || source === 0)) return [colour[0] * shade[0], colour[1] * shade[1], colour[2] * shade[2]];
      const { lights } = mesh, roomX = lights ? between(lights, o) : 0, roomY = lights ? between(lights, o + 1) : 0;
      let wide = 0, high = 0;
      if (lights) {
        // How far the cells go to the neighbour across and the one below, of the same pair of pixels as a graphics card takes.
        const across = x & 1 ? -0.5 : 1.5, down = y & 1 ? -0.5 : 1.5;
        for (const [dx, dy] of [[across, 0.5], [0.5, down]] as const) {
          place(x + dx, y + dy);
          wide += Math.abs(between(lights, o) - roomX);
          high += Math.abs(between(lights, o + 1) - roomY);
        }
      }
      const p: Place = { colour, shade, x: roomX, y: roomY, wide: Math.max(wide, 0.00001), high: Math.max(high, 0.00001), darkness, profile };
      return pane !== 0 ? drawnWall(pane, source, p) : atNight(source, p);
    };

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        let red = 0, green = 0, blue = 0, alpha = 0;
        for (let k = 0; k < 4; k++) {
          const id = seen[o + k]!;
          let same = 1;
          for (let j = 0; j < k; j++) if (seen[o + j] === id) same = 0;
          if (!same) continue;
          for (let j = k + 1; j < 4; j++) if (seen[o + j] === id) same++;
          const c = id === 0 ? null : shaded(id, x, y);
          red += same * saturate(c ? c[0] : r);
          green += same * saturate(c ? c[1] : g);
          blue += same * saturate(c ? c[2] : b);
          alpha += same * (id === 0 ? a : id <= 2 && modelAlpha && darkness === 0 ? 0 : 1);
        }
        out[o] = Math.round(red * 63.75);
        out[o + 1] = Math.round(green * 63.75);
        out[o + 2] = Math.round(blue * 63.75);
        out[o + 3] = Math.round(alpha * 63.75);
      }
    }
    return out;
  }
}
