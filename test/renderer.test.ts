// The processor's renders against the graphics card's, wherever there is a card.

import { describe, expect, it } from "vitest";
import { LandmarkSource } from "../src/generator/LandmarkSource.ts";
import { loadFont } from "../src/generator/Letters.ts";
import { loadManifold } from "../src/generator/model/Union.ts";
import { assemble } from "../src/modelling/Assemble.ts";
import { Palette } from "../src/palette/Palette.ts";
import colours from "./palette.json" with { type: "json" };
import { lookCamera, viewProjection, type V3 } from "../src/render/Camera.ts";
import { GpuRenderer } from "../src/render/GpuRenderer.ts";
import { meshFromGlb, type Mesh } from "../src/render/ModelMesh.ts";
import { SoftwareRenderer } from "../src/render/SoftwareRenderer.ts";
import { windowProfiles, type WindowProfile } from "../src/render/WindowProfile.ts";

const palette = Palette.from(colours);
const centre = [12.4, 41.9] as const;
/** A place in metres from the centre, as the map has it. */
const place = ([x, y]: readonly number[]) => [centre[0] + x! / (Math.cos((centre[1] * Math.PI) / 180) * 111_320), centre[1] + y! / 110_574];
const landmark = { name: "Hall", centre, buildings: [{ osm: "way/7", part: false, height_m: 20, tags: { building: "yes" }, outline: [[[[-12, -12], [12, -12], [12, 12], [-12, 12], [-12, -12]].map(place)]] }] };

async function model(zoom: 13 | 14 | 16): Promise<Mesh> {
  const source = new LandmarkSource(landmark);
  const code = `b.block({ base: 0, top: 20, colour: 'lm_cream', openings: [0, 1, 2, 3].flatMap((wall) => [4, 8, 12, 16].flatMap((z) => b.windowRow({ wall, from: 1, to: 23, z, count: 7, width: 1.6, height: 2.2 }))) });`;
  const { glb } = await assemble({ wasm: await loadManifold(), font: await loadFont(), source, palette }, [{ name: "body", zoom: 13, code }], zoom);
  return meshFromGlb(glb, palette, "hall", false, { levels: 5 });
}

const views: [string, V3, number, number, number][] = [
  ["from the street", [30, -45, 1.7], 326, 14, 65], ["from above", [-40, -40, 45], 45, -35, 50],
  ["from close by", [3, -15, 6], 0, 5, 70], ["with a wall behind the camera", [14, -20, 2], 350, 10, 110],
];
const width = 640, height = 480;
const camera = ([, eye, heading, pitch, fov]: (typeof views)[number]) => viewProjection(lookCamera(eye, heading, pitch, fov, width, height), width / height);

const device = await (async () => {
  const { create, globals } = await import("webgpu");
  // Held for as long as the tests run: let go, it takes the process down with it.
  const gpu = create([]);
  Object.assign(globalThis, globals, { gpu });
  return (await gpu.requestAdapter())?.requestDevice();
})().catch(() => undefined);
if (!device && process.env["NEED_GPU"]) throw new Error("There is no graphics card to compare with.");

const moments: [number, WindowProfile | undefined, boolean][] = [[0, undefined, false], [0, undefined, true], ...windowProfiles.flatMap((p): [number, WindowProfile, boolean][] => [[0.5, p, false], [1, p, false]])];

describe("the processor's renders", () => {
  it("show the model, lit by day and by night", async () => {
    const mesh = await model(16), renderer = new SoftwareRenderer(), view = camera(views[0]!);
    const day = await renderer.render(mesh, view, width, height), alone = await renderer.render(mesh, view, width, height, 0, undefined, true);
    const night = await renderer.render(mesh, view, width, height, 1, "home"), dark = await renderer.render(mesh, view, width, height, 1, "off");
    const sum = (a: Uint8Array) => a.reduce((s, v) => s + v, 0);
    expect(sum(day)).toBeGreaterThan(sum(night));
    expect(sum(night)).toBeGreaterThan(sum(dark));
    const covered = alone.filter((v, i) => i % 4 === 3 && v === 255).length / (width * height);
    expect(covered).toBeGreaterThan(0.1);
    expect(covered).toBeLessThan(0.7);
  });

  it.skipIf(!device).each([16, 14, 13] as const)("are the graphics card's own at zoom %i", { timeout: 60_000 }, async (zoom) => {
    const mesh = await model(zoom), gpu = new GpuRenderer(device!), software = new SoftwareRenderer();
    if (zoom !== 16) expect(mesh.windows, "windows drawn on the walls").toBeDefined();
    for (const v of views) {
      for (const [darkness, profile, alpha] of moments) {
        const a = await gpu.render(mesh, camera(v), width, height, darkness, profile, alpha);
        const from = performance.now();
        const b = await software.render(mesh, camera(v), width, height, darkness, profile, alpha);
        const took = performance.now() - from;
        let off = 0, far = 0;
        for (let i = 0; i < a.length; i++) {
          const d = Math.abs(a[i]! - b[i]!);
          off += d;
          if (d > 24) far++;
        }
        const said = `${v[0]}, darkness ${darkness}, ${profile}`;
        if (process.env["SAY"]) process.stderr.write([said, (off / a.length).toFixed(4), (far / a.length).toFixed(6), `${took.toFixed(0)} ms`].join(" ") + "\n");
        expect(off / a.length, said).toBeLessThan(0.5);
        expect(far / a.length, said).toBeLessThan(0.004);
      }
    }
  });
});
