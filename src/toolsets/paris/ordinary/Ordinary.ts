// The ordinary house of Paris, of any district: pale stone, balconies on the second and the last storey, a mansard.

import { fabric } from "../constructor/Fabric.ts";
import { block, housefront } from "../constructor/Style.ts";

const stones = ["lm_soft_cream", "lm_soft_white", "lm_soft_cream"];

export const paris = fabric({
  name: "paris",
  use: "an ordinary building of Paris, in a district that has no toolset of its own: a house of stone with a mansard roof, one of the 1930s, a modern block. Said in a few words and built by a constructor, with or without photos. Not for a famous building",
  place: "Paris",
  hints: `Stay with pale stone: ${[...new Set(stones)].join(", ")}.`,
  style: {
    stones,
    modernWalls: ["lm_soft_white"],
    shops: ["lm_soft_green", "lm_soft_blue", "lm_soft_rose", "lm_light_wood"],
    slates: ["lm_soft_slate"],
    bows: false,
    usual(site, all, mansard) {
      const count = mansard && all >= 5 && all < 10 ? all - 1 : all;
      return { storeys: count >= 10 ? block(count) : housefront(site, count, 0.6) };
    },
  },
});
