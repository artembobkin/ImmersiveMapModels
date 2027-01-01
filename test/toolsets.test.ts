// The toolsets are kept apart: the brief of each tells of its own words and of no other's, and there is
// nothing to build with where none is chosen.

import { expect, it } from "vitest";
import { Palette } from "../src/palette/Palette.ts";
import { brief } from "../src/modelling/Brief.ts";
import { words } from "../src/modelling/Words.ts";
import { toolsets } from "../src/toolsets/Toolsets.ts";
import colours from "./palette.json" with { type: "json" };

/** What a part's code has whatever it is built with. */
const facts = ["walls", "height", "shared", "zoom", "level", "from"];

it.each(toolsets.map((t) => [t.name, t] as const))("tells an agent with the toolset %s of its words alone", (_, toolset) => {
  const object = toolset.models === "objects" ? {} : undefined;
  const told = brief({ name: "It", osm: "way/1", tags: {}, height: 20, walls: [], photos: [], palette: Palette.from(colours), detail: "close", size: 30, known: false, toolset, ...(object ? { object } : {}) });
  const own = [...(toolset.own?.told ?? "").matchAll(/^ *b\.(\w+)\(/gm)].map((m) => m[1]!);
  const named = new Set([...told.matchAll(/\bb\.(\w+)/g)].map((m) => m[1]!));
  for (const word of named) expect([...facts, ...toolset.words, ...own], `b.${word}`).toContain(word);
  for (const word of [...toolset.words, ...own]) expect([...named], `b.${word}`).toContain(word);
  expect(told).not.toMatch(/undefined|\$\{/);
});

it("have names and words of their own", () => {
  expect(new Set(toolsets.map((t) => t.name)).size).toBe(toolsets.length);
  for (const word of Object.keys(words)) expect(toolsets.some((t) => (t.words as readonly string[]).includes(word)), word).toBe(true);
});
