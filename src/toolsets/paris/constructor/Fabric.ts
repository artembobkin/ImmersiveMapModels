// What every toolset of Paris is made by: a language in which a building is said storey by storey, a constructor
// that builds what is said on any outline the map has, and the district's own style. It is no toolset itself.

import type { Toolset } from "../../Toolset.ts";
import { build } from "./Build.ts";
import { cornerWords, read, roofWords, storeyWords } from "./Language.ts";
import { siteOf } from "./Site.ts";
import type { Style } from "./Style.ts";
import { farFiles, storeChosen } from "./Chosen.ts";

const toldOf = (bows: boolean): string => `  b.building({storeys, roof, corner,${bows ? " bows," : ""} height, bay, wall, shop, slate, chimneys, sides})
      The whole building. b.building({}) is one as the map knows it: its storeys by their count there, the rest as such a building has it.
      storeys   from the ground up, in words: "shop noble plain*3 balcony". A number is so many storeys as they usually go, a mansard's among them.
${Object.entries(storeyWords).map(([word, s]) => `                ${word.padEnd(10)}${s.told}`).join("\n")}
      roof      ${Object.entries(roofWords).map(([word, s]) => `"${word}" ${s}`).join("\n                ")}
      corner    ${Object.entries(cornerWords).map(([word, s]) => `"${word}" ${s}`).join("\n                ")}
${bows ? "      bows      how many bow windows each street front has, 0 to 4: bays that stand out from over the ground floor up to the last balcony\n" : ""}      height    metres up to the cornice, where it is known: the storeys are stretched to it
      bay       metres from one window's middle to the next
      wall, shop, slate   colours of the palette: the stone, the shop fronts, the roof
      chimneys  true or false: stacks on the walls shared with neighbours
      sides     {3: "street", 5: "court", 7: "party"}: what a wall looks on, where the constructor took it wrongly. "party" is shut, against a neighbour`;

/** A toolset of Paris: its name, when to take it, where it is for, what the agent is told of its look, and the look. */
export const fabric = ({ name, use, place, hints, style }: { name: string; use: string; place: string; hints: string; style: Style }): Toolset => ({
  name,
  use,
  known: false,
  models: "buildings",
  typical: true,
  build: "",
  style: "",
  words: [],
  own: {
    told: toldOf(style.bows),
    words: (hand) => ({
      building: (given) => {
        const said = hand.object(given ?? {}, "building"), site = siteOf(hand.ground);
        build(hand, site, read(said, site, hand.colour, style));
      },
    }),
  },
  brief: (of) => `You model ${of.tags["block"] ? `a whole block of ${of.tags["block"]} ordinary houses of ${place}, as one building,` : `one ordinary building of ${place}`} for a city map, by saying what it is. A constructor builds it: you place no solids.
THE BUILDING: ${of.name} (${of.osm}), OSM tags ${JSON.stringify(of.tags)}, height ${of.height} m.
${of.walls.map((w) => `  wall ${w.index}: the ${w.side} side, ${w.length} m long`).join("\n")}
It is one part: set_part "building", zoom 13, whose code is one call.
${toldOf(style.bows)}
The constructor draws it on its outline with its courtyards, whatever their form, tells streets, yards and neighbours apart by the map, and
makes all four zooms the same building within their triangles. A yard's walls are plainer by themselves: no balconies, no shops.
Two buildings said alike still differ a little in tone and step, each by its own number. Leave out what you do not know.
WHAT TO SAY. ${of.photos.length ? "Look at its photos with view_photo: count" : "Where there is a photo of it, count"} the storeys, see which have balconies, whether the ground floor is shops,
what the roof and the corner are${style.bows ? ", how many bow windows stand out of each front" : ""}. Without one, say what the street is like, or nothing.
COLOURS: ${of.palette.landmark.map((c) => c[0]).filter((c) => !c.startsWith("lm_glass")).join(", ")}. 
${hints}
HOW TO WORK. view_above shows the plan with the walls numbered. set_part answers with a picture: see that the fronts are on the streets and correct
\`sides\` if not. Then finish, look at all four sides, and finish again.`,
  commands: [],
  files: farFiles,
  finished: storeChosen,
});
