// The toolset of objects that are no buildings: a monument, a fountain, a sculpture, a thing made up.

import type { Toolset } from "../Toolset.ts";

export const object: Toolset = {
  name: "object",
  use: "a thing that is no building, begun with start --object: a monument, a statue, a fountain, a sculpture, a thing the person made up",
  known: false,
  models: "objects",
  build: `A statue is a few plain solids that give its pose and outline (b.sweep, b.loft, b.hull, b.ball, Manifold) on its pedestal (b.box, b.prism).
  A column or an obelisk is one b.form or b.cylinder. A fountain's water is a plain solid in the palette's nearest light blue or white, never glass.`,
  style: "",
  words: ["box", "cylinder", "ball", "beam", "sweep", "loft", "hull", "form", "prism", "extrude", "geo", "add", "feature", "room", "gradient", "illuminate", "uplight"],
  commands: [],
  files: [],
};
