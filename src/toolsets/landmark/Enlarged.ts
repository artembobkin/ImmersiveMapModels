// A landmark shown larger than it is from far away: at zooms 12 and 11, where a building is a few pixels, the
// map draws the landmark's zoom 14 model some times its size, as a sign of the place. Each is a piece
// beside the other zooms', in a file of its own.

import { enlargedFiles, farZooms as zooms, storeLarger, type FarZoom } from "../../archive/Larger.ts";
import type { Finished, Settings, Toolset } from "../Toolset.ts";

export { enlargedFiles };

/** The most times its size. Over this it covers the district it stands in. */
const mostTimes = 8;

/** How many times its size it is shown at each far zoom, where it is shown. */
function timesOf(settings: Settings): Partial<Record<FarZoom, number>> {
  const said = (settings["enlarged"] ?? {}) as Record<string, unknown>;
  return Object.fromEntries(zooms.flatMap((zoom) => (typeof said[zoom] === "number" ? [[zoom, said[zoom]]] : [])));
}

export const enlarge: Toolset["commands"][number] = {
  definition: {
    name: "enlarge",
    description: `For a landmark: show it at zooms 12 and 11 too, larger than it is, as a sign of the place. \`zoom12\` and \`zoom11\` are how many times its size (1 to ${mostTimes}; 2.5 and 5 suit a tall tower), 0 for not shown there. `
      + "Only when the person wants it seen from so far. It is made by the next finish from the zoom 14 model.",
    inputSchema: { type: "object", properties: { zoom12: { type: "number" }, zoom11: { type: "number" } } },
  },
  run(args, settings) {
    const times = timesOf(settings);
    for (const zoom of zooms) {
      const given = args[`zoom${zoom}`];
      if (given === undefined) continue;
      if (typeof given !== "number" || !(given === 0 || (given >= 1 && given <= mostTimes))) throw new Error(`enlarge: zoom${zoom} is how many times its size, 1 to ${mostTimes}, or 0 for not shown there.`);
      if (given) times[zoom] = given;
      else delete times[zoom];
    }
    settings["enlarged"] = times;
    const shown = zooms.filter((zoom) => times[zoom]).map((zoom) => `${times[zoom]} times its size at zoom ${zoom}`);
    return shown.length ? `It is to be shown ${shown.join(" and ")}. Call finish to make it.` : "It is not shown farther than zoom 13. Call finish to take away what was made.";
  },
};

/** The far zooms' pieces written, and those no longer wanted taken away. */
export const storeEnlarged = (of: Finished): Promise<void> => storeLarger(of, 14, timesOf(of.settings));
