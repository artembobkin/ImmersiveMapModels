// A building's model put together from its parts: each part a piece of JavaScript that builds with the
// kit, run one after another on one model, "shared" first, then the solids united into one shell and
// written as the generator's model.glb. A level of detail leaves out the parts that begin at a finer
// one, and the parts themselves read `b.zoom`.
//
// The parts' code is the agent's own, run here by the
// person whose agent it is. The names a script could reach the network or
// the process by are hidden from it, which keeps a mistake from doing more
// than it meant, not a determined script from it.

import type { Font } from "opentype.js";
import type { ManifoldToplevel } from "manifold-3d";
import type { LandmarkSource } from "../generator/LandmarkSource.ts";
import { writeModelGlb } from "../generator/ModelGlb.ts";
import type { V3 } from "../generator/Vec.ts";
import { separate, unite } from "../generator/model/Union.ts";
import type { Shade } from "../generator/Smooth.ts";
import type { Room } from "../render/Rooms.ts";
import type { Palette } from "../palette/Palette.ts";
import type { ModelZoom } from "../archive/ModelZooms.ts";
import type { Surroundings } from "./PhotoPlan.ts";
import type { Toolset } from "../toolsets/Toolset.ts";
import { braces, mostBraces } from "./Braces.ts";
import { raisedPanes } from "./FacadeGeometry.ts";
import { makeKit, type WallInfo } from "./Kit.ts";

export interface PartCode {
  name: string;
  code: string;
  /** The first zoom the part is in. */
  zoom: ModelZoom;
}

export interface Bounds {
  lo: [number, number, number];
  hi: [number, number, number];
}

export interface Built {
  /** model.glb as the generator writes it; empty when no part made a solid. */
  glb: Uint8Array;
  /** The united model's triangles by colour name, three corners each (east, north, up). */
  tris: ReadonlyMap<string, readonly V3[]>;
  /** Which of them are smooth, by colour as they are. */
  smooth: ReadonlyMap<string, readonly Shade[]>;
  /** What is behind its glass, as the parts said. */
  rooms: readonly Room[];
  /** Likely applique windows on the original walls, checked before the union. */
  raisedPanes: number[];
  triangles: number;
  summary: string;
  /** Where each part's solids stand, before the union. */
  bounds: Record<string, Bounds>;
  /** What the parts printed with console.log. */
  printed: string[];
  walls: WallInfo[];
  height: number;
}

/** A part that failed, with its name: the others are not to blame. */
export class PartError extends Error {
  constructor(readonly part: string, message: string) {
    super(message);
    this.name = "PartError";
  }
}

/** What a part's code cannot name: it builds, it does not talk to the process or the network. */
const hidden = ["process", "global", "fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "self", "globalThis", "window", "document", "postMessage", "indexedDB", "caches", "navigator", "localStorage"];

/** The line of a part's own code an error came from, where the engine says it. */
function lineOf(error: unknown, offset: number): number | null {
  const stack = error instanceof Error ? error.stack ?? "" : "";
  const found = /<anonymous>:(\d+):\d+/.exec(stack) ?? /Function:(\d+)/.exec(stack);
  if (!found) return null;
  const line = Number(found[1]) - offset;
  return line >= 1 ? line : null;
}

export interface AssembleDeps {
  wasm: ManifoldToplevel;
  font: Font;
  source: LandmarkSource;
  palette: Palette;
  /** The building's toolset, without which its code has no word to build with. */
  toolset?: Toolset;
  /** What stands round the building. */
  around?: Surroundings;
}

/** The model of the parts for a zoom. Throws `PartError` when a part's code fails. */
export async function assemble(deps: AssembleDeps, parts: readonly PartCode[], zoom: ModelZoom = 16): Promise<Built> {
  const kit = makeKit(deps.wasm, deps.source, deps.palette, deps.font, { zoom, ...(deps.toolset ? { toolset: deps.toolset } : {}), ...(deps.around ? { around: deps.around } : {}) });
  const m = kit.model;
  const printed: string[] = [];
  const log = { log: (...a: unknown[]) => printed.push(a.map((v) => (typeof v === "string" ? v : JSON.stringify(v))).join(" ")) };
  const ordered = [...parts.filter((p) => p.name === "shared"), ...parts.filter((p) => p.name !== "shared")];
  const bounds: Record<string, Bounds> = {};
  for (const part of ordered) {
    if (part.name !== "shared" && part.zoom > zoom) continue;
    const from = m.faces.length;
    // The wrapper's own lines before the part's first: the function's head, the strict line, the async opener.
    const head = '"use strict"; return (async () => {\n';
    try {
      const run = new Function("b", "console", ...hidden, `${head}${part.code}\n})();`) as (b: unknown, console: unknown) => Promise<void>;
      await run(kit.b, log);
    } catch (e) {
      const line = lineOf(e, 3);
      throw new PartError(part.name, `the part "${part.name}" failed${line ? ` at its line ${line}` : ""}: ${e instanceof Error ? e.message : String(e)}`);
    }
    const bars = braces(m.faces);
    if (bars > mostBraces) {
      throw new PartError(part.name, `the model has ${bars} thin sloping bars at zoom ${zoom}, over ${mostBraces}: a lattice or a truss is never built of bars, they only shimmer on the map. Make its members plain closed solids, and leave the crosses and braces out`);
    }
    const lo: [number, number, number] = [Infinity, Infinity, Infinity], hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let i = from; i < m.faces.length; i++) {
      const f = m.faces[i]!;
      for (const p of [f.a, f.b, f.c]) {
        lo[0] = Math.min(lo[0], p.x); lo[1] = Math.min(lo[1], p.y); lo[2] = Math.min(lo[2], p.z);
        hi[0] = Math.max(hi[0], p.x); hi[1] = Math.max(hi[1], p.y); hi[2] = Math.max(hi[2], p.z);
      }
    }
    if (Number.isFinite(lo[0])) bounds[part.name] = { lo, hi };
  }
  const height = kit.b["height"] as number;
  // Only helpers so far (the shared part alone): nothing to unite or write yet.
  if (m.triangles === 0) return { glb: new Uint8Array(0), tris: new Map(), smooth: new Map(), rooms: [], raisedPanes: [], triangles: 0, summary: "no solids yet", bounds, printed, walls: kit.walls, height };
  const raised = zoom === 16 ? raisedPanes(m.faces, kit.outline, kit.balconySolids) : [];
  if (!unite(m, deps.wasm)) separate(m);
  let top = 0;
  for (const list of m.tris.values()) for (const p of list) top = Math.max(top, p.z);
  const gradient = kit.foot() < 1 && top > 0 ? { foot: kit.foot(), height: top } : undefined;
  return { glb: writeModelGlb(m.tris, deps.source.name, deps.palette, m.smoothTris, kit.rooms, gradient, kit.drawn, kit.accents, kit.uplights), rooms: kit.rooms, raisedPanes: raised, tris: m.tris, smooth: m.smoothTris, triangles: m.triangles, summary: m.summary, bounds, printed,
    walls: kit.walls, height };
}
