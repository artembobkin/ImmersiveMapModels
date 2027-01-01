// The toolset of houses: storeys of windows behind flat walls, as most buildings of a city are.

import type { Toolset } from "../Toolset.ts";

export const house: Toolset = {
  name: "house",
  use: "a building of storeys with windows in flat walls, of any height: a dwelling house, a block of flats, a school, an office, a shop, a station, a church",
  known: false,
  models: "buildings",
  build: `A row of storeys behind flat walls is b.block with its openings cut in, its stacks of loggias and bays b.bay. Wings and
  setbacks are blocks of their own. What stands on it or before it (a porch, a canopy, a dome, a chimney) is a plain solid.`,
  style: "Use soft bevels and recessed windows. Put b.windowRow in b.block openings from zoom 13. Give the same measured count and dimensions at every zoom. "
    + "The kit reduces repetition even at zoom 16: it draws fewer, larger windows with their full recess. "
    + "Do not thin the input, inflate the count or add back omitted windows. "
    + "For a framed glass wall give b.prism the measured spacing and mullion width once. Never paste glass boxes over a wall.",
  words: ["block", "windowRow", "room", "bay", "onWall", "text", "sign", "prism", "box", "cylinder", "point", "beam", "profile", "extrude", "hull", "loft", "geo", "add", "place", "feature", "gradient", "illuminate", "uplight"],
  commands: [],
  files: [],
};
