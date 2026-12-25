// The work on one building, kept as a file of the project so a new session goes on where the last
// stopped: the plan of parts, each part's code and when it was changed and checked, which photos the
// whole model was compared with, which other zooms were looked at. `remaining` is what stands between
// the work and its acceptance, said after every tool's answer. `finish` accepts only when it is empty.

import type { PhotoReview } from "./FacadeReview.ts";
import type { Bounds, PartCode } from "./Assemble.ts";
import { modelZooms, type ModelZoom } from "../archive/ModelZooms.ts";
import type { Colour } from "../palette/Palette.ts";

export interface PlanPart {
  name: string;
  what: string;
  /** The first zoom the part is in. */
  zoom?: ModelZoom;
  /** The same in a plan made when there were three levels: 1, 2 or 3 for 14, 15 or 16. */
  level?: 1 | 2 | 3;
  /** The wall the part is on, when it is on one. */
  wall: number | null;
  from_s: number | null;
  to_s: number | null;
  /** The photos that show it, as the agent names them. */
  photos: number[];
}

export interface PartState {
  code: string;
  /** The clock's reading at its last change. */
  changed: number;
  /** The first zoom the part is in, when it was given with the part and not by a plan. */
  zoom?: ModelZoom;
  /** The same in a work of before, as a level. */
  level?: 1 | 2 | 3;
  bounds?: Bounds;
  wall?: number;
}

export interface Work {
  plan: PlanPart[];
  parts: Record<string, PartState>;
  /** A count of the work's steps, to order them: a change, a check, a look. */
  clock: number;
  /** How heavy each zoom's model was when it was last finished, by the zoom ("1" to "3" by the levels of before). */
  levels: Record<string, number>;
  accepted: boolean;
  /** The person said the building is a widely known one: its closest model may have more triangles (`Budget.ts`). */
  known?: boolean;
  /** The building's own colours, made from its photos where the palette has none near (`palette/OwnColours.ts`). */
  colours?: Colour[];
  /** Session evidence, kept with the draft only. */
  above?: "seen" | "unavailable";
  views?: Record<number, PhotoReview>;
  /** The clock when finish last showed the whole model from every side: it accepts only a model looked at since its last change. */
  reviewed?: number;
}

export function newWork(): Work {
  return { plan: [], parts: {}, clock: 0, levels: {}, accepted: false };
}

/** A step of the work that changes the model: nothing accepted before it still stands. */
export function tick(work: Work): number {
  work.clock += 1;
  work.accepted = false;
  return work.clock;
}

/** The parts as the build takes them, each with the zoom its plan names (the closest alone unless given). */
export function partCodes(work: Work, trial?: { name: string; code: string }): PartCode[] {
  const own = (p: { zoom?: ModelZoom; level?: 1 | 2 | 3 } | undefined) => p?.zoom ?? (p?.level ? ((p.level + 13) as ModelZoom) : undefined);
  const zoomOf = (name: string): ModelZoom => (name === "shared" ? 13 : own(work.plan.find((p) => p.name === name)) ?? own(work.parts[name]) ?? 16);
  const codes = Object.entries(work.parts).map(([name, p]) => ({ name, code: p.code, zoom: zoomOf(name) }));
  if (!trial) return codes;
  const at = codes.findIndex((c) => c.name === trial.name);
  const made = { name: trial.name, code: trial.code, zoom: zoomOf(trial.name) };
  if (at >= 0) codes[at] = made;
  else codes.push(made);
  return codes;
}

/** A plan read from what the agent gave. Throws with what is wrong in it. */
export function readPlan(given: unknown): PlanPart[] {
  if (!Array.isArray(given) || given.length === 0) throw new Error("plan: give `parts`, a list of {name, what, zoom, wall, from_s, to_s, photos}.");
  const names = new Set<string>();
  const plan = given.map((raw): PlanPart => {
    const p = (raw ?? {}) as Record<string, unknown>;
    const name = typeof p["name"] === "string" ? p["name"].trim() : "";
    if (!name || typeof p["what"] !== "string" || !p["what"]) throw new Error("plan: every part needs a `name` and `what` it is.");
    if (name === "shared") throw new Error('plan: "shared" is not a part of the building; it needs no place in the plan.');
    if (names.has(name)) throw new Error(`plan: two parts are named "${name}".`);
    names.add(name);
    const zoom = modelZooms.find((z) => z === p["zoom"]) ?? 16;
    return { name, what: p["what"], zoom, wall: typeof p["wall"] === "number" && Number.isInteger(p["wall"]) ? p["wall"] : null,
      from_s: typeof p["from_s"] === "number" ? p["from_s"] : null, to_s: typeof p["to_s"] === "number" ? p["to_s"] : null,
      photos: Array.isArray(p["photos"]) ? p["photos"].filter((x): x is number => typeof x === "number") : [] };
  });
  if (!plan.some((p) => p.zoom === 13)) {
    throw new Error("plan: no part has `zoom: 13`, so the farthest model would be empty. Give every part the first zoom it is in: 13 for the body, "
      + "the large volumes and the roof, 14 for what else shapes the silhouette, 15 for what the facades need, 16 for what is only seen from close by.");
  }
  return plan;
}

/**
 * What is still to do before the model is done, a line each; empty when
 * nothing is. The checks that also need photos and geometry run at finish.
 */
export function remaining(work: Work): string[] {
  const built = Object.keys(work.parts).filter((name) => name !== "shared");
  if (built.length === 0) return ["nothing is built yet: give the building's parts with set_part"];
  const missing = work.plan.filter((p) => !work.parts[p.name]).map((p) => p.name);
  return missing.length ? [`${missing.length} planned parts not made yet: ${missing.join(", ")} (make them, or give the plan again without them)`] : [];
}

/** The end of every tool's answer while something is left; nothing once the model can be finished. */
export function status(work: Work): string {
  const left = remaining(work);
  return left.length ? `\nSTILL TO DO:\n- ${left.join("\n- ")}` : "";
}
