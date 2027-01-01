// The toolsets there are. A new one is a folder beside this file and a line here.

import { house } from "./house/House.ts";
import { landmark } from "./landmark/Landmark.ts";
import { object } from "./object/Object.ts";
import { eiffel } from "./paris/eiffel/Eiffel.ts";
import { paris } from "./paris/ordinary/Ordinary.ts";
import { toon } from "./paris/toon/Toon.ts";
import type { Toolset } from "./Toolset.ts";
import { tower } from "./tower/Tower.ts";

export const toolsets: readonly Toolset[] = [house, tower, landmark, toon, eiffel, paris, object];

export const toolsetOf = (name: unknown): Toolset | undefined => toolsets.find((t) => t.name === name);

/** The toolsets in words, a line each. */
export const toolsetList = toolsets.map((t) => `"${t.name}": ${t.use}`).join("\n");
