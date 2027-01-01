// A toolset: all that one kind of building is modelled with. It names the words its code has in `b`, tells how to
// build with them, and may bring words, commands and files of its own. A building is modelled with one, chosen
// before anything else, and has nothing beside it: there are no tools common to all. How a word is carried out
// (`modelling/Kit.ts`) is the generator's inside, which an agent meets through its toolset alone.

import type { ManifoldToplevel, Manifold } from "manifold-3d";
import type { ModelZoom } from "../archive/ModelZooms.ts";
import type { Shade } from "../generator/Smooth.ts";
import type { Model } from "../generator/model/Model.ts";
import type { WindowAt } from "../render/DrawnWalls.ts";
import type { P2, V3 } from "../generator/Vec.ts";
import type { Palette } from "../palette/Palette.ts";
import type { Files } from "../project/Files.ts";
import type { Surroundings } from "../modelling/PhotoPlan.ts";
import type { BriefOf } from "../modelling/Brief.ts";
import type { Word } from "../modelling/Words.ts";
import type { ToolDefinition } from "../tools/Content.ts";

/** What a toolset's words build with: the model of one zoom, and the kit's own ways to read arguments and add solids. */
export interface Hand {
  model: Model;
  wasm: ManifoldToplevel;
  zoom: ModelZoom;
  /** One object of named values, or an error that says so. */
  object(given: unknown, what: string): Record<string, unknown>;
  number(given: unknown, what: string): number;
  point(given: unknown, what: string): V3;
  /** A colour of the palette by its name. */
  colour(given: unknown, what: string): string;
  /** What `make` builds, lit so. */
  lit(shade: Shade, make: () => void): void;
  add(solid: Manifold, colour: string): void;
  /** A sheet of windows on a wall that runs from `a` along `d` and looks to `n`: two triangles, the panes in it drawn by the map at every zoom. */
  sheet(a: P2, d: P2, n: P2, sheet: Omit<WindowAt, "arched">, windows: readonly WindowAt[], wall: string, glass: string, seed: number): void;
  /** The building on the map, and what stands round it. */
  ground: Ground;
}

/** Where a building stands, in metres about its centre. */
export interface Ground {
  id: string;
  /** Its outer ring, as its walls are numbered, and its courtyards. */
  outer: readonly P2[];
  holes: readonly (readonly P2[])[];
  tags: Readonly<Record<string, string>>;
  height?: number;
  neighbours: readonly (readonly P2[])[];
  streets: readonly (readonly P2[])[];
}

/** What a toolset keeps with the building's work, its own to read. */
export type Settings = Record<string, unknown>;

/** A model just accepted: where it is written, and each zoom's. */
export interface Finished {
  files: Files;
  folder: string;
  palette: Palette;
  models: ReadonlyMap<ModelZoom, Uint8Array>;
  settings: Settings;
  /** The building's longitude and latitude, and its outline in metres about them. */
  centre: readonly [number, number];
  outline: readonly P2[];
  /** Whether it is a whole block of houses (`osm/Block.ts`). */
  block: boolean;
  /** What stands round it, as far as so many metres each way. */
  around(reach: number): Promise<Surroundings>;
}

export interface Toolset {
  name: string;
  /** When it is the one to take, for the agent. */
  use: string;
  /** Its buildings are widely known ones, with the triangles of those (`Budget.ts`). */
  known: boolean;
  /** What it models: buildings of the map, objects that are none, or both. */
  models: "buildings" | "objects" | "both";
  /** How it is built, in the brief. */
  build: string;
  /** What of style holds for its kind, after what holds for every model. */
  style: string;
  /** The kit's words it builds with, in the order they are told of. */
  words: readonly Word[];
  /** Words no other toolset has, and what the agent is told of them. */
  own?: { told: string; words(hand: Hand): Record<string, (given: unknown) => void> };
  /** It builds the ordinary buildings of a place from the map and a few words. Photos help and are not asked for, and its
   * own way of drawing windows stands for the checks of each wall: a wall shared with a neighbour is bare. */
  typical?: boolean;
  /** The whole brief, where a few pages on solids and zooms would say nothing of use. */
  brief?(of: BriefOf): string;
  commands: readonly { definition: ToolDefinition; /** Changes the settings, and answers in words. */ run(args: Record<string, unknown>, settings: Settings): string }[];
  /** The files it writes beside the model, in the landmark's folder: taken away when the toolset is not the building's. */
  files: readonly string[];
  finished?(of: Finished): Promise<void>;
}
