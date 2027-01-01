// The toolset of landmarks: a stylised model of a famous building, a toy of it, in large soft forms and a
// few flat tones, shown larger than it is from far away. Made for the Eiffel Tower, which is its example.

import type { Toolset } from "../Toolset.ts";
import { landmarkBuild, landmarkWords } from "./Brief.ts";
import { enlarge, enlargedFiles, storeEnlarged } from "./Enlarged.ts";
import { paint } from "./Paint.ts";
import { slab, soft } from "./Soft.ts";

export const landmark: Toolset = {
  name: "landmark",
  use: "a famous building or monument people know by its look (the Eiffel Tower, a cathedral, a triumphal arch), when the person calls it a landmark or wants it stylised, as a toy of itself",
  known: true,
  models: "both",
  build: landmarkBuild,
  style: "",
  words: ["gradient", "uplight", "illuminate", "geo", "add"],
  own: { told: landmarkWords, words: (hand) => ({ paint: (given) => paint(hand, given), soft: (given) => soft(hand, given), slab: (given) => slab(hand, given) }) },
  commands: [enlarge],
  files: Object.values(enlargedFiles),
  finished: storeEnlarged,
};
