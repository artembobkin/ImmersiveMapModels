// The toolset of buildings known by their form: one clean skin through a few sections, its windows flat panels in it.

import type { Toolset } from "../Toolset.ts";

export const tower: Toolset = {
  name: "tower",
  use: "a building known by its form and not by rows of windows: a glass skyscraper or high-rise, one that tapers, leans or twists, a spire, a mast, a stadium, a modern museum",
  known: false,
  models: "buildings",
  build: `It is ONE CLEAN SKIN: b.form through a few sections, its windows large flat panels of colour lying in the leaning faces, a soft
  gradient over it all (b.gradient). Make it as a low-poly modeller does: the silhouette from as few sections as give it, then the faces. Do not
  pile up boxes, and do not add bars, ribs or frames to it. The whole of a skyscraper takes some 3000 triangles so.`,
  style: "For framed curtain walls give b.prism the measured spacing and mullion width once. Never paste glass boxes over a wall: the panels of b.form lie in it.",
  words: ["form", "gradient", "prism", "room", "box", "cylinder", "onWall", "text", "point", "beam", "sweep", "extrude", "hull", "loft", "geo", "add", "illuminate", "uplight"],
  commands: [],
  files: [],
};
