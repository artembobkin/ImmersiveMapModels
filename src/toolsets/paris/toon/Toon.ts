// Paris as a cartoon: its ordinary houses as toys of themselves. Few high storeys with large windows, a plain steep mansard, a
// thick white cornice, one fat chimney, in the soft colours of the map. Nothing is bevelled: what is round is so by
// its light, and a house takes fewer triangles than one drawn true.

import { fabric } from "../constructor/Fabric.ts";
import { toyHigh } from "../constructor/Language.ts";

const stones = ["lm_soft_cream", "lm_soft_white", "lm_soft_peach", "lm_soft_cream", "lm_soft_butter"];

export const toon = fabric({
  name: "paris-toon",
  use: "an ordinary building of Paris as a cartoon, a toy of itself: a few large windows, a plain steep mansard, soft colours. For a stylised map, and where a few houses stand among the map's plain white ones. Said in a few words and built by a constructor, with or without photos. Not for a famous building",
  place: "Paris, as a toy of itself",
  hints: `A storey here stands for about three true ones, so that windows are few and large: a house of seven storeys is "base plain". Said as a number, storeys are counted so by themselves.
Stay with ${[...new Set(stones)].join(", ")}, or lm_soft_brick for a house of brick. Balconies are left out.`,
  style: {
    stones,
    modernWalls: ["lm_soft_white"],
    shops: ["lm_soft_blue", "lm_soft_green", "lm_soft_rose", "lm_light_wood"],
    slates: ["lm_soft_slate"],
    bows: false,
    toy: true,
    usual(site, all, mansard) {
      // As high as it is, whatever its storeys: the roof has its share, and the rest goes into few large ones.
      if (all >= 10) return { storeys: ["hall", ...Array<string>(Math.max(1, Math.round(all / toyHigh) - 1)).fill("wide")], roof: "flat", height: all * 3.2 };
      const low = all <= 2 || !mansard || (!site.onStreet && all <= 4), height = Math.max(4, all * 3.4 + 1 - (low ? 3 : 6.5)), count = Math.max(all >= 4 ? 2 : 1, Math.round(height / 9.5));
      return { storeys: [count > 1 && site.onStreet && site.seed(7) < 0.4 ? "shop" : "base", ...Array<string>(count - 1).fill("plain")], roof: low ? "zinc" : "mansard", height };
    },
  },
});
