// A landmark's recipe, TileKit's `LandmarkRecipe`: what its stylized
// low-poly model is made of, in a few architectural words, as recipe.json in
// the landmark's folder. Places are metres east and north of the landmark's
// centre, heights metres above the ground, colours the palette's landmark
// colours by name. The words themselves are told in `RecipeGuide.ts`.
//
// Read as the Swift's Codable reads it, key by key in the order of the
// struct's fields, so the first thing wrong is the one refused and the
// message is Swift's own (the agent learns from it). A field the Swift gives
// a default with no optional (a mass's base and colour, a window row's
// spacing, width and height) is still required there, and is here.

import { DecodeError, decodeRecipe } from "./RecipeDecoding.ts";
import { foundationPretty, type NumberStyle } from "./Format.ts";

export interface Repeat {
  count: number;
  /** Metres east, north and up between copies. */
  step: number[];
}

export interface Around {
  count: number;
  centre: number[];
}

export interface Door {
  at: number[];
  width?: number;
  height?: number;
  depth?: number;
  arched?: boolean;
  /** A frame around it standing proud, this wide; 0 for none. */
  portal?: number;
  colour?: string;
  /** A window at a place of its own: its sill this high above the plinth's top. */
  sill?: number;
  /** A glazed entrance: glass at its back. */
  glass?: boolean;
}

export interface Pilasters {
  spacing: number;
  width?: number;
  depth?: number;
  colour?: string;
}

export interface Band {
  height: number;
  depth?: number;
  colour?: string;
}

export interface Windows {
  storeys: number;
  spacing: number;
  width: number;
  height: number;
  arched?: boolean;
  /** The sills' and surrounds' colour, lm_white unless given. */
  colour?: string;
  /** A surround and sill around every window, unless false. */
  surround?: boolean;
}

export interface Roof {
  shape: string;
  height?: number;
  colour?: string;
  /** A pitched roof's eaves beyond the wall. */
  overhang?: number;
  /** A flat roof's low wall around its edge. */
  parapet?: number;
}

/** A straight cut through an outline, and which side to keep. */
export interface Cut {
  from: number[];
  to: number[];
  keep: number[];
}

export interface Mass {
  id?: string;
  outline?: string;
  polygon?: number[][];
  cuts?: Cut[];
  minus?: string[];
  base: number;
  top: number;
  colour: string;
  plinth?: Band;
  cornice?: Band;
  windows?: Windows;
  roof?: Roof;
  doors?: Door[];
  pilasters?: Pilasters;
  bands?: Band;
  frame?: string;
  mullions?: number;
}

export interface Feature {
  kind: string;
  from?: number[];
  to?: number[];
  at?: number[];
  polygon?: number[][];
  base?: number;
  top?: number;
  height?: number;
  depth?: number;
  width?: number;
  radius?: number;
  columns?: number;
  count?: number;
  colour?: string;
  shape?: string;
  heading?: number;
  pedestal?: number;
  emphasis?: boolean;
}

export interface Shape {
  kind: string;
  at?: number[];
  base?: number;
  top?: number;
  /** A box: along its heading, across it, up. */
  size?: number[];
  radius?: number;
  radius_top?: number;
  height?: number;
  depth?: number;
  segments?: number;
  polygon?: number[][];
  outline?: string;
  holes?: number[][][];
  /** A loft's rings: scale toward the centre and rise, from the base up. */
  profile?: number[][];
  heading?: number;
  pitch?: number;
  colour?: string;
  repeat?: Repeat;
  around?: Around;
  text?: string;
  emphasis?: boolean;
  frame?: string;
  mullions?: number;
  doors?: Door[];
  windows?: Windows;
}

export interface LandmarkRecipe {
  version: number;
  masses: Mass[];
  features: Feature[];
  shapes: Shape[];
}

/** An empty recipe, as `LandmarkRecipe()`. */
export function emptyRecipe(): LandmarkRecipe {
  return { version: 1, masses: [], features: [], shapes: [] };
}

/** A recipe read from a parsed JSON value. It throws `DecodeError` with Swift's message. */
export function readRecipe(value: unknown): LandmarkRecipe {
  return decodeRecipe(value);
}

export { DecodeError };

/** recipe.json as the editor writes it: JSONEncoder pretty, keys sorted,
 * its numbers in the shortest digits (the editor's files before its Swift
 * Foundation changed have "%.17g", `style: "g17"`). */
export function encodeRecipe(recipe: LandmarkRecipe, style: NumberStyle = "shortest"): string {
  return foundationPretty(recipe, "", style);
}

