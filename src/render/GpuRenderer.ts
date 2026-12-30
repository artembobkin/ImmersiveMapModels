// The agent's renders of a landmark on the GPU, offscreen, under the
// editor's preview light (`PreviewLight`, read with `LandmarkRenderer`'s
// lit pass): first the sun's depth into a shadow map, then the ground and
// the model in its colours, an even ambient light, a little more from
// above, the sun on what faces it and its shadow, four samples a pixel,
// the model's back faces culled as the engine culls them. The tools draw by
// `SoftwareRenderer`, which is held to this one by its test.

import { shadowSize, shadowStrength, sun, sunMatrix, type Mat4 } from "./Camera.ts";
import { readTexture } from "./Gpu.ts";
import { BufferUsage, ShaderStage, TextureUsage } from "./GpuFlags.ts";
import { centreOf, ground, sizeOf, type Mesh } from "./ModelMesh.ts";
import { signAddress } from "./Rooms.ts";
import { lamps, lightCodes, roomGap } from "./WindowLights.ts";
import { uplightByte, uplightSteps } from "./Uplight.ts";
import { wallSteps } from "./DrawnWalls.ts";
import type { WindowProfile } from "./WindowProfile.ts";

/** RGBA bytes, row 0 on top. For daylight comparisons only, modelAlpha
 * returns coverage of the actual model in alpha, excluding ground and sky. */
export interface ModelRenderer {
  render(mesh: Mesh, viewProjection: Mat4, width: number, height: number, darkness?: number, profile?: WindowProfile, modelAlpha?: boolean): Promise<Uint8Array>;
}

// Local shader selectors only. Nothing is written to GLBs or tiles.
const mode = { home: 0, office: 1, retail: 2, off: 3 } satisfies Record<WindowProfile, number>;

/** A number as WGSL writes one. */
const f = (v: number) => v.toFixed(6);
/** The lights of the table in the shader: when each is on and off, its share of the rooms, its colour and brightness. An `off` of 2 is never reached. */
const lampsCode = `
struct Lamp { on: f32, off: f32, share: f32, colour: vec3f };
const lamps = array<Lamp, ${lamps.length}>(
${lamps.map((l) => `  Lamp(${f(l.on)}, ${f(l.off ?? 2)}, ${f(l.share ?? 0)}, vec3f(${(l.colour ?? [1, 1, 1]).map((c) => f(c * l.brightness)).join(", ")}))`).join(",\n")});
`;

const shader = lampsCode + /* wgsl */ `
struct U {
  viewProjection: mat4x4f, sun: mat4x4f, sunDirection: vec4f,
  shadow: vec2f, profile: f32, unused: f32, colour: vec4f,
  tint: vec3f, darkness: f32,
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var shadowMap: texture_depth_2d;
@group(0) @binding(2) var compare: sampler_comparison;
struct In {
  @location(0) position: vec3f, @location(1) normal: vec3f, @location(2) colour: vec3f,
  @location(3) window: vec3f, @location(4) pane: u32,
};
struct Out {
  @builtin(position) position: vec4f, @location(0) normal: vec3f, @location(1) colour: vec3f, @location(2) inSun: vec4f,
  @location(3) room: vec2f, @location(4) @interpolate(flat) source: i32,
  @location(5) @interpolate(flat) pane: u32,
};

@vertex fn shadowVertex(v: In) -> @builtin(position) vec4f {
  return u.sun * vec4f(v.position, 1);
}

@vertex fn litVertex(v: In) -> Out {
  var o: Out;
  let p = vec4f(v.position, 1);
  o.position = u.viewProjection * p;
  o.normal = v.normal;
  o.colour = v.colour;
  o.room = v.window.xy;
  o.source = i32(v.window.z);
  o.pane = v.pane;
  // Pulled along the normal a little, against acne on the faces facing the sun.
  o.inSun = u.sun * vec4f(p.xyz + v.normal * 0.08, 1);
  return o;
}

// How much of the sun reaches a point: 1 in the open, 0 in shadow.
fn sunlit(inSun: vec4f, facing: f32, texel: f32) -> f32 {
  let st = inSun.xy * vec2f(0.5, -0.5) + 0.5;
  // Outside the sun's box, sideways or past its far plane, nothing is known to shade a point: a band of the ground
  // beyond the far plane was drawn in shadow.
  if (st.x < 0 || st.x > 1 || st.y < 0 || st.y > 1 || inSun.z < 0 || inSun.z > 1) { return 1.0; }
  if (facing <= 0.02) { return 0.0; }
  let z = inSun.z - 0.0004;
  var lit = 0.0;
  for (var dx = -1; dx <= 1; dx++) {
    for (var dy = -1; dy <= 1; dy++) {
      lit += textureSampleCompareLevel(shadowMap, compare, st + vec2f(f32(dx), f32(dy)) * texel, z);
    }
  }
  return lit / 9.0;
}

// Mix a room's integer address with the model and wall. Neither screen
// position nor the time of day participates in the choice.
fn roomHash(room: vec2f, wall: i32) -> u32 {
  let cell = bitcast<vec2u>(vec2i(floor(room)));
  var h = u32(wall) ^ (cell.x * 0x9e3779b9u) ^ (cell.y * 0x85ebca6bu);
  h = (h ^ (h >> 16u)) * 0x7feb352du;
  h = (h ^ (h >> 15u)) * 0x846ca68bu;
  return h ^ (h >> 16u);
}

// Drawn walls use the map's cell addresses, room runs and lamp order
// (model-tile.wgsl). The viewer can change the profile without a bake.
fn paneHash(at: vec2f, shape: i32) -> vec2f {
  let h = roomHash(at, shape);
  return vec2f(f32(h & 65535u), f32(h >> 16u)) / 65535.0;
}

fn paneLamp(code: i32) -> vec4f {
  var table = lamps;
  let lamp = table[code];
  if (u.darkness < lamp.on || u.darkness >= lamp.off) { return vec4f(0); }
  return vec4f(lamp.colour, 1);
}

fn curtainPane(shape: i32) -> bool {
  return shape == 126 || shape == 127;
}

fn paneLight(cell: vec2f, shape: i32, first: i32) -> vec4f {
  if (first == 255) { return vec4f(0); }
  let office = first == ${lightCodes.office};
  let curtain = office && curtainPane(shape);
  var room = floor(cell);
  var share = 1.0;
  var count = 1;
  if (first == ${lightCodes.home}) {
    // Match the apartment groups in the NYC viewer and SoftwareRenderer.
    let offset = room.y * 5.0;
    let bay = room.x + offset + 0.5;
    let section = paneHash(vec2f(-1.0 - floor(bay / 12.0), room.y), shape);
    let run = 2.0 + min(floor(section.x * 3.0), 2.0);
    room.x = floor(bay / run) * run - offset;
    share = 0.385 * (0.55 + 0.9 * section.y);
    count = 12;
  } else if (office) {
    let storey = paneHash(vec2f(-7, room.y), shape);
    let run = select(1.0, 2.0, curtain) + floor(storey.x * 4.0 * 0.999);
    room.x = floor((room.x + floor(storey.y * run)) / run);
    share = 0.5 * select(1.0, 0.45 + 1.1 * storey.y, curtain);
    count = 4;
  }
  let h = paneHash(room, shape);
  if (h.x >= share) { return vec4f(0); }
  let code = first + min(i32(h.y * f32(count + select(0, 1, curtain))), count - 1);
  let lamp = paneLamp(code);
  if (!curtain || lamp.a == 0.0) { return lamp; }
  let tint = paneHash(room + vec2f(41, 11), shape);
  let cool = mix(vec3f(0.47, 0.85, 1.26), vec3f(0.99, 1.07, 1.2), smoothstep(0.12, 0.78, tint.x));
  let tone = select(cool, vec3f(1.10, 1.0, 0.82), tint.x > 0.85);
  return vec4f(lamp.rgb * tone * (0.92 + 0.82 * tint.y), 1);
}

// Match officeLight in model-tile.wgsl. The RGB is premultiplied by
// occupancy, so a pixel across two offices can carry part of each light.
fn filteredLight(cell: vec2f, shape: i32, first: i32, width: vec2f) -> vec4f {
  var light = paneLight(cell, shape, first);
  if (first != ${lightCodes.office}) { return light; }
  let local = fract(cell) - 0.5;
  let next = sign(local);
  let pixel = clamp(width, vec2f(0.0001), vec2f(1.0));
  let overlap = saturate(0.5 - (0.5 - abs(local)) / pixel);
  if (overlap.x > 0.0) {
    light = mix(light, paneLight(cell + vec2f(next.x, 0.0), shape, first), overlap.x);
  }
  if (overlap.y > 0.0) {
    var other = paneLight(cell + vec2f(0.0, next.y), shape, first);
    if (overlap.x > 0.0) {
      other = mix(other, paneLight(cell + next, shape, first), overlap.x);
    }
    light = mix(light, other, overlap.y);
  }
  let far = smoothstep(0.7, 2.5, max(width.x * 0.32, width.y));
  if (far > 0.0) {
    let others = paneLamp(first) + paneLamp(first + 1) + paneLamp(first + 2);
    let overnight = paneLamp(first + 3);
    let warm = (others + overnight) * (0.5 / 4.0);
    let cool = (others + 2.0 * overnight) * (0.5 / 5.0) * vec4f(1.0, 1.26, 1.48, 1.0);
    light = mix(light, select(warm, cool, curtainPane(shape)), far);
  }
  return light;
}

fn paneArea(x: vec2f, size: vec2f) -> vec2f {
  return floor(x) * size + clamp(fract(x) - 0.5 * (1.0 - size), vec2f(0), size);
}

fn drawnWall(i: Out, shade: vec3f, width: vec2f) -> vec3f {
  let shape = i32(i.pane & 255u);
  let glass = vec3f(f32((i.pane >> 8u) & 255u), f32((i.pane >> 16u) & 255u), f32(i.pane >> 24u)) / 255.0;
  if (shape == ${uplightByte}) {
    let base = i.colour * shade;
    if (u.profile == ${mode.off}.0) { return base; }
    let fade = saturate(1.0 - i.room.y * ${f(wallSteps / uplightSteps)});
    let dusk = smoothstep(0.025, 0.7, u.darkness * (1.0 - max(u.tint.x, max(u.tint.y, u.tint.z))));
    return base + (1.0 - base) * glass * dusk * fade * fade;
  }
  let size = vec2f(f32(shape & 15) / 16.0, (2.0 + f32((shape >> 4u) & 7)) / 10.0);
  let p = fract(i.room);
  let area = saturate((paneArea(p + width * 0.5, size) - paneArea(p - width * 0.5, size)) / width);
  var cover = area.x * area.y;
  if ((shape & 128) != 0) {
    let radius = min(size.x, size.y) * 0.5;
    let arc = length(vec2f(p.x - 0.5, max(0.0, p.y - 0.5 - size.y * 0.5 + radius)));
    cover *= saturate((radius - arc) / max(width.x, width.y) + 0.5);
  }
  let detail = 1.0 - smoothstep(0.25, 1.0, max(width.x, width.y));
  let tone = 1.0 + 0.09 * (paneHash(i.room, shape).y * 2.0 - 1.0) * detail;
  let head = smoothstep(0.55, 1.0, (p.y - 0.5) / size.y + 0.5);
  var colour = mix(i.colour, glass * tone * (1.0 - 0.22 * head * detail), cover) * shade;
  if (u.darkness == 0.0) { return colour; }
  colour += (glass * 0.22 + vec3f(0.004, 0.012, 0.035)) * cover * u.darkness * (1.0 - u.tint.z);
  if (u.profile == ${mode.off}.0) { return colour; }
  let profile = select(select(${lightCodes.home}, ${lightCodes.office}, u.profile == ${mode.office}.0), ${lightCodes.shop}, u.profile == ${mode.retail}.0);
  let lamp = filteredLight(i.room, shape, select(profile, i.source, i.source >= 0), width);
  return colour + (lamp.rgb - colour * lamp.a) * cover;
}

@fragment fn litFragment(i: Out) -> @location(0) vec4f {
  let n = normalize(i.normal);
  // The ground takes the uniform's colour, the model its own.
  let c = select(u.colour.rgb, i.colour, u.colour.a > 0.5);
  let s = u.sunDirection.xyz;
  let lit = sunlit(i.inSun, dot(n, s), u.shadow.y);
  let strength = u.shadow.x;
  let facing = max(dot(n, s), 0.0);
  let light = 0.74 + 0.26 * facing + 0.05 * n.y;
  let dark = mix(vec3f(1), vec3f(0.88, 0.92, 1.0), saturate(strength * 2)) * (1 - strength);
  let shade = light * mix(vec3f(1), dark, 1 - lit);
  let day = c * shade;
  let darkness = u.darkness;
  let width = max(fwidth(i.room), vec2f(0.00001));
  let tint = mix(vec3f(1), u.tint, darkness);
  if (i.pane != 0u) { return vec4f(drawnWall(i, shade * tint, width), 1); }
  // A negative material flag is the ground in a comparison pass.
  if (darkness == 0.0) { return vec4f(day, select(1.0, 0.0, u.colour.a < 0.0)); }
  let wall = day * tint;
  let pixel = clamp(width, vec2f(0.001), vec2f(0.5));
  if (i.source == 0) { return vec4f(wall, 1); }

  // Darkness controls switches, never the brightness of a lit surface.
  // Illuminated trim uses the same own-colour light as a sign.
  if (i.source == ${signAddress} || (i.source == ${signAddress - 1 - lightCodes.sign} && u.profile != ${mode.off}.0)) {
    let sign = lamps[${lightCodes.sign}];
    return vec4f(select(wall, c * sign.colour, darkness >= sign.on && darkness < sign.off), 1);
  }
  if (u.profile == ${mode.off}.0) { return vec4f(wall, 1); }
  // A room whose light was said outright has it whatever the building is.
  if (i.source < ${signAddress}) {
    var said = lamps;
    let lamp = said[${signAddress - 1} - i.source];
    return vec4f(select(wall, lamp.colour, darkness >= lamp.on && darkness < lamp.off), 1);
  }
  if (u.profile == ${mode.retail}.0) {
    let shop = lamps[${lightCodes.shop}];
    return vec4f(select(wall, shop.colour, darkness >= shop.on && darkness < shop.off), 1);
  }

  // Each room has one light of the table, by its number, or none. Offices
  // switch a bank of three adjacent sections on the same floor together.
  let office = u.profile == ${mode.office}.0;
  let address = select(i.room, vec2f(i.room.x / 3.0, i.room.y), office);
  var rank = f32(roomHash(address, i.source) >> 8u) / 16777216.0;
  var code = select(${lightCodes.home}, ${lightCodes.office}, office);
  let end = select(${lightCodes.office}, ${lightCodes.shop}, office);
  var table = lamps;
  while (code < end && rank >= table[code].share) {
    rank -= table[code].share;
    code++;
  }
  if (code == end) { return vec4f(wall, 1); }
  let lamp = table[code];
  if (darkness < lamp.on || darkness >= lamp.off) { return vec4f(wall, 1); }

  // Antialias only the spatial edges between rooms on continuous glass.
  // A real pane has constant coordinates at the centre of its cell.
  let edge = 0.5 - abs(fract(i.room) - 0.5);
  let gap = vec2f(${f(roomGap[0])}, ${f(roomGap[1])});
  let mask = smoothstep(gap - pixel * 0.5, gap + pixel * 0.5, edge);
  return vec4f(mix(wall, lamp.colour, mask.x * mask.y), 1);
}
`;

const stride = 52;
const uniformFloats = 48;
export function sky(darkness: number, modelAlpha = false): { r: number; g: number; b: number; a: number } {
  return { r: 0.8 - 0.68 * darkness, g: 0.85 - 0.68 * darkness, b: 0.9 - 0.63 * darkness * darkness, a: modelAlpha ? 0 : 1 };
}


/** What the walls are multiplied by at the darkest, as in the engines' style files. */
export const nightTint = [0.2, 0.21, 0.27];

export class GpuRenderer implements ModelRenderer {
  readonly layout: GPUBindGroupLayout;
  readonly shadowPipeline: GPURenderPipeline;
  readonly modelPipeline: GPURenderPipeline;
  readonly groundPipeline: GPURenderPipeline;
  private readonly shadowMap: GPUTexture;
  readonly sampler: GPUSampler;

  constructor(readonly device: GPUDevice) {
    const module = device.createShaderModule({ code: shader });
    this.layout = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: ShaderStage.VERTEX | ShaderStage.FRAGMENT, buffer: { type: "uniform" } },
      { binding: 1, visibility: ShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
      { binding: 2, visibility: ShaderStage.FRAGMENT, sampler: { type: "comparison" } },
    ] });
    const shadowLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: ShaderStage.VERTEX, buffer: { type: "uniform" } }] });
    const buffers: GPUVertexBufferLayout[] = [{ arrayStride: stride, attributes: [
      { shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "float32x3" }, { shaderLocation: 2, offset: 24, format: "float32x3" },
      { shaderLocation: 3, offset: 36, format: "float32x3" }, { shaderLocation: 4, offset: 48, format: "uint32" },
    ] }];
    this.shadowPipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [shadowLayout] }),
      vertex: { module, entryPoint: "shadowVertex", buffers },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less", depthBias: 2, depthBiasSlopeScale: 2, depthBiasClamp: 0.01 },
    });
    const lit = (cullMode: GPUCullMode) => device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.layout] }),
      vertex: { module, entryPoint: "litVertex", buffers },
      fragment: { module, entryPoint: "litFragment", targets: [{ format: "rgba8unorm" }] },
      primitive: { topology: "triangle-list", cullMode, frontFace: "ccw" },
      depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less" },
      multisample: { count: 4 },
    });
    this.modelPipeline = lit("back");
    this.groundPipeline = lit("none");
    this.shadowMap = device.createTexture({ size: [shadowSize, shadowSize], format: "depth32float", usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.TEXTURE_BINDING });
    this.sampler = device.createSampler({ minFilter: "linear", magFilter: "linear", compare: "less-equal", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
  }

  vertices(positions: Float32Array, normals: Float32Array, colours: Float32Array, lights?: Float32Array, windows?: Uint32Array): GPUBuffer {
    const count = positions.length / 3;
    const words = stride / 4;
    const data = new Float32Array(count * words), packed = new Uint32Array(data.buffer);
    for (let i = 0; i < count; i++) {
      data.set(positions.subarray(i * 3, i * 3 + 3), i * words);
      data.set(normals.subarray(i * 3, i * 3 + 3), i * words + 3);
      data.set(colours.subarray(i * 3, i * 3 + 3), i * words + 6);
      if (lights) data.set(lights.subarray(i * 3, i * 3 + 3), i * words + 9);
      if (windows) packed[i * words + 12] = windows[i]!;
    }
    const buffer = this.device.createBuffer({ size: Math.max(stride, data.byteLength), usage: BufferUsage.VERTEX | BufferUsage.COPY_DST });
    this.device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  }

  uniformData(viewProjection: Mat4, sunView: Mat4, colour: [number, number, number, number], darkness: number, profile: WindowProfile = "home"): Float32Array<ArrayBuffer> {
    const data = new Float32Array(uniformFloats);
    data.set(viewProjection, 0);
    data.set(sunView, 16);
    data.set([sun[0], sun[1], sun[2], 0], 32);
    data.set([shadowStrength, 1 / shadowSize, mode[profile]], 36);
    data.set(colour, 40);
    data.set([...nightTint, darkness], 44);
    return data;
  }

  private uniforms(viewProjection: Mat4, sunView: Mat4, colour: [number, number, number, number], darkness: number, profile?: WindowProfile): GPUBuffer {
    const data = this.uniformData(viewProjection, sunView, colour, darkness, profile);
    const buffer = this.device.createBuffer({ size: data.byteLength, usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST });
    this.device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  }

  async render(mesh: Mesh, viewProjection: Mat4, width: number, height: number, darkness = 0, profile?: WindowProfile, modelAlpha = false): Promise<Uint8Array> {
    const d = this.device;
    const size = sizeOf(mesh);
    const sunView = sunMatrix(centreOf(mesh), Math.hypot(size[0], size[1], size[2]) / 2 + 2);
    const model = this.vertices(mesh.positions, mesh.normals, mesh.colours, mesh.lights, mesh.windows);
    const g = ground(mesh);
    const groundBuffer = this.vertices(g, new Float32Array(g.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), new Float32Array(g.length).fill(1));
    const groundUniforms = this.uniforms(viewProjection, sunView, [0.86, 0.85, 0.82, modelAlpha ? -1 : 0], darkness);
    const modelUniforms = this.uniforms(viewProjection, sunView, [0, 0, 0, 1], darkness, profile);
    const bind = (buffer: GPUBuffer) => d.createBindGroup({ layout: this.layout, entries: [
      { binding: 0, resource: { buffer } }, { binding: 1, resource: this.shadowMap.createView() }, { binding: 2, resource: this.sampler },
    ] });
    const shadowBind = d.createBindGroup({ layout: this.shadowPipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: modelUniforms } }] });
    const colour = d.createTexture({ size: [width, height], format: "rgba8unorm", sampleCount: 4, usage: TextureUsage.RENDER_ATTACHMENT });
    const resolved = d.createTexture({ size: [width, height], format: "rgba8unorm", usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.COPY_SRC });
    const depth = d.createTexture({ size: [width, height], format: "depth32float", sampleCount: 4, usage: TextureUsage.RENDER_ATTACHMENT });
    const encoder = d.createCommandEncoder();
    const shadow = encoder.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: this.shadowMap.createView(), depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "store" } });
    shadow.setPipeline(this.shadowPipeline);
    shadow.setBindGroup(0, shadowBind);
    shadow.setVertexBuffer(0, model);
    shadow.draw(mesh.positions.length / 3);
    shadow.end();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: colour.createView(), resolveTarget: resolved.createView(), clearValue: sky(darkness, modelAlpha), loadOp: "clear", storeOp: "discard" }],
      depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "discard" },
    });
    pass.setPipeline(this.groundPipeline);
    pass.setBindGroup(0, bind(groundUniforms));
    pass.setVertexBuffer(0, groundBuffer);
    pass.draw(6);
    pass.setPipeline(this.modelPipeline);
    pass.setBindGroup(0, bind(modelUniforms));
    pass.setVertexBuffer(0, model);
    pass.draw(mesh.positions.length / 3);
    pass.end();
    const pixels = await readTexture(d, encoder, resolved, width, height, 4);
    for (const r of [model, groundBuffer, groundUniforms, modelUniforms]) r.destroy();
    for (const t of [colour, resolved, depth]) t.destroy();
    return pixels;
  }
}
