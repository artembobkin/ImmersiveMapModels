// Material colours are local and kept with the model.

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { family } from "../src/archive/Panels.ts";
import { DiskFiles } from "../src/cli/Disk.ts";
import { landmarkColour } from "../src/generator/LandmarkSource.ts";
import { Palette, rgb, tone } from "../src/palette/Palette.ts";
import { projectPalette } from "../src/palette/ProjectPalette.ts";
import { medianColour, nearest, ownColour, ownMost, softened } from "../src/palette/OwnColours.ts";
import colours from "./palette.json" with { type: "json" };

const palette = Palette.from(colours);

it("derives the tones of a project's colours", () => {
  expect(palette.hex("lm_cream.lit")).toBe("#EFD6AD");
  expect(palette.hex("lm_cream.reveal.side")).toBe("#988C77");
  expect(palette.hex("lm_cream.glass.side")).toBe(tone(colours.pane, [0.91, 0.91, 0.93]));
  expect([palette.hex("lm_glass"), palette.hex("lm_glass_bronze")]).toEqual(["#7E9DB0", "#9C7E5C"]);
});

it("refuses a palette that is not whole", () => {
  expect(() => Palette.from(null)).toThrow("palette");
  expect(() => Palette.from({ ...colours, landmark: [] })).toThrow("landmark");
  expect(() => Palette.from({ ...colours, pane: "blue" })).toThrow("pane");
  expect(() => Palette.from({ ...colours, glass: [["lm_glass", "#7E9DB0"]] })).toThrow("lm_sky_glass");
});

it("starts a local palette and preserves an existing project's materials", async () => {
  const files = new DiskFiles(await mkdtemp(join(tmpdir(), "models-")));
  const initial = await projectPalette(files);
  expect(initial.name).toBe("Local");
  expect(initial.hex("lm_limestone")).toBeTruthy();
  expect(initial.hex("lm_glass_grey")).toBeTruthy();
  expect((await projectPalette(files)).all).toEqual(initial.all);
  const legacy = JSON.stringify(colours);
  await files.write("palette.json", legacy);
  expect((await projectPalette(files)).name).toBe("Test");
  expect(new TextDecoder().decode((await files.read("palette.json"))!)).toBe(legacy);
  await files.write("palette.json", "{");
  await expect(projectPalette(files)).rejects.toThrow();
  expect(new TextDecoder().decode((await files.read("palette.json"))!)).toBe("{");
});

it("paints no wall with tinted glass because its colour is near", () => {
  expect(Palette.isGlass(landmarkColour("#9C7E5C", palette)!)).toBe(false);
  expect(family(palette, rgb("#9C7E5C"))).not.toMatch(/^lm_glass_/);
});

it("makes a colour of the building's own only where the palette has none near", () => {
  const [name, hex] = ownColour(palette, [], { name: "orange_panel", colour: "#C8602E", glass: false });
  expect([name, hex]).toEqual(["lm_own_orange_panel", "#C8602E"]);
  const own = palette.with([[name, hex]]);
  expect(own.names.has("lm_own_orange_panel.lit")).toBe(true);
  expect(palette.names.has("lm_own_orange_panel.lit")).toBe(false);
  expect(nearest(own, "#C8602E", false)[0]).toMatchObject({ name, far: 0 });
  expect(() => ownColour(palette, [], { name: "cream", colour: "#E7D5B3", glass: false })).toThrow("lm_cream");
  // Glass is compared with glass.
  expect(ownColour(palette, [], { name: "cream", colour: "#E7D5B3", glass: true })[0]).toBe("lm_glass_own_cream");
  expect(Palette.isGlass("lm_glass_own_cream")).toBe(true);
  // The same one may be moved a little.
  expect(ownColour(palette, [[name, hex]], { name, colour: "#C9612F", glass: false })[0]).toBe(name);
  const full = Array.from({ length: ownMost }, (_, i) => [`lm_own_c${i}`, "#101010"] as const);
  expect(() => ownColour(palette, full, { name: "more", colour: "#2E8BC8", glass: false })).toThrow("most");
  expect(() => ownColour(palette, [], { name: "Панель", colour: "#C8602E", glass: false })).toThrow("name");
  expect(() => ownColour(palette, [], { name: "panel", colour: "orange", glass: false })).toThrow("#RRGGBB");
});

it("softens a colour with its hue kept, and reads the middle of a photo's box", () => {
  expect(softened("#A5553F")).toBe("#A5553F");
  expect(softened("#FF0000")).toBe("#F53636");
  expect(softened("#000000")).toBe("#333333");
  expect(medianColour([...Array(3).fill([180, 100, 60, 255]).flat(), 255, 255, 255, 255, 0, 0, 0, 255])).toBe("#B4643C");
});
