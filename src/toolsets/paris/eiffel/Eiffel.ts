// The district round the Eiffel Tower: the avenues along the Champ de Mars, the Gros-Caillou, avenue de Suffren.
// Of the buildings there whose year the map has, nine in ten are of 1890 to 1929: cream stone, bow windows, a tall
// roof. Street photos show the same, a brick house here and there, few shops but on the avenues, and between
// them white blocks of the 1960s and after with balconies along every storey.

import { fabric } from "../constructor/Fabric.ts";
import type { Site } from "../constructor/Site.ts";
import { block, housefront } from "../constructor/Style.ts";

const stones = ["lm_soft_cream", "lm_soft_white", "lm_soft_cream"];

/** The year a building is of, where the map has it. */
const yearOf = (site: Site): number | undefined => {
  const year = Number(/\d{4}/.exec(site.tags["start_date"] ?? "")?.[0]);
  return year > 1000 ? year : undefined;
};

export const eiffel = fabric({
  name: "paris-eiffel",
  use: "an ordinary building of the district round the Eiffel Tower in Paris (the Champ de Mars, the Gros-Caillou, avenue de Suffren, within about a kilometre of the tower): a stone house of about 1900 with bow windows, a brick one, a white modern block. Said in a few words and built by a constructor, with or without photos. Not for a famous building",
  place: "the district round the Eiffel Tower",
  hints: `Houses there are of ${[...new Set(stones)].join(", ")}, most of 1890 to 1929 and many with bow windows. A brick one is lm_soft_brick, and gets stone ledges by itself.
A block of the 1950s and after is "hall loggia*7" in lm_soft_white, with a flat roof.`,
  style: {
    stones,
    modernWalls: ["lm_soft_white"],
    shops: ["lm_soft_blue", "lm_soft_green", "lm_soft_rose", "lm_light_wood"],
    slates: ["lm_soft_slate"],
    bows: true,
    usual(site, all, mansard) {
      const year = yearOf(site), brick = site.tags["building:material"] === "brick" || (site.tags["building:material"] === undefined && site.seed(12) < 0.07);
      if (year !== undefined ? year >= 1935 && all >= 4 : all >= 10) return { storeys: block(all), roof: "flat" };
      // The tall ones have two storeys in the roof.
      const double = mansard && all >= 8, count = double ? all - 2 : mansard && all >= 5 ? all - 1 : all;
      return {
        storeys: housefront(site, count, 0.4), bows: count >= 5 && site.onStreet && site.seed(11) < 0.55 ? 1 + Math.round(site.seed(13)) : 0,
        ...(double ? { roof: "double" as const } : {}), ...(brick ? { wall: "lm_soft_brick" } : {}),
      };
    },
  },
});
